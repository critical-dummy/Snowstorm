/**
 * Hardware Watchdog Timer (WDT) at 0x1000_4400
 * Protects the OS against hangs/deadlocks by issuing a hard reset when un-kicked.
 */

import { WDT_ID_VALUE, WDT_KICK_MAGIC, WDT_REG } from './memoryMap';

export interface WatchdogState {
  enabled: boolean;
  timeoutCycles: number;
  remainingCycles: number;
  expiredCount: number;
}

export class WatchdogDevice {
  private enabled = false;
  private timeoutCycles = 500_000;
  private remainingCycles = 500_000;
  private expiredCount = 0;
  private onExpire?: () => void;

  constructor(onExpire?: () => void) {
    this.onExpire = onExpire;
  }

  public setOnExpire(cb: () => void): void {
    this.onExpire = cb;
  }

  public reset(): void {
    this.enabled = false;
    this.timeoutCycles = 500_000;
    this.remainingCycles = 500_000;
  }

  public getState(): WatchdogState {
    return {
      enabled: this.enabled,
      timeoutCycles: this.timeoutCycles >>> 0,
      remainingCycles: this.remainingCycles >>> 0,
      expiredCount: this.expiredCount >>> 0,
    };
  }

  public tick(cycles = 1): void {
    if (!this.enabled || this.timeoutCycles === 0) return;
    const delta = Math.max(0, Math.floor(cycles));
    if (this.remainingCycles > delta) {
      this.remainingCycles -= delta;
      return;
    }
    this.expiredCount += 1;
    this.enabled = false;
    this.remainingCycles = this.timeoutCycles;
    this.onExpire?.();
  }

  public read32(offset: number): number {
    switch (offset) {
      case WDT_REG.ID:
        return WDT_ID_VALUE;
      case WDT_REG.CTRL:
        return this.enabled ? 1 : 0;
      case WDT_REG.TIMEOUT:
        return this.timeoutCycles >>> 0;
      case WDT_REG.COUNT:
        return this.remainingCycles >>> 0;
      case WDT_REG.EXPIRED_CNT:
        return this.expiredCount >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case WDT_REG.CTRL: {
        const next = (val & 1) !== 0;
        if (next && !this.enabled) {
          this.remainingCycles = this.timeoutCycles;
        }
        this.enabled = next;
        break;
      }
      case WDT_REG.TIMEOUT:
        this.timeoutCycles = Math.max(16, val >>> 0);
        this.remainingCycles = this.timeoutCycles;
        break;
      case WDT_REG.KICK:
        if (val === WDT_KICK_MAGIC) {
          this.remainingCycles = this.timeoutCycles;
        }
        break;
      default:
        break;
    }
  }
}
