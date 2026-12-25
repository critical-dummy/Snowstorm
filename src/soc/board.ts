/**
 * SnowBoard-M1 Complete Virtual SoC Assembly
 * Pure TypeScript — runs identically inside Web Worker or Node unit tests.
 */

import { AudioDevice, AudioPcmChunk, AudioState } from './audio';
import { BasebandModemDevice, BasebandState } from './baseband';
import { BatteryDevice, BatteryTelemetry } from './battery';
import { SystemBus } from './bus';
import { CpuCore, CpuSnapshot, ExclusiveMonitor } from './cpu';
import { DisplayController, DisplayState } from './display';
import { EsimNvramProfile, EsimSecureElement, EsimState } from './esim';
import { FdtSummary, buildSnowBoardDtb, parseFdtSummary, parseLinuxArm64ImageHeader } from './fdt';
import { FirmwareImage, buildSnowstromBootFirmware } from './firmware';
import { GicDevice, GicState } from './gic';
import { GicV3Device, GicV3Snapshot } from './gicv3';
import { Gpu2dDevice } from './gpu2d';
import { disassemble } from './isa';
import {
  AUDIO_BASE,
  BASEBAND_BASE,
  BATTERY_BASE,
  BusTraceEntry,
  DISPLAY_BASE,
  DISPLAY_FB_ADDR,
  DTB_LOAD_ADDR,
  DeviceSnapshot,
  ESIM_BASE,
  GICD_BASE,
  GICV3_REG,
  GIC_BASE,
  GPU2D_BASE,
  IRQ_ID,
  KERNEL_LOAD_ADDR,
  PMIC_BASE,
  PSCI_AFFINITY,
  PSCI_FN,
  PSCI_RET,
  PSCI_VERSION_1_1,
  RAM_SIZE,
  RTC_BASE,
  SENSOR_BASE,
  SMP_CORE_COUNT,
  SPI_INTID,
  STORAGE_BASE,
  TIMER_BASE,
  TOUCH_BASE,
  UART0_BASE,
  VIRTIO_BLK_BASE,
  VIRTIO_CONSOLE_BASE,
  WDT_BASE,
  WIFI_BASE,
} from './memoryMap';
import { PmicDevice } from './pmic';
import { RtcDevice } from './rtc';
import { HostSensorSample, SensorHubDevice, SensorHubState } from './sensor';
import { StorageState, UfsStorageDevice } from './storage';
import { SystemTimerDevice, TimerState } from './timer';
import { TouchController, TouchControllerState, TouchEventState } from './touch';
import { Uart0Device } from './uart';
import { VirtioBlkDevice, VirtioConsoleDevice } from './virtio';
import { WatchdogDevice, WatchdogState } from './watchdog';
import { WifiDevice, WifiState } from './wifi';

export interface DisasmLine {
  addr: number;
  word: number;
  text: string;
  symbol?: string;
}

export interface BoardSnapshot {
  powered: boolean;
  running: boolean;
  sharedMemoryMode: 'SharedArrayBuffer' | 'ArrayBuffer';
  ramSizeBytes: number;
  coreCount: number;
  onlineCoreCount: number;
  dtbAddr: number;
  dtbSize: number;
  cpu: CpuSnapshot;
  cores: Array<{ coreId: number; powered: boolean; pc: number; halted: boolean; waitingEvent: boolean }>;
  devices: DeviceSnapshot[];
  gic: GicState;
  gicv3: GicV3Snapshot;
  timer: TimerState;
  display: DisplayState;
  touch: TouchControllerState;
  watchdog: WatchdogState;
  battery: BatteryTelemetry;
  storage: StorageState;
  baseband: BasebandState;
  esim: EsimState;
  wifi: WifiState;
  audio: AudioState;
  sensor: SensorHubState;
  virtioBlkRequests: number;
  virtioConsoleTxBytes: number;
  uartStats: { txBytes: number; rxBytes: number; rxPending: number; enabled: boolean };
  storageHydration?: {
    status: 'idle' | 'hydrating' | 'persistent' | 'volatile' | 'degraded';
    ufsPersistent: boolean;
    esimPersistent: boolean;
    diagnostic: string | null;
  };
  totalFaults: number;
  trace: BusTraceEntry[];
  disasmWindow: DisasmLine[];
  bootSymbols: Array<{ addr: number; name: string }>;
}

export interface ProbeResult {
  kind: 'READ' | 'WRITE';
  address: number;
  value: number;
  faulted: boolean;
  faultMessage: string | null;
  esrEl1: number;
  farEl1: number;
}

export class SnowBoardM1 {
  public readonly bus: SystemBus;
  public readonly exclusiveMonitor: ExclusiveMonitor;
  public readonly cores: CpuCore[];
  public readonly cpu: CpuCore;
  public readonly pmic: PmicDevice;
  public readonly gic: GicDevice;
  public readonly gicv3: GicV3Device;
  public readonly timer: SystemTimerDevice;
  public readonly uart0: Uart0Device;
  public readonly display: DisplayController;
  public readonly touch: TouchController;
  public readonly rtc: RtcDevice;
  public readonly wdt: WatchdogDevice;
  public readonly gpu2d: Gpu2dDevice;
  public readonly battery: BatteryDevice;
  public readonly storage: UfsStorageDevice;
  public readonly virtioBlk: VirtioBlkDevice;
  public readonly virtioConsole: VirtioConsoleDevice;
  public readonly esim: EsimSecureElement;
  public readonly baseband: BasebandModemDevice;
  public readonly wifi: WifiDevice;
  public readonly audio: AudioDevice;
  public readonly sensor: SensorHubDevice;
  public readonly firmware: FirmwareImage;
  public readonly dtb: Uint8Array;

  private powered = false;
  private running = false;
  private uartLogBuffer = '';
  private onUartChunk?: (chunk: string) => void;
  private onDisplayFlush?: (state: DisplayState, pixels: Uint8ClampedArray) => void;
  private onAudioPcm?: (chunk: AudioPcmChunk) => void;
  private symbolByAddr = new Map<number, string>();

  constructor(options?: {
    buffer?: ArrayBuffer | SharedArrayBuffer;
    onUartChunk?: (chunk: string) => void;
    onDisplayFlush?: (state: DisplayState, pixels: Uint8ClampedArray) => void;
    onAudioPcm?: (chunk: AudioPcmChunk) => void;
    persistentStorage?: boolean;
    onStorageSectorWrite?: (lba: number, data: Uint8Array) => void | Promise<void>;
    onStorageFlush?: () => void | Promise<void>;
    persistentEsim?: boolean;
    onEsimSave?: (profile: EsimNvramProfile) => void | Promise<void>;
    onEsimClear?: () => void | Promise<void>;
    initialVirtualCellMode?: 'NO_SERVICE' | 'SEARCHING' | 'HOME' | 'ROAMING' | 'DENIED';
    initialWifiHostOnline?: boolean;
    initialAudioHostState?: number;
  }) {
    this.onUartChunk = options?.onUartChunk;
    this.onDisplayFlush = options?.onDisplayFlush;
    this.onAudioPcm = options?.onAudioPcm;

    this.gic = new GicDevice((hasPending) => {
      if (hasPending && this.powered && this.cpu.waitingInterrupt) {
        this.cpu.wakeInterrupt();
      }
    });

    this.gicv3 = new GicV3Device(SMP_CORE_COUNT, (coreId, hasPending) => {
      const target = this.cores?.[coreId];
      if (hasPending && this.powered && target && target.waitingInterrupt) {
        target.wakeInterrupt();
      }
    });

    this.timer = new SystemTimerDevice(this.gic, (asserted) => {
      if (asserted) this.gicv3.raiseSpi(SPI_INTID.TIMER);
      else this.gicv3.clearSpi(SPI_INTID.TIMER);
    });

    this.uart0 = new Uart0Device(
      (ch) => {
        this.uartLogBuffer += ch;
        this.onUartChunk?.(ch);
      },
      undefined,
      (asserted) => {
        if (asserted) {
          this.gic.raiseIrq(IRQ_ID.UART0);
          this.gicv3.raiseSpi(SPI_INTID.UART0);
        } else {
          this.gic.clearIrq(IRQ_ID.UART0);
          this.gicv3.clearSpi(SPI_INTID.UART0);
        }
      },
    );

    this.pmic = new PmicDevice(() => {
      this.hardReset(this.powered);
    });

    this.display = new DisplayController(
      (state) => {
        if (this.onDisplayFlush) {
          const pixels = this.extractFramebufferPixels(state);
          this.onDisplayFlush(state, pixels);
        }
      },
      this.gic,
      (asserted) => {
        if (asserted) this.gicv3.raiseSpi(SPI_INTID.VSYNC);
        else this.gicv3.clearSpi(SPI_INTID.VSYNC);
      },
    );

    this.touch = new TouchController(this.gic, (asserted) => {
      if (asserted) this.gicv3.raiseSpi(SPI_INTID.TOUCH);
      else this.gicv3.clearSpi(SPI_INTID.TOUCH);
    });
    this.rtc = new RtcDevice();
    this.wdt = new WatchdogDevice(() => {
      this.hardReset(this.powered);
    });
    this.gpu2d = new Gpu2dDevice();
    this.battery = new BatteryDevice();

    this.storage = new UfsStorageDevice(this.gic, {
      persistentBacking: options?.persistentStorage,
      onSectorWrite: options?.onStorageSectorWrite,
      onFlush: options?.onStorageFlush,
      onIrqChange: (asserted) => {
        if (asserted) this.gicv3.raiseSpi(SPI_INTID.STORAGE);
        else this.gicv3.clearSpi(SPI_INTID.STORAGE);
      },
    });

    this.virtioBlk = new VirtioBlkDevice(this.storage, (asserted) => {
      if (asserted) this.gicv3.raiseSpi(SPI_INTID.VIRTIO_BLK);
      else this.gicv3.clearSpi(SPI_INTID.VIRTIO_BLK);
    });

    this.virtioConsole = new VirtioConsoleDevice(this.uart0, (asserted) => {
      if (asserted) this.gicv3.raiseSpi(SPI_INTID.VIRTIO_CONSOLE);
      else this.gicv3.clearSpi(SPI_INTID.VIRTIO_CONSOLE);
    });

    this.esim = new EsimSecureElement({
      persistentBacking: options?.persistentEsim,
      onSaveProfile: options?.onEsimSave,
      onClearProfile: options?.onEsimClear,
    });

    this.baseband = new BasebandModemDevice(
      this.esim,
      (asserted) => {
        if (asserted) {
          this.gic.raiseIrq(IRQ_ID.BASEBAND);
          this.gicv3.raiseSpi(SPI_INTID.BASEBAND);
        } else {
          this.gic.clearIrq(IRQ_ID.BASEBAND);
          this.gicv3.clearSpi(SPI_INTID.BASEBAND);
        }
      },
      { initialVirtualCellMode: options?.initialVirtualCellMode },
    );

    this.esim.setOnProfileChange(() => {
      this.baseband.onEsimStateChanged();
    });

    this.wifi = new WifiDevice({
      initialHostOnline: options?.initialWifiHostOnline,
      onIrqChange: (asserted) => {
        if (asserted) {
          this.gic.raiseIrq(IRQ_ID.WIFI);
          this.gicv3.raiseSpi(SPI_INTID.WIFI);
        } else {
          this.gic.clearIrq(IRQ_ID.WIFI);
          this.gicv3.clearSpi(SPI_INTID.WIFI);
        }
      },
    });

    this.audio = new AudioDevice({
      initialHostState: options?.initialAudioHostState,
      onIrqChange: (asserted) => {
        if (asserted) {
          this.gic.raiseIrq(IRQ_ID.AUDIO);
          this.gicv3.raiseSpi(SPI_INTID.AUDIO);
        } else {
          this.gic.clearIrq(IRQ_ID.AUDIO);
          this.gicv3.clearSpi(SPI_INTID.AUDIO);
        }
      },
    });

    this.sensor = new SensorHubDevice({
      onIrqChange: (asserted) => {
        if (asserted) {
          this.gic.raiseIrq(IRQ_ID.SENSOR);
          this.gicv3.raiseSpi(SPI_INTID.SENSOR);
        } else {
          this.gic.clearIrq(IRQ_ID.SENSOR);
          this.gicv3.clearSpi(SPI_INTID.SENSOR);
        }
      },
    });

    this.bus = new SystemBus({
      buffer: options?.buffer,
      pmic: this.pmic,
      gic: this.gic,
      gicv3: this.gicv3,
      timer: this.timer,
      uart0: this.uart0,
      display: this.display,
      touch: this.touch,
      rtc: this.rtc,
      wdt: this.wdt,
      gpu2d: this.gpu2d,
      battery: this.battery,
      storage: this.storage,
      virtioBlk: this.virtioBlk,
      virtioConsole: this.virtioConsole,
      baseband: this.baseband,
      esim: this.esim,
      wifi: this.wifi,
      audio: this.audio,
      sensor: this.sensor,
    });

    this.exclusiveMonitor = new ExclusiveMonitor();
    this.cores = [];
    for (let id = 0; id < SMP_CORE_COUNT; id += 1) {
      this.cores.push(
        new CpuCore(this.bus, {
          coreId: id,
          isPrimary: id === 0,
          monitor: this.exclusiveMonitor,
          onPsciCall: (caller, fnId, a1, a2, a3) => this.handlePsciCall(caller, fnId, a1, a2, a3),
          onSendEvent: () => this.broadcastEvent(),
        }),
      );
    }
    this.cpu = this.cores[0];

    this.dtb = buildSnowBoardDtb(SMP_CORE_COUNT);
    this.firmware = buildSnowstromBootFirmware();
    for (const sym of this.firmware.symbols) {
      this.symbolByAddr.set(sym.addr, sym.name);
    }

    this.loadBootFirmware();
  }

  private broadcastEvent(): void {
    for (const c of this.cores) {
      if (c.powered && !c.halted) {
        c.wakeEvent();
      }
    }
  }

  private handlePsciCall(
    caller: CpuCore,
    fnId: number,
    arg1: bigint,
    arg2: bigint,
    arg3: bigint,
  ): bigint | null {
    switch (fnId >>> 0) {
      case PSCI_FN.VERSION:
        return BigInt(PSCI_VERSION_1_1);
      case PSCI_FN.PSCI_FEATURES: {
        const query = Number(arg1 & 0xffff_ffffn) >>> 0;
        const supported =
          query === PSCI_FN.VERSION ||
          query === PSCI_FN.CPU_OFF ||
          query === PSCI_FN.CPU_ON_32 ||
          query === PSCI_FN.CPU_ON_64 ||
          query === PSCI_FN.AFFINITY_INFO_32 ||
          query === PSCI_FN.AFFINITY_INFO_64 ||
          query === PSCI_FN.SYSTEM_OFF ||
          query === PSCI_FN.SYSTEM_RESET ||
          query === PSCI_FN.PSCI_FEATURES;
        return BigInt(supported ? PSCI_RET.SUCCESS : PSCI_RET.NOT_SUPPORTED);
      }
      case PSCI_FN.CPU_ON_32:
      case PSCI_FN.CPU_ON_64: {
        const targetId = Number(arg1 & 0xffn);
        const entryPc = Number(arg2 & 0xffff_ffffn) >>> 0;
        const target = this.cores[targetId];
        if (!target) return BigInt(PSCI_RET.INVALID_PARAMETERS);
        if (target.powered && !target.halted) return BigInt(PSCI_RET.ALREADY_ON);
        if (entryPc >= RAM_SIZE || (entryPc & 3) !== 0) {
          return BigInt(PSCI_RET.INVALID_ADDRESS);
        }
        target.reset(entryPc, true);
        target.x[0] = arg3; // Context ID passed in X0 per PSCI spec
        return BigInt(PSCI_RET.SUCCESS);
      }
      case PSCI_FN.CPU_OFF: {
        caller.powered = false;
        caller.halted = true;
        caller.haltReason = 'Powered off (PSCI CPU_OFF)';
        return BigInt(PSCI_RET.SUCCESS);
      }
      case PSCI_FN.AFFINITY_INFO_32:
      case PSCI_FN.AFFINITY_INFO_64: {
        const targetId = Number(arg1 & 0xffn);
        const target = this.cores[targetId];
        if (!target) return BigInt(PSCI_RET.INVALID_PARAMETERS);
        return BigInt(target.powered && !target.halted ? PSCI_AFFINITY.ON : PSCI_AFFINITY.OFF);
      }
      case PSCI_FN.SYSTEM_OFF: {
        this.powerOff();
        return BigInt(PSCI_RET.SUCCESS);
      }
      case PSCI_FN.SYSTEM_RESET: {
        this.hardReset(true);
        return BigInt(PSCI_RET.SUCCESS);
      }
      default:
        return null;
    }
  }

  public getDtbSummary(): FdtSummary {
    return parseFdtSummary(this.bus.ramBytes.subarray(DTB_LOAD_ADDR, DTB_LOAD_ADDR + this.dtb.byteLength));
  }

  /**
   * Boots an ARM64 Linux kernel `Image` following the official Linux ARM64 Boot Protocol:
   *   - Validates magic `ARM\x64` (0x644D5241) at offset 0x38
   *   - Places Flattened Device Tree Blob (DTB) at 0x01F0_0000
   *   - Enters at EL1h, MMU off, DAIF masked, X0 = DTB physical address, X1=X2=X3=0
   */
  public bootLinuxImage(
    imageBytes: Uint8Array,
    loadAddr = KERNEL_LOAD_ADDR,
    options?: { startEl?: 1 | 2 },
  ): { ok: boolean; error?: string; entryPc: number; dtbAddr: number; startEl: 1 | 2 } {
    const startEl: 1 | 2 = options?.startEl ?? 1;
    const hdr = parseLinuxArm64ImageHeader(imageBytes);
    if (!hdr.valid) {
      return {
        ok: false,
        error: `Invalid ARM64 Linux Image magic (got 0x${hdr.magic.toString(16).toUpperCase()})`,
        entryPc: 0,
        dtbAddr: DTB_LOAD_ADDR,
        startEl,
      };
    }
    if (loadAddr + imageBytes.byteLength > DTB_LOAD_ADDR) {
      return {
        ok: false,
        error: 'Kernel image exceeds available RAM below DTB region',
        entryPc: 0,
        dtbAddr: DTB_LOAD_ADDR,
        startEl,
      };
    }

    this.powered = true;
    this.running = true;
    this.pmic.setPowered(true);
    this.bus.resetCountersAndRam(true);
    this.uartLogBuffer = '';
    this.exclusiveMonitor.reset();
    this.bus.loadBinary(loadAddr, imageBytes);
    this.bus.loadBinary(DTB_LOAD_ADDR, this.dtb);

    for (let i = 0; i < this.cores.length; i += 1) {
      this.cores[i].reset(loadAddr, i === 0, startEl);
    }
    // Linux ARM64 Boot Protocol registers
    this.cpu.x[0] = BigInt(DTB_LOAD_ADDR);
    this.cpu.x[1] = 0n;
    this.cpu.x[2] = 0n;
    this.cpu.x[3] = 0n;
    return { ok: true, entryPc: loadAddr, dtbAddr: DTB_LOAD_ADDR, startEl };
  }

  public isPowered(): boolean {
    return this.powered;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getUartLog(): string {
    return this.uartLogBuffer;
  }

  public clearUartLog(): void {
    this.uartLogBuffer = '';
  }

  public loadBootFirmware(): void {
    this.bus.loadBinary(this.firmware.codeAddr, this.firmware.code);
    this.bus.loadBinary(this.firmware.dataAddr, this.firmware.data);
    this.bus.loadBinary(DTB_LOAD_ADDR, this.dtb);
  }

  private resetCores(entryPc: number): void {
    this.exclusiveMonitor.reset();
    for (let i = 0; i < this.cores.length; i += 1) {
      this.cores[i].reset(entryPc, i === 0);
    }
    // ARM64 Boot Protocol: pass physical DTB address in X0, zero X1..X3
    this.cpu.x[0] = BigInt(DTB_LOAD_ADDR);
    this.cpu.x[1] = 0n;
    this.cpu.x[2] = 0n;
    this.cpu.x[3] = 0n;
  }

  public powerOn(): void {
    if (this.powered) {
      this.running = true;
      return;
    }
    this.powered = true;
    this.running = true;
    this.pmic.setPowered(true);
    this.bus.resetCountersAndRam(true);
    this.uartLogBuffer = '';
    this.loadBootFirmware();
    this.resetCores(this.firmware.codeAddr);
  }

  public powerOff(): void {
    this.powered = false;
    this.running = false;
    this.pmic.setPowered(false);
    this.display.reset();
    for (const c of this.cores) {
      c.halted = true;
      c.haltReason = 'Board powered off';
    }
  }

  public setRunning(running: boolean): void {
    if (!this.powered) return;
    this.running = running;
  }

  public hardReset(keepPower = true): void {
    this.bus.resetCountersAndRam(true);
    this.uartLogBuffer = '';
    this.loadBootFirmware();
    this.resetCores(this.firmware.codeAddr);
    this.powered = keepPower;
    this.running = keepPower;
    this.pmic.setPowered(keepPower);
    if (!keepPower) {
      for (const c of this.cores) {
        c.halted = true;
        c.haltReason = 'Board powered off';
      }
    }
  }

  public stepCycles(count: number): number {
    if (!this.powered || this.cpu.halted) {
      return 0;
    }

    let executed = 0;
    let audioCycles = 0;
    for (let i = 0; i < count; i += 1) {
      let anySecondaryActive = false;
      for (let id = 1; id < this.cores.length; id += 1) {
        const sec = this.cores[id];
        if (sec.powered && !sec.halted && !sec.waitingEvent && !sec.waitingInterrupt) {
          anySecondaryActive = true;
          sec.step(false);
        }
      }

      if (this.cpu.waitingInterrupt) {
        if (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0)) {
          this.cpu.wakeInterrupt();
        } else if (!anySecondaryActive) {
          // Advance hardware clock/timer/watchdog/vsync/wifi/audio while CPU sleeps in WFI
          const remaining = count - i;
          this.timer.tick(remaining);
          this.display.tickVsync(remaining);
          this.wdt.tick(remaining);
          this.wifi.tick(remaining);
          audioCycles += remaining;
          this.audio.tick(audioCycles, this.bus.ramBytes, this.onAudioPcm);
          audioCycles = 0;
          if (!this.gic.hasPendingIrq() && !this.gicv3.hasPendingIrq(0)) {
            break;
          }
          this.cpu.wakeInterrupt();
        } else {
          this.timer.tick(1);
          this.display.tickVsync(1);
          this.wdt.tick(1);
          this.wifi.tick(1);
          audioCycles += 1;
          executed += 1;
          continue;
        }
      }

      const ok = this.cpu.step(true);
      this.wifi.tick(1);
      audioCycles += 1;
      executed += 1;
      if (!ok) {
        if (this.cpu.halted) {
          this.running = false;
          break;
        }
        // Entered WFI — allow loop to tick timer or break cleanly if secondaries are also idle
        if (
          this.cpu.waitingInterrupt &&
          !this.gic.hasPendingIrq() &&
          !this.gicv3.hasPendingIrq(0) &&
          !anySecondaryActive
        ) {
          break;
        }
      }
    }
    if (audioCycles > 0) {
      this.audio.tick(audioCycles, this.bus.ramBytes, this.onAudioPcm);
    }
    return executed;
  }

  public setWifiHostOnline(online: boolean): void {
    this.wifi.setHostOnline(online);
    if (this.powered && this.cpu.waitingInterrupt && (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0))) {
      this.cpu.wakeInterrupt();
      this.running = true;
    }
  }

  public setAudioHostState(stateCode: number): void {
    this.audio.setHostState(stateCode);
    if (this.powered && this.cpu.waitingInterrupt && (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0))) {
      this.cpu.wakeInterrupt();
      this.running = true;
    }
  }

  public updateSensorFromHost(sample: HostSensorSample): void {
    this.sensor.updateFromHost(sample);
    if (this.powered && this.cpu.waitingInterrupt && (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0))) {
      this.cpu.wakeInterrupt();
      this.running = true;
    }
  }

  public sendUartRx(text: string): number {
    const pushed = this.uart0.pushRxText(text);
    if (
      pushed > 0 &&
      this.powered &&
      this.cpu.waitingInterrupt &&
      (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0))
    ) {
      this.cpu.wakeInterrupt();
      this.running = true;
    }
    return pushed;
  }

  public sendTouchEvent(x: number, y: number, state: TouchEventState): boolean {
    if (!this.powered) {
      return false;
    }
    const disp = this.display.getState();
    const accepted = this.touch.pushEvent(x, y, state, disp.width, disp.height);
    if (
      accepted &&
      this.cpu.waitingInterrupt &&
      (this.gic.hasPendingIrq() || this.gicv3.hasPendingIrq(0))
    ) {
      this.cpu.wakeInterrupt();
      this.running = true;
    }
    return accepted;
  }

  /**
   * Direct hardware bus probe (executes real read32 / write32 through SystemBus).
   * Never mocks unimplemented devices — raises authentic BUS_FAULT & returns 0xFFFFFFFF.
   */
  public probeBus(kind: 'READ' | 'WRITE', address: number, writeValue = 0): ProbeResult {
    const addr = address >>> 0;
    const faultsBefore = this.bus.getTotalFaults();
    let resultValue = writeValue >>> 0;

    if (kind === 'READ') {
      resultValue = this.bus.read32(addr, 'READ', true) >>> 0;
    } else {
      this.bus.write32(addr, writeValue >>> 0, true);
    }

    const faulted = this.bus.getTotalFaults() > faultsBefore;
    return {
      kind,
      address: addr,
      value: resultValue,
      faulted,
      faultMessage: faulted && this.cpu.lastFault ? this.cpu.lastFault.message : null,
      esrEl1: this.cpu.esrEl1 >>> 0,
      farEl1: this.cpu.farEl1 >>> 0,
    };
  }

  public extractFramebufferPixels(state = this.display.getState()): Uint8ClampedArray {
    const byteCount = state.width * state.height * 4;
    const start = state.fbAddr >>> 0;
    const out = new Uint8ClampedArray(byteCount);
    if (!this.powered || !state.enabled || start + byteCount > RAM_SIZE) {
      return out;
    }
    out.set(this.bus.ramBytes.subarray(start, start + byteCount));
    return out;
  }

  public getDisasmAround(centerAddr = this.cpu.pc, linesBefore = 6, linesAfter = 14): DisasmLine[] {
    const aligned = (centerAddr >>> 0) & ~3;
    const start = Math.max(0, aligned - linesBefore * 4);
    const total = linesBefore + linesAfter + 1;
    const lines: DisasmLine[] = [];
    for (let i = 0; i < total; i += 1) {
      const addr = (start + i * 4) >>> 0;
      if (addr + 4 > RAM_SIZE) break;
      const word = this.bus.ramView.getUint32(addr, true) >>> 0;
      lines.push({
        addr,
        word,
        text: disassemble(word, addr),
        symbol: this.symbolByAddr.get(addr),
      });
    }
    return lines;
  }

  public readMemoryWindow(addr: number, length = 256): { address: number; bytes: Uint8Array } {
    const start = Math.max(0, Math.min(RAM_SIZE - length, (addr >>> 0) & ~15));
    return {
      address: start,
      bytes: this.bus.readRamSlice(start, length),
    };
  }

  public getSnapshot(traceLimit = 120): BoardSnapshot {
    const onlineCoreCount = this.cores.filter((c) => c.powered && !c.halted).length;
    return {
      powered: this.powered,
      running: this.running,
      sharedMemoryMode: this.bus.isSharedBuffer ? 'SharedArrayBuffer' : 'ArrayBuffer',
      ramSizeBytes: RAM_SIZE,
      coreCount: this.cores.length,
      onlineCoreCount,
      dtbAddr: DTB_LOAD_ADDR,
      dtbSize: this.dtb.byteLength,
      cpu: this.cpu.getSnapshot(),
      cores: this.cores.map((c) => ({
        coreId: c.coreId,
        powered: c.powered,
        pc: c.pc >>> 0,
        halted: c.halted,
        waitingEvent: c.waitingEvent,
      })),
      devices: this.bus.getDeviceSnapshots(),
      gic: this.gic.getState(),
      gicv3: this.gicv3.getSnapshot(),
      timer: this.timer.getState(),
      display: this.display.getState(),
      touch: this.touch.getState(),
      watchdog: this.wdt.getState(),
      battery: this.battery.getTelemetry(),
      storage: this.storage.getState(),
      baseband: this.baseband.getState(),
      esim: this.esim.getState(),
      wifi: this.wifi.getState(),
      audio: this.audio.getState(),
      sensor: this.sensor.getState(),
      virtioBlkRequests: this.virtioBlk.requestsProcessed,
      virtioConsoleTxBytes: this.virtioConsole.txBytes,
      uartStats: this.uart0.getStats(),
      totalFaults: this.bus.getTotalFaults(),
      trace: this.bus.getTrace(traceLimit),
      disasmWindow: this.getDisasmAround(this.cpu.pc, 5, 13),
      bootSymbols: this.firmware.symbols,
    };
  }

  public static readonly KNOWN_PROBE_TARGETS = [
    { label: 'GICv3 GICD_PIDR2', addr: GICD_BASE + GICV3_REG.GICD_PIDR2 },
    { label: 'VirtIO-Blk Magic', addr: VIRTIO_BLK_BASE },
    { label: 'VirtIO-Console Magic', addr: VIRTIO_CONSOLE_BASE },
    { label: 'PMIC BOARD_ID', addr: PMIC_BASE },
    { label: 'GIC TYPER', addr: GIC_BASE + 0x04 },
    { label: 'Timer ID', addr: TIMER_BASE },
    { label: 'UART0 FR', addr: UART0_BASE + 0x18 },
    { label: 'Display ID', addr: DISPLAY_BASE },
    { label: 'Touch ID', addr: TOUCH_BASE },
    { label: 'RTC ID', addr: RTC_BASE },
    { label: 'Watchdog ID', addr: WDT_BASE },
    { label: 'GPU2D ID', addr: GPU2D_BASE },
    { label: 'Battery ID', addr: BATTERY_BASE },
    { label: 'UFS Storage ID', addr: STORAGE_BASE },
    { label: 'Baseband (Be:Comm)', addr: BASEBAND_BASE },
    { label: 'eSIM / NVRAM', addr: ESIM_BASE },
    { label: 'Wi-Fi / WLAN', addr: WIFI_BASE },
    { label: 'Audio Controller', addr: AUDIO_BASE },
    { label: 'Sensor Hub', addr: SENSOR_BASE },
    { label: 'Unmapped Hole', addr: 0xdead_beef },
    { label: 'FB RAM Start', addr: DISPLAY_FB_ADDR },
  ];
}
