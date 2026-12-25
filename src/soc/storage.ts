/**
 * UFS Block Storage Controller MMIO Peripheral at 0x1000_5000
 *
 * Sector-based non-volatile storage (512B x 2048 sectors = 1 MiB) using an
 * in-memory backing image for synchronous CPU DMA transfers, with optional
 * IndexedDB sector persistence callbacks wired in the Web Worker.
 */

import { GicDevice } from './gic';
import {
  IRQ_ID,
  RAM_SIZE,
  STORAGE_CMD,
  STORAGE_ID_VALUE,
  STORAGE_REG,
  STORAGE_SECTOR_COUNT,
  STORAGE_SECTOR_SIZE,
} from './memoryMap';

export const STORAGE_ERR = {
  NONE: 0,
  LBA_OUT_OF_RANGE: 1,
  DMA_OUT_OF_RANGE: 2,
  INVALID_CMD: 3,
} as const;

export type StoragePersistenceState = 'volatile' | 'idle' | 'pending' | 'committed' | 'error';

export interface StorageState {
  enabled: boolean;
  irqEnabled: boolean;
  sectorSize: number;
  sectorCount: number;
  lba: number;
  dmaAddr: number;
  lastError: number;
  intPending: boolean;
  readSectors: number;
  writeSectors: number;
  persistentBacking: boolean;
  persistenceState: StoragePersistenceState;
  persistenceError: string | null;
  pendingWrites: number;
  dirtyLbas: number[];
  failedLbas: number[];
}

const CTRL_ENABLE = 1 << 0;
const CTRL_IRQ_ENABLE = 1 << 1;

const STATUS_READY = 1 << 0;
const STATUS_ERROR = 1 << 2;
const STATUS_PERSISTENT = 1 << 3;
const STATUS_PERSISTENCE_ERROR = 1 << 4;

export class UfsStorageDevice {
  private readonly diskBytes: Uint8Array;
  private readonly gic: GicDevice;
  private ctrl = CTRL_ENABLE | CTRL_IRQ_ENABLE;
  private lba = 0;
  private dmaAddr = 0;
  private lastError: number = STORAGE_ERR.NONE;
  private intPending = false;
  private irqAsserted = false;
  private readSectors = 0;
  private writeSectors = 0;
  private persistentBacking = false;
  private persistenceState: StoragePersistenceState = 'volatile';
  private persistenceError: string | null = null;
  private pendingWrites = 0;
  private hasEverCommitted = false;
  private flushError: string | null = null;
  private readonly sectorGen = new Map<number, number>();
  private readonly committedGen = new Map<number, number>();
  private readonly failedSectors = new Map<number, { lba: number; gen: number; error: string }>();
  private persistChain: Promise<void> = Promise.resolve();
  private onSectorWrite?: (lba: number, data: Uint8Array) => void | Promise<void>;
  private onFlush?: () => void | Promise<void>;
  private onIrqChange?: (asserted: boolean) => void;
  private onPersistenceUpdate?: (state: StorageState) => void;

  constructor(
    gic: GicDevice,
    options?: {
      persistentBacking?: boolean;
      onSectorWrite?: (lba: number, data: Uint8Array) => void | Promise<void>;
      onFlush?: () => void | Promise<void>;
      onIrqChange?: (asserted: boolean) => void;
      onPersistenceUpdate?: (state: StorageState) => void;
    },
  ) {
    this.gic = gic;
    this.diskBytes = new Uint8Array(STORAGE_SECTOR_SIZE * STORAGE_SECTOR_COUNT);
    this.persistentBacking = Boolean(options?.persistentBacking);
    this.persistenceState = this.persistentBacking ? 'idle' : 'volatile';
    this.onSectorWrite = options?.onSectorWrite;
    this.onFlush = options?.onFlush;
    this.onIrqChange = options?.onIrqChange;
    this.onPersistenceUpdate = options?.onPersistenceUpdate;
  }

  public setOnIrqChange(cb: (asserted: boolean) => void): void {
    this.onIrqChange = cb;
  }

  public setOnPersistenceUpdate(cb: (state: StorageState) => void): void {
    this.onPersistenceUpdate = cb;
  }

  /** Awaits all queued non-blocking sector write/flush persistence operations. */
  public flushPersistence(): Promise<void> {
    return this.persistChain;
  }

  private getSortedFailedLbas(): number[] {
    return Array.from(this.failedSectors.keys()).sort((a, b) => a - b);
  }

  private getSortedDirtyLbas(): number[] {
    const dirty = new Set<number>(this.failedSectors.keys());
    for (const [lba, gen] of this.sectorGen.entries()) {
      if (gen > (this.committedGen.get(lba) ?? 0)) {
        dirty.add(lba);
      }
    }
    return Array.from(dirty).sort((a, b) => a - b);
  }

  private recomputePersistenceState(): void {
    if (!this.persistentBacking) {
      this.persistenceState = 'volatile';
      this.persistenceError = null;
      return;
    }

    const failedLbas = this.getSortedFailedLbas();
    if (failedLbas.length > 0 || this.flushError !== null) {
      const parts = failedLbas.map((lba) => this.failedSectors.get(lba)!.error);
      if (this.flushError !== null) {
        parts.push(this.flushError);
      }
      this.persistenceState = 'error';
      this.persistenceError = parts.join('; ');
      return;
    }

    if (this.pendingWrites > 0) {
      this.persistenceState = 'pending';
      this.persistenceError = null;
      return;
    }

    this.persistenceState = this.hasEverCommitted ? 'committed' : 'idle';
    this.persistenceError = null;
  }

  private enqueueSectorWrite(lba: number, data: Uint8Array): void {
    if (!this.persistentBacking || !this.onSectorWrite) {
      this.recomputePersistenceState();
      return;
    }
    const gen = (this.sectorGen.get(lba) ?? 0) + 1;
    this.sectorGen.set(lba, gen);
    this.pendingWrites += 1;
    this.recomputePersistenceState();
    this.onPersistenceUpdate?.(this.getState());

    const writer = this.onSectorWrite;
    this.persistChain = this.persistChain
      .then(() => Promise.resolve().then(() => writer(lba, data)))
      .then(() => {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
        this.hasEverCommitted = true;
        if (gen > (this.committedGen.get(lba) ?? 0)) {
          this.committedGen.set(lba, gen);
        }
        const failed = this.failedSectors.get(lba);
        if (failed && gen >= failed.gen) {
          this.failedSectors.delete(lba);
        }
        this.recomputePersistenceState();
        this.onPersistenceUpdate?.(this.getState());
      })
      .catch((err: unknown) => {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
        const msg = err instanceof Error ? err.message : String(err);
        if (gen >= (this.committedGen.get(lba) ?? 0)) {
          this.failedSectors.set(lba, {
            lba,
            gen,
            error: `write LBA ${lba} failed: ${msg}`,
          });
        }
        this.recomputePersistenceState();
        this.onPersistenceUpdate?.(this.getState());
      });
  }

  private enqueueFlush(): void {
    if (!this.persistentBacking || !this.onFlush) {
      this.recomputePersistenceState();
      return;
    }
    this.pendingWrites += 1;
    this.recomputePersistenceState();
    this.onPersistenceUpdate?.(this.getState());

    const flusher = this.onFlush;
    this.persistChain = this.persistChain
      .then(() => Promise.resolve().then(() => flusher()))
      .then(() => {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
        this.flushError = null;
        this.hasEverCommitted = true;
        this.recomputePersistenceState();
        this.onPersistenceUpdate?.(this.getState());
      })
      .catch((err: unknown) => {
        this.pendingWrites = Math.max(0, this.pendingWrites - 1);
        const msg = err instanceof Error ? err.message : String(err);
        this.flushError = `flush failed: ${msg}`;
        this.recomputePersistenceState();
        this.onPersistenceUpdate?.(this.getState());
      });
  }

  /**
   * Re-persists the latest in-memory bytes for every currently failed dirty LBA
   * (never replaying stale data from older failed writes).
   */
  public retryDirtySectors(): Promise<void> {
    if (!this.persistentBacking || !this.onSectorWrite) {
      return this.persistChain;
    }
    const targetLbas = this.getSortedFailedLbas();
    for (const lba of targetLbas) {
      const offset = lba * STORAGE_SECTOR_SIZE;
      const latestCopy = this.diskBytes.slice(offset, offset + STORAGE_SECTOR_SIZE);
      this.enqueueSectorWrite(lba, latestCopy);
    }
    return this.persistChain;
  }

  private syncIrqLine(): void {
    const want = this.intPending && (this.ctrl & CTRL_IRQ_ENABLE) !== 0;
    if (want !== this.irqAsserted) {
      this.irqAsserted = want;
      if (want) {
        this.gic.raiseIrq(IRQ_ID.STORAGE);
      } else {
        this.gic.clearIrq(IRQ_ID.STORAGE);
      }
      this.onIrqChange?.(want);
    }
  }

  public setPersistenceHooks(options: {
    persistentBacking: boolean;
    onSectorWrite?: (lba: number, data: Uint8Array) => void | Promise<void>;
    onFlush?: () => void | Promise<void>;
  }): void {
    this.persistentBacking = options.persistentBacking;
    this.onSectorWrite = options.onSectorWrite;
    this.onFlush = options.onFlush;
    this.recomputePersistenceState();
    this.onPersistenceUpdate?.(this.getState());
  }

  /** Hydrates a single sector from persistent storage (IndexedDB) into the disk image. */
  public hydrateSector(lba: number, data: Uint8Array): void {
    if (lba < 0 || lba >= STORAGE_SECTOR_COUNT) return;
    if (data.byteLength !== STORAGE_SECTOR_SIZE) return;
    this.diskBytes.set(data, lba * STORAGE_SECTOR_SIZE);
  }

  public readSectorDirect(lba: number): Uint8Array {
    if (lba < 0 || lba >= STORAGE_SECTOR_COUNT) {
      return new Uint8Array(0);
    }
    const offset = lba * STORAGE_SECTOR_SIZE;
    return this.diskBytes.slice(offset, offset + STORAGE_SECTOR_SIZE);
  }

  public writeSectorDirect(lba: number, data: Uint8Array): boolean {
    if (lba < 0 || lba >= STORAGE_SECTOR_COUNT) return false;
    if (data.byteLength !== STORAGE_SECTOR_SIZE) return false;
    const copy = data.slice();
    this.diskBytes.set(copy, lba * STORAGE_SECTOR_SIZE);
    this.writeSectors += 1;
    this.enqueueSectorWrite(lba, copy);
    return true;
  }

  public countReadSector(): void {
    this.readSectors += 1;
  }

  public flushDirect(): void {
    this.enqueueFlush();
  }

  /** Resets controller registers while preserving non-volatile sector contents and persistence diagnostics. */
  public reset(): void {
    this.ctrl = CTRL_ENABLE | CTRL_IRQ_ENABLE;
    this.lba = 0;
    this.dmaAddr = 0;
    this.lastError = STORAGE_ERR.NONE;
    this.intPending = false;
    this.irqAsserted = false;
    this.readSectors = 0;
    this.writeSectors = 0;
    this.gic.clearIrq(IRQ_ID.STORAGE);
    this.onIrqChange?.(false);
  }

  public getState(): StorageState {
    return {
      enabled: (this.ctrl & CTRL_ENABLE) !== 0,
      irqEnabled: (this.ctrl & CTRL_IRQ_ENABLE) !== 0,
      sectorSize: STORAGE_SECTOR_SIZE,
      sectorCount: STORAGE_SECTOR_COUNT,
      lba: this.lba >>> 0,
      dmaAddr: this.dmaAddr >>> 0,
      lastError: this.lastError,
      intPending: this.intPending,
      readSectors: this.readSectors,
      writeSectors: this.writeSectors,
      persistentBacking: this.persistentBacking,
      persistenceState: this.persistenceState,
      persistenceError: this.persistenceError,
      pendingWrites: this.pendingWrites,
      dirtyLbas: this.getSortedDirtyLbas(),
      failedLbas: this.getSortedFailedLbas(),
    };
  }

  public read32(offset: number): number {
    switch (offset) {
      case STORAGE_REG.ID:
        return STORAGE_ID_VALUE;
      case STORAGE_REG.STATUS: {
        let st = STATUS_READY;
        if (this.lastError !== STORAGE_ERR.NONE) st |= STATUS_ERROR;
        if (this.persistentBacking) st |= STATUS_PERSISTENT;
        if (this.persistenceState === 'error') st |= STATUS_PERSISTENCE_ERROR;
        return st;
      }
      case STORAGE_REG.SECTOR_SIZE:
        return STORAGE_SECTOR_SIZE;
      case STORAGE_REG.SECTOR_COUNT:
        return STORAGE_SECTOR_COUNT;
      case STORAGE_REG.LBA:
        return this.lba >>> 0;
      case STORAGE_REG.DMA_ADDR:
        return this.dmaAddr >>> 0;
      case STORAGE_REG.INT_STATUS:
        return this.intPending ? 1 : 0;
      case STORAGE_REG.LAST_ERR:
        return this.lastError;
      case STORAGE_REG.CTRL:
        return this.ctrl >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number, ramBytes: Uint8Array): void {
    const val = value >>> 0;
    switch (offset) {
      case STORAGE_REG.CTRL:
        this.ctrl = val & 0b11;
        this.syncIrqLine();
        break;
      case STORAGE_REG.LBA:
        this.lba = val >>> 0;
        break;
      case STORAGE_REG.DMA_ADDR:
        this.dmaAddr = val >>> 0;
        break;
      case STORAGE_REG.INT_CLEAR:
        if ((val & 1) !== 0) {
          this.intPending = false;
          this.syncIrqLine();
        }
        break;
      case STORAGE_REG.CMD:
        this.executeCommand(val, ramBytes);
        break;
      default:
        break;
    }
  }

  private executeCommand(cmd: number, ramBytes: Uint8Array): void {
    this.lastError = STORAGE_ERR.NONE;

    if ((this.ctrl & CTRL_ENABLE) === 0) {
      this.lastError = STORAGE_ERR.INVALID_CMD;
      return;
    }

    switch (cmd) {
      case STORAGE_CMD.READ: {
        if (this.lba >= STORAGE_SECTOR_COUNT) {
          this.lastError = STORAGE_ERR.LBA_OUT_OF_RANGE;
          break;
        }
        if (this.dmaAddr + STORAGE_SECTOR_SIZE > RAM_SIZE) {
          this.lastError = STORAGE_ERR.DMA_OUT_OF_RANGE;
          break;
        }
        const diskOff = this.lba * STORAGE_SECTOR_SIZE;
        ramBytes.set(this.diskBytes.subarray(diskOff, diskOff + STORAGE_SECTOR_SIZE), this.dmaAddr);
        this.readSectors += 1;
        break;
      }
      case STORAGE_CMD.WRITE: {
        if (this.lba >= STORAGE_SECTOR_COUNT) {
          this.lastError = STORAGE_ERR.LBA_OUT_OF_RANGE;
          break;
        }
        if (this.dmaAddr + STORAGE_SECTOR_SIZE > RAM_SIZE) {
          this.lastError = STORAGE_ERR.DMA_OUT_OF_RANGE;
          break;
        }
        const diskOff = this.lba * STORAGE_SECTOR_SIZE;
        const sectorCopy = ramBytes.slice(this.dmaAddr, this.dmaAddr + STORAGE_SECTOR_SIZE);
        this.diskBytes.set(sectorCopy, diskOff);
        this.writeSectors += 1;
        this.enqueueSectorWrite(this.lba, sectorCopy);
        break;
      }
      case STORAGE_CMD.FLUSH:
        this.enqueueFlush();
        break;
      case STORAGE_CMD.IDENTIFY:
        break;
      default:
        this.lastError = STORAGE_ERR.INVALID_CMD;
        break;
    }

    this.intPending = true;
    this.syncIrqLine();
  }
}
