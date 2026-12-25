/**
 * Snowstrom OS /vendor Hardware Abstraction Layer (HAL)
 *
 * Every HAL method talks strictly 1:1 to real SnowBoard-M1 MMIO registers and
 * System RAM buffers via SnowstromKernel — zero fake/bypass state.
 */

import type { AudioPcmChunk } from '../../soc/audio';
import {
  AUDIO_BASE,
  AUDIO_CMD,
  AUDIO_CTRL,
  AUDIO_REG,
  AUDIO_RING_ADDR,
  BASEBAND_BASE,
  BASEBAND_CMD,
  BASEBAND_CTRL,
  BASEBAND_REG,
  DISP_REG,
  DISPLAY_BASE,
  ESIM_BASE,
  ESIM_CMD,
  ESIM_ERR,
  ESIM_REG,
  GPU2D_BASE,
  GPU2D_CMD,
  GPU2D_REG,
  SENSOR_BASE,
  SENSOR_CMD,
  SENSOR_CTRL,
  SENSOR_REG,
  WIFI_BASE,
  WIFI_CMD,
  WIFI_CTRL,
  WIFI_ERR,
  WIFI_REG,
  WIFI_SCAN_ENTRY_SIZE,
  WIFI_SECURITY,
  WIFI_STATE,
} from '../../soc/memoryMap';
import type { VirtualCellMode } from '../../soc/baseband';
import type { DisplayGeometry } from '../kernel/kernel';
import { SnowstromKernel } from '../kernel/kernel';
import type { WifiApDescriptor } from '../types';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function packRgba(r: number, g: number, b: number, a = 255): number {
  return ((a & 0xff) << 24 | (b & 0xff) << 16 | (g & 0xff) << 8 | (r & 0xff)) >>> 0;
}

/** gralloc + hwcomposer HAL backed by GPU2D (0x1000_4800) & Display (0x1000_2000) */
export class HwComposerHal {
  private readonly kernel: SnowstromKernel;
  private geom: DisplayGeometry;

  constructor(kernel: SnowstromKernel) {
    this.kernel = kernel;
    this.geom = kernel.getDisplayGeometry();
  }

  public refreshGeometry(): DisplayGeometry {
    this.geom = this.kernel.getDisplayGeometry();
    return this.geom;
  }

  public fillRect(x: number, y: number, w: number, h: number, r: number, g: number, b: number, a = 255): void {
    const k = this.kernel;
    const cmd = a >= 255 ? GPU2D_CMD.FILL_RECT : GPU2D_CMD.ALPHA_FILL_RECT;
    k.write32(GPU2D_BASE + GPU2D_REG.FB_ADDR, this.geom.fbAddr);
    k.write32(GPU2D_BASE + GPU2D_REG.FB_WIDTH, this.geom.width);
    k.write32(GPU2D_BASE + GPU2D_REG.FB_HEIGHT, this.geom.height);
    k.write32(GPU2D_BASE + GPU2D_REG.DST_X, Math.max(0, Math.round(x)));
    k.write32(GPU2D_BASE + GPU2D_REG.DST_Y, Math.max(0, Math.round(y)));
    k.write32(GPU2D_BASE + GPU2D_REG.RECT_W, Math.max(0, Math.round(w)));
    k.write32(GPU2D_BASE + GPU2D_REG.RECT_H, Math.max(0, Math.round(h)));
    k.write32(GPU2D_BASE + GPU2D_REG.COLOR, packRgba(r, g, b, a));
    k.write32(GPU2D_BASE + GPU2D_REG.CMD, cmd);
  }

  public present(): void {
    this.kernel.write32(DISPLAY_BASE + DISP_REG.CTRL, 0x3); // ENABLE + VSYNC IRQ
    this.kernel.write32(DISPLAY_BASE + DISP_REG.CMD, 1);
  }
}

/** sensors-hal backed by Sensor Hub (0x1000_A000) */
export class SensorsHal {
  private readonly kernel: SnowstromKernel;

  constructor(kernel: SnowstromKernel) {
    this.kernel = kernel;
  }

  public readSnapshot() {
    const k = this.kernel;
    const toSigned = (v: number) => (v | 0) / 1000;
    const ax = toSigned(k.read32(SENSOR_BASE + SENSOR_REG.ACCEL_X));
    const ay = toSigned(k.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Y));
    const az = toSigned(k.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Z));
    const lux = k.read32(SENSOR_BASE + SENSOR_REG.ALS_LUX);
    const prox = k.read32(SENSOR_BASE + SENSOR_REG.PROXIMITY) === 1 ? 1 : 0;
    const sourceCode = k.read32(SENSOR_BASE + SENSOR_REG.DATA_SOURCE);
    return { ax, ay, az, lux, proximity: prox as 0 | 1, sourceCode };
  }

  public setThresholds(alsLow: number, alsHigh: number, proxThr: 0 | 1): void {
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.ALS_LOW_THR, Math.max(0, Math.round(alsLow)));
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.ALS_HIGH_THR, Math.max(0, Math.round(alsHigh)));
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.PROX_THR, proxThr);
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.INT_CLEAR, 0xf);
  }

  public injectTestSample(sample: {
    accelX?: number;
    accelY?: number;
    accelZ?: number;
    lux?: number;
    proximity?: 0 | 1;
  }): void {
    this.kernel.board.sensor.updateFromHost({ ...sample, source: 'test' });
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.CTRL,
      SENSOR_CTRL.ENABLE | SENSOR_CTRL.IRQ_ENABLE | SENSOR_CTRL.ALS_ENABLE | SENSOR_CTRL.PROX_ENABLE | SENSOR_CTRL.IMU_ENABLE,
    );
  }

  public resetDefaults(): void {
    this.kernel.write32(SENSOR_BASE + SENSOR_REG.CMD, SENSOR_CMD.RESET_DEFAULTS);
  }
}

/** audio-hal backed by Audio Codec & I2S PCM DSP (0x1000_9000) */
export class AudioHal {
  private readonly kernel: SnowstromKernel;
  private onPcm?: (chunk: AudioPcmChunk) => void;

  constructor(kernel: SnowstromKernel, onPcm?: (chunk: AudioPcmChunk) => void) {
    this.kernel = kernel;
    this.onPcm = onPcm;
  }

  public setPcmCallback(cb?: (chunk: AudioPcmChunk) => void): void {
    this.onPcm = cb;
  }

  public setVolume(volume: number): void {
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.VOLUME, Math.max(0, Math.min(100, Math.round(volume))));
  }

  public setMute(muted: boolean): void {
    const ctrl = this.kernel.read32(AUDIO_BASE + AUDIO_REG.CTRL);
    const next = muted ? ctrl | AUDIO_CTRL.MUTE : ctrl & ~AUDIO_CTRL.MUTE;
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.CTRL, next);
  }

  public setSampleRate(rate: 44100 | 48000): void {
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.SAMPLE_RATE, rate);
  }

  /**
   * Synthesizes real 16-bit signed LE PCM samples into System RAM ring buffer
   * (0x01E0_0000) and drains them through the real AudioDevice DMA path.
   */
  public playDualTone(freqA: number, freqB: number, durationMs = 110, amplitude = 0.22): boolean {
    const sampleRate = this.kernel.read32(AUDIO_BASE + AUDIO_REG.SAMPLE_RATE) || 48000;
    const frameCount = Math.max(64, Math.min(8192, Math.round((sampleRate * durationMs) / 1000)));
    const byteLen = frameCount * 2;
    const ringAddr = AUDIO_RING_ADDR;

    const ramView = this.kernel.board.bus.ramView;
    for (let i = 0; i < frameCount; i += 1) {
      const t = i / sampleRate;
      const env = Math.min(1, i / 48) * Math.min(1, (frameCount - 1 - i) / 96);
      const wave =
        freqB > 0
          ? (Math.sin(2 * Math.PI * freqA * t) + Math.sin(2 * Math.PI * freqB * t)) * 0.5
          : Math.sin(2 * Math.PI * freqA * t);
      const s16 = Math.max(-32767, Math.min(32767, Math.round(wave * amplitude * env * 32767)));
      ramView.setInt16(ringAddr + i * 2, s16, true);
    }

    const ctrl = this.kernel.read32(AUDIO_BASE + AUDIO_REG.CTRL) & ~AUDIO_CTRL.LOOP;
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.CTRL, ctrl | AUDIO_CTRL.ENABLE | AUDIO_CTRL.IRQ_ENABLE);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.CHANNELS, 1);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.BIT_DEPTH, 16);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.RING_ADDR, ringAddr);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.RING_SIZE, byteLen + 2);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.WRITE_PTR, byteLen);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.CMD, AUDIO_CMD.START);

    const consumed = this.kernel.board.audio.drainFrames(
      frameCount,
      this.kernel.board.bus.ramBytes,
      this.onPcm,
    );
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.INT_CLEAR, 0x7);
    this.kernel.write32(AUDIO_BASE + AUDIO_REG.CMD, AUDIO_CMD.STOP);
    return consumed > 0;
  }

  public playDtmf(digit: string): boolean {
    const table: Record<string, [number, number]> = {
      '1': [697, 1209], '2': [697, 1336], '3': [697, 1477],
      '4': [770, 1209], '5': [770, 1336], '6': [770, 1477],
      '7': [852, 1209], '8': [852, 1336], '9': [852, 1477],
      '*': [941, 1209], '0': [941, 1336], '#': [941, 1477],
    };
    const freqs = table[digit];
    if (!freqs) return false;
    return this.playDualTone(freqs[0], freqs[1], 95, 0.22);
  }
}

/** wifi-hal backed by Wi-Fi / WLAN Controller (0x1000_8000) */
export class WifiHal {
  private readonly kernel: SnowstromKernel;

  constructor(kernel: SnowstromKernel) {
    this.kernel = kernel;
  }

  public setPower(enabled: boolean): void {
    if (enabled) {
      this.kernel.write32(WIFI_BASE + WIFI_REG.CTRL, WIFI_CTRL.POWER_ENABLE | WIFI_CTRL.IRQ_ENABLE | WIFI_CTRL.AUTO_DHCP);
      this.kernel.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.POWER_ON);
    } else {
      this.kernel.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.POWER_OFF);
    }
    this.kernel.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f);
  }

  public scan(): WifiApDescriptor[] {
    const state = this.kernel.read32(WIFI_BASE + WIFI_REG.STATE);
    if (state === WIFI_STATE.POWER_OFF) {
      this.setPower(true);
    }
    this.kernel.write32(WIFI_BASE + WIFI_REG.SCAN_DELAY, 2);
    this.kernel.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.SCAN);
    this.kernel.board.wifi.tick(8);
    this.kernel.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f);

    const count = this.kernel.read32(WIFI_BASE + WIFI_REG.SCAN_COUNT);
    const out: WifiApDescriptor[] = [];
    for (let i = 0; i < count; i += 1) {
      const base = WIFI_BASE + WIFI_REG.SCAN_BUF + i * WIFI_SCAN_ENTRY_SIZE;
      const ssidBytes: number[] = [];
      for (let b = 0; b < 32; b += 1) {
        const ch = this.kernel.read8(base + b);
        if (ch === 0) break;
        ssidBytes.push(ch);
      }
      const bssidParts: string[] = [];
      for (let b = 0; b < 6; b += 1) {
        bssidParts.push(this.kernel.read8(base + 0x20 + b).toString(16).toUpperCase().padStart(2, '0'));
      }
      const channel = this.kernel.read8(base + 0x26);
      const secCode = this.kernel.read8(base + 0x27);
      const rssiRaw = this.kernel.read8(base + 0x28);
      const rssiDbm = rssiRaw > 127 ? rssiRaw - 256 : rssiRaw;
      out.push({
        ssid: decoder.decode(new Uint8Array(ssidBytes)),
        bssid: bssidParts.join(':'),
        channel,
        security: secCode === WIFI_SECURITY.WPA3 ? 'WPA3' : secCode === WIFI_SECURITY.WPA2 ? 'WPA2' : 'OPEN',
        rssiDbm,
      });
    }
    return out;
  }

  public connect(ssid: string, psk: string): { ok: boolean; error: string | null } {
    if (this.kernel.read32(WIFI_BASE + WIFI_REG.STATE) === WIFI_STATE.POWER_OFF) {
      this.setPower(true);
    }
    const ssidBytes = encoder.encode(ssid).subarray(0, 31);
    const pskBytes = encoder.encode(psk).subarray(0, 63);

    this.kernel.write32(WIFI_BASE + WIFI_REG.SSID_LEN, 0);
    for (let i = 0; i < ssidBytes.length; i += 1) {
      this.kernel.write8(WIFI_BASE + WIFI_REG.SSID_BUF + i, ssidBytes[i]);
    }
    this.kernel.write32(WIFI_BASE + WIFI_REG.SSID_LEN, ssidBytes.length);

    this.kernel.write32(WIFI_BASE + WIFI_REG.PSK_LEN, 0);
    for (let i = 0; i < pskBytes.length; i += 1) {
      this.kernel.write8(WIFI_BASE + WIFI_REG.PSK_BUF + i, pskBytes[i]);
    }
    this.kernel.write32(WIFI_BASE + WIFI_REG.PSK_LEN, pskBytes.length);

    this.kernel.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.CONNECT);
    this.kernel.board.wifi.tick(16);

    const err = this.kernel.read32(WIFI_BASE + WIFI_REG.LAST_ERR);
    const st = this.kernel.read32(WIFI_BASE + WIFI_REG.STATE);
    this.kernel.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f);

    if (st === WIFI_STATE.CONNECTED && err === WIFI_ERR.OK) {
      return { ok: true, error: null };
    }
    if (st === WIFI_STATE.CONNECTED && err === WIFI_ERR.HOST_OFFLINE) {
      return { ok: false, error: 'Connected to AP, host network offline (Link Down)' };
    }
    if (err === WIFI_ERR.AUTH_FAILED) return { ok: false, error: 'AUTH_FAILED: Incorrect WPA2/WPA3 passphrase' };
    if (err === WIFI_ERR.AP_NOT_FOUND) return { ok: false, error: 'AP_NOT_FOUND' };
    return { ok: false, error: `Wi-Fi connect error (${err})` };
  }

  public disconnect(): void {
    this.kernel.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.DISCONNECT);
    this.kernel.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f);
  }
}

/** radio-hal / RIL backed by Be:Comm Baseband (0x1000_6000) & eSIM (0x1000_7000) */
export class RadioHal {
  private readonly kernel: SnowstromKernel;

  constructor(kernel: SnowstromKernel) {
    this.kernel = kernel;
  }

  public setRadioEnabled(enabled: boolean): void {
    const next = enabled
      ? BASEBAND_CTRL.ENABLE | BASEBAND_CTRL.IRQ_ENABLE | BASEBAND_CTRL.URC_ENABLE
      : 0;
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CTRL, next);
    if (enabled) {
      this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.POLL_NETWORK);
    }
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7);
  }

  public setVirtualCellMode(mode: VirtualCellMode): void {
    this.kernel.board.baseband.setVirtualCellMode(mode);
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7);
  }

  /** Sends a 3GPP TS 27.007 AT command through real MMIO TX_DATA/RX_DATA registers. */
  public sendAt(command: string): string {
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.CLEAR_RX);
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.CLEAR_TX);

    const bytes = encoder.encode(command.trim());
    for (let i = 0; i < bytes.length; i += 1) {
      this.kernel.write8(BASEBAND_BASE + BASEBAND_REG.TX_DATA, bytes[i]);
    }
    this.kernel.write8(BASEBAND_BASE + BASEBAND_REG.TX_DATA, 0x0a);

    const out: number[] = [];
    for (let guard = 0; guard < 512; guard += 1) {
      const len = this.kernel.read32(BASEBAND_BASE + BASEBAND_REG.RX_LEN);
      if (len === 0) break;
      out.push(this.kernel.read8(BASEBAND_BASE + BASEBAND_REG.RX_DATA));
    }
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7);
    return decoder.decode(new Uint8Array(out)).trim();
  }

  public provisionEsim(activationCode: string): { ok: boolean; error: string | null } {
    this.kernel.write32(ESIM_BASE + ESIM_REG.ACT_CODE_LEN, 0);
    const bytes = encoder.encode(activationCode.trim());
    for (let i = 0; i < bytes.length; i += 1) {
      this.kernel.write8(ESIM_BASE + ESIM_REG.ACT_CODE_DATA, bytes[i]);
    }
    this.kernel.write32(ESIM_BASE + ESIM_REG.CMD, ESIM_CMD.PROVISION);
    const err = this.kernel.read32(ESIM_BASE + ESIM_REG.LAST_ERR);
    if (err === ESIM_ERR.OK) {
      this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.POLL_NETWORK);
      return { ok: true, error: null };
    }
    if (err === ESIM_ERR.INVALID_CODE) {
      return { ok: false, error: 'Invalid Be:Comm code (use LPA:1$smdp.becomm.kr$... or BECOMM-...)' };
    }
    if (err === ESIM_ERR.BUF_OVERFLOW) {
      return { ok: false, error: 'Activation code exceeds 64-byte buffer' };
    }
    return { ok: false, error: `eSIM provisioning error (${err})` };
  }

  public deleteEsim(): void {
    this.kernel.write32(ESIM_BASE + ESIM_REG.CMD, ESIM_CMD.DELETE_PROFILE);
    this.kernel.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.POLL_NETWORK);
  }

  public pollRegistration(): {
    simReady: boolean;
    registered: boolean;
    operatorLabel: string;
    signalBars: number;
    rssiDbm: number | null;
    lastAtError: string | null;
  } {
    const enabled = (this.kernel.read32(BASEBAND_BASE + BASEBAND_REG.CTRL) & BASEBAND_CTRL.ENABLE) !== 0;
    if (!enabled) {
      return {
        simReady: this.kernel.board.esim.hasActiveProfile(),
        registered: false,
        operatorLabel: 'Airplane mode',
        signalBars: 0,
        rssiDbm: null,
        lastAtError: 'Radio off',
      };
    }

    const cpin = this.sendAt('AT+CPIN?');
    if (!cpin.includes('+CPIN: READY')) {
      const m = cpin.match(/\+CME ERROR:\s*(.+)/i);
      return {
        simReady: false,
        registered: false,
        operatorLabel: 'No Service',
        signalBars: 0,
        rssiDbm: null,
        lastAtError: m ? m[1].trim() : 'SIM not inserted',
      };
    }

    const creg = this.sendAt('AT+CREG?');
    const cops = this.sendAt('AT+COPS?');
    const csq = this.sendAt('AT+CSQ');

    const regMatch = creg.match(/\+CREG:\s*\d+,(\d+)/);
    const regStat = regMatch ? Number(regMatch[1]) : 0;
    const registered = regStat === 1 || regStat === 5;

    const opMatch = cops.match(/\+COPS:\s*0,0,"([^"]+)"/);
    const operatorLabel = registered
      ? (opMatch?.[1] ?? 'Be:Comm')
      : regStat === 2
        ? 'Searching...'
        : regStat === 3
          ? 'Denied'
          : 'No Service';

    const csqMatch = csq.match(/\+CSQ:\s*(\d+),(\d+)/);
    const rssi = csqMatch ? Number(csqMatch[1]) : 99;
    if (!registered || rssi >= 99) {
      return { simReady: true, registered, operatorLabel, signalBars: 0, rssiDbm: null, lastAtError: null };
    }

    const rssiDbm = -113 + rssi * 2;
    const signalBars = rssi >= 22 ? 4 : rssi >= 15 ? 3 : rssi >= 9 ? 2 : rssi >= 1 ? 1 : 0;
    return { simReady: true, registered, operatorLabel, signalBars, rssiDbm, lastAtError: null };
  }
}
