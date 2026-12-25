/**
 * Flattened Device Tree (FDT / DTB) Binary Builder & ARM64 Linux Boot Helpers
 *
 * Emits a spec-compliant big-endian Devicetree Blob (.dtb) with magic 0xD00DFEED
 * describing SnowBoard-M1's 4-core SMP cluster, PSCI v1.1, GIC, ARMv8 timer,
 * PL011 UART0, framebuffer, RTC, watchdog, GPU2D, battery, UFS storage, and
 * honestly marked `status = "disabled"` nodes for unimplemented chips.
 */

import {
  AUDIO_BASE,
  AUDIO_SIZE,
  BASEBAND_BASE,
  BASEBAND_SIZE,
  BATTERY_BASE,
  BATTERY_SIZE,
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  DISPLAY_FB_ADDR,
  ESIM_BASE,
  ESIM_SIZE,
  FDT_MAGIC,
  GICD_BASE,
  GICD_SIZE,
  GICR_BASE,
  GICR_SIZE,
  GIC_BASE,
  GIC_SIZE,
  GPU2D_BASE,
  GPU2D_SIZE,
  LINUX_ARM64_IMAGE_MAGIC,
  PPI_ID,
  RAM_BASE,
  RAM_SIZE,
  RTC_BASE,
  RTC_SIZE,
  SENSOR_BASE,
  SENSOR_SIZE,
  SMP_CORE_COUNT,
  SPI_INTID,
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
  spiNumberFromIntid,
} from './memoryMap';

/** Formats a GICv3 3-cell SPI interrupt specifier: <GIC_SPI spiNum triggerFlags>. */
export function spiSpecFromIntid(intid: number, triggerFlags = 4): [number, number, number] {
  return [0, spiNumberFromIntid(intid), triggerFlags];
}

const FDT_BEGIN_NODE = 0x0000_0001;
const FDT_END_NODE = 0x0000_0002;
const FDT_PROP = 0x0000_0003;
const FDT_END = 0x0000_0009;
const FDT_VERSION = 17;
const FDT_LAST_COMP_VERSION = 16;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function u32be(value: number): number[] {
  const v = value >>> 0;
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function u64be(value: bigint): number[] {
  const hi = Number((value >> 32n) & 0xffff_ffffn) >>> 0;
  const lo = Number(value & 0xffff_ffffn) >>> 0;
  return [...u32be(hi), ...u32be(lo)];
}

function cstrBytes(s: string): number[] {
  const raw = Array.from(textEncoder.encode(s));
  raw.push(0);
  return raw;
}

function strListBytes(items: string[]): number[] {
  const out: number[] = [];
  for (const s of items) {
    out.push(...cstrBytes(s));
  }
  return out;
}

function align4(bytes: number[]): void {
  while ((bytes.length & 3) !== 0) {
    bytes.push(0);
  }
}

class FdtBuilder {
  private readonly structBytes: number[] = [];
  private readonly stringBytes: number[] = [];
  private readonly stringOffsets = new Map<string, number>();

  private internString(name: string): number {
    const existing = this.stringOffsets.get(name);
    if (existing !== undefined) return existing;
    const off = this.stringBytes.length;
    this.stringBytes.push(...cstrBytes(name));
    this.stringOffsets.set(name, off);
    return off;
  }

  public beginNode(name: string): void {
    this.structBytes.push(...u32be(FDT_BEGIN_NODE));
    this.structBytes.push(...cstrBytes(name));
    align4(this.structBytes);
  }

  public endNode(): void {
    this.structBytes.push(...u32be(FDT_END_NODE));
  }

  public propBytes(name: string, data: number[]): void {
    const nameOff = this.internString(name);
    this.structBytes.push(...u32be(FDT_PROP));
    this.structBytes.push(...u32be(data.length));
    this.structBytes.push(...u32be(nameOff));
    this.structBytes.push(...data);
    align4(this.structBytes);
  }

  public propString(name: string, value: string): void {
    this.propBytes(name, cstrBytes(value));
  }

  public propStringList(name: string, values: string[]): void {
    this.propBytes(name, strListBytes(values));
  }

  public propU32(name: string, value: number): void {
    this.propBytes(name, u32be(value));
  }

  public propU32Array(name: string, values: number[]): void {
    const out: number[] = [];
    for (const v of values) {
      out.push(...u32be(v));
    }
    this.propBytes(name, out);
  }

  public propReg64(addr: number, size: number): void {
    this.propBytes('reg', [...u64be(BigInt(addr >>> 0)), ...u64be(BigInt(size >>> 0))]);
  }

  public build(bootCpuIdPhys = 0): Uint8Array {
    this.structBytes.push(...u32be(FDT_END));

    const headerSize = 40;
    const offMemRsvmap = headerSize; // 8-byte aligned
    const memRsvmapSize = 16; // terminating (0, 0) pair
    const offDtStruct = offMemRsvmap + memRsvmapSize;
    const sizeDtStruct = this.structBytes.length;
    const offDtStrings = offDtStruct + sizeDtStruct;
    const sizeDtStrings = this.stringBytes.length;
    const totalSize = offDtStrings + sizeDtStrings;

    const out = new Uint8Array(totalSize);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, FDT_MAGIC, false);
    dv.setUint32(4, totalSize, false);
    dv.setUint32(8, offDtStruct, false);
    dv.setUint32(12, offDtStrings, false);
    dv.setUint32(16, offMemRsvmap, false);
    dv.setUint32(20, FDT_VERSION, false);
    dv.setUint32(24, FDT_LAST_COMP_VERSION, false);
    dv.setUint32(28, bootCpuIdPhys >>> 0, false);
    dv.setUint32(32, sizeDtStrings, false);
    dv.setUint32(36, sizeDtStruct, false);

    // mem_rsvmap terminator stays zeroed
    out.set(this.structBytes, offDtStruct);
    out.set(this.stringBytes, offDtStrings);
    return out;
  }
}

/** Builds SnowBoard-M1's canonical ARM64 Flattened Device Tree Blob (big-endian .dtb). */
export function buildSnowBoardDtb(
  coreCount = SMP_CORE_COUNT,
  bootargs = 'console=ttyAMA0,115200 earlycon=pl011,0x10001000',
): Uint8Array {
  const b = new FdtBuilder();

  b.beginNode('');
  b.propString('compatible', 'snowboard,m1');
  b.propString('model', 'SnowBoard-M1 Virtual ARM64 Mainboard');
  b.propU32('#address-cells', 2);
  b.propU32('#size-cells', 2);
  b.propU32('interrupt-parent', 1);

  // /chosen
  b.beginNode('chosen');
  b.propString('bootargs', bootargs);
  b.propString('stdout-path', '/pl011@10001000');
  b.endNode();

  // /cpus (SMP cluster with PSCI enable-method)
  b.beginNode('cpus');
  b.propU32('#address-cells', 1);
  b.propU32('#size-cells', 0);
  for (let i = 0; i < coreCount; i += 1) {
    b.beginNode(`cpu@${i}`);
    b.propString('device_type', 'cpu');
    b.propString('compatible', 'arm,cortex-a76');
    b.propString('enable-method', 'psci');
    b.propU32('reg', i);
    b.endNode();
  }
  b.endNode();

  // /psci
  b.beginNode('psci');
  b.propStringList('compatible', ['arm,psci-1.0', 'arm,psci-0.2']);
  b.propString('method', 'smc');
  b.endNode();

  // /memory@0
  b.beginNode('memory@0');
  b.propString('device_type', 'memory');
  b.propReg64(RAM_BASE, RAM_SIZE);
  b.endNode();

  // /intc@8000000 — Standard ARM GICv3 Distributor + 4-core Redistributor
  b.beginNode('intc@8000000');
  b.propString('compatible', 'arm,gic-v3');
  b.propU32('#interrupt-cells', 3);
  b.propU32('#address-cells', 2);
  b.propU32('#size-cells', 2);
  b.propU32('#redistributor-regions', 1);
  b.propBytes('interrupt-controller', []);
  b.propU32('phandle', 1);
  b.propBytes('reg', [
    ...u64be(BigInt(GICD_BASE)),
    ...u64be(BigInt(GICD_SIZE)),
    ...u64be(BigInt(GICR_BASE)),
    ...u64be(BigInt(GICR_SIZE)),
  ]);
  b.endNode();

  // /interrupt-controller@10000800 — Legacy compatibility GICv2-style controller (non-authoritative)
  b.beginNode('interrupt-controller@10000800');
  b.propString('compatible', 'snowboard,gic-v2-legacy');
  b.propU32('#interrupt-cells', 3);
  b.propBytes('interrupt-controller', []);
  b.propReg64(GIC_BASE, GIC_SIZE);
  b.endNode();

  // /timer — Standard ARMv8 Generic Timer (4 PPIs: CNTPS=13, CNTP=14, CNTV=11, CNTHP=10)
  b.beginNode('timer');
  b.propString('compatible', 'arm,armv8-timer');
  b.propU32Array('interrupts', [
    1, PPI_ID.CNTPS - 16, 0xf04,
    1, PPI_ID.CNTP - 16, 0xf04,
    1, PPI_ID.CNTV - 16, 0xf04,
    1, PPI_ID.CNTHP - 16, 0xf04,
  ]);
  b.propU32('clock-frequency', 62_500_000);
  b.propBytes('always-on', []);
  b.endNode();

  // /virtio_mmio@a000000 — virtio-blk (SPI 16, INTID 48)
  b.beginNode('virtio_mmio@a000000');
  b.propString('compatible', 'virtio,mmio');
  b.propReg64(VIRTIO_BLK_BASE, VIRTIO_SIZE);
  b.propU32Array('interrupts', spiSpecFromIntid(SPI_INTID.VIRTIO_BLK, 1));
  b.propString('status', 'okay');
  b.endNode();

  // /virtio_mmio@a000200 — virtio-console (SPI 17, INTID 49)
  b.beginNode('virtio_mmio@a000200');
  b.propString('compatible', 'virtio,mmio');
  b.propReg64(VIRTIO_CONSOLE_BASE, VIRTIO_SIZE);
  b.propU32Array('interrupts', spiSpecFromIntid(SPI_INTID.VIRTIO_CONSOLE, 1));
  b.propString('status', 'okay');
  b.endNode();

  // /pl011@10001000 (SPI 1, INTID 33)
  b.beginNode('pl011@10001000');
  b.propStringList('compatible', ['arm,pl011', 'arm,primecell']);
  b.propReg64(UART0_BASE, UART0_SIZE);
  b.propU32Array('interrupts', spiSpecFromIntid(SPI_INTID.UART0, 4));
  b.propString('status', 'okay');
  b.endNode();

  // /framebuffer@2000000 (VSync SPI 4, INTID 36)
  b.beginNode('framebuffer@2000000');
  b.propString('compatible', 'simple-framebuffer');
  b.propReg64(DISPLAY_FB_ADDR, DISPLAY_DEFAULT_WIDTH * DISPLAY_DEFAULT_HEIGHT * 4);
  b.propU32('width', DISPLAY_DEFAULT_WIDTH);
  b.propU32('height', DISPLAY_DEFAULT_HEIGHT);
  b.propU32('stride', DISPLAY_DEFAULT_WIDTH * 4);
  b.propString('format', 'r8g8b8a8');
  b.propU32Array('interrupts', spiSpecFromIntid(SPI_INTID.VSYNC, 4));
  b.propString('status', 'okay');
  b.endNode();

  // Implemented core peripherals (all GICv3 SPIs derived strictly from SPI_INTID)
  const onlinePeriphs: Array<{
    name: string;
    compat: string;
    addr: number;
    size: number;
    spiIntid: number | null;
  }> = [
    { name: 'touch@10003000', compat: 'snowboard,touch-v1', addr: TOUCH_BASE, size: TOUCH_SIZE, spiIntid: SPI_INTID.TOUCH },
    { name: 'rtc@10004000', compat: 'snowboard,rtc-v1', addr: RTC_BASE, size: RTC_SIZE, spiIntid: null },
    { name: 'watchdog@10004400', compat: 'snowboard,wdt-v1', addr: WDT_BASE, size: WDT_SIZE, spiIntid: null },
    { name: 'gpu2d@10004800', compat: 'snowboard,gpu2d-v1', addr: GPU2D_BASE, size: GPU2D_SIZE, spiIntid: null },
    { name: 'battery@10004c00', compat: 'snowboard,battery-v1', addr: BATTERY_BASE, size: BATTERY_SIZE, spiIntid: null },
    { name: 'ufs@10005000', compat: 'snowboard,ufs-v1', addr: STORAGE_BASE, size: STORAGE_SIZE, spiIntid: SPI_INTID.STORAGE },
    { name: 'baseband@10006000', compat: 'becomm,baseband-virtual-v1', addr: BASEBAND_BASE, size: BASEBAND_SIZE, spiIntid: SPI_INTID.BASEBAND },
    { name: 'esim@10007000', compat: 'becomm,esim-virtual-v1', addr: ESIM_BASE, size: ESIM_SIZE, spiIntid: null },
  ];
  for (const p of onlinePeriphs) {
    b.beginNode(p.name);
    b.propString('compatible', p.compat);
    b.propReg64(p.addr, p.size);
    if (p.spiIntid !== null) {
      b.propU32Array('interrupts', spiSpecFromIntid(p.spiIntid, 4));
    }
    b.propString('status', 'okay');
    b.endNode();
  }

  // Explicitly unpopulated / unimplemented chips — status = "disabled" (never faked!)
  const disabledPeriphs = [
    { name: 'wifi@10008000', compat: 'snowboard,wifi-v1', addr: WIFI_BASE, size: WIFI_SIZE },
    { name: 'audio@10009000', compat: 'snowboard,audio-v1', addr: AUDIO_BASE, size: AUDIO_SIZE },
    { name: 'sensor@1000a000', compat: 'snowboard,sensor-hub-v1', addr: SENSOR_BASE, size: SENSOR_SIZE },
  ];
  for (const p of disabledPeriphs) {
    b.beginNode(p.name);
    b.propString('compatible', p.compat);
    b.propReg64(p.addr, p.size);
    b.propString('status', 'disabled');
    b.endNode();
  }

  // System Timer MMIO aperture node (SPI 0, INTID 32)
  b.beginNode('sys-timer@10000c00');
  b.propString('compatible', 'snowboard,timer-v1');
  b.propReg64(TIMER_BASE, TIMER_SIZE);
  b.propU32Array('interrupts', spiSpecFromIntid(SPI_INTID.TIMER, 4));
  b.propString('status', 'okay');
  b.endNode();

  b.endNode(); // root
  return b.build(0);
}

export interface FdtSummary {
  valid: boolean;
  magic: number;
  totalSize: number;
  version: number;
  bootCpuId: number;
  nodeCount: number;
  cpuNodes: string[];
  disabledNodes: string[];
  nodes: string[];
}

/** Parses and validates a big-endian Flattened Device Tree Blob straight from RAM bytes. */
export function parseFdtSummary(bytes: Uint8Array): FdtSummary {
  const empty: FdtSummary = {
    valid: false,
    magic: 0,
    totalSize: 0,
    version: 0,
    bootCpuId: 0,
    nodeCount: 0,
    cpuNodes: [],
    disabledNodes: [],
    nodes: [],
  };
  if (bytes.byteLength < 40) return empty;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, false);
  const totalSize = dv.getUint32(4, false);
  const offStruct = dv.getUint32(8, false);
  const offStrings = dv.getUint32(12, false);
  const version = dv.getUint32(20, false);
  const bootCpuId = dv.getUint32(28, false);
  if (magic !== FDT_MAGIC || totalSize > bytes.byteLength || offStruct >= totalSize || offStrings >= totalSize) {
    return { ...empty, magic, totalSize, version, bootCpuId };
  }

  const readCStr = (offset: number): string => {
    let end = offset;
    while (end < bytes.byteLength && bytes[end] !== 0) end += 1;
    return textDecoder.decode(bytes.subarray(offset, end));
  };

  let cur = offStruct;
  const stack: string[] = [];
  const nodes: string[] = [];
  const cpuNodes: string[] = [];
  const disabledNodes: string[] = [];

  while (cur + 4 <= totalSize) {
    const token = dv.getUint32(cur, false);
    cur += 4;
    if (token === FDT_BEGIN_NODE) {
      const name = readCStr(cur);
      cur += textEncoder.encode(name).byteLength + 1;
      cur = (cur + 3) & ~3;
      stack.push(name);
      nodes.push(name || '/');
      if (name.startsWith('cpu@')) {
        cpuNodes.push(name);
      }
    } else if (token === FDT_END_NODE) {
      stack.pop();
    } else if (token === FDT_PROP) {
      if (cur + 8 > totalSize) break;
      const len = dv.getUint32(cur, false);
      const nameOff = dv.getUint32(cur + 4, false);
      cur += 8;
      const propName = readCStr(offStrings + nameOff);
      if (propName === 'status' && len > 0 && cur + len <= totalSize) {
        const val = readCStr(cur);
        if (val === 'disabled') {
          disabledNodes.push(stack[stack.length - 1] ?? '/');
        }
      }
      cur += len;
      cur = (cur + 3) & ~3;
    } else if (token === FDT_END) {
      break;
    }
  }

  return {
    valid: true,
    magic,
    totalSize,
    version,
    bootCpuId,
    nodeCount: nodes.length,
    cpuNodes,
    disabledNodes,
    nodes,
  };
}

/** Extracts `interrupts` u32 cell arrays keyed by DTB node name for end-to-end GICv3 verification. */
export function parseFdtInterrupts(bytes: Uint8Array): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (bytes.byteLength < 40) return out;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, false);
  const totalSize = dv.getUint32(4, false);
  const offStruct = dv.getUint32(8, false);
  const offStrings = dv.getUint32(12, false);
  if (magic !== FDT_MAGIC || totalSize > bytes.byteLength) return out;

  const readCStr = (offset: number): string => {
    let end = offset;
    while (end < bytes.byteLength && bytes[end] !== 0) end += 1;
    return textDecoder.decode(bytes.subarray(offset, end));
  };

  let cur = offStruct;
  const stack: string[] = [];
  while (cur + 4 <= totalSize) {
    const token = dv.getUint32(cur, false);
    cur += 4;
    if (token === FDT_BEGIN_NODE) {
      const name = readCStr(cur);
      cur += textEncoder.encode(name).byteLength + 1;
      cur = (cur + 3) & ~3;
      stack.push(name);
    } else if (token === FDT_END_NODE) {
      stack.pop();
    } else if (token === FDT_PROP) {
      if (cur + 8 > totalSize) break;
      const len = dv.getUint32(cur, false);
      const nameOff = dv.getUint32(cur + 4, false);
      cur += 8;
      const propName = readCStr(offStrings + nameOff);
      if (propName === 'interrupts' && len >= 4 && (len & 3) === 0 && cur + len <= totalSize) {
        const nodeName = stack[stack.length - 1] ?? '/';
        const cells: number[] = [];
        for (let i = 0; i < len; i += 4) {
          cells.push(dv.getUint32(cur + i, false));
        }
        out[nodeName] = cells;
      }
      cur += len;
      cur = (cur + 3) & ~3;
    } else if (token === FDT_END) {
      break;
    }
  }
  return out;
}

export interface LinuxArm64Header {
  valid: boolean;
  magic: number;
  textOffset: bigint;
  imageSize: bigint;
  flags: bigint;
}

/** Parses the standard 64-byte Linux ARM64 kernel `Image` header (`ARM\x64` at offset 0x38). */
export function parseLinuxArm64ImageHeader(bytes: Uint8Array): LinuxArm64Header {
  if (bytes.byteLength < 64) {
    return { valid: false, magic: 0, textOffset: 0n, imageSize: 0n, flags: 0n };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const textOffset = dv.getBigUint64(8, true);
  const imageSize = dv.getBigUint64(16, true);
  const flags = dv.getBigUint64(24, true);
  const magic = dv.getUint32(0x38, true);
  return {
    valid: magic === LINUX_ARM64_IMAGE_MAGIC,
    magic,
    textOffset,
    imageSize,
    flags,
  };
}

/** Helper to wrap raw ARM64 boot code with a valid 64-byte Linux ARM64 `Image` header. */
export function wrapWithLinuxArm64Header(codeWords: Uint32Array, textOffset = 0x80000n): Uint8Array {
  const headerSize = 64;
  const out = new Uint8Array(headerSize + codeWords.byteLength);
  const dv = new DataView(out.buffer);
  // code0: B +0x40 (skip 64-byte header into payload: word offset = 16)
  dv.setUint32(0, 0x1400_0010, true);
  dv.setBigUint64(8, textOffset, true);
  dv.setBigUint64(16, BigInt(out.byteLength), true);
  dv.setUint32(0x38, LINUX_ARM64_IMAGE_MAGIC, true);
  out.set(new Uint8Array(codeWords.buffer, codeWords.byteOffset, codeWords.byteLength), headerSize);
  return out;
}
