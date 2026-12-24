/**
 * Battery Fuel Gauge MMIO Peripheral at 0x1000_4C00
 * Reports host battery telemetry when supplied via the Web Battery Status API;
 * otherwise honestly marks SOC as unavailable (0xFFFFFFFF) on external power.
 */

import { BATTERY_ID_VALUE, BATTERY_REG } from './memoryMap';

export interface BatteryTelemetry {
  present: boolean;
  charging: boolean;
  externalPower: boolean;
  socPct: number | null; // null => unavailable (0xFFFFFFFF)
  voltageMv: number;
  tempDeciC: number;
}

export class BatteryDevice {
  private telemetry: BatteryTelemetry = {
    present: false,
    charging: false,
    externalPower: true,
    socPct: null,
    voltageMv: 0,
    tempDeciC: 0,
  };

  public setTelemetry(next: Partial<BatteryTelemetry>): void {
    this.telemetry = { ...this.telemetry, ...next };
  }

  public getTelemetry(): BatteryTelemetry {
    return { ...this.telemetry };
  }

  public read32(offset: number): number {
    switch (offset) {
      case BATTERY_REG.ID:
        return BATTERY_ID_VALUE;
      case BATTERY_REG.STATUS: {
        let st = 0;
        if (this.telemetry.present) st |= 1;
        if (this.telemetry.charging) st |= 2;
        if (this.telemetry.externalPower) st |= 4;
        return st;
      }
      case BATTERY_REG.SOC_PCT:
        return this.telemetry.socPct === null
          ? 0xffffffff
          : Math.max(0, Math.min(100, Math.round(this.telemetry.socPct)));
      case BATTERY_REG.VOLTAGE_MV:
        return this.telemetry.voltageMv >>> 0;
      case BATTERY_REG.TEMP_DECIC:
        return this.telemetry.tempDeciC >>> 0;
      default:
        return 0;
    }
  }
}
