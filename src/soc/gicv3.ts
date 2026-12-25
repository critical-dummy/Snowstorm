/**
 * ARM GICv3 Distributor (GICD), per-core Redistributor (GICR), and ICC_* System Register Interface
 *
 * Implements the standard ARMv8 GICv3 architecture required by mainline ARM64 Linux / AOSP kernels:
 *   - GICD @ 0x0800_0000 (64 KiB): PIDR2=0x30, CTLR, TYPER, IGROUPR, ISENABLER/ICENABLER,
 *     ISPENDR/ICPENDR, ISACTIVER/ICACTIVER, IPRIORITYR, ICFGR, IROUTER (64 SPIs: INTID 32..95).
 *   - GICR @ 0x080A_0000 (4 x 128 KiB): RD_base (CTLR, TYPER with Last bit on core 3, WAKER
 *     ProcessorSleep/ChildrenAsleep handshake, PIDR2=0x30) + SGI_base (+0x10000) per-core SGIs/PPIs.
 *   - ICC_* system registers: SRE_EL1/EL2, PMR_EL1, BPR1_EL1, CTLR_EL1, IGRPEN1_EL1,
 *     IAR1_EL1, EOIR1_EL1, RPR_EL1, SGI1R_EL1 (real cross-core IPIs).
 */

import { GICV3_REG, GIC_SPURIOUS_IRQ, SMP_CORE_COUNT, SPI_BASE } from './memoryMap';

const SPI_COUNT = 64; // INTID 32..95
const NUM_WORDS_SPI = SPI_COUNT / 32; // 2 words

export interface GicV3CoreState {
  wakerProcessorSleep: boolean;
  wakerChildrenAsleep: boolean;
  sreEl1: number;
  sreEl2: number;
  pmr: number;
  bpr1: number;
  ctlr: number;
  igrpen1: number;
  igroup0: number;
  isenabler0: number;
  ispendr0: number;
  isactiver0: number;
  priority: Uint8Array;
  icfgr0: number;
  icfgr1: number;
}

export interface GicV3Snapshot {
  enabled: boolean;
  archRev: number;
  pendingCount: number;
  activeCount: number;
  ipiCount: number;
  coresAwake: number;
  highestPendingCore0: number;
}

function createCoreState(): GicV3CoreState {
  const priority = new Uint8Array(32);
  priority.fill(0xa0);
  return {
    wakerProcessorSleep: true,
    wakerChildrenAsleep: true,
    sreEl1: 0x7, // SRE=1, DFB=1, DIB=1 (system register interface always enabled)
    sreEl2: 0xf, // Enable=1, SRE=1, DFB=1, DIB=1
    pmr: 0xff,
    bpr1: 0,
    ctlr: 0,
    igrpen1: 0,
    igroup0: 0xffff_ffff, // Non-secure Group 1 default for Linux
    isenabler0: 0,
    ispendr0: 0,
    isactiver0: 0,
    priority,
    icfgr0: 0,
    icfgr1: 0,
  };
}

export class GicV3Device {
  private readonly coreCount: number;
  private gicdCtlr = 0; // bit0=EnableGrp0, bit1=EnableGrp1NS, bit4=ARE_NS
  private readonly igroupr = new Uint32Array(NUM_WORDS_SPI);
  private readonly isenabler = new Uint32Array(NUM_WORDS_SPI);
  private readonly ispendr = new Uint32Array(NUM_WORDS_SPI);
  private readonly isactiver = new Uint32Array(NUM_WORDS_SPI);
  private readonly spiPriority = new Uint8Array(SPI_COUNT);
  private readonly icfgr = new Uint32Array(NUM_WORDS_SPI * 2);
  private readonly irouter = new BigUint64Array(SPI_COUNT);
  private readonly cores: GicV3CoreState[] = [];
  private ipiCount = 0;
  private onIrqStateChange?: (coreId: number, hasPending: boolean) => void;

  constructor(
    coreCount = SMP_CORE_COUNT,
    onIrqStateChange?: (coreId: number, hasPending: boolean) => void,
  ) {
    this.coreCount = coreCount;
    this.onIrqStateChange = onIrqStateChange;
    this.reset();
  }

  public setOnIrqStateChange(cb: (coreId: number, hasPending: boolean) => void): void {
    this.onIrqStateChange = cb;
  }

  public reset(): void {
    this.gicdCtlr = 0x10; // ARE_NS (bit 4) set
    this.igroupr.fill(0xffff_ffff);
    this.isenabler.fill(0);
    this.ispendr.fill(0);
    this.isactiver.fill(0);
    this.spiPriority.fill(0xa0);
    this.icfgr.fill(0);
    this.irouter.fill(0n);
    this.ipiCount = 0;
    this.cores.length = 0;
    for (let i = 0; i < this.coreCount; i += 1) {
      this.cores.push(createCoreState());
    }
  }

  private getCore(coreId: number): GicV3CoreState {
    return this.cores[Math.max(0, Math.min(this.coreCount - 1, coreId))];
  }

  private notifyCore(coreId: number): void {
    this.onIrqStateChange?.(coreId, this.hasPendingIrq(coreId));
  }

  private notifyAll(): void {
    for (let c = 0; c < this.coreCount; c += 1) {
      this.notifyCore(c);
    }
  }

  // ── External peripheral interrupt lines ──

  public raisePpi(coreId: number, intid: number): void {
    if (intid < 0 || intid >= 32) return;
    const st = this.getCore(coreId);
    const bit = 1 << intid;
    if ((st.ispendr0 & bit) === 0) {
      st.ispendr0 = (st.ispendr0 | bit) >>> 0;
      this.notifyCore(coreId);
    }
  }

  public clearPpi(coreId: number, intid: number): void {
    if (intid < 0 || intid >= 32) return;
    const st = this.getCore(coreId);
    const bit = 1 << intid;
    if ((st.ispendr0 & bit) !== 0) {
      st.ispendr0 = (st.ispendr0 & ~bit) >>> 0;
      this.notifyCore(coreId);
    }
  }

  public raiseSpi(intid: number): void {
    const idx = intid - SPI_BASE;
    if (idx < 0 || idx >= SPI_COUNT) return;
    const w = idx >>> 5;
    const bit = 1 << (idx & 31);
    if ((this.ispendr[w] & bit) === 0) {
      this.ispendr[w] = (this.ispendr[w] | bit) >>> 0;
      const targetCore = Number(this.irouter[idx] & 0xffn) % this.coreCount;
      this.notifyCore(targetCore);
    }
  }

  public clearSpi(intid: number): void {
    const idx = intid - SPI_BASE;
    if (idx < 0 || idx >= SPI_COUNT) return;
    const w = idx >>> 5;
    const bit = 1 << (idx & 31);
    if ((this.ispendr[w] & bit) !== 0) {
      this.ispendr[w] = (this.ispendr[w] & ~bit) >>> 0;
      const targetCore = Number(this.irouter[idx] & 0xffn) % this.coreCount;
      this.notifyCore(targetCore);
    }
  }

  private getHighestPending(coreId: number): { intid: number; prio: number } {
    const st = this.getCore(coreId);
    if ((st.igrpen1 & 1) === 0) {
      return { intid: GIC_SPURIOUS_IRQ, prio: 0xff };
    }

    let bestIntid = GIC_SPURIOUS_IRQ;
    let bestPrio = st.pmr & 0xff;

    // SGIs (0..15) and PPIs (16..31) — gated by Redistributor ISENABLER0
    const localPend = (st.ispendr0 & st.isenabler0 & ~st.isactiver0) >>> 0;
    if (localPend !== 0) {
      for (let id = 0; id < 32; id += 1) {
        if ((localPend & (1 << id)) !== 0) {
          const p = st.priority[id];
          if (p < bestPrio) {
            bestPrio = p;
            bestIntid = id;
          }
        }
      }
    }

    // SPIs (32..95) — gated by Distributor EnableGrp1NS (bit 1) or EnableGrp1 (bit 0)
    const distGrp1On = (this.gicdCtlr & 0b11) !== 0;
    if (distGrp1On) {
      for (let w = 0; w < NUM_WORDS_SPI; w += 1) {
        const mask = (this.ispendr[w] & this.isenabler[w] & ~this.isactiver[w]) >>> 0;
        if (mask === 0) continue;
        for (let b = 0; b < 32; b += 1) {
          if ((mask & (1 << b)) === 0) continue;
          const idx = w * 32 + b;
          const targetCore = Number(this.irouter[idx] & 0xffn) % this.coreCount;
          if (targetCore !== coreId) continue;
          const p = this.spiPriority[idx];
          if (p < bestPrio) {
            bestPrio = p;
            bestIntid = SPI_BASE + idx;
          }
        }
      }
    }

    return { intid: bestIntid, prio: bestPrio };
  }

  public hasPendingIrq(coreId: number): boolean {
    return this.getHighestPending(coreId).intid !== GIC_SPURIOUS_IRQ;
  }

  public acknowledgeIrq(coreId: number): number {
    const { intid } = this.getHighestPending(coreId);
    if (intid === GIC_SPURIOUS_IRQ) return GIC_SPURIOUS_IRQ;

    if (intid < 32) {
      const st = this.getCore(coreId);
      const bit = 1 << intid;
      st.ispendr0 = (st.ispendr0 & ~bit) >>> 0;
      st.isactiver0 = (st.isactiver0 | bit) >>> 0;
    } else {
      const idx = intid - SPI_BASE;
      const w = idx >>> 5;
      const bit = 1 << (idx & 31);
      this.ispendr[w] = (this.ispendr[w] & ~bit) >>> 0;
      this.isactiver[w] = (this.isactiver[w] | bit) >>> 0;
    }
    this.notifyCore(coreId);
    return intid;
  }

  public endOfInterrupt(coreId: number, intid: number): void {
    const id = intid & 0x3ff;
    if (id === GIC_SPURIOUS_IRQ) return;
    if (id < 32) {
      const st = this.getCore(coreId);
      st.isactiver0 = (st.isactiver0 & ~(1 << id)) >>> 0;
    } else {
      const idx = id - SPI_BASE;
      if (idx >= 0 && idx < SPI_COUNT) {
        const w = idx >>> 5;
        this.isactiver[w] = (this.isactiver[w] & ~(1 << (idx & 31))) >>> 0;
      }
    }
    this.notifyCore(coreId);
  }

  public sendSgi(value: bigint, sourceCoreId: number): void {
    const intid = Number((value >> 24n) & 0xfn); // [27:24] INTID 0..15
    const irm = (value & (1n << 40n)) !== 0n; // [40] Interrupt Routing Mode
    const targetList = Number(value & 0xffffn);
    const bit = 1 << intid;
    let delivered = false;

    for (let c = 0; c < this.coreCount; c += 1) {
      const hit = irm ? c !== sourceCoreId : (targetList & (1 << c)) !== 0;
      if (hit) {
        const st = this.cores[c];
        st.ispendr0 = (st.ispendr0 | bit) >>> 0;
        delivered = true;
        this.notifyCore(c);
      }
    }
    if (delivered) {
      this.ipiCount += 1;
    }
  }

  // ── ICC_* System Register Read / Write ──

  public readIccReg(name: string, coreId: number): bigint {
    const st = this.getCore(coreId);
    switch (name) {
      case 'ICC_SRE_EL1':
        return BigInt(st.sreEl1);
      case 'ICC_SRE_EL2':
        return BigInt(st.sreEl2);
      case 'ICC_PMR_EL1':
        return BigInt(st.pmr);
      case 'ICC_BPR1_EL1':
        return BigInt(st.bpr1);
      case 'ICC_CTLR_EL1':
        return BigInt(st.ctlr);
      case 'ICC_IGRPEN1_EL1':
        return BigInt(st.igrpen1);
      case 'ICC_IAR1_EL1':
        return BigInt(this.acknowledgeIrq(coreId));
      case 'ICC_RPR_EL1': {
        // Return highest active priority, or idle 0xFF
        let best = 0xff;
        for (let i = 0; i < 32; i += 1) {
          if ((st.isactiver0 & (1 << i)) !== 0 && st.priority[i] < best) {
            best = st.priority[i];
          }
        }
        for (let idx = 0; idx < SPI_COUNT; idx += 1) {
          if ((this.isactiver[idx >>> 5] & (1 << (idx & 31))) !== 0 && this.spiPriority[idx] < best) {
            best = this.spiPriority[idx];
          }
        }
        return BigInt(best);
      }
      default:
        return 0n;
    }
  }

  public writeIccReg(name: string, coreId: number, value: bigint): void {
    const st = this.getCore(coreId);
    const val32 = Number(value & 0xffff_ffffn) >>> 0;
    switch (name) {
      case 'ICC_SRE_EL1':
        // Keep SRE=1 latched in our GICv3-only hardware
        st.sreEl1 = (val32 | 0x1) & 0x7;
        break;
      case 'ICC_SRE_EL2':
        st.sreEl2 = (val32 | 0x1) & 0xf;
        break;
      case 'ICC_PMR_EL1':
        st.pmr = val32 & 0xff;
        this.notifyCore(coreId);
        break;
      case 'ICC_BPR1_EL1':
        st.bpr1 = val32 & 0x7;
        break;
      case 'ICC_CTLR_EL1':
        st.ctlr = val32 & 0x3;
        break;
      case 'ICC_IGRPEN1_EL1':
        st.igrpen1 = val32 & 0x1;
        this.notifyCore(coreId);
        break;
      case 'ICC_EOIR1_EL1':
        this.endOfInterrupt(coreId, val32);
        break;
      case 'ICC_SGI1R_EL1':
        this.sendSgi(value, coreId);
        break;
    }
  }

  // ── GICD Distributor MMIO (0x0800_0000, 64 KiB) ──

  public readGicd32(offset: number): number {
    const off = offset >>> 0;
    if (off === GICV3_REG.GICD_CTLR) return this.gicdCtlr >>> 0;
    if (off === GICV3_REG.GICD_TYPER) {
      // ITLinesNumber = ((32 + SPI_COUNT) / 32) - 1 = 2 (supports up to INTID 95), Affinity3=0
      const itLines = (32 + SPI_COUNT) / 32 - 1;
      return (itLines & 0x1f) >>> 0;
    }
    if (off === GICV3_REG.GICD_IIDR) return 0x0402_043b; // ARM GICv3 implementer
    if (off === GICV3_REG.GICD_PIDR2) return 0x30; // ArchRev = 3 (GICv3)

    // IGROUPR (0x0080..)
    if (off >= GICV3_REG.GICD_IGROUPR0 && off < GICV3_REG.GICD_IGROUPR0 + 32) {
      const idx = (off - GICV3_REG.GICD_IGROUPR0) >>> 2;
      if (idx === 0) return 0xffff_ffff;
      return idx - 1 < NUM_WORDS_SPI ? this.igroupr[idx - 1] >>> 0 : 0;
    }
    // ISENABLER / ICENABLER
    if (off >= GICV3_REG.GICD_ISENABLER0 && off < GICV3_REG.GICD_ISENABLER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISENABLER0) >>> 2;
      return idx >= 1 && idx - 1 < NUM_WORDS_SPI ? this.isenabler[idx - 1] >>> 0 : 0;
    }
    if (off >= GICV3_REG.GICD_ICENABLER0 && off < GICV3_REG.GICD_ICENABLER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ICENABLER0) >>> 2;
      return idx >= 1 && idx - 1 < NUM_WORDS_SPI ? this.isenabler[idx - 1] >>> 0 : 0;
    }
    // ISPENDR / ICPENDR
    if (off >= GICV3_REG.GICD_ISPENDR0 && off < GICV3_REG.GICD_ISPENDR0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISPENDR0) >>> 2;
      return idx >= 1 && idx - 1 < NUM_WORDS_SPI ? this.ispendr[idx - 1] >>> 0 : 0;
    }
    if (off >= GICV3_REG.GICD_ICPENDR0 && off < GICV3_REG.GICD_ICPENDR0 + 32) {
      const idx = (off - GICV3_REG.GICD_ICPENDR0) >>> 2;
      return idx >= 1 && idx - 1 < NUM_WORDS_SPI ? this.ispendr[idx - 1] >>> 0 : 0;
    }
    // ISACTIVER / ICACTIVER
    if (off >= GICV3_REG.GICD_ISACTIVER0 && off < GICV3_REG.GICD_ISACTIVER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISACTIVER0) >>> 2;
      return idx >= 1 && idx - 1 < NUM_WORDS_SPI ? this.isactiver[idx - 1] >>> 0 : 0;
    }
    // IPRIORITYR (0x0400.., 1 byte per INTID)
    if (off >= GICV3_REG.GICD_IPRIORITYR && off < GICV3_REG.GICD_IPRIORITYR + 128) {
      const baseId = off - GICV3_REG.GICD_IPRIORITYR;
      let val = 0;
      for (let i = 0; i < 4; i += 1) {
        const id = baseId + i;
        const b = id >= SPI_BASE && id - SPI_BASE < SPI_COUNT ? this.spiPriority[id - SPI_BASE] : 0xa0;
        val |= b << (i * 8);
      }
      return val >>> 0;
    }
    // ICFGR (0x0C00..)
    if (off >= GICV3_REG.GICD_ICFGR && off < GICV3_REG.GICD_ICFGR + 32) {
      const idx = (off - GICV3_REG.GICD_ICFGR) >>> 2;
      return idx >= 2 && idx - 2 < this.icfgr.length ? this.icfgr[idx - 2] >>> 0 : 0;
    }
    // IROUTER (0x6000.., 8 bytes per INTID starting at SPI 32 -> 0x6100)
    if (off >= GICV3_REG.GICD_IROUTER + 0x100 && off < GICV3_REG.GICD_IROUTER + 0x100 + SPI_COUNT * 8) {
      const rel = off - (GICV3_REG.GICD_IROUTER + 0x100);
      const idx = rel >>> 3;
      const isHi = (rel & 4) !== 0;
      return Number(isHi ? (this.irouter[idx] >> 32n) & 0xffff_ffffn : this.irouter[idx] & 0xffff_ffffn) >>> 0;
    }
    return 0;
  }

  public writeGicd32(offset: number, value: number): void {
    const off = offset >>> 0;
    const val = value >>> 0;
    if (off === GICV3_REG.GICD_CTLR) {
      // Preserve ARE_NS (bit 4)
      this.gicdCtlr = ((val & 0x3) | 0x10) >>> 0;
      this.notifyAll();
      return;
    }
    if (off >= GICV3_REG.GICD_IGROUPR0 && off < GICV3_REG.GICD_IGROUPR0 + 32) {
      const idx = (off - GICV3_REG.GICD_IGROUPR0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) this.igroupr[idx - 1] = val;
      return;
    }
    if (off >= GICV3_REG.GICD_ISENABLER0 && off < GICV3_REG.GICD_ISENABLER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISENABLER0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) {
        this.isenabler[idx - 1] = (this.isenabler[idx - 1] | val) >>> 0;
        this.notifyAll();
      }
      return;
    }
    if (off >= GICV3_REG.GICD_ICENABLER0 && off < GICV3_REG.GICD_ICENABLER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ICENABLER0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) {
        this.isenabler[idx - 1] = (this.isenabler[idx - 1] & ~val) >>> 0;
        this.notifyAll();
      }
      return;
    }
    if (off >= GICV3_REG.GICD_ISPENDR0 && off < GICV3_REG.GICD_ISPENDR0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISPENDR0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) {
        this.ispendr[idx - 1] = (this.ispendr[idx - 1] | val) >>> 0;
        this.notifyAll();
      }
      return;
    }
    if (off >= GICV3_REG.GICD_ICPENDR0 && off < GICV3_REG.GICD_ICPENDR0 + 32) {
      const idx = (off - GICV3_REG.GICD_ICPENDR0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) {
        this.ispendr[idx - 1] = (this.ispendr[idx - 1] & ~val) >>> 0;
        this.notifyAll();
      }
      return;
    }
    if (off >= GICV3_REG.GICD_ISACTIVER0 && off < GICV3_REG.GICD_ISACTIVER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ISACTIVER0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) this.isactiver[idx - 1] = (this.isactiver[idx - 1] | val) >>> 0;
      return;
    }
    if (off >= GICV3_REG.GICD_ICACTIVER0 && off < GICV3_REG.GICD_ICACTIVER0 + 32) {
      const idx = (off - GICV3_REG.GICD_ICACTIVER0) >>> 2;
      if (idx >= 1 && idx - 1 < NUM_WORDS_SPI) this.isactiver[idx - 1] = (this.isactiver[idx - 1] & ~val) >>> 0;
      return;
    }
    if (off >= GICV3_REG.GICD_IPRIORITYR && off < GICV3_REG.GICD_IPRIORITYR + 128) {
      const baseId = off - GICV3_REG.GICD_IPRIORITYR;
      for (let i = 0; i < 4; i += 1) {
        const id = baseId + i;
        if (id >= SPI_BASE && id - SPI_BASE < SPI_COUNT) {
          this.spiPriority[id - SPI_BASE] = (val >>> (i * 8)) & 0xff;
        }
      }
      return;
    }
    if (off >= GICV3_REG.GICD_ICFGR && off < GICV3_REG.GICD_ICFGR + 32) {
      const idx = (off - GICV3_REG.GICD_ICFGR) >>> 2;
      if (idx >= 2 && idx - 2 < this.icfgr.length) this.icfgr[idx - 2] = val;
      return;
    }
    if (off >= GICV3_REG.GICD_IROUTER + 0x100 && off < GICV3_REG.GICD_IROUTER + 0x100 + SPI_COUNT * 8) {
      const rel = off - (GICV3_REG.GICD_IROUTER + 0x100);
      const idx = rel >>> 3;
      const isHi = (rel & 4) !== 0;
      const cur = this.irouter[idx];
      this.irouter[idx] = isHi
        ? (cur & 0xffff_ffffn) | (BigInt(val) << 32n)
        : (cur & 0xffff_ffff_0000_0000n) | BigInt(val);
    }
  }

  // ── GICR Redistributor MMIO (0x080A_0000, stride 0x20000 per core) ──

  public readGicr32(coreId: number, offset: number): number {
    const st = this.getCore(coreId);
    const off = offset >>> 0;

    // RD_base (+0x00000)
    if (off === GICV3_REG.GICR_CTLR) return 0;
    if (off === GICV3_REG.GICR_IIDR) return 0x0402_043b;
    if (off === GICV3_REG.GICR_TYPER) {
      // bit 4 = Last on final redistributor; bits [23:8] = ProcessorNumber
      const isLast = coreId === this.coreCount - 1 ? 1 << 4 : 0;
      return (isLast | ((coreId & 0xffff) << 8)) >>> 0;
    }
    if (off === GICV3_REG.GICR_TYPER + 4) {
      // Upper 32 bits: Affinity value = coreId in Aff0 (bits [39:32] -> hi word bits [7:0])
      return coreId & 0xff;
    }
    if (off === GICV3_REG.GICR_WAKER) {
      return ((st.wakerProcessorSleep ? 1 << 1 : 0) | (st.wakerChildrenAsleep ? 1 << 2 : 0)) >>> 0;
    }
    if (off === GICV3_REG.GICR_PIDR2) return 0x30; // ArchRev = 3 (GICv3)

    // SGI_base (+0x10000)
    if (off === GICV3_REG.GICR_IGROUPR0) return st.igroup0 >>> 0;
    if (off === GICV3_REG.GICR_ISENABLER0 || off === GICV3_REG.GICR_ICENABLER0) return st.isenabler0 >>> 0;
    if (off === GICV3_REG.GICR_ISPENDR0 || off === GICV3_REG.GICR_ICPENDR0) return st.ispendr0 >>> 0;
    if (off === GICV3_REG.GICR_ISACTIVER0 || off === GICV3_REG.GICR_ICACTIVER0) return st.isactiver0 >>> 0;
    if (off >= GICV3_REG.GICR_IPRIORITYR && off < GICV3_REG.GICR_IPRIORITYR + 32) {
      const base = off - GICV3_REG.GICR_IPRIORITYR;
      return (
        (st.priority[base] |
          (st.priority[base + 1] << 8) |
          (st.priority[base + 2] << 16) |
          (st.priority[base + 3] << 24)) >>>
        0
      );
    }
    if (off === GICV3_REG.GICR_ICFGR0) return st.icfgr0 >>> 0;
    if (off === GICV3_REG.GICR_ICFGR1) return st.icfgr1 >>> 0;
    return 0;
  }

  public writeGicr32(coreId: number, offset: number, value: number): void {
    const st = this.getCore(coreId);
    const off = offset >>> 0;
    const val = value >>> 0;

    if (off === GICV3_REG.GICR_WAKER) {
      // Standard ARMv8 Linux wakeup handshake: clearing ProcessorSleep (bit 1) clears ChildrenAsleep (bit 2)
      st.wakerProcessorSleep = (val & (1 << 1)) !== 0;
      st.wakerChildrenAsleep = st.wakerProcessorSleep;
      return;
    }
    if (off === GICV3_REG.GICR_IGROUPR0) {
      st.igroup0 = val;
      return;
    }
    if (off === GICV3_REG.GICR_ISENABLER0) {
      st.isenabler0 = (st.isenabler0 | val) >>> 0;
      this.notifyCore(coreId);
      return;
    }
    if (off === GICV3_REG.GICR_ICENABLER0) {
      st.isenabler0 = (st.isenabler0 & ~val) >>> 0;
      this.notifyCore(coreId);
      return;
    }
    if (off === GICV3_REG.GICR_ISPENDR0) {
      st.ispendr0 = (st.ispendr0 | val) >>> 0;
      this.notifyCore(coreId);
      return;
    }
    if (off === GICV3_REG.GICR_ICPENDR0) {
      st.ispendr0 = (st.ispendr0 & ~val) >>> 0;
      this.notifyCore(coreId);
      return;
    }
    if (off === GICV3_REG.GICR_ISACTIVER0) {
      st.isactiver0 = (st.isactiver0 | val) >>> 0;
      return;
    }
    if (off === GICV3_REG.GICR_ICACTIVER0) {
      st.isactiver0 = (st.isactiver0 & ~val) >>> 0;
      return;
    }
    if (off >= GICV3_REG.GICR_IPRIORITYR && off < GICV3_REG.GICR_IPRIORITYR + 32) {
      const base = off - GICV3_REG.GICR_IPRIORITYR;
      for (let i = 0; i < 4; i += 1) {
        st.priority[base + i] = (val >>> (i * 8)) & 0xff;
      }
      return;
    }
    if (off === GICV3_REG.GICR_ICFGR0) st.icfgr0 = val;
    if (off === GICV3_REG.GICR_ICFGR1) st.icfgr1 = val;
  }

  public getSnapshot(): GicV3Snapshot {
    let pendingCount = 0;
    let activeCount = 0;
    let coresAwake = 0;
    for (const c of this.cores) {
      if (!c.wakerProcessorSleep) coresAwake += 1;
      for (let i = 0; i < 32; i += 1) {
        if ((c.ispendr0 & (1 << i)) !== 0) pendingCount += 1;
        if ((c.isactiver0 & (1 << i)) !== 0) activeCount += 1;
      }
    }
    for (let w = 0; w < NUM_WORDS_SPI; w += 1) {
      for (let b = 0; b < 32; b += 1) {
        if ((this.ispendr[w] & (1 << b)) !== 0) pendingCount += 1;
        if ((this.isactiver[w] & (1 << b)) !== 0) activeCount += 1;
      }
    }
    return {
      enabled: (this.gicdCtlr & 0b11) !== 0,
      archRev: 3,
      pendingCount,
      activeCount,
      ipiCount: this.ipiCount,
      coresAwake,
      highestPendingCore0: this.getHighestPending(0).intid,
    };
  }
}
