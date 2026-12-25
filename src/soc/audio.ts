/**
 * SnowBoard-M1 Audio Codec & I2S PCM DSP (0x1000_9000)
 *
 * Reads 16-bit signed little-endian PCM frames directly from a System RAM ring
 * buffer via DMA, emits real Float32Array chunks to the main-thread Web Audio
 * API bridge, enforces underrun/watermark interrupts over GIC/GICv3, and
 * honestly reflects browser autoplay state (`AUDIO_SUSPENDED`).
 */

import {
  AUDIO_CMD,
  AUDIO_CTRL,
  AUDIO_ERR,
  AUDIO_HOST_STATE,
  AUDIO_ID_VALUE,
  AUDIO_INT,
  AUDIO_REG,
  AUDIO_STATUS,
  RAM_SIZE,
} from './memoryMap';

export interface AudioPcmChunk {
  sampleRate: number;
  channels: 1 | 2;
  samples: Float32Array;
}

export interface AudioState {
  enabled: boolean;
  playing: boolean;
  muted: boolean;
  volume: number;
  sampleRate: number;
  bitDepth: number;
  channels: 1 | 2;
  hostState: 'unavailable' | 'suspended' | 'running' | 'closed';
  ringAddr: number;
  ringSize: number;
  readPtr: number;
  writePtr: number;
  availBytes: number;
  framesPlayed: number;
  underrunCount: number;
  intStatus: number;
  lastError: number;
}

const MAX_RING_BYTES = 262_144; // 256 KiB ring window cap
const CYCLES_PER_FRAME = 32; // ~781 frames per 25k-cycle 16ms worker tick (~48 kHz)

function hostStateName(code: number): AudioState['hostState'] {
  switch (code) {
    case AUDIO_HOST_STATE.SUSPENDED:
      return 'suspended';
    case AUDIO_HOST_STATE.RUNNING:
      return 'running';
    case AUDIO_HOST_STATE.CLOSED:
      return 'closed';
    default:
      return 'unavailable';
  }
}

export class AudioDevice {
  private ctrl = AUDIO_CTRL.ENABLE | AUDIO_CTRL.IRQ_ENABLE;
  private hostStateCode: number = AUDIO_HOST_STATE.UNAVAILABLE;
  private sampleRate = 48_000;
  private bitDepth = 16;
  private channels: 1 | 2 = 1;
  private volume = 80;
  private ringAddr = 0;
  private ringSize = 0;
  private writePtr = 0;
  private readPtr = 0;
  private framesPlayed = 0;
  private underrunCount = 0;
  private watermark = 256;
  private intStatus = 0;
  private lastErr: number = AUDIO_ERR.OK;
  private cycleAccum = 0;
  private irqAsserted = false;
  private underrunActive = false;
  private onIrqChange?: (asserted: boolean) => void;

  constructor(options?: {
    initialHostState?: number;
    onIrqChange?: (asserted: boolean) => void;
  }) {
    this.hostStateCode = options?.initialHostState ?? AUDIO_HOST_STATE.UNAVAILABLE;
    this.onIrqChange = options?.onIrqChange;
  }

  public reset(preserveHostState = true): void {
    const hs = preserveHostState ? this.hostStateCode : AUDIO_HOST_STATE.UNAVAILABLE;
    this.ctrl = AUDIO_CTRL.ENABLE | AUDIO_CTRL.IRQ_ENABLE;
    this.hostStateCode = hs;
    this.sampleRate = 48_000;
    this.bitDepth = 16;
    this.channels = 1;
    this.volume = 80;
    this.ringAddr = 0;
    this.ringSize = 0;
    this.writePtr = 0;
    this.readPtr = 0;
    this.framesPlayed = 0;
    this.underrunCount = 0;
    this.watermark = 256;
    this.intStatus = 0;
    this.lastErr = AUDIO_ERR.OK;
    this.cycleAccum = 0;
    this.underrunActive = false;
    this.syncIrqLine();
  }

  private syncIrqLine(): void {
    const irqEnabled = (this.ctrl & AUDIO_CTRL.IRQ_ENABLE) !== 0;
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

  public setHostState(code: number): void {
    const normalized =
      code === AUDIO_HOST_STATE.SUSPENDED ||
      code === AUDIO_HOST_STATE.RUNNING ||
      code === AUDIO_HOST_STATE.CLOSED
        ? code
        : AUDIO_HOST_STATE.UNAVAILABLE;
    if (normalized !== this.hostStateCode) {
      this.hostStateCode = normalized;
      this.raiseInt(AUDIO_INT.HOST_STATE_CHANGE);
    }
  }

  private frameSizeBytes(): number {
    return (this.bitDepth / 8) * this.channels;
  }

  private computeAvailBytes(): number {
    if (this.ringSize === 0) return 0;
    if (this.writePtr >= this.readPtr) {
      return this.writePtr - this.readPtr;
    }
    return this.ringSize - this.readPtr + this.writePtr;
  }

  private isPlaying(): boolean {
    return (this.ctrl & AUDIO_CTRL.ENABLE) !== 0 && (this.ctrl & AUDIO_CTRL.DMA_RUN) !== 0;
  }

  private computeStatus(): number {
    let st = AUDIO_STATUS.ONLINE;
    if (this.isPlaying()) st |= AUDIO_STATUS.PLAYING;
    if (this.hostStateCode === AUDIO_HOST_STATE.RUNNING) st |= AUDIO_STATUS.HOST_RUNNING;
    if (this.hostStateCode === AUDIO_HOST_STATE.SUSPENDED) st |= AUDIO_STATUS.AUDIO_SUSPENDED;
    if (this.hostStateCode === AUDIO_HOST_STATE.UNAVAILABLE) st |= AUDIO_STATUS.HOST_UNAVAILABLE;
    if (this.underrunActive) st |= AUDIO_STATUS.UNDERRUN;
    return st >>> 0;
  }

  /**
   * Advances I2S DMA by `cycles`. Emits at most one contiguous PCM chunk per call
   * so the Web Worker transfers audio smoothly without per-sample GC overhead.
   */
  public tick(
    cycles: number,
    ramBytes: Uint8Array,
    onPcm?: (chunk: AudioPcmChunk) => void,
  ): number {
    if (cycles <= 0 || !this.isPlaying()) {
      return 0;
    }
    if (this.ringSize === 0 || this.ringAddr + this.ringSize > RAM_SIZE) {
      this.lastErr = AUDIO_ERR.INVALID_RING;
      this.underrunActive = true;
      this.underrunCount += 1;
      this.raiseInt(AUDIO_INT.UNDERRUN);
      return 0;
    }

    this.cycleAccum += cycles;
    const dueFrames = Math.floor(this.cycleAccum / CYCLES_PER_FRAME);
    if (dueFrames <= 0) {
      return 0;
    }
    this.cycleAccum -= dueFrames * CYCLES_PER_FRAME;
    return this.drainFrames(dueFrames, ramBytes, onPcm);
  }

  public drainFrames(
    requestedFrames: number,
    ramBytes: Uint8Array,
    onPcm?: (chunk: AudioPcmChunk) => void,
  ): number {
    if (!this.isPlaying() || requestedFrames <= 0) return 0;
    const frameBytes = this.frameSizeBytes();
    if (this.ringSize < frameBytes || this.ringAddr + this.ringSize > RAM_SIZE) {
      this.lastErr = AUDIO_ERR.INVALID_RING;
      this.underrunActive = true;
      this.underrunCount += 1;
      this.raiseInt(AUDIO_INT.UNDERRUN);
      return 0;
    }

    const availBytes = this.computeAvailBytes();
    const availFrames = Math.floor(availBytes / frameBytes);
    const loop = (this.ctrl & AUDIO_CTRL.LOOP) !== 0;

    if (availFrames === 0) {
      if (!loop) {
        if (!this.underrunActive) {
          this.underrunActive = true;
          this.underrunCount += 1;
          this.raiseInt(AUDIO_INT.UNDERRUN);
        }
        return 0;
      }
    }

    const framesToConsume = loop ? requestedFrames : Math.min(requestedFrames, availFrames);
    if (framesToConsume <= 0) return 0;

    const muted = (this.ctrl & AUDIO_CTRL.MUTE) !== 0;
    const gain = muted ? 0 : this.volume / 100;
    const dv = new DataView(ramBytes.buffer, ramBytes.byteOffset, ramBytes.byteLength);
    const samples = onPcm ? new Float32Array(framesToConsume * this.channels) : null;

    let ptr = this.readPtr;
    for (let f = 0; f < framesToConsume; f += 1) {
      for (let ch = 0; ch < this.channels; ch += 1) {
        const byteOff = this.ringAddr + ((ptr + ch * 2) % this.ringSize);
        const s16 = dv.getInt16(byteOff, true);
        if (samples) {
          samples[f * this.channels + ch] = (s16 / 32768) * gain;
        }
      }
      ptr = (ptr + frameBytes) % this.ringSize;
    }

    this.readPtr = ptr;
    this.framesPlayed = (this.framesPlayed + framesToConsume) >>> 0;
    this.underrunActive = false;

    const remainingBytes = this.computeAvailBytes();
    if (!loop && remainingBytes < this.watermark) {
      this.raiseInt(AUDIO_INT.LOW_WATERMARK);
    }
    if (!loop && remainingBytes === 0) {
      this.underrunActive = true;
      this.underrunCount += 1;
      this.raiseInt(AUDIO_INT.UNDERRUN);
    }

    if (samples && onPcm) {
      onPcm({
        sampleRate: this.sampleRate,
        channels: this.channels,
        samples,
      });
    }

    return framesToConsume;
  }

  private execCommand(cmd: number): void {
    switch (cmd) {
      case AUDIO_CMD.RESET_PTRS:
        this.readPtr = 0;
        this.writePtr = 0;
        this.underrunActive = false;
        this.cycleAccum = 0;
        break;
      case AUDIO_CMD.START:
        this.ctrl |= AUDIO_CTRL.ENABLE | AUDIO_CTRL.DMA_RUN;
        this.underrunActive = false;
        this.lastErr = AUDIO_ERR.OK;
        break;
      case AUDIO_CMD.STOP:
        this.ctrl &= ~AUDIO_CTRL.DMA_RUN;
        break;
      case AUDIO_CMD.RESET_CODEC:
        this.reset(true);
        break;
      default:
        this.lastErr = AUDIO_ERR.INVALID_CMD;
        break;
    }
  }

  public read32(offset: number): number {
    switch (offset >>> 0) {
      case AUDIO_REG.ID:
        return AUDIO_ID_VALUE;
      case AUDIO_REG.CTRL:
        return this.ctrl >>> 0;
      case AUDIO_REG.STATUS:
        return this.computeStatus();
      case AUDIO_REG.HOST_STATE:
        return this.hostStateCode >>> 0;
      case AUDIO_REG.SAMPLE_RATE:
        return this.sampleRate >>> 0;
      case AUDIO_REG.BIT_DEPTH:
        return this.bitDepth >>> 0;
      case AUDIO_REG.CHANNELS:
        return this.channels >>> 0;
      case AUDIO_REG.VOLUME:
        return this.volume >>> 0;
      case AUDIO_REG.RING_ADDR:
        return this.ringAddr >>> 0;
      case AUDIO_REG.RING_SIZE:
        return this.ringSize >>> 0;
      case AUDIO_REG.WRITE_PTR:
        return this.writePtr >>> 0;
      case AUDIO_REG.READ_PTR:
        return this.readPtr >>> 0;
      case AUDIO_REG.AVAIL_BYTES:
        return this.computeAvailBytes() >>> 0;
      case AUDIO_REG.FRAMES_PLAYED:
        return this.framesPlayed >>> 0;
      case AUDIO_REG.UNDERRUN_CNT:
        return this.underrunCount >>> 0;
      case AUDIO_REG.WATERMARK:
        return this.watermark >>> 0;
      case AUDIO_REG.INT_STATUS:
        return this.intStatus >>> 0;
      case AUDIO_REG.LAST_ERR:
        return this.lastErr >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const val = value >>> 0;
    switch (offset >>> 0) {
      case AUDIO_REG.CTRL:
        this.ctrl =
          val &
          (AUDIO_CTRL.ENABLE |
            AUDIO_CTRL.DMA_RUN |
            AUDIO_CTRL.IRQ_ENABLE |
            AUDIO_CTRL.MUTE |
            AUDIO_CTRL.LOOP);
        this.syncIrqLine();
        break;
      case AUDIO_REG.SAMPLE_RATE:
        if (val === 44_100 || val === 48_000) {
          this.sampleRate = val;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_RATE;
        }
        break;
      case AUDIO_REG.BIT_DEPTH:
        if (val === 16) {
          this.bitDepth = 16;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_DEPTH;
        }
        break;
      case AUDIO_REG.CHANNELS:
        if (val === 1 || val === 2) {
          this.channels = val;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_CHANNELS;
        }
        break;
      case AUDIO_REG.VOLUME:
        this.volume = Math.min(100, val);
        break;
      case AUDIO_REG.RING_ADDR:
        if (val + this.ringSize <= RAM_SIZE && (val & 1) === 0) {
          this.ringAddr = val;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_RING;
        }
        break;
      case AUDIO_REG.RING_SIZE:
        if (val <= MAX_RING_BYTES && this.ringAddr + val <= RAM_SIZE && val % 2 === 0) {
          this.ringSize = val;
          this.readPtr = 0;
          this.writePtr = 0;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_RING;
        }
        break;
      case AUDIO_REG.WRITE_PTR:
        if (this.ringSize > 0 && val <= this.ringSize) {
          this.writePtr = val === this.ringSize ? this.ringSize - 2 : val & ~1;
          this.underrunActive = false;
          this.lastErr = AUDIO_ERR.OK;
        } else {
          this.lastErr = AUDIO_ERR.INVALID_RING;
        }
        break;
      case AUDIO_REG.WATERMARK:
        this.watermark = val;
        break;
      case AUDIO_REG.INT_CLEAR:
        this.intStatus &= ~val;
        this.syncIrqLine();
        break;
      case AUDIO_REG.CMD:
        this.execCommand(val);
        break;
    }
  }

  public getState(): AudioState {
    return {
      enabled: (this.ctrl & AUDIO_CTRL.ENABLE) !== 0,
      playing: this.isPlaying(),
      muted: (this.ctrl & AUDIO_CTRL.MUTE) !== 0,
      volume: this.volume,
      sampleRate: this.sampleRate,
      bitDepth: this.bitDepth,
      channels: this.channels,
      hostState: hostStateName(this.hostStateCode),
      ringAddr: this.ringAddr,
      ringSize: this.ringSize,
      readPtr: this.readPtr,
      writePtr: this.writePtr,
      availBytes: this.computeAvailBytes(),
      framesPlayed: this.framesPlayed,
      underrunCount: this.underrunCount,
      intStatus: this.intStatus,
      lastError: this.lastErr,
    };
  }
}
