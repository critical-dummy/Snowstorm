/**
 * GIC (Generic Interrupt Controller) — GICv2-inspired MMIO Router at 0x1000_0800
 *
 * Routes peripheral hardware interrupts (Timer, UART0, Touch, UFS Storage, etc.)
 * to the CPU core with distributor enable/pending masks and CPU IAR/EOIR handshake.
 */

import { GIC_REG, GIC_SPURIOUS_IRQ, SMP_CORE_COUNT } from './memoryMap';

const MAX_IRQS = 32;

export interface GicState {
  distributorEnabled: boolean;
  cpuEnabled: boolean;
  enableMask: number;
  pendingMask: number;
  activeMask: number;
}

export class GicDevice {
  private distributorEnabled = false;
  private cpuEnabled = false;
  private enableMask = 0;
  private pendingMask = 0;
  private activeMask = 0;
  private onIrqStateChange?: (hasPending: boolean) => void;

  constructor(onIrqStateChange?: (hasPending: boolean) => void) {
    this.onIrqStateChange = onIrqStateChange;
  }

  public setOnIrqStateChange(cb: (hasPending: boolean) => void): void {
    this.onIrqStateChange = cb;
  }

  public reset(): void {
    this.distributorEnabled = false;
    this.cpuEnabled = false;
    this.enableMask = 0;
    this.pendingMask = 0;
    this.activeMask = 0;
  }

  public getState(): GicState {
    return {
      distributorEnabled: this.distributorEnabled,
      cpuEnabled: this.cpuEnabled,
      enableMask: this.enableMask >>> 0,
      pendingMask: this.pendingMask >>> 0,
      activeMask: this.activeMask >>> 0,
    };
  }

  public raiseIrq(irqId: number): void {
    if (irqId < 0 || irqId >= MAX_IRQS) return;
    const bit = (1 << irqId) >>> 0;
    this.pendingMask = (this.pendingMask | bit) >>> 0;
    if (this.hasPendingIrq()) {
      this.onIrqStateChange?.(true);
    }
  }

  public clearIrq(irqId: number): void {
    if (irqId < 0 || irqId >= MAX_IRQS) return;
    const bit = (1 << irqId) >>> 0;
    this.pendingMask = (this.pendingMask & ~bit) >>> 0;
  }

  private highestPendingEnabledIrq(): number {
    if (!this.distributorEnabled || !this.cpuEnabled) {
      return GIC_SPURIOUS_IRQ;
    }
    const candidates = (this.pendingMask & this.enableMask & ~this.activeMask) >>> 0;
    if (candidates === 0) {
      return GIC_SPURIOUS_IRQ;
    }
    // Lowest IRQ ID has highest priority (1 = Timer, 2 = UART0, 3 = Touch, 4 = Storage)
    for (let id = 0; id < MAX_IRQS; id += 1) {
      if ((candidates & (1 << id)) !== 0) {
        return id;
      }
    }
    return GIC_SPURIOUS_IRQ;
  }

  public hasPendingIrq(): boolean {
    return this.highestPendingEnabledIrq() !== GIC_SPURIOUS_IRQ;
  }

  public acknowledge(): number {
    const id = this.highestPendingEnabledIrq();
    if (id !== GIC_SPURIOUS_IRQ) {
      const bit = (1 << id) >>> 0;
      this.activeMask = (this.activeMask | bit) >>> 0;
      this.pendingMask = (this.pendingMask & ~bit) >>> 0;
    }
    return id;
  }

  public endOfInterrupt(irqId: number): void {
    const id = irqId & 0x3ff;
    if (id >= MAX_IRQS) return;
    const bit = (1 << id) >>> 0;
    this.activeMask = (this.activeMask & ~bit) >>> 0;
    if (this.hasPendingIrq()) {
      this.onIrqStateChange?.(true);
    }
  }

  public read32(offset: number): number {
    switch (offset) {
      case GIC_REG.GICD_CTLR:
        return this.distributorEnabled ? 1 : 0;
      case GIC_REG.GICD_TYPER:
        return (((SMP_CORE_COUNT - 1) & 0x7) << 5) | 0x1; // 4 CPU interfaces, 64 IRQ lines (ITLinesNumber=1)
      case GIC_REG.GICD_ISENABLER0:
      case GIC_REG.GICD_ICENABLER0:
        return this.enableMask >>> 0;
      case GIC_REG.GICD_ISPENDR0:
      case GIC_REG.GICD_ICPENDR0:
        return this.pendingMask >>> 0;
      case GIC_REG.GICD_ISACTIVER0:
        return this.activeMask >>> 0;
      case GIC_REG.GICC_CTLR:
        return this.cpuEnabled ? 1 : 0;
      case GIC_REG.GICC_IAR:
        return this.acknowledge();
      case GIC_REG.GICC_HPPIR:
        return this.highestPendingEnabledIrq();
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case GIC_REG.GICD_CTLR:
        this.distributorEnabled = (val & 1) !== 0;
        if (this.hasPendingIrq()) {
          this.onIrqStateChange?.(true);
        }
        break;
      case GIC_REG.GICD_ISENABLER0:
        this.enableMask = (this.enableMask | val) >>> 0;
        if (this.hasPendingIrq()) {
          this.onIrqStateChange?.(true);
        }
        break;
      case GIC_REG.GICD_ICENABLER0:
        this.enableMask = (this.enableMask & ~val) >>> 0;
        break;
      case GIC_REG.GICD_ISPENDR0:
        this.pendingMask = (this.pendingMask | val) >>> 0;
        if (this.hasPendingIrq()) {
          this.onIrqStateChange?.(true);
        }
        break;
      case GIC_REG.GICD_ICPENDR0:
        this.pendingMask = (this.pendingMask & ~val) >>> 0;
        break;
      case GIC_REG.GICC_CTLR:
        this.cpuEnabled = (val & 1) !== 0;
        if (this.hasPendingIrq()) {
          this.onIrqStateChange?.(true);
        }
        break;
      case GIC_REG.GICC_EOIR:
        this.endOfInterrupt(val);
        break;
      default:
        break;
    }
  }
}
