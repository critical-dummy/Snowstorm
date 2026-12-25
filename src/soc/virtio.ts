/**
 * OASIS VirtIO-MMIO v2 (Modern) Transport + Split Virtqueue DMA Engine
 *
 * Implements standard unmodified Linux/AOSP drivers:
 *   - virtio-blk     @ 0x0A00_0000 (DeviceID=2, SPI 16 / INTID 48) backed by UfsStorageDevice
 *   - virtio-console @ 0x0A00_0200 (DeviceID=3, SPI 17 / INTID 49) backed by Uart0Device
 */

import {
  RAM_SIZE,
  STORAGE_SECTOR_COUNT,
  STORAGE_SECTOR_SIZE,
  VIRTIO_BLK_S,
  VIRTIO_BLK_T,
  VIRTIO_DEV_ID,
  VIRTIO_MMIO_MAGIC,
  VIRTIO_MMIO_REG,
  VIRTIO_MMIO_VERSION,
  VIRTIO_VENDOR_ID,
  VIRTQ_DESC_F,
} from './memoryMap';
import { UfsStorageDevice } from './storage';
import { Uart0Device } from './uart';

const VIRTIO_F_VERSION_1 = 1 << 0; // feature bit 32 (word 1)
const QUEUE_MAX_SIZE = 64;

interface VirtQueueState {
  num: number;
  ready: boolean;
  descAddr: number;
  availAddr: number;
  usedAddr: number;
  lastAvailIdx: number;
}

interface DescEntry {
  addr: number;
  len: number;
  flags: number;
  next: number;
}

function makeQueue(): VirtQueueState {
  return {
    num: 0,
    ready: false,
    descAddr: 0,
    availAddr: 0,
    usedAddr: 0,
    lastAvailIdx: 0,
  };
}

/** Shared VirtIO-MMIO v2 transport base class with Split Virtqueue DMA walker. */
export abstract class VirtioMmioDevice {
  public readonly deviceId: number;
  protected readonly queues: VirtQueueState[];
  protected deviceFeaturesSel = 0;
  protected driverFeaturesSel = 0;
  protected driverFeaturesLo = 0;
  protected driverFeaturesHi = 0;
  protected queueSel = 0;
  protected status = 0;
  protected interruptStatus = 0;
  protected configGeneration = 0;
  protected onIrqChange?: (asserted: boolean) => void;

  constructor(deviceId: number, queueCount: number, onIrqChange?: (asserted: boolean) => void) {
    this.deviceId = deviceId;
    this.queues = Array.from({ length: queueCount }, () => makeQueue());
    this.onIrqChange = onIrqChange;
  }

  public setOnIrqChange(cb: (asserted: boolean) => void): void {
    this.onIrqChange = cb;
  }

  public reset(): void {
    this.deviceFeaturesSel = 0;
    this.driverFeaturesSel = 0;
    this.driverFeaturesLo = 0;
    this.driverFeaturesHi = 0;
    this.queueSel = 0;
    this.status = 0;
    this.interruptStatus = 0;
    this.configGeneration = 0;
    for (const q of this.queues) {
      q.num = 0;
      q.ready = false;
      q.descAddr = 0;
      q.availAddr = 0;
      q.usedAddr = 0;
      q.lastAvailIdx = 0;
    }
    this.onIrqChange?.(false);
  }

  protected getDeviceFeaturesLo(): number {
    return 0;
  }

  protected getDeviceFeaturesHi(): number {
    return VIRTIO_F_VERSION_1; // Mandatory for VirtIO v2 modern devices
  }

  protected abstract readConfig32(offset: number): number;
  protected abstract handleQueueNotify(
    queueIdx: number,
    ramBytes: Uint8Array,
    ramView: DataView,
  ): void;

  protected raiseUsedBufferIrq(): void {
    this.interruptStatus = (this.interruptStatus | 1) >>> 0;
    this.onIrqChange?.(true);
  }

  protected readDesc(ramView: DataView, q: VirtQueueState, idx: number): DescEntry | null {
    const addr = q.descAddr + idx * 16;
    if (addr < 0 || addr + 16 > RAM_SIZE) return null;
    const bufLo = ramView.getUint32(addr, true) >>> 0;
    const len = ramView.getUint32(addr + 8, true) >>> 0;
    const flags = ramView.getUint16(addr + 12, true);
    const next = ramView.getUint16(addr + 14, true);
    return { addr: bufLo, len, flags, next };
  }

  protected readDescChain(ramView: DataView, q: VirtQueueState, headIdx: number): DescEntry[] {
    const chain: DescEntry[] = [];
    let cur = headIdx;
    for (let guard = 0; guard < q.num && guard < QUEUE_MAX_SIZE; guard += 1) {
      const d = this.readDesc(ramView, q, cur);
      if (!d) break;
      chain.push(d);
      if ((d.flags & VIRTQ_DESC_F.NEXT) === 0) break;
      cur = d.next;
    }
    return chain;
  }

  protected popAvailHead(ramView: DataView, q: VirtQueueState): number | null {
    if (!q.ready || q.num === 0 || q.availAddr + 4 > RAM_SIZE) return null;
    const availIdx = ramView.getUint16(q.availAddr + 2, true);
    if (q.lastAvailIdx === availIdx) return null;
    const ringSlot = q.lastAvailIdx % q.num;
    const entryAddr = q.availAddr + 4 + ringSlot * 2;
    if (entryAddr + 2 > RAM_SIZE) return null;
    const head = ramView.getUint16(entryAddr, true);
    q.lastAvailIdx = (q.lastAvailIdx + 1) & 0xffff;
    return head;
  }

  protected pushUsed(ramView: DataView, q: VirtQueueState, headIdx: number, bytesWritten: number): void {
    if (q.num === 0 || q.usedAddr + 4 > RAM_SIZE) return;
    const usedIdx = ramView.getUint16(q.usedAddr + 2, true);
    const slot = usedIdx % q.num;
    const elemAddr = q.usedAddr + 4 + slot * 8;
    if (elemAddr + 8 > RAM_SIZE) return;
    ramView.setUint32(elemAddr, headIdx >>> 0, true);
    ramView.setUint32(elemAddr + 4, bytesWritten >>> 0, true);
    ramView.setUint16(q.usedAddr + 2, (usedIdx + 1) & 0xffff, true);
  }

  public read32(offset: number): number {
    const off = offset >>> 0;
    if (off >= VIRTIO_MMIO_REG.CONFIG) {
      return this.readConfig32(off - VIRTIO_MMIO_REG.CONFIG) >>> 0;
    }
    switch (off) {
      case VIRTIO_MMIO_REG.MAGIC_VALUE:
        return VIRTIO_MMIO_MAGIC;
      case VIRTIO_MMIO_REG.VERSION:
        return VIRTIO_MMIO_VERSION;
      case VIRTIO_MMIO_REG.DEVICE_ID:
        return this.deviceId;
      case VIRTIO_MMIO_REG.VENDOR_ID:
        return VIRTIO_VENDOR_ID;
      case VIRTIO_MMIO_REG.DEVICE_FEATURES:
        return this.deviceFeaturesSel === 0
          ? this.getDeviceFeaturesLo() >>> 0
          : this.deviceFeaturesSel === 1
            ? this.getDeviceFeaturesHi() >>> 0
            : 0;
      case VIRTIO_MMIO_REG.QUEUE_NUM_MAX:
        return this.queueSel < this.queues.length ? QUEUE_MAX_SIZE : 0;
      case VIRTIO_MMIO_REG.QUEUE_READY:
        return this.queues[this.queueSel]?.ready ? 1 : 0;
      case VIRTIO_MMIO_REG.INTERRUPT_STATUS:
        return this.interruptStatus >>> 0;
      case VIRTIO_MMIO_REG.STATUS:
        return this.status >>> 0;
      case VIRTIO_MMIO_REG.CONFIG_GENERATION:
        return this.configGeneration >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number, ramBytes: Uint8Array, ramView: DataView): void {
    const off = offset >>> 0;
    const val = value >>> 0;
    const q = this.queues[this.queueSel];
    switch (off) {
      case VIRTIO_MMIO_REG.DEVICE_FEATURES_SEL:
        this.deviceFeaturesSel = val;
        break;
      case VIRTIO_MMIO_REG.DRIVER_FEATURES:
        if (this.driverFeaturesSel === 0) this.driverFeaturesLo = val;
        else if (this.driverFeaturesSel === 1) this.driverFeaturesHi = val;
        break;
      case VIRTIO_MMIO_REG.DRIVER_FEATURES_SEL:
        this.driverFeaturesSel = val;
        break;
      case VIRTIO_MMIO_REG.QUEUE_SEL:
        this.queueSel = val;
        break;
      case VIRTIO_MMIO_REG.QUEUE_NUM:
        if (q) q.num = Math.min(val, QUEUE_MAX_SIZE);
        break;
      case VIRTIO_MMIO_REG.QUEUE_READY:
        if (q) q.ready = (val & 1) !== 0;
        break;
      case VIRTIO_MMIO_REG.QUEUE_DESC_LOW:
        if (q) q.descAddr = val;
        break;
      case VIRTIO_MMIO_REG.QUEUE_DESC_HIGH:
        break;
      case VIRTIO_MMIO_REG.QUEUE_DRIVER_LOW:
        if (q) q.availAddr = val;
        break;
      case VIRTIO_MMIO_REG.QUEUE_DRIVER_HIGH:
        break;
      case VIRTIO_MMIO_REG.QUEUE_DEVICE_LOW:
        if (q) q.usedAddr = val;
        break;
      case VIRTIO_MMIO_REG.QUEUE_DEVICE_HIGH:
        break;
      case VIRTIO_MMIO_REG.INTERRUPT_ACK:
        this.interruptStatus = (this.interruptStatus & ~val) >>> 0;
        this.onIrqChange?.(this.interruptStatus !== 0);
        break;
      case VIRTIO_MMIO_REG.STATUS:
        if (val === 0) {
          this.reset();
        } else {
          this.status = val & 0xff;
        }
        break;
      case VIRTIO_MMIO_REG.QUEUE_NOTIFY:
        if (val < this.queues.length) {
          this.handleQueueNotify(val, ramBytes, ramView);
        }
        break;
    }
  }
}

/**
 * VirtIO-MMIO v2 Block Device (`virtio-blk`, DeviceID = 2)
 * Wired directly to the SoC's existing `UfsStorageDevice` so legacy UFS MMIO
 * and modern Linux `virtio-blk` share the exact same 512B x 2048 non-volatile volume.
 */
export class VirtioBlkDevice extends VirtioMmioDevice {
  private readonly storage: UfsStorageDevice;
  public requestsProcessed = 0;

  constructor(storage: UfsStorageDevice, onIrqChange?: (asserted: boolean) => void) {
    super(VIRTIO_DEV_ID.BLK, 1, onIrqChange);
    this.storage = storage;
  }

  public override reset(): void {
    super.reset();
    this.requestsProcessed = 0;
  }

  protected override getDeviceFeaturesLo(): number {
    // bit 9 = VIRTIO_BLK_F_FLUSH
    return 1 << 9;
  }

  protected override readConfig32(offset: number): number {
    // virtio_blk_config.capacity (uint64 LE at offset 0x00, in 512-byte sectors)
    if (offset === 0x00) return STORAGE_SECTOR_COUNT >>> 0;
    if (offset === 0x04) return 0;
    // blk_size at offset 0x14
    if (offset === 0x14) return STORAGE_SECTOR_SIZE;
    return 0;
  }

  protected override handleQueueNotify(
    queueIdx: number,
    ramBytes: Uint8Array,
    ramView: DataView,
  ): void {
    if (queueIdx !== 0) return;
    const q = this.queues[0];
    let processedAny = false;

    let head = this.popAvailHead(ramView, q);
    while (head !== null) {
      const chain = this.readDescChain(ramView, q, head);
      let bytesWritten = 0;

      if (chain.length >= 2) {
        const hdr = chain[0];
        const statusDesc = chain[chain.length - 1];
        let reqStatus: number = VIRTIO_BLK_S.IOERR;

        if (hdr.len >= 16 && hdr.addr + 16 <= RAM_SIZE) {
          const reqType = ramView.getUint32(hdr.addr, true) >>> 0;
          const sector = Number(ramView.getBigUint64(hdr.addr + 8, true));
          const dataDescs = chain.slice(1, chain.length - 1);

          if (reqType === VIRTIO_BLK_T.IN) {
            let lba = sector;
            reqStatus = VIRTIO_BLK_S.OK;
            for (const d of dataDescs) {
              if ((d.flags & VIRTQ_DESC_F.WRITE) === 0 || d.addr + d.len > RAM_SIZE) {
                reqStatus = VIRTIO_BLK_S.IOERR;
                break;
              }
              let rem = d.len;
              let off = d.addr;
              while (rem > 0) {
                const sec = this.storage.readSectorDirect(lba);
                if (sec.byteLength === 0) {
                  reqStatus = VIRTIO_BLK_S.IOERR;
                  break;
                }
                const chunk = Math.min(rem, STORAGE_SECTOR_SIZE);
                ramBytes.set(sec.subarray(0, chunk), off);
                this.storage.countReadSector();
                off += chunk;
                rem -= chunk;
                bytesWritten += chunk;
                lba += 1;
              }
              if (reqStatus !== VIRTIO_BLK_S.OK) break;
            }
          } else if (reqType === VIRTIO_BLK_T.OUT) {
            let lba = sector;
            reqStatus = VIRTIO_BLK_S.OK;
            for (const d of dataDescs) {
              if (d.addr + d.len > RAM_SIZE) {
                reqStatus = VIRTIO_BLK_S.IOERR;
                break;
              }
              let rem = d.len;
              let off = d.addr;
              while (rem > 0) {
                const secBuf = new Uint8Array(STORAGE_SECTOR_SIZE);
                const chunk = Math.min(rem, STORAGE_SECTOR_SIZE);
                secBuf.set(ramBytes.subarray(off, off + chunk), 0);
                if (!this.storage.writeSectorDirect(lba, secBuf)) {
                  reqStatus = VIRTIO_BLK_S.IOERR;
                  break;
                }
                off += chunk;
                rem -= chunk;
                lba += 1;
              }
              if (reqStatus !== VIRTIO_BLK_S.OK) break;
            }
          } else if (reqType === VIRTIO_BLK_T.FLUSH) {
            this.storage.flushDirect();
            reqStatus = VIRTIO_BLK_S.OK;
          } else {
            reqStatus = VIRTIO_BLK_S.UNSUPP;
          }
        }

        if (statusDesc.len >= 1 && statusDesc.addr + 1 <= RAM_SIZE) {
          ramBytes[statusDesc.addr] = reqStatus;
          bytesWritten += 1;
        }
      }

      this.pushUsed(ramView, q, head, bytesWritten);
      this.requestsProcessed += 1;
      processedAny = true;
      head = this.popAvailHead(ramView, q);
    }

    if (processedAny) {
      this.raiseUsedBufferIrq();
    }
  }
}

/**
 * VirtIO-MMIO v2 Console Device (`virtio-console`, DeviceID = 3)
 * Queue 0 = RX (host -> guest), Queue 1 = TX (guest -> UART0 console).
 */
export class VirtioConsoleDevice extends VirtioMmioDevice {
  private readonly uart0: Uart0Device;
  public txBytes = 0;
  public rxBytes = 0;

  constructor(uart0: Uart0Device, onIrqChange?: (asserted: boolean) => void) {
    super(VIRTIO_DEV_ID.CONSOLE, 2, onIrqChange);
    this.uart0 = uart0;
  }

  public override reset(): void {
    super.reset();
    this.txBytes = 0;
    this.rxBytes = 0;
  }

  protected override readConfig32(offset: number): number {
    // virtio_console_config: cols (u16=80), rows (u16=24) at offset 0x00
    if (offset === 0x00) return (24 << 16) | 80;
    return 0;
  }

  protected override handleQueueNotify(
    queueIdx: number,
    ramBytes: Uint8Array,
    ramView: DataView,
  ): void {
    const q = this.queues[queueIdx];
    let processedAny = false;

    if (queueIdx === 1) {
      // TX queue (guest -> host UART0 console)
      let head = this.popAvailHead(ramView, q);
      while (head !== null) {
        const chain = this.readDescChain(ramView, q, head);
        for (const d of chain) {
          if (d.addr + d.len > RAM_SIZE) continue;
          for (let i = 0; i < d.len; i += 1) {
            this.uart0.writeTxByteDirect(ramBytes[d.addr + i]);
            this.txBytes += 1;
          }
        }
        this.pushUsed(ramView, q, head, 0);
        processedAny = true;
        head = this.popAvailHead(ramView, q);
      }
    } else if (queueIdx === 0) {
      // RX queue (drain pending UART0 RX bytes into guest-provided write buffers)
      let head = this.popAvailHead(ramView, q);
      while (head !== null) {
        const chain = this.readDescChain(ramView, q, head);
        let written = 0;
        for (const d of chain) {
          if ((d.flags & VIRTQ_DESC_F.WRITE) === 0 || d.addr + d.len > RAM_SIZE) continue;
          for (let i = 0; i < d.len; i += 1) {
            const b = this.uart0.popRxByteDirect();
            if (b === null) break;
            ramBytes[d.addr + i] = b;
            written += 1;
            this.rxBytes += 1;
          }
        }
        this.pushUsed(ramView, q, head, written);
        processedAny = true;
        if (this.uart0.getPendingRxCount() === 0) break;
        head = this.popAvailHead(ramView, q);
      }
    }

    if (processedAny) {
      this.raiseUsedBufferIrq();
    }
  }
}
