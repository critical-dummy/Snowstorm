/**
 * System Timer Controller at 0x1000_0C00
 *
 * Provides a 64-bit monotonic tick counter and a programmable countdown timer
 * (one-shot or periodic) wired to GIC IRQ 1.
 */

import { GicDevice } from './gic';
import { IRQ_ID, TIMER_ID_VALUE, TIMER_REG } from './memoryMap';

export interface TimerState {
  enabled: boolean;
  periodic: boolean;
  irqEnabled: boolean;
  load: number;
  value: number;
  counter: bigint;
  intPending: boolean;
}

const CTRL_ENABLE = 1 << 0;
const CTRL_PERIODIC = 1 << 1;
const CTRL_IRQ_ENABLE = 1 << 2;
const NOMINAL_TICK_HZ = 1_000_000;

export class SystemTimerDevice {
  private ctrl = 0;
  private load = 0;
  private value = 0;
  private counter = 0n;
  private intPending = false;
  private irqAsserted = false;
  private readonly gic: GicDevice;
  private onIrqChange?: (asserted: boolean) => void;

  constructor(gic: GicDevice, onIrqChange?: (asserted: boolean) => void) {
    this.gic = gic;
    this.onIrqChange = onIrqChange;
  }

  public setOnIrqChange(cb: (asserted: boolean) => void): void {
    this.onIrqChange = cb;
  }

  private syncIrqLine(): void {
    const want = this.intPending && (this.ctrl & CTRL_IRQ_ENABLE) !== 0;
    if (want !== this.irqAsserted) {
      this.irqAsserted = want;
      if (want) {
        this.gic.raiseIrq(IRQ_ID.TIMER);
      } else {
        this.gic.clearIrq(IRQ_ID.TIMER);
      }
      this.onIrqChange?.(want);
    }
  }

  public reset(): void {
    this.ctrl = 0;
    this.load = 0;
    this.value = 0;
    this.counter = 0n;
    this.intPending = false;
    this.irqAsserted = false;
    this.gic.clearIrq(IRQ_ID.TIMER);
    this.onIrqChange?.(false);
  }

  public getState(): TimerState {
    return {
      enabled: (this.ctrl & CTRL_ENABLE) !== 0,
      periodic: (this.ctrl & CTRL_PERIODIC) !== 0,
      irqEnabled: (this.ctrl & CTRL_IRQ_ENABLE) !== 0,
      load: this.load >>> 0,
      value: this.value >>> 0,
      counter: this.counter,
      intPending: this.intPending,
    };
  }

  public tick(cycles = 1): void {
    const delta = Math.max(0, Math.floor(cycles));
    if (delta === 0) return;

    this.counter += BigInt(delta);

    if ((this.ctrl & CTRL_ENABLE) === 0 || this.load === 0) {
      return;
    }

    if (this.value > delta) {
      this.value -= delta;
      return;
    }

    // Countdown expired
    this.intPending = true;
    this.syncIrqLine();

    if ((this.ctrl & CTRL_PERIODIC) !== 0) {
      const rem = (delta - this.value) % this.load;
      this.value = (this.load - rem) >>> 0;
    } else {
      this.value = 0;
      this.ctrl &= ~CTRL_ENABLE;
    }
  }

  public read32(offset: number): number {
    switch (offset) {
      case TIMER_REG.ID:
        return TIMER_ID_VALUE;
      case TIMER_REG.CTRL:
        return this.ctrl >>> 0;
      case TIMER_REG.LOAD:
        return this.load >>> 0;
      case TIMER_REG.VALUE:
        return this.value >>> 0;
      case TIMER_REG.COUNTER_LO:
        return Number(this.counter & 0xffff_ffffn) >>> 0;
      case TIMER_REG.COUNTER_HI:
        return Number((this.counter >> 32n) & 0xffff_ffffn) >>> 0;
      case TIMER_REG.INT_STATUS:
        return this.intPending ? 1 : 0;
      case TIMER_REG.TICK_HZ:
        return NOMINAL_TICK_HZ;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case TIMER_REG.CTRL: {
        const wasEnabled = (this.ctrl & CTRL_ENABLE) !== 0;
        this.ctrl = val & 0b111;
        if (!wasEnabled && (this.ctrl & CTRL_ENABLE) !== 0 && this.value === 0) {
          this.value = this.load >>> 0;
        }
        this.syncIrqLine();
        break;
      }
      case TIMER_REG.LOAD:
        this.load = val >>> 0;
        this.value = val >>> 0;
        break;
      case TIMER_REG.INT_CLEAR:
        if ((val & 1) !== 0) {
          this.intPending = false;
          this.syncIrqLine();
        }
        break;
      default:
        break;
    }
  }
}
