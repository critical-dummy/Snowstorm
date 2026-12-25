/**
 * SnowBoard-M1 System Bus & MMIO Router
 *
 * Routes read8/write8/read32/write32/read64/write64 across:
 *   0x0000_0000 ~ 0x03FF_FFFF : 64 MiB System RAM (SharedArrayBuffer or ArrayBuffer)
 *   0x1000_0000 ~ 0x1000_07FF : PMIC & Clock (ONLINE)
 *   0x1000_0800 ~ 0x1000_0BFF : GIC Interrupt Controller (ONLINE)
 *   0x1000_0C00 ~ 0x1000_0FFF : System Timer (ONLINE)
 *   0x1000_1000 ~ 0x1000_1FFF : UART0 Serial Console (ONLINE)
 *   0x1000_2000 ~ 0x1000_2FFF : Display Controller (ONLINE; WIDTH/HEIGHT/STRIDE read-only)
 *   0x1000_3000 ~ 0x1000_3FFF : Touchscreen Controller (ONLINE)
 *   0x1000_4000 ~ 0x1000_43FF : RTC Real-Time Clock (ONLINE)
 *   0x1000_4400 ~ 0x1000_47FF : Hardware Watchdog Timer (ONLINE)
 *   0x1000_4800 ~ 0x1000_4BFF : GPU2D 2D Blitter / Compositor (ONLINE)
 *   0x1000_4C00 ~ 0x1000_4FFF : Battery Fuel Gauge (ONLINE)
 *   0x1000_5000 ~ 0x1000_5FFF : UFS Block Storage (ONLINE)
 *   0x1000_6000 ~ 0x1000_6FFF : Be:Comm Baseband Modem (ONLINE, 3GPP TS 27.007 AT)
 *   0x1000_7000 ~ 0x1000_7FFF : Be:Comm eSIM Secure Element / NVRAM (ONLINE)
 *   0x1000_8000 ~ 0x1000_8FFF : Wi-Fi / WLAN Controller (ONLINE, virtual AP + navigator.onLine)
 *   0x1000_9000 ~ 0x1000_9FFF : Audio Codec & I2S PCM DSP (ONLINE, RAM DMA + Web Audio)
 *   0x1000_A000 ~ 0x1000_AFFF : Sensor Hub (ONLINE, IMU / ALS / Proximity)
 */

import { AudioDevice } from './audio';
import { BasebandModemDevice } from './baseband';
import { BatteryDevice } from './battery';
import { DisplayController } from './display';
import { EsimSecureElement } from './esim';
import { GicDevice } from './gic';
import { GicV3Device } from './gicv3';
import { Gpu2dDevice } from './gpu2d';
import {
  AUDIO_BASE,
  AUDIO_SIZE,
  BASEBAND_BASE,
  BASEBAND_SIZE,
  BATTERY_BASE,
  BATTERY_SIZE,
  BUS_FAULT_RETURN_32,
  BusFault,
  BusFaultCode,
  BusTraceEntry,
  DISPLAY_BASE,
  DISPLAY_SIZE,
  DeviceId,
  DeviceSnapshot,
  DeviceState,
  ESIM_BASE,
  ESIM_SIZE,
  GICD_BASE,
  GICD_SIZE,
  GICR_BASE,
  GICR_SIZE,
  GICR_STRIDE,
  GIC_BASE,
  GIC_SIZE,
  GPU2D_BASE,
  GPU2D_SIZE,
  PMIC_BASE,
  PMIC_SIZE,
  RAM_BASE,
  RAM_END,
  RAM_SIZE,
  RTC_BASE,
  RTC_SIZE,
  SENSOR_BASE,
  SENSOR_SIZE,
  STORAGE_BASE,
  STORAGE_SIZE,
  TIMER_BASE,
  TIMER_SIZE,
  TOUCH_BASE,
  TOUCH_SIZE,
  UART0_BASE,
  UART0_SIZE,
  VIRTIO_BLK_BASE,
  VIRTIO_CONSOLE_BASE,
  VIRTIO_SIZE,
  WDT_BASE,
  WDT_SIZE,
  WIFI_BASE,
  WIFI_SIZE,
  faultCodeLabel,
  formatHex,
} from './memoryMap';
import { PmicDevice } from './pmic';
import { RtcDevice } from './rtc';
import { SensorHubDevice } from './sensor';
import { UfsStorageDevice } from './storage';
import { SystemTimerDevice } from './timer';
import { TouchController } from './touch';
import { Uart0Device } from './uart';
import { VirtioBlkDevice, VirtioConsoleDevice } from './virtio';
import { WatchdogDevice } from './watchdog';
import { WifiDevice } from './wifi';

interface DeviceMeta {
  id: DeviceId;
  name: string;
  subsystem: string;
  base: number;
  size: number;
  state: DeviceState;
  implemented: boolean;
  readCount: number;
  writeCount: number;
  faultCount: number;
  lastAccessAddr: number | null;
  lastFaultMsg: string | null;
  detail: string;
  unimplementedFaultCode?: BusFaultCode;
  unimplementedReason?: string;
}

const MAX_TRACE_ENTRIES = 256;

export class SystemBus {
  public readonly buffer: ArrayBuffer | SharedArrayBuffer;
  public readonly ramBytes: Uint8Array;
  public readonly ramView: DataView;
  public readonly isSharedBuffer: boolean;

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
  public readonly baseband: BasebandModemDevice;
  public readonly esim: EsimSecureElement;
  public readonly wifi: WifiDevice;
  public readonly audio: AudioDevice;
  public readonly sensor: SensorHubDevice;

  private readonly devices: Record<DeviceId, DeviceMeta>;
  private readonly trace: BusTraceEntry[] = [];
  private traceSeq = 1;
  private totalFaults = 0;
  private currentCycle = 0;
  private traceRamReads = false;
  private onFault?: (fault: BusFault) => void;

  constructor(options: {
    buffer?: ArrayBuffer | SharedArrayBuffer;
    pmic: PmicDevice;
    gic: GicDevice;
    gicv3: GicV3Device;
    timer: SystemTimerDevice;
    uart0: Uart0Device;
    display: DisplayController;
    touch: TouchController;
    rtc: RtcDevice;
    wdt: WatchdogDevice;
    gpu2d: Gpu2dDevice;
    battery: BatteryDevice;
    storage: UfsStorageDevice;
    virtioBlk: VirtioBlkDevice;
    virtioConsole: VirtioConsoleDevice;
    baseband: BasebandModemDevice;
    esim: EsimSecureElement;
    wifi: WifiDevice;
    audio: AudioDevice;
    sensor: SensorHubDevice;
    onFault?: (fault: BusFault) => void;
  }) {
    if (options.buffer) {
      if (options.buffer.byteLength < RAM_SIZE) {
        throw new Error(`System RAM buffer must be at least ${RAM_SIZE} bytes`);
      }
      this.buffer = options.buffer;
    } else {
      this.buffer = new ArrayBuffer(RAM_SIZE);
    }

    this.isSharedBuffer =
      typeof SharedArrayBuffer !== 'undefined' && this.buffer instanceof SharedArrayBuffer;
    this.ramBytes = new Uint8Array(this.buffer, 0, RAM_SIZE);
    this.ramView = new DataView(this.buffer, 0, RAM_SIZE);

    this.pmic = options.pmic;
    this.gic = options.gic;
    this.gicv3 = options.gicv3;
    this.timer = options.timer;
    this.uart0 = options.uart0;
    this.display = options.display;
    this.touch = options.touch;
    this.rtc = options.rtc;
    this.wdt = options.wdt;
    this.gpu2d = options.gpu2d;
    this.battery = options.battery;
    this.storage = options.storage;
    this.virtioBlk = options.virtioBlk;
    this.virtioConsole = options.virtioConsole;
    this.baseband = options.baseband;
    this.esim = options.esim;
    this.wifi = options.wifi;
    this.audio = options.audio;
    this.sensor = options.sensor;
    this.onFault = options.onFault;

    this.devices = {
      ram: {
        id: 'ram',
        name: 'System RAM',
        subsystem: '64 MiB DDR4 Physical Memory',
        base: RAM_BASE,
        size: RAM_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: this.isSharedBuffer
          ? 'Zero-copy SharedArrayBuffer active'
          : 'ArrayBuffer active (COOP/COEP fallback)',
      },
      pmic: {
        id: 'pmic',
        name: 'PMIC & Clock',
        subsystem: 'System Bus Power Management',
        base: PMIC_BASE,
        size: PMIC_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Power rails nominal · 1100 mV core',
      },
      gic: {
        id: 'gic',
        name: 'GIC (Legacy)',
        subsystem: 'Legacy Compatibility Interrupt Controller',
        base: GIC_BASE,
        size: GIC_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Legacy dual-route compat · GICv3 is authoritative in DTB',
      },
      gicv3: {
        id: 'gicv3',
        name: 'GICv3',
        subsystem: 'ARM GICv3 Distributor & Redistributor',
        base: GICD_BASE,
        size: GICD_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'GICD 0x0800_0000 + GICR 0x080A_0000 (4 cores, ArchRev 3)',
      },
      timer: {
        id: 'timer',
        name: 'System Timer',
        subsystem: '64-bit Counter & Periodic IRQ1',
        base: TIMER_BASE,
        size: TIMER_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: '1 MHz nominal tick · wired to GIC IRQ 1',
      },
      uart0: {
        id: 'uart0',
        name: 'UART0',
        subsystem: 'PL011 Serial Console',
        base: UART0_BASE,
        size: UART0_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'TX/RX FIFO active · GIC IRQ 2',
      },
      display: {
        id: 'display',
        name: 'Display Controller',
        subsystem: 'Framebuffer Scanout Engine',
        base: DISPLAY_BASE,
        size: DISPLAY_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: '144x256 RGBA8888 read-only panel geometry',
      },
      touch: {
        id: 'touch',
        name: 'Touchscreen',
        subsystem: 'Capacitive Pointer Controller',
        base: TOUCH_BASE,
        size: TOUCH_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'X/Y/STATE latched · wired to GIC IRQ 3',
      },
      rtc: {
        id: 'rtc',
        name: 'RTC',
        subsystem: 'Real-Time Wall Clock (UTC)',
        base: RTC_BASE,
        size: RTC_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Host UTC epoch seconds & calendar registers',
      },
      wdt: {
        id: 'wdt',
        name: 'Watchdog',
        subsystem: 'Hardware Reset Watchdog Timer',
        base: WDT_BASE,
        size: WDT_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Hard-reset timeout supervisor (kick=0x57445431)',
      },
      gpu2d: {
        id: 'gpu2d',
        name: 'GPU2D',
        subsystem: '2D Blitter / Compositor',
        base: GPU2D_BASE,
        size: GPU2D_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Hardware FILL_RECT / ALPHA_FILL / BLIT_COPY',
      },
      battery: {
        id: 'battery',
        name: 'Battery',
        subsystem: 'Fuel Gauge Telemetry',
        base: BATTERY_BASE,
        size: BATTERY_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Host battery status or 0xFFFFFFFF unavailable',
      },
      storage: {
        id: 'storage',
        name: 'UFS Storage',
        subsystem: '512B Sector Block Controller',
        base: STORAGE_BASE,
        size: STORAGE_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: '2048 sectors (1 MiB) DMA · GIC IRQ 4',
      },
      virtio_blk: {
        id: 'virtio_blk',
        name: 'VirtIO Block',
        subsystem: 'VirtIO-MMIO v2 Block (UFS-backed)',
        base: VIRTIO_BLK_BASE,
        size: VIRTIO_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'DeviceID 2 · Split Virtqueue DMA · SPI 16 (INTID 48)',
      },
      virtio_console: {
        id: 'virtio_console',
        name: 'VirtIO Console',
        subsystem: 'VirtIO-MMIO v2 Console (UART0-backed)',
        base: VIRTIO_CONSOLE_BASE,
        size: VIRTIO_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'DeviceID 3 · Split Virtqueue TX/RX · SPI 17 (INTID 49)',
      },
      baseband: {
        id: 'baseband',
        name: 'Baseband Modem',
        subsystem: 'Be:Comm Virtual Modem (TS 27.007-inspired)',
        base: BASEBAND_BASE,
        size: BASEBAND_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Virtual AT subset · simulated cell · GICv3 SPI 5 / IRQ 5',
      },
      esim: {
        id: 'esim',
        name: 'eSIM / NVRAM',
        subsystem: 'Be:Comm Virtual eSIM (SGP.22-inspired local)',
        base: ESIM_BASE,
        size: ESIM_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Factory-empty virtual NVRAM · local sim (PLMN 45005)',
      },
      wifi: {
        id: 'wifi',
        name: 'Wi-Fi / WLAN',
        subsystem: '802.11 Virtual MAC + Host Link Bridge',
        base: WIFI_BASE,
        size: WIFI_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Virtual AP scan/PSK auth · real navigator.onLine · GICv3 SPI 6 / IRQ 7',
      },
      audio: {
        id: 'audio',
        name: 'Audio Controller',
        subsystem: 'I2S 16-bit PCM DMA + Web Audio API',
        base: AUDIO_BASE,
        size: AUDIO_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: '44.1/48 kHz RAM ring DMA · honest host state · GICv3 SPI 7 / IRQ 8',
      },
      sensor: {
        id: 'sensor',
        name: 'Sensor Hub',
        subsystem: 'IMU / ALS / Proximity Hub',
        base: SENSOR_BASE,
        size: SENSOR_SIZE,
        state: 'ONLINE',
        implemented: true,
        readCount: 0,
        writeCount: 0,
        faultCount: 0,
        lastAccessAddr: null,
        lastFaultMsg: null,
        detail: 'Live DeviceMotion or Z=+9.81 m/s2 baseline · GICv3 SPI 8 / IRQ 9',
      },
    };
  }

  public setOnFault(cb: (fault: BusFault) => void): void {
    this.onFault = cb;
  }

  public setCycle(cycle: number): void {
    this.currentCycle = cycle;
  }

  public setTraceRamReads(enabled: boolean): void {
    this.traceRamReads = enabled;
  }

  public getTotalFaults(): number {
    return this.totalFaults;
  }

  public getTrace(limit = 120): BusTraceEntry[] {
    if (this.trace.length <= limit) {
      return [...this.trace];
    }
    return this.trace.slice(this.trace.length - limit);
  }

  public clearTrace(): void {
    this.trace.length = 0;
  }

  public resetCountersAndRam(wipeRam = true): void {
    if (wipeRam) {
      this.ramBytes.fill(0);
    }
    this.trace.length = 0;
    this.traceSeq = 1;
    this.totalFaults = 0;
    this.currentCycle = 0;
    for (const key of Object.keys(this.devices) as DeviceId[]) {
      const dev = this.devices[key];
      dev.readCount = 0;
      dev.writeCount = 0;
      dev.faultCount = 0;
      dev.lastAccessAddr = null;
      dev.lastFaultMsg = null;
    }
    this.pmic.reset();
    this.gic.reset();
    this.gicv3.reset();
    this.timer.reset();
    this.uart0.reset();
    this.display.reset();
    this.touch.reset();
    this.wdt.reset();
    this.gpu2d.reset();
    this.storage.reset();
    this.virtioBlk.reset();
    this.virtioConsole.reset();
    this.esim.reset(false); // Preserve non-volatile eUICC profile across power cycles
    this.baseband.reset();
    this.wifi.reset(true);
    this.audio.reset(true);
    this.sensor.reset();
  }

  public getDeviceSnapshots(): DeviceSnapshot[] {
    const order: DeviceId[] = [
      'ram',
      'gicv3',
      'virtio_blk',
      'virtio_console',
      'pmic',
      'gic',
      'timer',
      'uart0',
      'display',
      'touch',
      'rtc',
      'wdt',
      'gpu2d',
      'battery',
      'storage',
      'baseband',
      'esim',
      'wifi',
      'audio',
      'sensor',
    ];
    return order.map((id) => {
      const d = this.devices[id];
      return {
        id: d.id,
        name: d.name,
        subsystem: d.subsystem,
        base: d.base,
        end: (d.base + d.size - 1) >>> 0,
        size: d.size,
        state: d.state,
        implemented: d.implemented,
        readCount: d.readCount,
        writeCount: d.writeCount,
        faultCount: d.faultCount,
        lastAccessAddr: d.lastAccessAddr,
        lastFaultMsg: d.lastFaultMsg,
        detail: d.detail,
      };
    });
  }

  public loadBinary(addr: number, data: Uint8Array | Uint32Array): void {
    const start = addr >>> 0;
    const bytes =
      data instanceof Uint32Array
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : data;
    if (start + bytes.byteLength > RAM_SIZE) {
      throw new Error(`Binary image exceeds 64 MiB RAM bounds at ${formatHex(start)}`);
    }
    this.ramBytes.set(bytes, start);
  }

  public readRamSlice(addr: number, length: number): Uint8Array {
    const start = addr >>> 0;
    if (start >= RAM_SIZE) {
      return new Uint8Array(0);
    }
    const clampedLen = Math.min(length, RAM_SIZE - start);
    return this.ramBytes.slice(start, start + clampedLen);
  }

  private pushTrace(entry: Omit<BusTraceEntry, 'id'>): void {
    this.trace.push({
      id: this.traceSeq++,
      ...entry,
    });
    if (this.trace.length > MAX_TRACE_ENTRIES) {
      this.trace.splice(0, this.trace.length - MAX_TRACE_ENTRIES);
    }
  }

  private emitFault(
    code: BusFaultCode,
    address: number,
    width: 1 | 4 | 8,
    kind: 'READ' | 'WRITE' | 'FETCH',
    deviceId: DeviceId | 'unmapped',
    message: string,
  ): void {
    this.totalFaults += 1;
    if (deviceId !== 'unmapped') {
      const dev = this.devices[deviceId];
      dev.faultCount += 1;
      dev.lastAccessAddr = address >>> 0;
      dev.lastFaultMsg = message;
    }

    const fault: BusFault = {
      code,
      codeName: faultCodeLabel(code),
      address: address >>> 0,
      width,
      kind,
      deviceId,
      message,
      cycle: this.currentCycle,
      timestampMs: Date.now(),
    };

    this.pushTrace({
      cycle: this.currentCycle,
      kind,
      width,
      address: address >>> 0,
      value: BUS_FAULT_RETURN_32,
      deviceId,
      faultCode: code,
      note: `${fault.codeName}: ${message}`,
    });

    this.onFault?.(fault);
  }

  private resolveDevice(address: number): DeviceMeta | null {
    const a = address >>> 0;
    if (a >= RAM_BASE && a <= RAM_END) return this.devices.ram;
    if (a >= GICD_BASE && a < GICD_BASE + GICD_SIZE) return this.devices.gicv3;
    if (a >= GICR_BASE && a < GICR_BASE + GICR_SIZE) return this.devices.gicv3;
    if (a >= VIRTIO_BLK_BASE && a < VIRTIO_BLK_BASE + VIRTIO_SIZE) return this.devices.virtio_blk;
    if (a >= VIRTIO_CONSOLE_BASE && a < VIRTIO_CONSOLE_BASE + VIRTIO_SIZE) return this.devices.virtio_console;
    if (a >= PMIC_BASE && a < PMIC_BASE + PMIC_SIZE) return this.devices.pmic;
    if (a >= GIC_BASE && a < GIC_BASE + GIC_SIZE) return this.devices.gic;
    if (a >= TIMER_BASE && a < TIMER_BASE + TIMER_SIZE) return this.devices.timer;
    if (a >= UART0_BASE && a < UART0_BASE + UART0_SIZE) return this.devices.uart0;
    if (a >= DISPLAY_BASE && a < DISPLAY_BASE + DISPLAY_SIZE) return this.devices.display;
    if (a >= TOUCH_BASE && a < TOUCH_BASE + TOUCH_SIZE) return this.devices.touch;
    if (a >= RTC_BASE && a < RTC_BASE + RTC_SIZE) return this.devices.rtc;
    if (a >= WDT_BASE && a < WDT_BASE + WDT_SIZE) return this.devices.wdt;
    if (a >= GPU2D_BASE && a < GPU2D_BASE + GPU2D_SIZE) return this.devices.gpu2d;
    if (a >= BATTERY_BASE && a < BATTERY_BASE + BATTERY_SIZE) return this.devices.battery;
    if (a >= STORAGE_BASE && a < STORAGE_BASE + STORAGE_SIZE) return this.devices.storage;
    if (a >= BASEBAND_BASE && a < BASEBAND_BASE + BASEBAND_SIZE) return this.devices.baseband;
    if (a >= ESIM_BASE && a < ESIM_BASE + ESIM_SIZE) return this.devices.esim;
    if (a >= WIFI_BASE && a < WIFI_BASE + WIFI_SIZE) return this.devices.wifi;
    if (a >= AUDIO_BASE && a < AUDIO_BASE + AUDIO_SIZE) return this.devices.audio;
    if (a >= SENSOR_BASE && a < SENSOR_BASE + SENSOR_SIZE) return this.devices.sensor;
    return null;
  }

  public read8(address: number, recordTrace = false): number {
    const addr = address >>> 0;
    const dev = this.resolveDevice(addr);

    if (!dev) {
      this.emitFault(
        BusFaultCode.UNMAPPED_ADDRESS,
        addr,
        1,
        'READ',
        'unmapped',
        `Unmapped physical read8 at ${formatHex(addr)}`,
      );
      return 0xff;
    }

    if (dev.id === 'ram') {
      dev.readCount += 1;
      dev.lastAccessAddr = addr;
      const val = this.ramBytes[addr];
      if (recordTrace && this.traceRamReads) {
        this.pushTrace({
          cycle: this.currentCycle,
          kind: 'READ',
          width: 1,
          address: addr,
          value: val,
          deviceId: 'ram',
          faultCode: BusFaultCode.NONE,
          note: 'RAM byte read',
        });
      }
      return val;
    }

    if (!dev.implemented) {
      dev.readCount += 1;
      this.emitFault(
        dev.unimplementedFaultCode ?? BusFaultCode.DEV_NOT_IMPLEMENTED,
        addr,
        1,
        'READ',
        dev.id,
        dev.unimplementedReason ?? `${dev.name} not implemented`,
      );
      return 0xff;
    }

    if (dev.id === 'baseband') {
      dev.readCount += 1;
      dev.lastAccessAddr = addr;
      return this.baseband.read8(addr - BASEBAND_BASE);
    }

    if (dev.id === 'esim') {
      dev.readCount += 1;
      dev.lastAccessAddr = addr;
      return this.esim.read8(addr - ESIM_BASE);
    }

    if (dev.id === 'wifi') {
      dev.readCount += 1;
      dev.lastAccessAddr = addr;
      return this.wifi.read8(addr - WIFI_BASE);
    }

    const aligned = addr & ~3;
    const shift = (addr & 3) * 8;
    const word = this.read32(aligned, 'READ', recordTrace);
    return (word >>> shift) & 0xff;
  }

  public write8(address: number, value: number, recordTrace = true): void {
    const addr = address >>> 0;
    const byte = value & 0xff;
    const dev = this.resolveDevice(addr);

    if (!dev) {
      this.emitFault(
        BusFaultCode.UNMAPPED_ADDRESS,
        addr,
        1,
        'WRITE',
        'unmapped',
        `Unmapped physical write8 at ${formatHex(addr)}`,
      );
      return;
    }

    if (dev.id === 'ram') {
      dev.writeCount += 1;
      dev.lastAccessAddr = addr;
      this.ramBytes[addr] = byte;
      if (recordTrace && this.traceRamReads) {
        this.pushTrace({
          cycle: this.currentCycle,
          kind: 'WRITE',
          width: 1,
          address: addr,
          value: byte,
          deviceId: 'ram',
          faultCode: BusFaultCode.NONE,
          note: 'RAM byte write',
        });
      }
      return;
    }

    if (!dev.implemented) {
      dev.writeCount += 1;
      this.emitFault(
        dev.unimplementedFaultCode ?? BusFaultCode.DEV_NOT_IMPLEMENTED,
        addr,
        1,
        'WRITE',
        dev.id,
        dev.unimplementedReason ?? `${dev.name} not implemented`,
      );
      return;
    }

    if (dev.id === 'uart0' && addr - UART0_BASE === 0) {
      dev.writeCount += 1;
      dev.lastAccessAddr = addr;
      this.uart0.write32(0, byte);
      return;
    }

    if (dev.id === 'baseband') {
      dev.writeCount += 1;
      dev.lastAccessAddr = addr;
      this.baseband.write8(addr - BASEBAND_BASE, byte);
      return;
    }

    if (dev.id === 'esim') {
      dev.writeCount += 1;
      dev.lastAccessAddr = addr;
      this.esim.write8(addr - ESIM_BASE, byte);
      return;
    }

    if (dev.id === 'wifi') {
      dev.writeCount += 1;
      dev.lastAccessAddr = addr;
      this.wifi.write8(addr - WIFI_BASE, byte);
      return;
    }

    this.write32(addr & ~3, byte, recordTrace);
  }

  public read32(
    address: number,
    kind: 'READ' | 'FETCH' = 'READ',
    recordTrace = true,
  ): number {
    const addr = address >>> 0;
    if ((addr & 3) !== 0) {
      this.emitFault(
        BusFaultCode.ALIGNMENT_FAULT,
        addr,
        4,
        kind,
        this.resolveDevice(addr)?.id ?? 'unmapped',
        `Unaligned 32-bit ${kind.toLowerCase()} at ${formatHex(addr)}`,
      );
      return BUS_FAULT_RETURN_32;
    }

    const dev = this.resolveDevice(addr);
    if (!dev) {
      this.emitFault(
        BusFaultCode.UNMAPPED_ADDRESS,
        addr,
        4,
        kind,
        'unmapped',
        `No device mapped at ${formatHex(addr)}`,
      );
      return BUS_FAULT_RETURN_32;
    }

    dev.readCount += 1;
    dev.lastAccessAddr = addr;

    if (dev.id === 'ram') {
      const value = this.ramView.getUint32(addr, true) >>> 0;
      if (recordTrace && this.traceRamReads) {
        this.pushTrace({
          cycle: this.currentCycle,
          kind,
          width: 4,
          address: addr,
          value,
          deviceId: 'ram',
          faultCode: BusFaultCode.NONE,
          note: kind === 'FETCH' ? 'Instruction fetch' : 'RAM word read',
        });
      }
      return value;
    }

    if (!dev.implemented) {
      this.emitFault(
        dev.unimplementedFaultCode ?? BusFaultCode.DEV_NOT_IMPLEMENTED,
        addr,
        4,
        kind,
        dev.id,
        dev.unimplementedReason ?? `${dev.name} hardware absent`,
      );
      return BUS_FAULT_RETURN_32;
    }

    const offset = addr - dev.base;
    let value = 0;
    switch (dev.id) {
      case 'pmic':
        this.pmic.setTelemetry(BigInt(this.currentCycle), this.totalFaults);
        value = this.pmic.read32(offset) >>> 0;
        break;
      case 'gic':
        value = this.gic.read32(offset) >>> 0;
        break;
      case 'gicv3':
        if (addr >= GICR_BASE && addr < GICR_BASE + GICR_SIZE) {
          const rel = addr - GICR_BASE;
          const coreId = Math.floor(rel / GICR_STRIDE);
          const regOff = rel % GICR_STRIDE;
          value = this.gicv3.readGicr32(coreId, regOff) >>> 0;
        } else {
          value = this.gicv3.readGicd32(addr - GICD_BASE) >>> 0;
        }
        break;
      case 'timer':
        value = this.timer.read32(offset) >>> 0;
        break;
      case 'uart0':
        value = this.uart0.read32(offset) >>> 0;
        break;
      case 'display':
        value = this.display.read32(offset) >>> 0;
        break;
      case 'touch':
        value = this.touch.read32(offset) >>> 0;
        break;
      case 'rtc':
        value = this.rtc.read32(offset) >>> 0;
        break;
      case 'wdt':
        value = this.wdt.read32(offset) >>> 0;
        break;
      case 'gpu2d':
        value = this.gpu2d.read32(offset) >>> 0;
        break;
      case 'battery':
        value = this.battery.read32(offset) >>> 0;
        break;
      case 'storage':
        value = this.storage.read32(offset) >>> 0;
        break;
      case 'virtio_blk':
        value = this.virtioBlk.read32(offset) >>> 0;
        break;
      case 'virtio_console':
        value = this.virtioConsole.read32(offset) >>> 0;
        break;
      case 'baseband':
        value = this.baseband.read32(offset) >>> 0;
        break;
      case 'esim':
        value = this.esim.read32(offset) >>> 0;
        break;
      case 'wifi':
        value = this.wifi.read32(offset) >>> 0;
        break;
      case 'audio':
        value = this.audio.read32(offset) >>> 0;
        break;
      case 'sensor':
        value = this.sensor.read32(offset) >>> 0;
        break;
    }

    if (recordTrace) {
      this.pushTrace({
        cycle: this.currentCycle,
        kind,
        width: 4,
        address: addr,
        value,
        deviceId: dev.id,
        faultCode: BusFaultCode.NONE,
        note: `${dev.name} +${formatHex(offset, 3)} read`,
      });
    }
    return value;
  }

  public write32(address: number, value: number, recordTrace = true): void {
    const addr = address >>> 0;
    const val = value >>> 0;
    if ((addr & 3) !== 0) {
      this.emitFault(
        BusFaultCode.ALIGNMENT_FAULT,
        addr,
        4,
        'WRITE',
        this.resolveDevice(addr)?.id ?? 'unmapped',
        `Unaligned 32-bit write at ${formatHex(addr)}`,
      );
      return;
    }

    const dev = this.resolveDevice(addr);
    if (!dev) {
      this.emitFault(
        BusFaultCode.UNMAPPED_ADDRESS,
        addr,
        4,
        'WRITE',
        'unmapped',
        `No device mapped at ${formatHex(addr)}`,
      );
      return;
    }

    dev.writeCount += 1;
    dev.lastAccessAddr = addr;

    if (dev.id === 'ram') {
      this.ramView.setUint32(addr, val, true);
      if (recordTrace && this.traceRamReads) {
        this.pushTrace({
          cycle: this.currentCycle,
          kind: 'WRITE',
          width: 4,
          address: addr,
          value: val,
          deviceId: 'ram',
          faultCode: BusFaultCode.NONE,
          note: 'RAM word write',
        });
      }
      return;
    }

    if (!dev.implemented) {
      this.emitFault(
        dev.unimplementedFaultCode ?? BusFaultCode.DEV_NOT_IMPLEMENTED,
        addr,
        4,
        'WRITE',
        dev.id,
        dev.unimplementedReason ?? `${dev.name} hardware absent`,
      );
      return;
    }

    const offset = addr - dev.base;
    switch (dev.id) {
      case 'pmic':
        this.pmic.write32(offset, val);
        break;
      case 'gic':
        this.gic.write32(offset, val);
        break;
      case 'gicv3':
        if (addr >= GICR_BASE && addr < GICR_BASE + GICR_SIZE) {
          const rel = addr - GICR_BASE;
          const coreId = Math.floor(rel / GICR_STRIDE);
          const regOff = rel % GICR_STRIDE;
          this.gicv3.writeGicr32(coreId, regOff, val);
        } else {
          this.gicv3.writeGicd32(addr - GICD_BASE, val);
        }
        break;
      case 'timer':
        this.timer.write32(offset, val);
        break;
      case 'uart0':
        this.uart0.write32(offset, val);
        break;
      case 'display': {
        const status = this.display.write32(offset, val);
        if (status === 'READ_ONLY') {
          this.emitFault(
            BusFaultCode.READ_ONLY,
            addr,
            4,
            'WRITE',
            'display',
            `Display geometry register +${formatHex(offset, 2)} is read-only`,
          );
          return;
        }
        break;
      }
      case 'touch':
        this.touch.write32(offset, val);
        break;
      case 'rtc':
      case 'battery':
        this.emitFault(
          BusFaultCode.READ_ONLY,
          addr,
          4,
          'WRITE',
          dev.id,
          `${dev.name} register +${formatHex(offset, 2)} is read-only`,
        );
        return;
      case 'wdt':
        this.wdt.write32(offset, val);
        break;
      case 'gpu2d':
        this.gpu2d.write32(offset, val, this.ramBytes, this.ramView);
        break;
      case 'storage':
        this.storage.write32(offset, val, this.ramBytes);
        break;
      case 'virtio_blk':
        this.virtioBlk.write32(offset, val, this.ramBytes, this.ramView);
        break;
      case 'virtio_console':
        this.virtioConsole.write32(offset, val, this.ramBytes, this.ramView);
        break;
      case 'baseband':
        this.baseband.write32(offset, val);
        break;
      case 'esim':
        this.esim.write32(offset, val);
        break;
      case 'wifi':
        this.wifi.write32(offset, val);
        break;
      case 'audio':
        this.audio.write32(offset, val);
        break;
      case 'sensor':
        this.sensor.write32(offset, val);
        break;
    }

    if (recordTrace) {
      const charHint =
        dev.id === 'uart0' && offset === 0
          ? `TX '${val >= 0x20 && val <= 0x7e ? String.fromCharCode(val) : val === 10 ? '\\n' : formatHex(val, 2)}'`
          : `${dev.name} +${formatHex(offset, 3)} write`;
      this.pushTrace({
        cycle: this.currentCycle,
        kind: 'WRITE',
        width: 4,
        address: addr,
        value: val,
        deviceId: dev.id,
        faultCode: BusFaultCode.NONE,
        note: charHint,
      });
    }
  }

  public read64(address: number): bigint {
    const lo = BigInt(this.read32(address, 'READ', false)) & 0xffff_ffffn;
    const hi = BigInt(this.read32((address + 4) >>> 0, 'READ', false)) & 0xffff_ffffn;
    return (hi << 32n) | lo;
  }

  public write64(address: number, value: bigint): void {
    const lo = Number(value & 0xffff_ffffn) >>> 0;
    const hi = Number((value >> 32n) & 0xffff_ffffn) >>> 0;
    this.write32(address, lo, false);
    this.write32((address + 4) >>> 0, hi, false);
  }
}
