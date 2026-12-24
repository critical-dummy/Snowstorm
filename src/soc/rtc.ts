/**
 * Real-Time Clock (RTC) MMIO Peripheral at 0x1000_4000
 * Exposes wall-clock UTC time derived directly from the host system clock.
 */

import { RTC_ID_VALUE, RTC_REG } from './memoryMap';

export class RtcDevice {
  public read32(offset: number): number {
    const nowMs = Date.now();
    const epochSec = Math.floor(nowMs / 1000);
    const d = new Date(nowMs);

    switch (offset) {
      case RTC_REG.ID:
        return RTC_ID_VALUE;
      case RTC_REG.EPOCH_LO:
        return epochSec >>> 0;
      case RTC_REG.EPOCH_HI:
        return Math.floor(epochSec / 0x1_0000_0000) >>> 0;
      case RTC_REG.MS:
        return d.getUTCMilliseconds();
      case RTC_REG.UTC_DATE:
        return ((d.getUTCFullYear() << 16) | ((d.getUTCMonth() + 1) << 8) | d.getUTCDate()) >>> 0;
      case RTC_REG.UTC_TIME:
        return ((d.getUTCHours() << 16) | (d.getUTCMinutes() << 8) | d.getUTCSeconds()) >>> 0;
      default:
        return 0;
    }
  }
}
