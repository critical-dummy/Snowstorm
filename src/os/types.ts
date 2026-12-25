/**
 * Snowstrom OS Shared Types (AOSP-inspired 4-Tier Architecture)
 * Tiers:
 *   1. Kernel (EL1) — UFS /system, /vendor, /data FS, DTB, GICv3, scheduler
 *   2. HAL (/vendor) — gralloc, hwcomposer, sensors-hal, audio-hal, wifi-hal, radio-hal
 *   3. System Server (EL0) — Binder IPC, SurfaceFlinger, Input, Telephony, Wifi, PM/AM
 *   4. SystemUI & Launcher — StatusBar, QuickSettings, OOBE, Lock, Home, Core Apps
 */

import type { AudioState } from '../soc/audio';
import type { BasebandState, SmsMessage, VirtualCellMode } from '../soc/baseband';
import type { BatteryTelemetry } from '../soc/battery';
import type { EsimState } from '../soc/esim';
import type { SensorHubState } from '../soc/sensor';
import type { StorageState } from '../soc/storage';
import type { WifiState } from '../soc/wifi';

export type OsBootStage = 'OFF' | 'POST' | 'KERNEL_INIT' | 'SYSTEM_SERVER' | 'OOBE' | 'LOCKED' | 'READY';

export type OsPackageId =
  | 'com.snowstrom.oobe'
  | 'com.snowstrom.launcher'
  | 'com.snowstrom.dialer'
  | 'com.snowstrom.messages'
  | 'com.snowstrom.settings'
  | 'com.snowstrom.terminal';

export interface OsPackageInfo {
  packageName: OsPackageId;
  label: string;
  version: string;
  partition: '/system';
  category: 'core' | 'system' | 'tool';
  exported: boolean;
  entryActivity: string;
}

export type ActivityLifecycleState = 'CREATED' | 'RESUMED' | 'PAUSED' | 'STOPPED';

export interface ActivityTask {
  taskId: number;
  packageName: OsPackageId;
  activity: string;
  label: string;
  state: ActivityLifecycleState;
  lastActiveMs: number;
  intentAction?: string;
}

export interface KernelTask {
  pid: number;
  name: string;
  el: 'EL1' | 'EL0';
  uid: number;
  state: 'RUNNING' | 'READY' | 'SLEEPING';
  priority: number;
  cpuTicks: number;
}

export interface BinderTransaction {
  txId: number;
  timestampMs: number;
  caller: string;
  service: string;
  code: string;
  ok: boolean;
  summary: string;
}

export interface LogcatEntry {
  seq: number;
  timestampMs: number;
  level: 'I' | 'W' | 'E' | 'D';
  tag: string;
  message: string;
}

export interface OsNotification {
  id: number;
  pkg: OsPackageId | 'android';
  title: string;
  body: string;
  timestampMs: number;
  unread: boolean;
}

export interface CallLogEntry {
  id: number;
  number: string;
  direction: 'OUTGOING' | 'BLOCKED';
  durationSec: number;
  timestampMs: number;
  note: string;
}

export interface StoredSmsEntry {
  id: number;
  direction: 'IN' | 'OUT';
  peer: string;
  body: string;
  timestampMs: number;
  read: boolean;
}

export interface OsSettingsData {
  brightness: number; // 15..100
  autoBrightness: boolean;
  airplaneMode: boolean;
  flashlight: boolean;
  lastWifiSsid: string | null;
}

export interface FsPartitionInfo {
  mount: '/system' | '/vendor' | '/data';
  startLba: number;
  sectorCount: number;
  sizeBytes: number;
  usedBytes: number;
  fileCount: number;
  readOnly: boolean;
}

export interface WifiApDescriptor {
  ssid: string;
  bssid: string;
  channel: number;
  security: 'OPEN' | 'WPA2' | 'WPA3';
  rssiDbm: number;
}

export interface OsActiveCall {
  number: string;
  startedAtMs: number;
  proximityNear: boolean;
  carrier: string;
}

export interface SurfaceLayerInfo {
  name: string;
  zOrder: number;
  visible: boolean;
  width: number;
  height: number;
}

export interface OsSnapshot {
  bootStage: OsBootStage;
  bootProgress: number; // 0..100
  bootMessage: string;
  setupComplete: boolean;
  locked: boolean;
  quickSettingsOpen: boolean;
  recentsOpen: boolean;
  rawFramebufferMode: boolean;
  focusedPackage: OsPackageId;
  recentTasks: ActivityTask[];
  packages: OsPackageInfo[];
  displayWidth: number;
  displayHeight: number;
  displayStride: number;
  surfaceFrames: number;
  surfaceLayers: SurfaceLayerInfo[];
  rtc: {
    epochSec: number;
    isoDate: string;
    timeHHMM: string;
    timeHHMMSS: string;
  };
  battery: BatteryTelemetry;
  storage: StorageState;
  partitions: FsPartitionInfo[];
  wifi: WifiState;
  scannedAps: WifiApDescriptor[];
  audio: AudioState;
  sensor: SensorHubState;
  esim: EsimState;
  baseband: BasebandState;
  telephony: {
    simReady: boolean;
    registered: boolean;
    operatorLabel: string;
    signalBars: number; // 0..4
    rssiDbm: number | null;
    cellMode: VirtualCellMode;
    lastAtError: string | null;
  };
  activeCall: OsActiveCall | null;
  callLog: CallLogEntry[];
  smsMessages: StoredSmsEntry[];
  modemSmsRaw: SmsMessage[];
  notifications: OsNotification[];
  settings: OsSettingsData;
  tasks: KernelTask[];
  binderTxCount: number;
  recentBinderTx: BinderTransaction[];
  logcat: LogcatEntry[];
  shellHistory: string[];
  dtbSummary: {
    valid: boolean;
    cpuCount: number;
    disabledNodes: string[];
    totalSize: number;
  };
  irqCounts: Record<string, number>;
}

export interface OsActionResult {
  ok: boolean;
  message: string;
  output?: string;
}

export type OsCommand =
  | { type: 'BOOT_OS' }
  | { type: 'UNLOCK' }
  | { type: 'LOCK' }
  | { type: 'LAUNCH_APP'; packageName: OsPackageId; intentAction?: string }
  | { type: 'NAV_BACK' }
  | { type: 'NAV_HOME' }
  | { type: 'NAV_RECENTS'; open?: boolean }
  | { type: 'CLOSE_TASK'; taskId: number }
  | { type: 'SET_QUICK_SETTINGS'; open: boolean }
  | { type: 'SET_RAW_FB_MODE'; enabled: boolean }
  | { type: 'COMPLETE_OOBE' }
  | { type: 'WIFI_SET_POWER'; enabled: boolean }
  | { type: 'WIFI_SCAN' }
  | { type: 'WIFI_CONNECT'; ssid: string; psk: string }
  | { type: 'WIFI_DISCONNECT' }
  | { type: 'ESIM_PROVISION'; activationCode: string }
  | { type: 'ESIM_DELETE' }
  | { type: 'MODEM_SET_CELL_MODE'; mode: VirtualCellMode }
  | { type: 'MODEM_SEND_AT'; command: string }
  | { type: 'MODEM_RECEIVE_TEST_SMS'; sender?: string; body?: string }
  | { type: 'SMS_SEND'; peer: string; body: string }
  | { type: 'SMS_MARK_ALL_READ' }
  | { type: 'SMS_DELETE'; id: number }
  | { type: 'DIAL_START'; number: string }
  | { type: 'DIAL_DTMF'; digit: string }
  | { type: 'DIAL_END' }
  | { type: 'AUDIO_SET_VOLUME'; volume: number }
  | { type: 'AUDIO_SET_MUTE'; muted: boolean }
  | { type: 'AUDIO_SET_SAMPLE_RATE'; sampleRate: 44100 | 48000 }
  | { type: 'AUDIO_PLAY_TEST_TONE'; freqHz?: number; durationMs?: number }
  | { type: 'SETTINGS_UPDATE'; patch: Partial<OsSettingsData> }
  | { type: 'SENSOR_SET_TEST'; sample: { accelX?: number; accelY?: number; accelZ?: number; lux?: number; proximity?: 0 | 1 } }
  | { type: 'SENSOR_RESET_DEFAULTS' }
  | { type: 'NOTIF_CLEAR_ALL' }
  | { type: 'SHELL_EXEC'; command: string }
  | { type: 'FACTORY_RESET' };
