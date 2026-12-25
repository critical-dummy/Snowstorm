/**
 * SnowBoard-M1 Sensor Hub — IMU / ALS / Proximity (0x1000_A000)
 *
 * All motion & orientation channels are stored as signed int32 fixed-point
 * values scaled by 1000 (e.g. Z gravity = +9.81 m/s^2 -> +9810).
 *
 * Honesty note: On mobile devices with hardware sensors, main-thread listeners
 * stream real DeviceMotionEvent / DeviceOrientationEvent / AmbientLightSensor
 * readings into `updateFromHost()`. On desktop PCs without motion sensors, the
 * hub reports `DESKTOP_BASELINE` with an accurate +9.81 m/s^2 gravity vector.
 */

import {
  SENSOR_CMD,
  SENSOR_CTRL,
  SENSOR_ID_VALUE,
  SENSOR_INT,
  SENSOR_REG,
  SENSOR_SOURCE,
  SENSOR_STATUS,
} from './memoryMap';

export interface HostSensorSample {
  accelX?: number; // m/s^2
  accelY?: number; // m/s^2
  accelZ?: number; // m/s^2
  gyroX?: number; // deg/s
  gyroY?: number; // deg/s
  gyroZ?: number; // deg/s
  alpha?: number; // deg
  beta?: number; // deg
  gamma?: number; // deg
  lux?: number; // Ambient light lux
  proximity?: 0 | 1; // 0 = far, 1 = near
  source?: 'host' | 'test';
}

export interface SensorHubState {
  source: 'DESKTOP_BASELINE' | 'HOST_SENSOR' | 'TEST_INJECTED';
  accel: { x: number; y: number; z: number }; // m/s^2
  gyro: { x: number; y: number; z: number }; // deg/s
  orientation: { alpha: number; beta: number; gamma: number }; // deg
  alsLux: number;
  alsLowThreshold: number;
  alsHighThreshold: number;
  proximity: 0 | 1;
  sampleCount: number;
  intStatus: number;
}

const DESKTOP_GRAVITY_Z_MILLI = 9810; // +9.81 m/s^2 * 1000
const DEFAULT_ALS_LUX = 250;
const DEFAULT_ALS_LOW_THR = 50;
const DEFAULT_ALS_HIGH_THR = 1000;

function toMilli(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val * 1000) | 0;
}

function sourceName(code: number): SensorHubState['source'] {
  if (code === SENSOR_SOURCE.HOST_SENSOR) return 'HOST_SENSOR';
  if (code === SENSOR_SOURCE.TEST_INJECTED) return 'TEST_INJECTED';
  return 'DESKTOP_BASELINE';
}

export class SensorHubDevice {
  private ctrl =
    SENSOR_CTRL.ENABLE |
    SENSOR_CTRL.IRQ_ENABLE |
    SENSOR_CTRL.ALS_ENABLE |
    SENSOR_CTRL.PROX_ENABLE |
    SENSOR_CTRL.IMU_ENABLE;
  private dataSource: number = SENSOR_SOURCE.DESKTOP_BASELINE;
  private liveMotion = false;
  private liveAls = false;

  private accelX = 0;
  private accelY = 0;
  private accelZ = DESKTOP_GRAVITY_Z_MILLI;
  private gyroX = 0;
  private gyroY = 0;
  private gyroZ = 0;
  private orientAlpha = 0;
  private orientBeta = 0;
  private orientGamma = 0;

  private alsLux = DEFAULT_ALS_LUX;
  private alsLowThr = DEFAULT_ALS_LOW_THR;
  private alsHighThr = DEFAULT_ALS_HIGH_THR;
  private proximity: 0 | 1 = 0;
  private proxThr: 0 | 1 = 1;

  private intStatus = 0;
  private sampleCount = 0;
  private irqAsserted = false;
  private onIrqChange?: (asserted: boolean) => void;

  constructor(options?: { onIrqChange?: (asserted: boolean) => void }) {
    this.onIrqChange = options?.onIrqChange;
  }

  public reset(): void {
    this.ctrl =
      SENSOR_CTRL.ENABLE |
      SENSOR_CTRL.IRQ_ENABLE |
      SENSOR_CTRL.ALS_ENABLE |
      SENSOR_CTRL.PROX_ENABLE |
      SENSOR_CTRL.IMU_ENABLE;
    this.dataSource = SENSOR_SOURCE.DESKTOP_BASELINE;
    this.liveMotion = false;
    this.liveAls = false;
    this.accelX = 0;
    this.accelY = 0;
    this.accelZ = DESKTOP_GRAVITY_Z_MILLI;
    this.gyroX = 0;
    this.gyroY = 0;
    this.gyroZ = 0;
    this.orientAlpha = 0;
    this.orientBeta = 0;
    this.orientGamma = 0;
    this.alsLux = DEFAULT_ALS_LUX;
    this.alsLowThr = DEFAULT_ALS_LOW_THR;
    this.alsHighThr = DEFAULT_ALS_HIGH_THR;
    this.proximity = 0;
    this.proxThr = 1;
    this.intStatus = 0;
    this.sampleCount = 0;
    this.syncIrqLine();
  }

  private syncIrqLine(): void {
    const irqEnabled = (this.ctrl & SENSOR_CTRL.IRQ_ENABLE) !== 0;
    const shouldAssert = irqEnabled && this.intStatus !== 0;
    if (shouldAssert !== this.irqAsserted) {
      this.irqAsserted = shouldAssert;
      this.onIrqChange?.(shouldAssert);
    }
  }

  private raiseInt(mask: number): void {
    this.intStatus |= mask;
    this.syncIrqLine();
  }

  private evaluateThresholds(): void {
    if ((this.ctrl & SENSOR_CTRL.ENABLE) === 0) return;

    if ((this.ctrl & SENSOR_CTRL.ALS_ENABLE) !== 0) {
      if (this.alsLux <= this.alsLowThr) {
        this.raiseInt(SENSOR_INT.ALS_LOW);
      }
      if (this.alsLux >= this.alsHighThr) {
        this.raiseInt(SENSOR_INT.ALS_HIGH);
      }
    }

    if ((this.ctrl & SENSOR_CTRL.PROX_ENABLE) !== 0) {
      if (this.proximity >= this.proxThr && this.proxThr === 1) {
        this.raiseInt(SENSOR_INT.PROX_NEAR);
      }
    }
  }

  public updateFromHost(sample: HostSensorSample): void {
    const isHost = (sample.source ?? 'host') === 'host';
    this.dataSource = isHost ? SENSOR_SOURCE.HOST_SENSOR : SENSOR_SOURCE.TEST_INJECTED;

    let motionUpdated = false;
    if ((this.ctrl & SENSOR_CTRL.IMU_ENABLE) !== 0) {
      if (sample.accelX !== undefined) {
        this.accelX = toMilli(sample.accelX);
        motionUpdated = true;
      }
      if (sample.accelY !== undefined) {
        this.accelY = toMilli(sample.accelY);
        motionUpdated = true;
      }
      if (sample.accelZ !== undefined) {
        this.accelZ = toMilli(sample.accelZ);
        motionUpdated = true;
      }
      if (sample.gyroX !== undefined) {
        this.gyroX = toMilli(sample.gyroX);
        motionUpdated = true;
      }
      if (sample.gyroY !== undefined) {
        this.gyroY = toMilli(sample.gyroY);
        motionUpdated = true;
      }
      if (sample.gyroZ !== undefined) {
        this.gyroZ = toMilli(sample.gyroZ);
        motionUpdated = true;
      }
      if (sample.alpha !== undefined) {
        this.orientAlpha = toMilli(sample.alpha);
        motionUpdated = true;
      }
      if (sample.beta !== undefined) {
        this.orientBeta = toMilli(sample.beta);
        motionUpdated = true;
      }
      if (sample.gamma !== undefined) {
        this.orientGamma = toMilli(sample.gamma);
        motionUpdated = true;
      }
    }

    if (motionUpdated && isHost) {
      this.liveMotion = true;
    }

    if (sample.lux !== undefined && Number.isFinite(sample.lux)) {
      this.alsLux = Math.max(0, Math.round(sample.lux)) >>> 0;
      if (isHost) this.liveAls = true;
    }

    if (sample.proximity === 0 || sample.proximity === 1) {
      this.proximity = sample.proximity;
    }

    this.sampleCount = (this.sampleCount + 1) >>> 0;
    if (motionUpdated) {
      this.raiseInt(SENSOR_INT.MOTION_UPDATE);
    }
    this.evaluateThresholds();
  }

  private computeStatus(): number {
    let st = SENSOR_STATUS.ONLINE;
    if (this.liveMotion) st |= SENSOR_STATUS.LIVE_MOTION;
    if (this.liveAls) st |= SENSOR_STATUS.LIVE_ALS;
    if (this.proximity === 1) st |= SENSOR_STATUS.PROX_NEAR;
    if (this.alsLux <= this.alsLowThr || this.alsLux >= this.alsHighThr) {
      st |= SENSOR_STATUS.ALS_TRIP;
    }
    return st >>> 0;
  }

  public read32(offset: number): number {
    switch (offset >>> 0) {
      case SENSOR_REG.ID:
        return SENSOR_ID_VALUE;
      case SENSOR_REG.CTRL:
        return this.ctrl >>> 0;
      case SENSOR_REG.STATUS:
        return this.computeStatus();
      case SENSOR_REG.DATA_SOURCE:
        return this.dataSource >>> 0;
      case SENSOR_REG.ACCEL_X:
        return this.accelX >>> 0;
      case SENSOR_REG.ACCEL_Y:
        return this.accelY >>> 0;
      case SENSOR_REG.ACCEL_Z:
        return this.accelZ >>> 0;
      case SENSOR_REG.GYRO_X:
        return this.gyroX >>> 0;
      case SENSOR_REG.GYRO_Y:
        return this.gyroY >>> 0;
      case SENSOR_REG.GYRO_Z:
        return this.gyroZ >>> 0;
      case SENSOR_REG.ORIENT_ALPHA:
        return this.orientAlpha >>> 0;
      case SENSOR_REG.ORIENT_BETA:
        return this.orientBeta >>> 0;
      case SENSOR_REG.ORIENT_GAMMA:
        return this.orientGamma >>> 0;
      case SENSOR_REG.ALS_LUX:
        return this.alsLux >>> 0;
      case SENSOR_REG.ALS_LOW_THR:
        return this.alsLowThr >>> 0;
      case SENSOR_REG.ALS_HIGH_THR:
        return this.alsHighThr >>> 0;
      case SENSOR_REG.PROXIMITY:
        return this.proximity >>> 0;
      case SENSOR_REG.PROX_THR:
        return this.proxThr >>> 0;
      case SENSOR_REG.INT_STATUS:
        return this.intStatus >>> 0;
      case SENSOR_REG.SAMPLE_CNT:
        return this.sampleCount >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset >>> 0) {
      case SENSOR_REG.CTRL:
        this.ctrl =
          val &
          (SENSOR_CTRL.ENABLE |
            SENSOR_CTRL.IRQ_ENABLE |
            SENSOR_CTRL.ALS_ENABLE |
            SENSOR_CTRL.PROX_ENABLE |
            SENSOR_CTRL.IMU_ENABLE);
        this.syncIrqLine();
        break;
      case SENSOR_REG.ALS_LOW_THR:
        this.alsLowThr = val;
        this.evaluateThresholds();
        break;
      case SENSOR_REG.ALS_HIGH_THR:
        this.alsHighThr = val;
        this.evaluateThresholds();
        break;
      case SENSOR_REG.PROX_THR:
        this.proxThr = val ? 1 : 0;
        this.evaluateThresholds();
        break;
      case SENSOR_REG.INT_CLEAR:
        this.intStatus &= ~val;
        this.syncIrqLine();
        break;
      case SENSOR_REG.CMD:
        if (val === SENSOR_CMD.RESET_DEFAULTS) {
          this.reset();
        } else if (val === SENSOR_CMD.RECHECK_THRESHOLDS) {
          this.evaluateThresholds();
        }
        break;
    }
  }

  public getState(): SensorHubState {
    return {
      source: sourceName(this.dataSource),
      accel: {
        x: this.accelX / 1000,
        y: this.accelY / 1000,
        z: this.accelZ / 1000,
      },
      gyro: {
        x: this.gyroX / 1000,
        y: this.gyroY / 1000,
        z: this.gyroZ / 1000,
      },
      orientation: {
        alpha: this.orientAlpha / 1000,
        beta: this.orientBeta / 1000,
        gamma: this.orientGamma / 1000,
      },
      alsLux: this.alsLux,
      alsLowThreshold: this.alsLowThr,
      alsHighThreshold: this.alsHighThr,
      proximity: this.proximity,
      sampleCount: this.sampleCount,
      intStatus: this.intStatus,
    };
  }
}
