/**
 * Touchscreen Controller MMIO Peripheral at 0x1000_3000
 *
 * Latches pointer/touch (X, Y, STATE) events from the Display Framebuffer canvas
 * and raises GIC IRQ 3 when enabled.
 */

import { GicDevice } from './gic';
import {
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  IRQ_ID,
  TOUCH_ID_VALUE,
  TOUCH_REG,
  TOUCH_STATE,
} from './memoryMap';

export type TouchEventState = (typeof TOUCH_STATE)[keyof typeof TOUCH_STATE];

export interface TouchControllerState {
  enabled: boolean;
  irqEnabled: boolean;
  x: number;
  y: number;
  state: TouchEventState;
  eventCount: number;
  intPending: boolean;
}

const CTRL_ENABLE = 1 << 0;
const CTRL_IRQ_ENABLE = 1 << 1;

export class TouchController {
  private ctrl = CTRL_ENABLE | CTRL_IRQ_ENABLE;
  private x = 0;
  private y = 0;
  private state: TouchEventState = TOUCH_STATE.UP;
  private eventCount = 0;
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
        this.gic.raiseIrq(IRQ_ID.TOUCH);
      } else {
        this.gic.clearIrq(IRQ_ID.TOUCH);
      }
      this.onIrqChange?.(want);
    }
  }

  public reset(): void {
    this.ctrl = CTRL_ENABLE | CTRL_IRQ_ENABLE;
    this.x = 0;
    this.y = 0;
    this.state = TOUCH_STATE.UP;
    this.eventCount = 0;
    this.intPending = false;
    this.irqAsserted = false;
    this.gic.clearIrq(IRQ_ID.TOUCH);
    this.onIrqChange?.(false);
  }

  public getState(): TouchControllerState {
    return {
      enabled: (this.ctrl & CTRL_ENABLE) !== 0,
      irqEnabled: (this.ctrl & CTRL_IRQ_ENABLE) !== 0,
      x: this.x,
      y: this.y,
      state: this.state,
      eventCount: this.eventCount,
      intPending: this.intPending,
    };
  }

  public pushEvent(
    rawX: number,
    rawY: number,
    state: TouchEventState,
    maxWidth = DISPLAY_DEFAULT_WIDTH,
    maxHeight = DISPLAY_DEFAULT_HEIGHT,
  ): boolean {
    if ((this.ctrl & CTRL_ENABLE) === 0) {
      return false;
    }
    this.x = Math.max(0, Math.min(maxWidth - 1, Math.round(rawX)));
    this.y = Math.max(0, Math.min(maxHeight - 1, Math.round(rawY)));
    this.state = state;
    this.eventCount = (this.eventCount + 1) >>> 0;
    this.intPending = true;
    this.syncIrqLine();
    return true;
  }

  public read32(offset: number): number {
    switch (offset) {
      case TOUCH_REG.ID:
        return TOUCH_ID_VALUE;
      case TOUCH_REG.CTRL:
        return this.ctrl >>> 0;
      case TOUCH_REG.X:
        return this.x >>> 0;
      case TOUCH_REG.Y:
        return this.y >>> 0;
      case TOUCH_REG.STATE:
        return this.state >>> 0;
      case TOUCH_REG.EVENT_CNT:
        return this.eventCount >>> 0;
      case TOUCH_REG.INT_STATUS:
        return this.intPending ? 1 : 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case TOUCH_REG.CTRL:
        this.ctrl = val & 0b11;
        this.syncIrqLine();
        break;
      case TOUCH_REG.INT_CLEAR:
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
