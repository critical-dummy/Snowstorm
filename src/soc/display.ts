/**
 * Display Controller (Framebuffer MMIO Peripheral) at 0x1000_2000
 * Points to an RGBA8888 framebuffer inside real System RAM (default 0x0200_0000).
 */

import { GicDevice } from './gic';
import {
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  DISPLAY_FB_ADDR,
  DISPLAY_ID_VALUE,
  DISP_REG,
  IRQ_ID,
} from './memoryMap';

export const VSYNC_DEFAULT_PERIOD_CYCLES = 10_000;

export interface DisplayState {
  enabled: boolean;
  vsyncIrqEnabled: boolean;
  vsyncPending: boolean;
  width: number;
  height: number;
  stride: number;
  fbAddr: number;
  backFbAddr: number;
  dirty: boolean;
  frameCount: number;
}

export class DisplayController {
  private enabled = false;
  private vsyncIrqEnabled = false;
  private vsyncPending = false;
  private vsyncCountdown = VSYNC_DEFAULT_PERIOD_CYCLES;
  private width = DISPLAY_DEFAULT_WIDTH;
  private height = DISPLAY_DEFAULT_HEIGHT;
  private fbAddr = DISPLAY_FB_ADDR;
  private backFbAddr = 0;
  private dirty = false;
  private frameCount = 0;
  private onFlush?: (state: DisplayState) => void;
  private gic?: GicDevice;
  private onVsyncIrqChange?: (asserted: boolean) => void;
  private vsyncIrqAsserted = false;

  constructor(
    onFlush?: (state: DisplayState) => void,
    gic?: GicDevice,
    onVsyncIrqChange?: (asserted: boolean) => void,
  ) {
    this.onFlush = onFlush;
    this.gic = gic;
    this.onVsyncIrqChange = onVsyncIrqChange;
  }

  public setOnFlush(cb: (state: DisplayState) => void): void {
    this.onFlush = cb;
  }

  public setGic(gic: GicDevice): void {
    this.gic = gic;
  }

  public setOnVsyncIrqChange(cb: (asserted: boolean) => void): void {
    this.onVsyncIrqChange = cb;
  }

  private syncVsyncIrqLine(): void {
    const want = this.vsyncPending && this.vsyncIrqEnabled;
    if (want !== this.vsyncIrqAsserted) {
      this.vsyncIrqAsserted = want;
      if (want) {
        this.gic?.raiseIrq(IRQ_ID.VSYNC);
      } else {
        this.gic?.clearIrq(IRQ_ID.VSYNC);
      }
      this.onVsyncIrqChange?.(want);
    }
  }

  public reset(): void {
    this.enabled = false;
    this.vsyncIrqEnabled = false;
    this.vsyncPending = false;
    this.vsyncIrqAsserted = false;
    this.vsyncCountdown = VSYNC_DEFAULT_PERIOD_CYCLES;
    this.width = DISPLAY_DEFAULT_WIDTH;
    this.height = DISPLAY_DEFAULT_HEIGHT;
    this.fbAddr = DISPLAY_FB_ADDR;
    this.backFbAddr = 0;
    this.dirty = false;
    this.frameCount = 0;
    this.gic?.clearIrq(IRQ_ID.VSYNC);
    this.onVsyncIrqChange?.(false);
  }

  public getState(): DisplayState {
    return {
      enabled: this.enabled,
      vsyncIrqEnabled: this.vsyncIrqEnabled,
      vsyncPending: this.vsyncPending,
      width: this.width,
      height: this.height,
      stride: this.width * 4,
      fbAddr: this.fbAddr,
      backFbAddr: this.backFbAddr,
      dirty: this.dirty,
      frameCount: this.frameCount,
    };
  }

  public markPresented(): void {
    this.dirty = false;
  }

  public tickVsync(cycles = 1): void {
    if (!this.enabled || !this.vsyncIrqEnabled) return;
    const delta = Math.max(0, Math.floor(cycles));
    if (this.vsyncCountdown > delta) {
      this.vsyncCountdown -= delta;
      return;
    }
    this.vsyncCountdown = VSYNC_DEFAULT_PERIOD_CYCLES;
    this.vsyncPending = true;
    this.syncVsyncIrqLine();
  }

  public read32(offset: number): number {
    switch (offset) {
      case DISP_REG.ID:
        return DISPLAY_ID_VALUE;
      case DISP_REG.CTRL:
        return (this.enabled ? 1 : 0) | (this.vsyncIrqEnabled ? 2 : 0);
      case DISP_REG.WIDTH:
        return this.width;
      case DISP_REG.HEIGHT:
        return this.height;
      case DISP_REG.STRIDE:
        return this.width * 4;
      case DISP_REG.FB_ADDR:
        return this.fbAddr >>> 0;
      case DISP_REG.BACK_FB_ADDR:
        return this.backFbAddr >>> 0;
      case DISP_REG.STATUS:
        return 1 | (this.dirty ? 2 : 0); // ONLINE | DIRTY
      case DISP_REG.FRAMES:
        return this.frameCount >>> 0;
      case DISP_REG.VSYNC_INT_STATUS:
        return this.vsyncPending ? 1 : 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): 'OK' | 'READ_ONLY' {
    const val = value >>> 0;
    switch (offset) {
      case DISP_REG.CTRL:
        this.enabled = (val & 1) !== 0;
        this.vsyncIrqEnabled = (val & 2) !== 0;
        if (this.enabled) {
          this.dirty = true;
        }
        if (!this.vsyncIrqEnabled) {
          this.vsyncPending = false;
        }
        this.syncVsyncIrqLine();
        return 'OK';
      case DISP_REG.WIDTH:
      case DISP_REG.HEIGHT:
      case DISP_REG.STRIDE:
        // Hardware panel geometry registers are strictly read-only
        return 'READ_ONLY';
      case DISP_REG.FB_ADDR:
        this.fbAddr = val >>> 0;
        return 'OK';
      case DISP_REG.BACK_FB_ADDR:
        this.backFbAddr = val >>> 0;
        return 'OK';
      case DISP_REG.VSYNC_INT_CLEAR:
        if ((val & 1) !== 0) {
          this.vsyncPending = false;
          this.syncVsyncIrqLine();
        }
        return 'OK';
      case DISP_REG.CMD:
        if (val === 1) {
          this.frameCount += 1;
          this.dirty = true;
          this.onFlush?.(this.getState());
        } else if (val === 2 && this.backFbAddr !== 0) {
          const prevFront = this.fbAddr;
          this.fbAddr = this.backFbAddr;
          this.backFbAddr = prevFront;
          this.frameCount += 1;
          this.dirty = true;
          this.onFlush?.(this.getState());
        }
        return 'OK';
      default:
        return 'OK';
    }
  }
}
