/**
 * Snowstrom OS System Server (EL0) — AOSP-style 4-Tier Runtime
 *
 * Orchestrates:
 *   - SurfaceFlinger (composes layers onto real GPU2D/Display framebuffer 0x0200_0000)
 *   - InputManagerService (consumes touchscreen IRQ coordinates & gestures)
 *   - TelephonyRegistry & RIL Daemon (Be:Comm AT commands + eSIM NVRAM)
 *   - ConnectivityService & WifiService (Wi-Fi state machine + navigator.onLine)
 *   - PackageManager & ActivityManager (lifecycle, back stack, recent tasks)
 *   - NotificationManager, DisplayManager (ALS auto-brightness), AudioService
 *   - ADB / Shell interpreter wired straight into live hardware & FS
 */

import type { AudioPcmChunk } from '../../soc/audio';
import { SnowBoardM1 } from '../../soc/board';
import { TOUCH_STATE } from '../../soc/memoryMap';
import { AudioHal, HwComposerHal, RadioHal, SensorsHal, WifiHal } from '../hal/hals';
import { SnowstromKernel } from '../kernel/kernel';
import type {
  ActivityTask,
  CallLogEntry,
  OsActionResult,
  OsActiveCall,
  OsBootStage,
  OsCommand,
  OsNotification,
  OsPackageId,
  OsPackageInfo,
  OsSettingsData,
  OsSnapshot,
  StoredSmsEntry,
  SurfaceLayerInfo,
  WifiApDescriptor,
} from '../types';
import { BinderBus } from './binder';

const DATA_SETUP_COMPLETE = '/data/setup_complete';
const DATA_SETTINGS = '/data/settings.json';
const DATA_CALL_LOG = '/data/call_log.json';
const DATA_SMS = '/data/sms_threads.json';
const DATA_NOTIFS = '/data/notifications.json';
const DATA_SHELL_HIST = '/data/shell_history.json';

const DEFAULT_SETTINGS: OsSettingsData = {
  brightness: 90,
  autoBrightness: true,
  airplaneMode: false,
  flashlight: false,
  lastWifiSsid: null,
};

export class SnowstromOs {
  public readonly kernel: SnowstromKernel;
  public readonly hwc: HwComposerHal;
  public readonly sensors: SensorsHal;
  public readonly audio: AudioHal;
  public readonly wifi: WifiHal;
  public readonly radio: RadioHal;
  public readonly binder: BinderBus;

  private bootStage: OsBootStage = 'OFF';
  private bootProgress = 0;
  private bootMessage = 'Powered off';
  private setupComplete = false;
  private locked = true;
  private quickSettingsOpen = false;
  private recentsOpen = false;
  private rawFramebufferMode = false;

  private packages: OsPackageInfo[] = [];
  private recentTasks: ActivityTask[] = [];
  private nextTaskId = 1;
  private focusedPackage: OsPackageId = 'com.snowstrom.launcher';

  private scannedAps: WifiApDescriptor[] = [];
  private settings: OsSettingsData = { ...DEFAULT_SETTINGS };
  private callLog: CallLogEntry[] = [];
  private smsMessages: StoredSmsEntry[] = [];
  private notifications: OsNotification[] = [];
  private shellHistory: string[] = [];
  private activeCall: OsActiveCall | null = null;
  private nextRecordId = 1;

  private telephonyCache = {
    simReady: false,
    registered: false,
    operatorLabel: 'No Service',
    signalBars: 0,
    rssiDbm: null as number | null,
    lastAtError: 'SIM not inserted' as string | null,
  };

  private lastTouchDownY: number | null = null;
  private surfaceFrames = 0;

  constructor(board: SnowBoardM1, onAudioPcm?: (chunk: AudioPcmChunk) => void) {
    this.kernel = new SnowstromKernel(board);
    this.hwc = new HwComposerHal(this.kernel);
    this.sensors = new SensorsHal(this.kernel);
    this.audio = new AudioHal(this.kernel, onAudioPcm);
    this.wifi = new WifiHal(this.kernel);
    this.radio = new RadioHal(this.kernel);
    this.binder = new BinderBus();
    this.registerBinderServices();
  }

  public setAudioPcmCallback(cb?: (chunk: AudioPcmChunk) => void): void {
    this.audio.setPcmCallback(cb);
  }

  private registerBinderServices(): void {
    this.binder.registerService('activity', (code, payload) => {
      if (code === 'START_ACTIVITY' && typeof payload === 'string') {
        return this.launchActivity(payload as OsPackageId);
      }
      return this.recentTasks;
    });
    this.binder.registerService('package', () => this.packages);
    this.binder.registerService('surfaceflinger', (code) => {
      if (code === 'COMPOSITE') this.compositeFramebuffer();
      return { frames: this.surfaceFrames, layers: this.getSurfaceLayers() };
    });
    this.binder.registerService('input', (code, payload) => {
      if (code === 'TOUCH' && payload && typeof payload === 'object') {
        const p = payload as { x: number; y: number; state: number };
        this.handleTouchGesture(p.x, p.y, p.state);
      }
      return true;
    });
    this.binder.registerService('wifi', (code, payload) => {
      if (code === 'SCAN') return this.wifi.scan();
      if (code === 'CONNECT' && payload && typeof payload === 'object') {
        const p = payload as { ssid: string; psk: string };
        return this.wifi.connect(p.ssid, p.psk);
      }
      return this.kernel.board.wifi.getState();
    });
    this.binder.registerService('telephony.registry', (code) => {
      if (code === 'POLL') this.refreshTelephony();
      return this.telephonyCache;
    });
    this.binder.registerService('audio', () => this.kernel.board.audio.getState());
    this.binder.registerService('sensorservice', () => this.sensors.readSnapshot());
    this.binder.registerService('notification', () => this.notifications);
    this.binder.registerService('connectivity', () => ({
      wifi: this.kernel.board.wifi.getState(),
      airplaneMode: this.settings.airplaneMode,
      registered: this.telephonyCache.registered,
    }));
  }

  public powerOff(): void {
    this.bootStage = 'OFF';
    this.bootProgress = 0;
    this.bootMessage = 'Powered off';
    this.quickSettingsOpen = false;
    this.recentsOpen = false;
    this.activeCall = null;
    this.rawFramebufferMode = false;
  }

  /**
   * Boots Snowstrom OS Kernel -> HALs -> System Server directly over live
   * SnowBoard-M1 hardware registers and mounts UFS /system, /vendor, /data.
   */
  public boot(): void {
    this.binder.reset();
    this.bootStage = 'KERNEL_INIT';
    this.bootProgress = 35;
    this.bootMessage = 'Mounting /system, /vendor, /data on UFS1...';

    const { freshFormat } = this.kernel.init();
    this.hwc.refreshGeometry();

    // Load packages strictly from /system/packages.json
    this.packages = this.kernel.fs.readJson<OsPackageInfo[]>('/system/packages.json', []);
    this.kernel.log('I', 'PackageManager', `Loaded ${this.packages.length} packages from /system`);

    this.bootStage = 'SYSTEM_SERVER';
    this.bootProgress = 75;
    this.bootMessage = 'Starting Binder services & HALs...';

    // Load persistent /data state
    this.setupComplete = this.kernel.fs.readFile(DATA_SETUP_COMPLETE) === 'true';
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...this.kernel.fs.readJson<Partial<OsSettingsData>>(DATA_SETTINGS, {}),
    };
    this.callLog = this.kernel.fs.readJson<CallLogEntry[]>(DATA_CALL_LOG, []);
    this.smsMessages = this.kernel.fs.readJson<StoredSmsEntry[]>(DATA_SMS, []);
    this.notifications = this.kernel.fs.readJson<OsNotification[]>(DATA_NOTIFS, []);
    this.shellHistory = this.kernel.fs.readJson<string[]>(DATA_SHELL_HIST, []);

    const maxId = Math.max(
      0,
      ...this.callLog.map((c) => c.id),
      ...this.smsMessages.map((s) => s.id),
      ...this.notifications.map((n) => n.id),
    );
    this.nextRecordId = maxId + 1;

    // Apply persisted airplane mode directly to hardware radios
    if (this.settings.airplaneMode) {
      this.wifi.setPower(false);
      this.radio.setRadioEnabled(false);
    } else {
      this.wifi.setPower(true);
      this.radio.setRadioEnabled(true);
      this.scannedAps = this.wifi.scan();
    }

    // Initialize telephony state via real AT command polling
    this.refreshTelephony();

    // Add initial boot notification once per fresh volume or session
    if (this.notifications.length === 0) {
      this.pushNotification(
        'android',
        'Snowstrom OS Ready',
        freshFormat
          ? 'Fresh /data formatted on UFS1. Complete setup to activate Be:Comm.'
          : 'Mounted existing /data volume from UFS1 storage.',
      );
    }

    // Launch initial activity based on honest /data/setup_complete flag
    this.recentTasks = [];
    this.quickSettingsOpen = false;
    this.recentsOpen = false;
    this.activeCall = null;
    this.rawFramebufferMode = false;

    if (!this.setupComplete) {
      this.locked = false;
      this.bootStage = 'OOBE';
      this.bootProgress = 100;
      this.bootMessage = 'Setup Wizard';
      this.launchActivity('com.snowstrom.oobe');
    } else {
      this.locked = true;
      this.bootStage = 'LOCKED';
      this.bootProgress = 100;
      this.bootMessage = 'Locked';
      this.launchActivity('com.snowstrom.launcher');
    }

    this.binder.transact('system_server', 'surfaceflinger', 'COMPOSITE', undefined, 'boot frame');
    this.kernel.log('I', 'SystemServer', `Boot complete -> stage=${this.bootStage}`);
  }

  public isBooted(): boolean {
    return (
      this.bootStage === 'OOBE' ||
      this.bootStage === 'LOCKED' ||
      this.bootStage === 'READY'
    );
  }

  private pushNotification(pkg: OsNotification['pkg'], title: string, body: string): void {
    this.notifications.unshift({
      id: this.nextRecordId++,
      pkg,
      title,
      body,
      timestampMs: Date.now(),
      unread: true,
    });
    if (this.notifications.length > 25) this.notifications.length = 25;
    if (this.kernel.fs.isMounted()) {
      this.kernel.fs.writeJson(DATA_NOTIFS, this.notifications);
    }
  }

  public refreshTelephony(): void {
    this.telephonyCache = this.radio.pollRegistration();
    this.kernel.syncIrqTelemetry();
  }

  private getEffectiveBrightness(): number {
    if (!this.settings.autoBrightness) return this.settings.brightness;
    const lux = this.sensors.readSnapshot().lux;
    if (lux <= 40) return 38;
    if (lux <= 150) return 65;
    if (lux <= 400) return 85;
    return 100;
  }

  private getSurfaceLayers(): SurfaceLayerInfo[] {
    const g = this.kernel.getDisplayGeometry();
    return [
      { name: 'Wallpaper', zOrder: 0, visible: true, width: g.width, height: g.height },
      { name: `App:${this.focusedPackage}`, zOrder: 1, visible: !this.locked, width: g.width, height: g.height - 24 },
      { name: 'LockScreen', zOrder: 2, visible: this.locked, width: g.width, height: g.height },
      { name: 'QuickSettings', zOrder: 3, visible: this.quickSettingsOpen, width: g.width, height: g.height },
      { name: 'StatusBar', zOrder: 4, visible: true, width: g.width, height: 12 },
      { name: 'NavigationBar', zOrder: 4, visible: !this.locked && this.bootStage !== 'OOBE', width: g.width, height: 14 },
    ];
  }

  /**
   * Real SurfaceFlinger composition using GPU2D (0x1000_4800) hardware blitter
   * into SnowBoard-M1 Display framebuffer RAM (0x0200_0000).
   */
  public compositeFramebuffer(): void {
    if (!this.kernel.board.isPowered() || !this.isBooted()) return;
    const g = this.hwc.refreshGeometry();
    const w = g.width;
    const h = g.height;

    // Background layer
    if (this.bootStage === 'OOBE') {
      this.hwc.fillRect(0, 0, w, h, 14, 18, 28, 255);
      this.hwc.fillRect(10, 40, w - 20, 4, 56, 189, 248, 255);
    } else if (this.locked) {
      this.hwc.fillRect(0, 0, w, h, 10, 14, 24, 255);
      this.hwc.fillRect(28, 56, w - 56, 22, 24, 34, 56, 255);
      this.hwc.fillRect(36, 196, w - 72, 16, 56, 189, 248, 255);
    } else {
      this.hwc.fillRect(0, 0, w, h, 15, 20, 30, 255);
      // App surface swatch
      const appColors: Record<OsPackageId, [number, number, number]> = {
        'com.snowstrom.oobe': [56, 189, 248],
        'com.snowstrom.launcher': [24, 34, 54],
        'com.snowstrom.dialer': [16, 185, 129],
        'com.snowstrom.messages': [59, 130, 246],
        'com.snowstrom.settings': [100, 116, 139],
        'com.snowstrom.terminal': [15, 23, 42],
      };
      const [ar, ag, ab] = appColors[this.focusedPackage];
      if (this.focusedPackage === 'com.snowstrom.launcher') {
        // 4 app tiles representing Phone / Messages / Settings / Terminal
        const tileW = 24;
        const tileH = 24;
        const colors: Array<[number, number, number]> = [
          [16, 185, 129],
          [56, 189, 248],
          [148, 163, 184],
          [245, 158, 11],
        ];
        for (let i = 0; i < 4; i += 1) {
          this.hwc.fillRect(10 + i * 32, h - 54, tileW, tileH, colors[i][0], colors[i][1], colors[i][2], 255);
        }
      } else {
        this.hwc.fillRect(0, 12, w, 24, ar, ag, ab, 255);
        this.hwc.fillRect(10, 46, w - 20, h - 82, 24, 30, 42, 255);
      }
    }

    // StatusBar layer
    this.hwc.fillRect(0, 0, w, 12, 8, 10, 16, 255);
    if (this.telephonyCache.registered) {
      for (let b = 0; b < 4; b += 1) {
        const active = b < this.telephonyCache.signalBars;
        this.hwc.fillRect(w - 30 + b * 4, 8 - b * 2, 2, 2 + b * 2, active ? 56 : 70, active ? 189 : 70, active ? 248 : 80, 255);
      }
    }
    if (this.kernel.board.wifi.getState().linkUp) {
      this.hwc.fillRect(w - 10, 3, 6, 6, 34, 197, 94, 255);
    }

    // QuickSettings scrim layer
    if (this.quickSettingsOpen) {
      this.hwc.fillRect(0, 12, w, Math.round(h * 0.62), 18, 22, 32, 230);
    }

    // NavigationBar layer
    if (!this.locked && this.bootStage !== 'OOBE') {
      this.hwc.fillRect(0, h - 14, w, 14, 8, 10, 16, 255);
      this.hwc.fillRect(28, h - 8, 10, 2, 180, 188, 200, 255);
      this.hwc.fillRect(Math.floor(w / 2) - 5, h - 8, 10, 2, 220, 226, 236, 255);
      this.hwc.fillRect(w - 38, h - 8, 10, 2, 180, 188, 200, 255);
    }

    this.hwc.present();
    this.surfaceFrames += 1;
  }

  public launchActivity(packageName: OsPackageId, intentAction?: string): OsActionResult {
    const pkg = this.packages.find((p) => p.packageName === packageName);
    if (!pkg) {
      return { ok: false, message: `Package not found: ${packageName}` };
    }

    // Demote previously resumed activity
    for (const t of this.recentTasks) {
      if (t.state === 'RESUMED') t.state = 'PAUSED';
    }

    let task = this.recentTasks.find((t) => t.packageName === packageName);
    if (!task) {
      task = {
        taskId: this.nextTaskId++,
        packageName: pkg.packageName,
        activity: pkg.entryActivity,
        label: pkg.label,
        state: 'CREATED',
        lastActiveMs: Date.now(),
        intentAction,
      };
      this.recentTasks.unshift(task);
    } else {
      this.recentTasks = [task, ...this.recentTasks.filter((t) => t.taskId !== task!.taskId)];
      if (intentAction) task.intentAction = intentAction;
    }

    task.state = 'RESUMED';
    task.lastActiveMs = Date.now();
    this.focusedPackage = packageName;
    this.recentsOpen = false;
    this.quickSettingsOpen = false;
    this.kernel.bumpTask(packageName === 'com.snowstrom.launcher' ? 'com.snowstrom.launcher' : 'init', 'RUNNING');
    this.kernel.log('I', 'ActivityManager', `START ${packageName}/${pkg.entryActivity}${intentAction ? ` act=${intentAction}` : ''}`);
    this.compositeFramebuffer();
    return { ok: true, message: `Started ${pkg.label}` };
  }

  public handleTouchGesture(x: number, y: number, state: number): void {
    const g = this.kernel.getDisplayGeometry();
    if (state === TOUCH_STATE.DOWN) {
      this.lastTouchDownY = y;
      return;
    }
    if (state === TOUCH_STATE.UP && this.lastTouchDownY !== null) {
      const startY = this.lastTouchDownY;
      const dy = y - startY;
      this.lastTouchDownY = null;
      if (!this.isBooted()) return;

      // Top edge swipe-down opens Quick Settings
      if (startY <= 22 && dy >= 28 && !this.locked) {
        this.quickSettingsOpen = true;
        this.recentsOpen = false;
        this.compositeFramebuffer();
      } else if (this.quickSettingsOpen && dy <= -24) {
        this.quickSettingsOpen = false;
        this.compositeFramebuffer();
      } else if (this.locked && dy <= -28) {
        this.locked = false;
        this.bootStage = 'READY';
        this.bootMessage = 'Ready';
        this.compositeFramebuffer();
      } else if (startY >= g.height - 20 && dy <= -28 && !this.locked && this.bootStage !== 'OOBE') {
        this.launchActivity('com.snowstrom.launcher');
      }
    }
    void x;
  }

  public dispatch(cmd: OsCommand): OsActionResult {
    switch (cmd.type) {
      case 'BOOT_OS':
        this.boot();
        return { ok: true, message: 'Snowstrom OS booted' };

      case 'UNLOCK':
        if (!this.setupComplete) {
          this.bootStage = 'OOBE';
          this.locked = false;
          return { ok: true, message: 'Proceeding to Setup Wizard' };
        }
        this.locked = false;
        this.bootStage = 'READY';
        this.bootMessage = 'Ready';
        this.audio.playDualTone(523, 0, 45, 0.08);
        this.compositeFramebuffer();
        return { ok: true, message: 'Unlocked' };

      case 'LOCK':
        this.locked = true;
        this.quickSettingsOpen = false;
        this.recentsOpen = false;
        this.bootStage = 'LOCKED';
        this.bootMessage = 'Locked';
        this.compositeFramebuffer();
        return { ok: true, message: 'Locked' };

      case 'LAUNCH_APP':
        this.locked = false;
        if (this.setupComplete) this.bootStage = 'READY';
        return this.binder.transact('launcher', 'activity', 'START_ACTIVITY', cmd.packageName, cmd.packageName)
          .ok
          ? { ok: true, message: `Launched ${cmd.packageName}` }
          : { ok: false, message: `Failed to launch ${cmd.packageName}` };

      case 'NAV_HOME':
        if (this.bootStage === 'OOBE') return { ok: false, message: 'Finish setup first' };
        this.recentsOpen = false;
        this.quickSettingsOpen = false;
        this.rawFramebufferMode = false;
        this.launchActivity('com.snowstrom.launcher');
        return { ok: true, message: 'Home' };

      case 'NAV_BACK':
        if (this.rawFramebufferMode) {
          this.rawFramebufferMode = false;
          return { ok: true, message: 'Closed framebuffer view' };
        }
        if (this.quickSettingsOpen) {
          this.quickSettingsOpen = false;
          this.compositeFramebuffer();
          return { ok: true, message: 'Closed Quick Settings' };
        }
        if (this.recentsOpen) {
          this.recentsOpen = false;
          return { ok: true, message: 'Closed Recents' };
        }
        if (this.focusedPackage !== 'com.snowstrom.launcher' && this.bootStage !== 'OOBE') {
          this.launchActivity('com.snowstrom.launcher');
          return { ok: true, message: 'Back to Home' };
        }
        return { ok: true, message: 'At root' };

      case 'NAV_RECENTS':
        if (this.bootStage === 'OOBE' || this.locked) return { ok: false, message: 'Unavailable' };
        this.recentsOpen = cmd.open !== undefined ? cmd.open : !this.recentsOpen;
        this.quickSettingsOpen = false;
        return { ok: true, message: this.recentsOpen ? 'Recents opened' : 'Recents closed' };

      case 'CLOSE_TASK': {
        this.recentTasks = this.recentTasks.filter((t) => t.taskId !== cmd.taskId);
        if (!this.recentTasks.some((t) => t.packageName === this.focusedPackage)) {
          this.launchActivity('com.snowstrom.launcher');
        }
        return { ok: true, message: 'Task closed' };
      }

      case 'SET_QUICK_SETTINGS':
        this.quickSettingsOpen = cmd.open;
        if (cmd.open) this.recentsOpen = false;
        this.compositeFramebuffer();
        return { ok: true, message: cmd.open ? 'Quick Settings opened' : 'Quick Settings closed' };

      case 'SET_RAW_FB_MODE':
        this.rawFramebufferMode = cmd.enabled;
        this.compositeFramebuffer();
        return { ok: true, message: cmd.enabled ? 'Raw framebuffer view' : 'SystemUI view' };

      case 'COMPLETE_OOBE':
        this.setupComplete = true;
        this.kernel.fs.writeFile(DATA_SETUP_COMPLETE, 'true');
        this.locked = false;
        this.bootStage = 'READY';
        this.bootMessage = 'Ready';
        this.launchActivity('com.snowstrom.launcher');
        this.pushNotification('android', 'Setup complete', 'Snowstrom OS configuration saved to UFS /data.');
        this.kernel.log('I', 'OOBE', 'Setup complete persisted to /data/setup_complete');
        return { ok: true, message: 'Setup complete' };

      case 'WIFI_SET_POWER':
        this.wifi.setPower(cmd.enabled);
        if (cmd.enabled) {
          this.scannedAps = this.wifi.scan();
        } else {
          this.scannedAps = [];
        }
        this.binder.transact('systemui', 'wifi', cmd.enabled ? 'POWER_ON' : 'POWER_OFF', undefined, cmd.enabled ? 'on' : 'off');
        this.compositeFramebuffer();
        return { ok: true, message: cmd.enabled ? 'Wi-Fi enabled' : 'Wi-Fi disabled' };

      case 'WIFI_SCAN':
        this.scannedAps = this.wifi.scan();
        this.binder.transact('settings', 'wifi', 'SCAN', undefined, `${this.scannedAps.length} APs`);
        this.kernel.log('I', 'WifiService', `Scan complete: ${this.scannedAps.length} virtual APs`);
        return { ok: true, message: `Found ${this.scannedAps.length} networks` };

      case 'WIFI_CONNECT': {
        const res = this.wifi.connect(cmd.ssid, cmd.psk);
        this.binder.transact('settings', 'wifi', 'CONNECT', { ssid: cmd.ssid }, res.ok ? 'connected' : res.error ?? 'failed');
        if (res.ok) {
          this.settings.lastWifiSsid = cmd.ssid;
          this.kernel.fs.writeJson(DATA_SETTINGS, this.settings);
          this.pushNotification('com.snowstrom.settings', 'Wi-Fi connected', `Connected to ${cmd.ssid}`);
          this.compositeFramebuffer();
          return { ok: true, message: `Connected to ${cmd.ssid}` };
        }
        return { ok: false, message: res.error ?? 'Connection failed' };
      }

      case 'WIFI_DISCONNECT':
        this.wifi.disconnect();
        this.binder.transact('settings', 'wifi', 'DISCONNECT', undefined, 'disconnected');
        this.compositeFramebuffer();
        return { ok: true, message: 'Wi-Fi disconnected' };

      case 'ESIM_PROVISION': {
        const res = this.radio.provisionEsim(cmd.activationCode);
        this.refreshTelephony();
        this.binder.transact('settings', 'telephony.registry', 'ESIM_PROVISION', undefined, res.ok ? 'READY' : res.error ?? 'err');
        if (res.ok) {
          this.pushNotification(
            'com.snowstrom.settings',
            'Be:Comm eSIM active',
            `Profile provisioned · ${this.telephonyCache.operatorLabel}`,
          );
          this.kernel.log('I', 'RIL', `eSIM provisioned ICCID=${this.kernel.board.esim.getState().iccid}`);
          this.compositeFramebuffer();
          return { ok: true, message: 'Be:Comm eSIM activated' };
        }
        return { ok: false, message: res.error ?? 'Provisioning failed' };
      }

      case 'ESIM_DELETE':
        this.radio.deleteEsim();
        this.refreshTelephony();
        this.binder.transact('settings', 'telephony.registry', 'ESIM_DELETE', undefined, 'NO_PROFILE');
        this.pushNotification('com.snowstrom.settings', 'eSIM removed', 'No active profile. Cellular is now No Service.');
        this.compositeFramebuffer();
        return { ok: true, message: 'eSIM profile deleted' };

      case 'MODEM_SET_CELL_MODE':
        this.radio.setVirtualCellMode(cmd.mode);
        this.refreshTelephony();
        this.compositeFramebuffer();
        return { ok: true, message: `Cell mode: ${cmd.mode}` };

      case 'MODEM_SEND_AT': {
        const output = this.radio.sendAt(cmd.command);
        this.refreshTelephony();
        return { ok: true, message: 'AT executed', output };
      }

      case 'MODEM_RECEIVE_TEST_SMS': {
        if (!this.kernel.board.esim.hasActiveProfile()) {
          return { ok: false, message: 'Cannot receive SMS: No Be:Comm eSIM active' };
        }
        const sender = cmd.sender?.trim() || 'Be:Comm';
        const body =
          cmd.body?.trim() ||
          `Welcome to Be:Comm! Virtual line active (${this.kernel.board.esim.getState().imsi}).`;
        this.kernel.board.baseband.receiveSms(sender, body);
        this.smsMessages.unshift({
          id: this.nextRecordId++,
          direction: 'IN',
          peer: sender,
          body,
          timestampMs: Date.now(),
          read: false,
        });
        if (this.smsMessages.length > 50) this.smsMessages.length = 50;
        this.kernel.fs.writeJson(DATA_SMS, this.smsMessages);
        this.pushNotification('com.snowstrom.messages', `SMS from ${sender}`, body);
        this.audio.playDualTone(880, 1175, 130, 0.16);
        this.refreshTelephony();
        return { ok: true, message: 'SMS received via SPI 37' };
      }

      case 'SMS_SEND': {
        const peer = cmd.peer.trim();
        const body = cmd.body.trim();
        if (!peer || !body) return { ok: false, message: 'Recipient and message required' };
        if (!this.telephonyCache.registered) {
          return {
            ok: false,
            message: `Cannot send SMS: ${this.telephonyCache.operatorLabel}`,
          };
        }
        this.smsMessages.unshift({
          id: this.nextRecordId++,
          direction: 'OUT',
          peer,
          body,
          timestampMs: Date.now(),
          read: true,
        });
        this.kernel.fs.writeJson(DATA_SMS, this.smsMessages);
        this.audio.playDualTone(660, 0, 55, 0.08);
        return { ok: true, message: 'SMS queued (simulated carrier)' };
      }

      case 'SMS_MARK_ALL_READ':
        this.smsMessages = this.smsMessages.map((m) => ({ ...m, read: true }));
        this.kernel.fs.writeJson(DATA_SMS, this.smsMessages);
        return { ok: true, message: 'Marked read' };

      case 'SMS_DELETE':
        this.smsMessages = this.smsMessages.filter((m) => m.id !== cmd.id);
        this.kernel.fs.writeJson(DATA_SMS, this.smsMessages);
        return { ok: true, message: 'Deleted' };

      case 'DIAL_DTMF':
        this.audio.playDtmf(cmd.digit);
        return { ok: true, message: `DTMF ${cmd.digit}` };

      case 'DIAL_START': {
        const num = cmd.number.trim();
        if (!num) return { ok: false, message: 'Enter a number' };
        if (!this.telephonyCache.registered) {
          this.callLog.unshift({
            id: this.nextRecordId++,
            number: num,
            direction: 'BLOCKED',
            durationSec: 0,
            timestampMs: Date.now(),
            note: this.telephonyCache.lastAtError ?? this.telephonyCache.operatorLabel,
          });
          this.kernel.fs.writeJson(DATA_CALL_LOG, this.callLog);
          this.audio.playDualTone(480, 620, 180, 0.14);
          return { ok: false, message: `Not registered (${this.telephonyCache.operatorLabel})` };
        }
        this.activeCall = {
          number: num,
          startedAtMs: Date.now(),
          proximityNear: this.sensors.readSnapshot().proximity === 1,
          carrier: this.telephonyCache.operatorLabel,
        };
        this.audio.playDualTone(440, 480, 220, 0.14);
        this.kernel.log('I', 'Telephony', `Dialing ${num} on ${this.telephonyCache.operatorLabel} (simulated)`);
        return { ok: true, message: `Calling ${num}` };
      }

      case 'DIAL_END': {
        if (!this.activeCall) return { ok: true, message: 'No active call' };
        const durationSec = Math.max(0, Math.round((Date.now() - this.activeCall.startedAtMs) / 1000));
        this.callLog.unshift({
          id: this.nextRecordId++,
          number: this.activeCall.number,
          direction: 'OUTGOING',
          durationSec,
          timestampMs: this.activeCall.startedAtMs,
          note: `${this.activeCall.carrier} (virtual)`,
        });
        if (this.callLog.length > 40) this.callLog.length = 40;
        this.kernel.fs.writeJson(DATA_CALL_LOG, this.callLog);
        this.activeCall = null;
        this.audio.playDualTone(425, 0, 90, 0.12);
        return { ok: true, message: 'Call ended' };
      }

      case 'AUDIO_SET_VOLUME':
        this.audio.setVolume(cmd.volume);
        return { ok: true, message: `Volume ${cmd.volume}%` };

      case 'AUDIO_SET_MUTE':
        this.audio.setMute(cmd.muted);
        return { ok: true, message: cmd.muted ? 'Muted' : 'Unmuted' };

      case 'AUDIO_SET_SAMPLE_RATE':
        this.audio.setSampleRate(cmd.sampleRate);
        return { ok: true, message: `Sample rate ${cmd.sampleRate} Hz` };

      case 'AUDIO_PLAY_TEST_TONE': {
        const ok = this.audio.playDualTone(cmd.freqHz ?? 1000, 0, cmd.durationMs ?? 140, 0.24);
        return { ok, message: ok ? 'Played PCM tone via I2S DMA' : 'Audio DMA idle' };
      }

      case 'SETTINGS_UPDATE': {
        const prevAir = this.settings.airplaneMode;
        this.settings = { ...this.settings, ...cmd.patch };
        if (cmd.patch.brightness !== undefined) {
          this.settings.brightness = Math.max(15, Math.min(100, Math.round(cmd.patch.brightness)));
        }
        this.kernel.fs.writeJson(DATA_SETTINGS, this.settings);
        if (cmd.patch.airplaneMode !== undefined && cmd.patch.airplaneMode !== prevAir) {
          if (this.settings.airplaneMode) {
            this.wifi.setPower(false);
            this.radio.setRadioEnabled(false);
          } else {
            this.wifi.setPower(true);
            this.radio.setRadioEnabled(true);
            this.scannedAps = this.wifi.scan();
          }
          this.refreshTelephony();
          this.compositeFramebuffer();
        }
        return { ok: true, message: 'Settings saved to /data' };
      }

      case 'SENSOR_SET_TEST':
        this.sensors.injectTestSample(cmd.sample);
        if (this.activeCall && cmd.sample.proximity !== undefined) {
          this.activeCall.proximityNear = cmd.sample.proximity === 1;
        }
        return { ok: true, message: 'Sensor test sample applied (TEST_INJECTED)' };

      case 'SENSOR_RESET_DEFAULTS':
        this.sensors.resetDefaults();
        if (this.activeCall) this.activeCall.proximityNear = false;
        return { ok: true, message: 'Sensor Hub reset to desktop baseline' };

      case 'NOTIF_CLEAR_ALL':
        this.notifications = [];
        this.kernel.fs.writeJson(DATA_NOTIFS, this.notifications);
        return { ok: true, message: 'Notifications cleared' };

      case 'SHELL_EXEC':
        return this.execShellCommand(cmd.command);

      case 'FACTORY_RESET':
        this.kernel.fs.factoryResetData();
        this.radio.deleteEsim();
        this.wifi.disconnect();
        this.setupComplete = false;
        this.settings = { ...DEFAULT_SETTINGS };
        this.callLog = [];
        this.smsMessages = [];
        this.notifications = [];
        this.shellHistory = [];
        this.activeCall = null;
        this.refreshTelephony();
        this.locked = false;
        this.quickSettingsOpen = false;
        this.recentsOpen = false;
        this.bootStage = 'OOBE';
        this.bootMessage = 'Setup Wizard';
        this.launchActivity('com.snowstrom.oobe');
        this.kernel.log('W', 'SystemServer', 'Factory reset wiped /data and eSIM NVRAM');
        return { ok: true, message: 'Factory reset complete' };
    }
  }

  public execShellCommand(raw: string): OsActionResult {
    const line = raw.trim();
    if (!line) return { ok: true, message: '', output: '' };

    this.shellHistory.push(line);
    if (this.shellHistory.length > 30) this.shellHistory.shift();
    if (this.kernel.fs.isMounted()) {
      this.kernel.fs.writeJson(DATA_SHELL_HIST, this.shellHistory);
    }

    const parts = line.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = line.slice(parts[0].length).trim();

    switch (cmd) {
      case 'help':
        return {
          ok: true,
          message: 'ok',
          output: [
            'Commands: uname -a, getprop, ps, ls [dir], cat <path>, df,',
            'service list, dumpsys <wifi|telephony.registry|audio|sensorservice|activity|surfaceflinger>,',
            'at <AT_CMD>, wifi scan|status, logcat, beep, sms-test, reboot, factory-reset, clear',
          ].join('\n'),
        };
      case 'uname':
        return {
          ok: true,
          message: 'ok',
          output: 'Snowstrom 1.0.0 snowboard-m1 arm64 SMP 4-core (SnowBoard-M1 Virtual SoC)',
        };
      case 'getprop':
        return {
          ok: true,
          message: 'ok',
          output:
            (this.kernel.fs.readFile('/system/build.prop') ?? '') +
            '\n' +
            (this.kernel.fs.readFile('/vendor/build.prop') ?? ''),
        };
      case 'ps':
        return {
          ok: true,
          message: 'ok',
          output: [
            'PID   EL   STATE     TICKS  NAME',
            ...this.kernel
              .getTasks()
              .map((t) => `${String(t.pid).padEnd(5)} ${t.el.padEnd(4)} ${t.state.padEnd(9)} ${String(t.cpuTicks).padEnd(6)} ${t.name}`),
          ].join('\n'),
        };
      case 'ls': {
        const target = arg || '/';
        const items = this.kernel.fs.listDir(target);
        return { ok: true, message: 'ok', output: items.length > 0 ? items.join('  ') : '(empty)' };
      }
      case 'cat': {
        if (!arg) return { ok: false, message: 'usage', output: 'usage: cat <path>' };
        const data = this.kernel.fs.readFile(arg);
        return data !== null
          ? { ok: true, message: 'ok', output: data }
          : { ok: false, message: 'enoent', output: `cat: ${arg}: No such file` };
      }
      case 'df':
        return {
          ok: true,
          message: 'ok',
          output: [
            'MOUNT    LBAs       USED     SIZE     MODE',
            ...this.kernel.fs
              .getPartitions()
              .map(
                (p) =>
                  `${p.mount.padEnd(8)} ${String(p.startLba).padStart(4)}-${String(p.startLba + p.sectorCount - 1).padEnd(4)} ${String(p.usedBytes).padEnd(8)} ${String(p.sizeBytes).padEnd(8)} ${p.readOnly ? 'RO' : 'RW'}`,
              ),
          ].join('\n'),
        };
      case 'service':
        return {
          ok: true,
          message: 'ok',
          output: `Found ${this.binder.listServices().length} services:\n` + this.binder.listServices().join('\n'),
        };
      case 'dumpsys': {
        if (arg === 'wifi') {
          const w = this.kernel.board.wifi.getState();
          return {
            ok: true,
            message: 'ok',
            output: `state=${w.state} hostOnline=${w.hostOnline} linkUp=${w.linkUp} ssid=${w.activeSsid ?? 'none'} ip=${w.ipAddr ?? '0.0.0.0'} aps=${this.scannedAps.length}`,
          };
        }
        if (arg === 'telephony.registry' || arg === 'telephony') {
          this.refreshTelephony();
          const e = this.kernel.board.esim.getState();
          const b = this.kernel.board.baseband.getState();
          return {
            ok: true,
            message: 'ok',
            output: `esim=${e.profileState} iccid=${e.iccid ?? 'none'} imsi=${e.imsi ?? 'none'}\nreg=${this.telephonyCache.operatorLabel} stat=${b.regStat} rssi=${b.rssi} cell=${b.virtualCellMode}`,
          };
        }
        if (arg === 'audio') {
          const a = this.kernel.board.audio.getState();
          return {
            ok: true,
            message: 'ok',
            output: `hostState=${a.hostState} rate=${a.sampleRate}Hz ${a.bitDepth}bit vol=${a.volume}% muted=${a.muted} frames=${a.framesPlayed} underruns=${a.underrunCount}`,
          };
        }
        if (arg === 'sensorservice') {
          const s = this.kernel.board.sensor.getState();
          return {
            ok: true,
            message: 'ok',
            output: `source=${s.source} accel=(${s.accel.x.toFixed(2)}, ${s.accel.y.toFixed(2)}, ${s.accel.z.toFixed(2)}) m/s2 lux=${s.alsLux} prox=${s.proximity}`,
          };
        }
        if (arg === 'surfaceflinger') {
          const g = this.kernel.getDisplayGeometry();
          return {
            ok: true,
            message: 'ok',
            output: `panel=${g.width}x${g.height} stride=${g.stride} frames=${this.surfaceFrames} layers=${this.getSurfaceLayers().length}`,
          };
        }
        if (arg === 'activity') {
          return {
            ok: true,
            message: 'ok',
            output: this.recentTasks.map((t) => `#${t.taskId} ${t.packageName} [${t.state}]`).join('\n') || '(no tasks)',
          };
        }
        return { ok: true, message: 'ok', output: `Usage: dumpsys <wifi|telephony.registry|audio|sensorservice|surfaceflinger|activity>` };
      }
      case 'at': {
        if (!arg) return { ok: false, message: 'usage', output: 'usage: at <AT_COMMAND>' };
        const resp = this.radio.sendAt(arg);
        this.refreshTelephony();
        return { ok: true, message: 'ok', output: resp || '(no response)' };
      }
      case 'wifi': {
        if (arg === 'scan') {
          this.scannedAps = this.wifi.scan();
          return {
            ok: true,
            message: 'ok',
            output: this.scannedAps.map((ap) => `${ap.ssid} [${ap.security}] ch${ap.channel} ${ap.rssiDbm}dBm`).join('\n'),
          };
        }
        const w = this.kernel.board.wifi.getState();
        return { ok: true, message: 'ok', output: `${w.state} linkUp=${w.linkUp} hostOnline=${w.hostOnline} ip=${w.ipAddr ?? 'none'}` };
      }
      case 'logcat':
        return {
          ok: true,
          message: 'ok',
          output: this.kernel
            .getLogcat(24)
            .map((e) => `${e.level}/${e.tag}: ${e.message}`)
            .join('\n'),
        };
      case 'beep': {
        const ok = this.audio.playDualTone(880, 0, 120, 0.2);
        return { ok, message: ok ? 'beep' : 'idle', output: ok ? 'Played 880 Hz PCM tone via 0x1000_9000 DMA' : 'Audio unavailable' };
      }
      case 'sms-test': {
        const r = this.dispatch({ type: 'MODEM_RECEIVE_TEST_SMS' });
        return { ok: r.ok, message: r.message, output: r.message };
      }
      case 'reboot':
        this.boot();
        return { ok: true, message: 'rebooted', output: 'SystemServer restarted.' };
      case 'factory-reset':
        this.dispatch({ type: 'FACTORY_RESET' });
        return { ok: true, message: 'wiped', output: '/data wiped. Returning to Setup Wizard.' };
      case 'clear':
        return { ok: true, message: 'CLEAR', output: '' };
      default:
        return { ok: false, message: 'unknown', output: `sh: ${cmd}: command not found (try 'help')` };
    }
  }

  public getSnapshot(): OsSnapshot {
    this.kernel.syncIrqTelemetry();
    const g = this.kernel.getDisplayGeometry();
    const dtb = this.kernel.board.getDtbSummary();
    const effectiveSettings: OsSettingsData = {
      ...this.settings,
      brightness: this.getEffectiveBrightness(),
    };
    const bb = this.kernel.board.baseband.getState();

    return {
      bootStage: this.bootStage,
      bootProgress: this.bootProgress,
      bootMessage: this.bootMessage,
      setupComplete: this.setupComplete,
      locked: this.locked,
      quickSettingsOpen: this.quickSettingsOpen,
      recentsOpen: this.recentsOpen,
      rawFramebufferMode: this.rawFramebufferMode,
      focusedPackage: this.focusedPackage,
      recentTasks: this.recentTasks.map((t) => ({ ...t })),
      packages: this.packages.map((p) => ({ ...p })),
      displayWidth: g.width,
      displayHeight: g.height,
      displayStride: g.stride,
      surfaceFrames: this.surfaceFrames,
      surfaceLayers: this.getSurfaceLayers(),
      rtc: this.kernel.readRtc(),
      battery: this.kernel.board.battery.getTelemetry(),
      storage: this.kernel.board.storage.getState(),
      partitions: this.kernel.fs.isMounted() ? this.kernel.fs.getPartitions() : [],
      wifi: this.kernel.board.wifi.getState(),
      scannedAps: this.scannedAps.map((a) => ({ ...a })),
      audio: this.kernel.board.audio.getState(),
      sensor: this.kernel.board.sensor.getState(),
      esim: this.kernel.board.esim.getState(),
      baseband: bb,
      telephony: {
        ...this.telephonyCache,
        cellMode: bb.virtualCellMode,
      },
      activeCall: this.activeCall ? { ...this.activeCall } : null,
      callLog: this.callLog.slice(0, 20),
      smsMessages: this.smsMessages.slice(0, 30),
      modemSmsRaw: [],
      notifications: this.notifications.slice(0, 20),
      settings: effectiveSettings,
      tasks: this.kernel.getTasks(),
      binderTxCount: this.binder.getTotalCount(),
      recentBinderTx: this.binder.getRecentTransactions(15),
      logcat: this.kernel.getLogcat(40),
      shellHistory: this.shellHistory.slice(-20),
      dtbSummary: {
        valid: dtb.valid,
        cpuCount: dtb.cpuNodes.length,
        disabledNodes: dtb.disabledNodes,
        totalSize: dtb.totalSize,
      },
      irqCounts: this.kernel.getIrqCounts(),
    };
  }
}
