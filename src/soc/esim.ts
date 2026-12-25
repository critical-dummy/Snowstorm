/**
 * Be:Comm eSIM Secure Element (eUICC) & Non-Volatile NVRAM Controller (0x1000_7000)
 *
 * Implements factory-empty GSMA SGP.22-inspired LPA / SM-DP+ profile provisioning:
 *   - Ships strictly empty (NO_PROFILE) on fresh boot.
 *   - Provisioning via activation code stores a deterministic unique ICCID (898205...)
 *     and IMSI (45005... — Be:Comm virtual PLMN) into persistent NVRAM hooks (IndexedDB).
 *   - Preserves provisioned profile across hard resets / power cycles (real eUICC behavior).
 */

import {
  ESIM_ACT_BUF_SIZE,
  ESIM_CMD,
  ESIM_ERR,
  ESIM_ID_VALUE,
  ESIM_PROFILE_STATE,
  ESIM_REG,
  ESIM_STATUS,
  ESIM_STR_BUF_SIZE,
} from './memoryMap';

export interface EsimNvramProfile {
  version: 1;
  iccid: string; // 20-digit ICCID starting with 898205 (Luhn checked)
  imsi: string; // 15-digit IMSI starting with 45005 (Be:Comm PLMN)
  carrier: string; // "Be:Comm"
  mccMnc: number; // 45005
  activationCode: string;
  provisionedAtMs: number;
  writeCount: number;
}

export interface EsimState {
  profileState: 'NO_PROFILE' | 'READY' | 'LOCKED' | 'ERROR';
  hasProfile: boolean;
  iccid: string | null;
  imsi: string | null;
  carrier: string | null;
  mccMnc: number;
  writeCount: number;
  persistentBacking: boolean;
  lastErr: number;
}

export interface EsimPersistenceHooks {
  persistentBacking?: boolean;
  onSaveProfile?: (profile: EsimNvramProfile) => void;
  onClearProfile?: () => void;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function fnv1aHash(input: string, seed = 0x811c_9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x0100_0193) >>> 0;
  }
  return hash >>> 0;
}

function luhnCheckDigit(digitsWithoutCheck: string): number {
  let sum = 0;
  for (let i = digitsWithoutCheck.length - 1, pos = 0; i >= 0; i -= 1, pos += 1) {
    let d = digitsWithoutCheck.charCodeAt(i) - 48;
    if (pos % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}

function deriveBeCommProfile(activationCode: string, writeCount: number): EsimNvramProfile {
  const h1 = fnv1aHash(activationCode, 0x811c_9dc5);
  const h2 = fnv1aHash(activationCode, 0x9e37_79b9);
  const h3 = fnv1aHash(`${activationCode}:imsi`, 0x517c_c1b7);

  // ICCID: 89 (Telecom) + 82 (KR) + 05 (Be:Comm) + 13 digits + 1 Luhn check digit = 20 digits
  const iccidTail = `${String(h1 % 10_000_000).padStart(7, '0')}${String(h2 % 1_000_000).padStart(6, '0')}`;
  const iccidBody = `898205${iccidTail}`;
  const iccid = `${iccidBody}${luhnCheckDigit(iccidBody)}`;

  // IMSI: 450 (KR MCC) + 05 (Be:Comm MNC) + 10-digit MSIN = 15 digits
  const msin = `${String(h3 % 100_000).padStart(5, '0')}${String(((h1 ^ h2) >>> 0) % 100_000).padStart(5, '0')}`;
  const imsi = `45005${msin}`;

  return {
    version: 1,
    iccid,
    imsi,
    carrier: 'Be:Comm',
    mccMnc: 45005,
    activationCode,
    provisionedAtMs: Date.now(),
    writeCount,
  };
}

function isValidBeCommActivationCode(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > ESIM_ACT_BUF_SIZE) {
    return false;
  }
  // Accept GSMA SGP.22 LPA URI for Be:Comm or explicit Be:Comm provisioning code
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('LPA:1$')) {
    return upper.includes('BECOMM') && trimmed.split('$').length >= 3;
  }
  return upper.startsWith('BECOMM-') || upper.startsWith('BC-');
}

export class EsimSecureElement {
  private profile: EsimNvramProfile | null = null;
  private profileState: number = ESIM_PROFILE_STATE.NO_PROFILE;
  private lastErr: number = ESIM_ERR.OK;
  private writeCount = 0;

  private readonly actBuf = new Uint8Array(ESIM_ACT_BUF_SIZE);
  private actLen = 0;
  private readonly iccidBuf = new Uint8Array(ESIM_STR_BUF_SIZE);
  private readonly imsiBuf = new Uint8Array(ESIM_STR_BUF_SIZE);
  private readonly carrierBuf = new Uint8Array(ESIM_STR_BUF_SIZE);

  private persistentBacking = false;
  private onSaveProfile?: (profile: EsimNvramProfile) => void;
  private onClearProfile?: () => void;
  private onProfileChange?: (profile: EsimNvramProfile | null) => void;

  constructor(options?: EsimPersistenceHooks & { onProfileChange?: (profile: EsimNvramProfile | null) => void }) {
    this.persistentBacking = Boolean(options?.persistentBacking);
    this.onSaveProfile = options?.onSaveProfile;
    this.onClearProfile = options?.onClearProfile;
    this.onProfileChange = options?.onProfileChange;
  }

  public setOnProfileChange(cb: (profile: EsimNvramProfile | null) => void): void {
    this.onProfileChange = cb;
  }

  public setPersistenceHooks(hooks: EsimPersistenceHooks): void {
    if (hooks.persistentBacking !== undefined) {
      this.persistentBacking = hooks.persistentBacking;
    }
    if (hooks.onSaveProfile) {
      this.onSaveProfile = hooks.onSaveProfile;
    }
    if (hooks.onClearProfile) {
      this.onClearProfile = hooks.onClearProfile;
    }
  }

  /** Hydrates a previously persisted NVRAM profile from IndexedDB / localStorage without re-saving. */
  public hydrateProfile(profile: EsimNvramProfile | null): void {
    this.profile = profile ? { ...profile } : null;
    this.writeCount = profile?.writeCount ?? 0;
    this.syncStringBuffers();
    this.profileState = this.profile ? ESIM_PROFILE_STATE.READY : ESIM_PROFILE_STATE.NO_PROFILE;
    this.lastErr = ESIM_ERR.OK;
    this.onProfileChange?.(this.profile ? { ...this.profile } : null);
  }

  /** Soft/hard board reset preserves eUICC NVRAM contents unless wipeNvram=true. */
  public reset(wipeNvram = false): void {
    this.actBuf.fill(0);
    this.actLen = 0;
    this.lastErr = ESIM_ERR.OK;
    if (wipeNvram) {
      this.profile = null;
      this.writeCount = 0;
      this.syncStringBuffers();
      this.profileState = ESIM_PROFILE_STATE.NO_PROFILE;
      this.onClearProfile?.();
      this.onProfileChange?.(null);
    }
  }

  public hasActiveProfile(): boolean {
    return this.profile !== null && this.profileState === ESIM_PROFILE_STATE.READY;
  }

  public getProfile(): EsimNvramProfile | null {
    return this.profile ? { ...this.profile } : null;
  }

  /** Direct programmatic LPA provisioning helper (also invoked by MMIO CMD=PROVISION). */
  public provisionWithCode(activationCode: string): { ok: boolean; err: number; profile: EsimNvramProfile | null } {
    const clean = activationCode.replace(/\0/g, '').trim();
    if (!isValidBeCommActivationCode(clean)) {
      this.lastErr = ESIM_ERR.INVALID_CODE;
      return { ok: false, err: ESIM_ERR.INVALID_CODE, profile: null };
    }
    this.writeCount += 1;
    this.profile = deriveBeCommProfile(clean, this.writeCount);
    this.profileState = ESIM_PROFILE_STATE.READY;
    this.lastErr = ESIM_ERR.OK;
    this.syncStringBuffers();
    this.onSaveProfile?.({ ...this.profile });
    this.onProfileChange?.({ ...this.profile });
    return { ok: true, err: ESIM_ERR.OK, profile: { ...this.profile } };
  }

  public deleteProfile(): boolean {
    if (!this.profile) {
      this.lastErr = ESIM_ERR.NO_PROFILE;
      return false;
    }
    this.profile = null;
    this.profileState = ESIM_PROFILE_STATE.NO_PROFILE;
    this.lastErr = ESIM_ERR.OK;
    this.writeCount += 1;
    this.syncStringBuffers();
    this.onClearProfile?.();
    this.onProfileChange?.(null);
    return true;
  }

  private syncStringBuffers(): void {
    this.iccidBuf.fill(0);
    this.imsiBuf.fill(0);
    this.carrierBuf.fill(0);
    if (!this.profile) return;
    this.iccidBuf.set(textEncoder.encode(this.profile.iccid).subarray(0, ESIM_STR_BUF_SIZE - 1));
    this.imsiBuf.set(textEncoder.encode(this.profile.imsi).subarray(0, ESIM_STR_BUF_SIZE - 1));
    this.carrierBuf.set(textEncoder.encode(this.profile.carrier).subarray(0, ESIM_STR_BUF_SIZE - 1));
  }

  private readBufferByte(offset: number): number {
    if (offset >= ESIM_REG.ACT_CODE_BUF && offset < ESIM_REG.ACT_CODE_BUF + ESIM_ACT_BUF_SIZE) {
      return this.actBuf[offset - ESIM_REG.ACT_CODE_BUF];
    }
    if (offset >= ESIM_REG.ICCID_BUF && offset < ESIM_REG.ICCID_BUF + ESIM_STR_BUF_SIZE) {
      return this.iccidBuf[offset - ESIM_REG.ICCID_BUF];
    }
    if (offset >= ESIM_REG.IMSI_BUF && offset < ESIM_REG.IMSI_BUF + ESIM_STR_BUF_SIZE) {
      return this.imsiBuf[offset - ESIM_REG.IMSI_BUF];
    }
    if (offset >= ESIM_REG.CARRIER_BUF && offset < ESIM_REG.CARRIER_BUF + ESIM_STR_BUF_SIZE) {
      return this.carrierBuf[offset - ESIM_REG.CARRIER_BUF];
    }
    return 0;
  }

  public read8(offset: number): number {
    if (offset >= ESIM_REG.ACT_CODE_BUF && offset < ESIM_REG.CARRIER_BUF + ESIM_STR_BUF_SIZE) {
      return this.readBufferByte(offset);
    }
    const aligned = offset & ~3;
    const shift = (offset & 3) * 8;
    return (this.read32(aligned) >>> shift) & 0xff;
  }

  public write8(offset: number, value: number): void {
    const b = value & 0xff;
    if (offset === ESIM_REG.ACT_CODE_DATA) {
      if (this.actLen < ESIM_ACT_BUF_SIZE) {
        this.actBuf[this.actLen++] = b;
      } else {
        this.lastErr = ESIM_ERR.BUF_OVERFLOW;
      }
      return;
    }
    if (offset >= ESIM_REG.ACT_CODE_BUF && offset < ESIM_REG.ACT_CODE_BUF + ESIM_ACT_BUF_SIZE) {
      const idx = offset - ESIM_REG.ACT_CODE_BUF;
      this.actBuf[idx] = b;
      if (b !== 0 && idx + 1 > this.actLen) {
        this.actLen = idx + 1;
      }
      return;
    }
    this.write32(offset & ~3, b);
  }

  public read32(offset: number): number {
    if (offset >= ESIM_REG.ACT_CODE_BUF && offset < ESIM_REG.CARRIER_BUF + ESIM_STR_BUF_SIZE) {
      return (
        ((this.readBufferByte(offset)) |
          (this.readBufferByte(offset + 1) << 8) |
          (this.readBufferByte(offset + 2) << 16) |
          (this.readBufferByte(offset + 3) << 24)) >>>
        0
      );
    }

    switch (offset) {
      case ESIM_REG.ID:
        return ESIM_ID_VALUE;
      case ESIM_REG.STATUS: {
        let s = ESIM_STATUS.PRESENT;
        if (this.hasActiveProfile()) s |= ESIM_STATUS.PROFILE_ACTIVE;
        if (this.lastErr !== ESIM_ERR.OK) s |= ESIM_STATUS.ERROR;
        if (this.persistentBacking) s |= ESIM_STATUS.PERSISTENT_NVRAM;
        return s >>> 0;
      }
      case ESIM_REG.PROFILE_STATE:
        return this.profileState >>> 0;
      case ESIM_REG.ACT_CODE_LEN:
        return this.actLen >>> 0;
      case ESIM_REG.LAST_ERR:
        return this.lastErr >>> 0;
      case ESIM_REG.ICCID_LEN:
        return this.profile ? this.profile.iccid.length : 0;
      case ESIM_REG.IMSI_LEN:
        return this.profile ? this.profile.imsi.length : 0;
      case ESIM_REG.MCC_MNC:
        return this.profile ? this.profile.mccMnc : 0;
      case ESIM_REG.WRITE_COUNT:
        return this.writeCount >>> 0;
      default:
        return 0;
    }
  }

  public write32(offset: number, value: number): void {
    const v = value >>> 0;
    if (offset >= ESIM_REG.ACT_CODE_BUF && offset < ESIM_REG.ACT_CODE_BUF + ESIM_ACT_BUF_SIZE) {
      const base = offset - ESIM_REG.ACT_CODE_BUF;
      for (let i = 0; i < 4 && base + i < ESIM_ACT_BUF_SIZE; i += 1) {
        const b = (v >>> (i * 8)) & 0xff;
        this.actBuf[base + i] = b;
        if (b !== 0 && base + i + 1 > this.actLen) {
          this.actLen = base + i + 1;
        }
      }
      return;
    }

    switch (offset) {
      case ESIM_REG.ACT_CODE_LEN: {
        const clamped = Math.min(ESIM_ACT_BUF_SIZE, v);
        this.actLen = clamped;
        if (clamped === 0) {
          this.actBuf.fill(0);
        }
        break;
      }
      case ESIM_REG.ACT_CODE_DATA: {
        this.write8(ESIM_REG.ACT_CODE_DATA, v & 0xff);
        break;
      }
      case ESIM_REG.CMD: {
        if (v === ESIM_CMD.PROVISION) {
          const code = textDecoder.decode(this.actBuf.subarray(0, this.actLen));
          this.provisionWithCode(code);
          this.actBuf.fill(0);
          this.actLen = 0;
        } else if (v === ESIM_CMD.DELETE_PROFILE) {
          this.deleteProfile();
        } else if (v === ESIM_CMD.QUERY_STATE) {
          this.profileState = this.profile ? ESIM_PROFILE_STATE.READY : ESIM_PROFILE_STATE.NO_PROFILE;
          this.lastErr = this.profile ? ESIM_ERR.OK : ESIM_ERR.NO_PROFILE;
        } else {
          this.lastErr = ESIM_ERR.INVALID_CMD;
        }
        break;
      }
    }
  }

  public getState(): EsimState {
    return {
      profileState:
        this.profileState === ESIM_PROFILE_STATE.READY
          ? 'READY'
          : this.profileState === ESIM_PROFILE_STATE.LOCKED
            ? 'LOCKED'
            : this.profileState === ESIM_PROFILE_STATE.ERROR
              ? 'ERROR'
              : 'NO_PROFILE',
      hasProfile: this.hasActiveProfile(),
      iccid: this.profile?.iccid ?? null,
      imsi: this.profile?.imsi ?? null,
      carrier: this.profile?.carrier ?? null,
      mccMnc: this.profile?.mccMnc ?? 0,
      writeCount: this.writeCount,
      persistentBacking: this.persistentBacking,
      lastErr: this.lastErr,
    };
  }
}
