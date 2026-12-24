/**
 * PMIC (Power Management & Clock Controller) at 0x1000_0000
 */

import { BOARD_ID_VALUE, PMIC_REG, PMIC_RESET_MAGIC } from './memoryMap';

export class PmicDevice {
  private powered = false;
  private clkDiv = 1;
  private railMv = 1100;
  private uptimeCycles = 0n;
  private faultCount = 0;
  private onResetRequest?: () => void;

  constructor(onResetRequest?: () => void) {
    this.onResetRequest = onResetRequest;
  }

  public setOnResetRequest(cb: () => void): void {
    this.onResetRequest = cb;
  }

  public setPowered(on: boolean): void {
    this.powered = on;
    if (!on) {
      this.uptimeCycles = 0n;
    }
  }

  public isPowered(): boolean {
    return this.powered;
  }

  public setTelemetry(cycles: bigint, faults: number): void {
    this.uptimeCycles = cycles;
    this.faultCount = faults;
  }

  public reset(): void {
    this.clkDiv = 1;
    this.railMv = 1100;
    this.uptimeCycles = 0n;
    this.faultCount = 0;
  }

  public getStats(): { powered: boolean; clkDiv: number; railMv: number; boardId: number } {
    return {
      powered: this.powered,
      clkDiv: this.clkDiv,
      railMv: this.railMv,
      boardId: BOARD_ID_VALUE,
    };
  }

  public read32(offset: number): number {
    switch (offset) {
      case PMIC_REG.BOARD_ID:
        return BOARD_ID_VALUE;
      case PMIC_REG.PWR_STAT:
        return this.powered ? 0b111 : 0; // POWER_ON | PLL_LOCKED | VDD_CORE_OK
      case PMIC_REG.CLK_DIV:
        return this.clkDiv;
      case PMIC_REG.UPTIME_LO:
        return Number(this.uptimeCycles & 0xffff_ffffn) >>> 0;
      case PMIC_REG.UPTIME_HI:
        return Number((this.uptimeCycles >> 32n) & 0xffff_ffffn) >>> 0;
      case PMIC_REG.FAULT_CNT:
        return this.faultCount >>> 0;
      case PMIC_REG.RAIL_MV:
        return this.powered ? this.railMv : 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset) {
      case PMIC_REG.PWR_STAT:
        this.powered = (val & 1) !== 0;
        break;
      case PMIC_REG.CLK_DIV:
        this.clkDiv = Math.max(1, val & 0xff);
        break;
      case PMIC_REG.RESET_CTL:
        if (val === PMIC_RESET_MAGIC) {
          this.onResetRequest?.();
        }
        break;
      default:
        break;
    }
  }
}
