/**
 * Snowstrom OS Kernel (EL1)
 *
 * Bridges real SnowBoard-M1 hardware registers, Big-Endian DTB (0x01F0_0000),
 * GICv3 interrupt accounting, Display geometry auto-detection, UFS SNFS
 * filesystem mounting, and a preemptive task registry.
 */

import { SnowBoardM1 } from '../../soc/board';
import {
  DISP_REG,
  DISPLAY_BASE,
  RTC_BASE,
  RTC_REG,
  SPI_INTID,
} from '../../soc/memoryMap';
import type { KernelTask, LogcatEntry } from '../types';
import { SnowstromFs } from './fs';

export interface DisplayGeometry {
  width: number;
  height: number;
  stride: number;
  fbAddr: number;
}

export class SnowstromKernel {
  public readonly board: SnowBoardM1;
  public readonly fs: SnowstromFs;

  private displayGeom: DisplayGeometry = { width: 144, height: 256, stride: 576, fbAddr: 0x0200_0000 };
  private bootFreshFormat = false;
  private tasks: KernelTask[] = [];
  private logSeq = 1;
  private logcat: LogcatEntry[] = [];
  private irqCounts: Record<string, number> = {
    'SPI32 Timer': 0,
    'SPI33 UART0': 0,
    'SPI34 Touch': 0,
    'SPI35 UFS': 0,
    'SPI36 VSync': 0,
    'SPI37 Baseband': 0,
    'SPI38 Wi-Fi': 0,
    'SPI39 Audio': 0,
    'SPI40 Sensor': 0,
  };
  private lastTouchCount = 0;
  private lastReadSectors = 0;
  private lastWriteSectors = 0;
  private lastVsyncFrames = 0;
  private lastBasebandCmds = 0;
  private lastWifiLinkChanges = 0;
  private lastAudioFrames = 0;
  private lastSensorSamples = 0;

  constructor(board: SnowBoardM1) {
    this.board = board;
    this.fs = new SnowstromFs(board.storage);
  }

  public init(): { freshFormat: boolean; geometry: DisplayGeometry } {
    this.logcat = [];
    this.log('I', 'Kernel', 'Snowstrom EL1 kernel initializing on SnowBoard-M1');

    // 1. Parse Big-Endian DTB at 0x01F0_0000
    const dtb = this.board.getDtbSummary();
    this.log(
      dtb.valid ? 'I' : 'W',
      'DTB',
      `magic=${dtb.valid ? '0xD00DFEED' : 'INVALID'} cpus=${dtb.cpuNodes.length} disabled=${dtb.disabledNodes.length} size=${dtb.totalSize}B`,
    );

    // 2. Auto-detect display resolution strictly from read-only Display MMIO registers
    const width = this.board.bus.read32(DISPLAY_BASE + DISP_REG.WIDTH) >>> 0;
    const height = this.board.bus.read32(DISPLAY_BASE + DISP_REG.HEIGHT) >>> 0;
    const stride = this.board.bus.read32(DISPLAY_BASE + DISP_REG.STRIDE) >>> 0;
    const fbAddr = this.board.bus.read32(DISPLAY_BASE + DISP_REG.FB_ADDR) >>> 0;
    this.displayGeom = { width, height, stride, fbAddr };
    this.log('I', 'DRM/KMS', `Display detected via MMIO: ${width}x${height} stride=${stride} fb=0x${fbAddr.toString(16).toUpperCase()}`);

    // 3. Mount persistent SNFS partitions (/system, /vendor, /data) on UFS storage
    const { freshFormat } = this.fs.mount();
    this.bootFreshFormat = freshFormat;
    this.log(
      'I',
      'VFS',
      `Mounted /system (RO), /vendor (RO), /data (RW) on UFS1${freshFormat ? ' (fresh format)' : ' (existing volume)'}`,
    );

    // 4. Register preemptive kernel & system tasks
    this.tasks = [
      { pid: 1, name: 'init', el: 'EL1', uid: 0, state: 'SLEEPING', priority: 1, cpuTicks: 12 },
      { pid: 2, name: 'ksoftirqd/0', el: 'EL1', uid: 0, state: 'READY', priority: 2, cpuTicks: 8 },
      { pid: 100, name: 'servicemanager', el: 'EL0', uid: 1000, state: 'RUNNING', priority: 5, cpuTicks: 14 },
      { pid: 112, name: 'surfaceflinger', el: 'EL0', uid: 1000, state: 'RUNNING', priority: 3, cpuTicks: 22 },
      { pid: 118, name: 'inputd', el: 'EL0', uid: 1000, state: 'SLEEPING', priority: 4, cpuTicks: 5 },
      { pid: 124, name: 'rild', el: 'EL0', uid: 1001, state: 'SLEEPING', priority: 4, cpuTicks: 9 },
      { pid: 130, name: 'wifid', el: 'EL0', uid: 1010, state: 'SLEEPING', priority: 5, cpuTicks: 6 },
      { pid: 134, name: 'audioserver', el: 'EL0', uid: 1041, state: 'SLEEPING', priority: 3, cpuTicks: 7 },
      { pid: 138, name: 'sensorservice', el: 'EL0', uid: 1000, state: 'SLEEPING', priority: 6, cpuTicks: 4 },
      { pid: 180, name: 'com.android.systemui', el: 'EL0', uid: 10020, state: 'RUNNING', priority: 4, cpuTicks: 19 },
      { pid: 210, name: 'com.snowstrom.launcher', el: 'EL0', uid: 10031, state: 'RUNNING', priority: 5, cpuTicks: 15 },
    ];

    this.syncIrqTelemetry();
    this.log('I', 'GICv3', `SPIs armed: ${Object.values(SPI_INTID).join(',')}`);
    return { freshFormat, geometry: { ...this.displayGeom } };
  }

  public isFreshFormat(): boolean {
    return this.bootFreshFormat;
  }

  public getDisplayGeometry(): DisplayGeometry {
    return { ...this.displayGeom };
  }

  public readRtc(): { epochSec: number; isoDate: string; timeHHMM: string; timeHHMMSS: string } {
    const lo = this.board.bus.read32(RTC_BASE + RTC_REG.EPOCH_LO) >>> 0;
    const hi = this.board.bus.read32(RTC_BASE + RTC_REG.EPOCH_HI) >>> 0;
    const epochSec = hi * 0x1_0000_0000 + lo;
    const d = new Date(epochSec * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const hh = pad(d.getHours());
    const mm = pad(d.getMinutes());
    const ss = pad(d.getSeconds());
    const isoDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return {
      epochSec,
      isoDate,
      timeHHMM: `${hh}:${mm}`,
      timeHHMMSS: `${hh}:${mm}:${ss}`,
    };
  }

  /** Samples real hardware counters to reflect actual MMIO / IRQ activity. */
  public syncIrqTelemetry(): void {
    const touchEvents = this.board.touch.getState().eventCount;
    if (touchEvents > this.lastTouchCount) {
      this.irqCounts['SPI34 Touch'] += touchEvents - this.lastTouchCount;
      this.lastTouchCount = touchEvents;
      this.bumpTask('inputd', 'RUNNING');
    }

    const st = this.board.storage.getState();
    const ioDelta =
      Math.max(0, st.readSectors - this.lastReadSectors) +
      Math.max(0, st.writeSectors - this.lastWriteSectors);
    if (ioDelta > 0) {
      this.irqCounts['SPI35 UFS'] += ioDelta;
      this.lastReadSectors = st.readSectors;
      this.lastWriteSectors = st.writeSectors;
    }

    const vsyncFrames = this.board.display.getState().frameCount;
    if (vsyncFrames > this.lastVsyncFrames) {
      this.irqCounts['SPI36 VSync'] += vsyncFrames - this.lastVsyncFrames;
      this.lastVsyncFrames = vsyncFrames;
      this.bumpTask('surfaceflinger', 'RUNNING');
    }

    const bbCmds = this.board.baseband.getState().cmdCount;
    if (bbCmds > this.lastBasebandCmds) {
      this.irqCounts['SPI37 Baseband'] += bbCmds - this.lastBasebandCmds;
      this.lastBasebandCmds = bbCmds;
      this.bumpTask('rild', 'RUNNING');
    }

    const wifiChanges = this.board.wifi.getState().linkChanges;
    if (wifiChanges > this.lastWifiLinkChanges) {
      this.irqCounts['SPI38 Wi-Fi'] += wifiChanges - this.lastWifiLinkChanges;
      this.lastWifiLinkChanges = wifiChanges;
      this.bumpTask('wifid', 'RUNNING');
    }

    const audFrames = this.board.audio.getState().framesPlayed;
    if (audFrames > this.lastAudioFrames) {
      this.irqCounts['SPI39 Audio'] += 1;
      this.lastAudioFrames = audFrames;
      this.bumpTask('audioserver', 'RUNNING');
    }

    const snsSamples = this.board.sensor.getState().sampleCount;
    if (snsSamples > this.lastSensorSamples) {
      this.irqCounts['SPI40 Sensor'] += snsSamples - this.lastSensorSamples;
      this.lastSensorSamples = snsSamples;
      this.bumpTask('sensorservice', 'RUNNING');
    }

    this.irqCounts['SPI32 Timer'] += 1;
    const t0 = this.tasks.find((t) => t.name === 'ksoftirqd/0');
    if (t0) t0.cpuTicks += 1;
  }

  public bumpTask(name: string, state: KernelTask['state'] = 'RUNNING'): void {
    const task = this.tasks.find((t) => t.name === name);
    if (task) {
      task.state = state;
      task.cpuTicks += 1;
    }
  }

  public getTasks(): KernelTask[] {
    return this.tasks.map((t) => ({ ...t }));
  }

  public getIrqCounts(): Record<string, number> {
    return { ...this.irqCounts };
  }

  public log(level: LogcatEntry['level'], tag: string, message: string): void {
    this.logcat.push({
      seq: this.logSeq++,
      timestampMs: Date.now(),
      level,
      tag,
      message,
    });
    if (this.logcat.length > 160) {
      this.logcat.shift();
    }
  }

  public getLogcat(limit = 80): LogcatEntry[] {
    return this.logcat.slice(-limit);
  }

  public clearLogcat(): void {
    this.logcat = [];
  }

  /** MMIO helpers routed cleanly through SystemBus */
  public read32(addr: number): number {
    return this.board.bus.read32(addr >>> 0, 'READ', true) >>> 0;
  }

  public write32(addr: number, value: number): void {
    this.board.bus.write32(addr >>> 0, value >>> 0, true);
  }

  public read8(addr: number): number {
    return this.board.bus.read8(addr >>> 0, true) & 0xff;
  }

  public write8(addr: number, value: number): void {
    this.board.bus.write8(addr >>> 0, value & 0xff, true);
  }
}
