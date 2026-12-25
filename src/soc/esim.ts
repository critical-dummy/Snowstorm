/**
 * Be:Comm Virtual eSIM Secure Element / NVRAM Controller (0x1000_7000)
 *
 * Implements a factory-empty, SGP.22-inspired local provisioning simulation:
 *   - Ships strictly empty (NO_PROFILE) on fresh boot.
 *   - Accepts local Be:Comm activation string patterns and derives deterministic
 *     virtual ICCID (898205..., 20 digits, Luhn-checked) and IMSI (45005..., 15 digits).
 *   - Does NOT perform real GSMA SGP.22 / ES9+ / SM-DP+ downloads or eUICC cryptography.
 *   - Raw activation codes are not persisted after deriving the virtual profile.
 *   - Corrupt or unknown-version NVRAM records are preserved untouched (never auto-deleted)
 *     and exposed as CORRUPT / UNSUPPORTED_VERSION until explicitly reset by the user.
 *   - Distinguishes "active in RAM" from "committed to persistent NVRAM" via serialized
 *     transaction promises and explicit PERSISTENCE_ERROR state reporting.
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

export const ESIM_SCHEMA_VERSION = 1 as const;

export const BECOMM_CARRIER_NAME = 'Be:Comm';
export const BECOMM_MCC_MNC = 45005;
export const BECOMM_ICCID_PREFIX = '898205';
export const BECOMM_IMSI_PREFIX = '45005';

export interface EsimNvramProfile {
  version: 1;
  iccid: string; // 20-digit virtual ICCID starting with 898205 (Luhn checked)
  imsi: string; // 15-digit virtual IMSI starting with 45005 (Be:Comm virtual PLMN)
  carrier: string; // "Be:Comm"
  mccMnc: number; // 45005
  provisionedAtMs: number;
  writeCount: number;
}

export type EsimProfileStateName =
  | 'NO_PROFILE'
  | 'READY'
  | 'LOCKED'
  | 'ERROR'
  | 'CORRUPT'
  | 'UNSUPPORTED_VERSION';

export type EsimPersistenceState = 'volatile' | 'idle' | 'pending' | 'committed' | 'error';

export type EsimValidationResult =
  | { status: 'valid'; profile: EsimNvramProfile }
  | { status: 'unsupported_version'; version: number; reason: string }
  | { status: 'corrupt'; reason: string };

export interface EsimState {
  profileState: EsimProfileStateName;
  hasProfile: boolean;
  simulated: true;
  iccid: string | null;
  imsi: string | null;
  carrier: string | null;
  mccMnc: number;
  writeCount: number;
  persistentBacking: boolean;
  persistenceState: EsimPersistenceState;
  persistenceError: string | null;
  recordDiagnostic: string | null;
  lastErr: number;
}

export interface EsimPersistenceHooks {
  persistentBacking?: boolean;
  onSaveProfile?: (profile: EsimNvramProfile) => void | Promise<void>;
  onClearProfile?: () => void | Promise<void>;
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

export function computeLuhnCheckDigit(digitsWithoutCheck: string): number {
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

export function isValidIccidLuhn(iccid: string): boolean {
  if (!/^\d{20}$/.test(iccid)) return false;
  const expected = computeLuhnCheckDigit(iccid.slice(0, 19));
  return iccid.charCodeAt(19) - 48 === expected;
}

/** Single canonical schema validator for persisted / hydrated eSIM NVRAM records. */
export function validateEsimNvramProfile(value: unknown): EsimValidationResult {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { status: 'corrupt', reason: 'Stored eSIM record is not a plain object' };
  }
  const rec = value as Record<string, unknown>;

  if (typeof rec.version !== 'number' || !Number.isInteger(rec.version) || rec.version < 1) {
    return { status: 'corrupt', reason: `Invalid schema version: ${String(rec.version)}` };
  }
  if (rec.version !== ESIM_SCHEMA_VERSION) {
    return {
      status: 'unsupported_version',
      version: rec.version,
      reason: `Unsupported eSIM schema version ${rec.version} (expected ${ESIM_SCHEMA_VERSION})`,
    };
  }

  if (typeof rec.iccid !== 'string' || !rec.iccid.startsWith(BECOMM_ICCID_PREFIX)) {
    return { status: 'corrupt', reason: `ICCID must start with ${BECOMM_ICCID_PREFIX}` };
  }
  if (!isValidIccidLuhn(rec.iccid)) {
    return { status: 'corrupt', reason: 'ICCID must be 20 digits passing Luhn checksum' };
  }

  if (typeof rec.imsi !== 'string' || !/^\d{15}$/.test(rec.imsi) || !rec.imsi.startsWith(BECOMM_IMSI_PREFIX)) {
    return { status: 'corrupt', reason: `IMSI must be 15 digits starting with ${BECOMM_IMSI_PREFIX}` };
  }

  if (typeof rec.carrier !== 'string' || rec.carrier.trim() !== BECOMM_CARRIER_NAME) {
    return { status: 'corrupt', reason: `Carrier mismatch: expected ${BECOMM_CARRIER_NAME}` };
  }
  if (typeof rec.mccMnc !== 'number' || rec.mccMnc !== BECOMM_MCC_MNC) {
    return { status: 'corrupt', reason: `MCC/MNC mismatch: expected ${BECOMM_MCC_MNC}` };
  }
  if (
    typeof rec.provisionedAtMs !== 'number' ||
    !Number.isFinite(rec.provisionedAtMs) ||
    rec.provisionedAtMs <= 0
  ) {
    return { status: 'corrupt', reason: 'Invalid provisionedAtMs timestamp' };
  }
  if (
    typeof rec.writeCount !== 'number' ||
    !Number.isInteger(rec.writeCount) ||
    rec.writeCount < 1
  ) {
    return { status: 'corrupt', reason: 'Invalid writeCount (must be integer >= 1)' };
  }

  // Explicitly construct a clean typed object without copying legacy/raw fields like activationCode.
  return {
    status: 'valid',
    profile: {
      version: ESIM_SCHEMA_VERSION,
      iccid: rec.iccid,
      imsi: rec.imsi,
      carrier: BECOMM_CARRIER_NAME,
      mccMnc: BECOMM_MCC_MNC,
      provisionedAtMs: rec.provisionedAtMs,
      writeCount: rec.writeCount,
    },
  };
}

function deriveBeCommProfile(activationCode: string, writeCount: number): EsimNvramProfile {
  const h1 = fnv1aHash(activationCode, 0x811c_9dc5);
  const h2 = fnv1aHash(activationCode, 0x9e37_79b9);
  const h3 = fnv1aHash(`${activationCode}:imsi`, 0x517c_c1b7);

  // Virtual ICCID: 89 (Telecom) + 82 (KR) + 05 (Be:Comm) + 13 digits + 1 Luhn check digit = 20 digits
  const iccidTail = `${String(h1 % 10_000_000).padStart(7, '0')}${String(h2 % 1_000_000).padStart(6, '0')}`;
  const iccidBody = `${BECOMM_ICCID_PREFIX}${iccidTail}`;
  const iccid = `${iccidBody}${computeLuhnCheckDigit(iccidBody)}`;

  // Virtual IMSI: 450 (KR MCC) + 05 (Be:Comm MNC) + 10-digit MSIN = 15 digits
  const msin = `${String(h3 % 100_000).padStart(5, '0')}${String(((h1 ^ h2) >>> 0) % 100_000).padStart(5, '0')}`;
  const imsi = `${BECOMM_IMSI_PREFIX}${msin}`;

  return {
    version: ESIM_SCHEMA_VERSION,
    iccid,
    imsi,
    carrier: BECOMM_CARRIER_NAME,
    mccMnc: BECOMM_MCC_MNC,
    provisionedAtMs: Date.now(),
    writeCount,
  };
}

function isValidBeCommActivationCode(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > ESIM_ACT_BUF_SIZE) {
    return false;
  }
  // Accept SGP.22-inspired local URI for Be:Comm or explicit Be:Comm virtual test code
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
  private persistenceState: EsimPersistenceState = 'volatile';
  private persistenceError: string | null = null;
  private recordDiagnostic: string | null = null;
  private quarantinedRawRecord: unknown = undefined;
  private persistOpSeq = 0;
  private persistChain: Promise<void> = Promise.resolve();

  private onSaveProfile?: (profile: EsimNvramProfile) => void | Promise<void>;
  private onClearProfile?: () => void | Promise<void>;
  private onProfileChange?: (profile: EsimNvramProfile | null) => void;
  private onPersistenceUpdate?: (state: EsimState) => void;

  constructor(
    options?: EsimPersistenceHooks & {
      onProfileChange?: (profile: EsimNvramProfile | null) => void;
      onPersistenceUpdate?: (state: EsimState) => void;
    },
  ) {
    this.persistentBacking = Boolean(options?.persistentBacking);
    this.persistenceState = this.persistentBacking ? 'idle' : 'volatile';
    this.onSaveProfile = options?.onSaveProfile;
    this.onClearProfile = options?.onClearProfile;
    this.onProfileChange = options?.onProfileChange;
    this.onPersistenceUpdate = options?.onPersistenceUpdate;
  }

  public setOnProfileChange(cb: (profile: EsimNvramProfile | null) => void): void {
    this.onProfileChange = cb;
  }

  public setOnPersistenceUpdate(cb: (state: EsimState) => void): void {
    this.onPersistenceUpdate = cb;
  }

  public setPersistenceHooks(hooks: EsimPersistenceHooks): void {
    if (hooks.persistentBacking !== undefined) {
      this.persistentBacking = hooks.persistentBacking;
      if (this.persistentBacking && this.persistenceState === 'volatile') {
        this.persistenceState = 'idle';
      } else if (!this.persistentBacking) {
        this.persistenceState = 'volatile';
      }
    }
    if (hooks.onSaveProfile) {
      this.onSaveProfile = hooks.onSaveProfile;
    }
    if (hooks.onClearProfile) {
      this.onClearProfile = hooks.onClearProfile;
    }
  }

  /** Awaits all queued save/delete persistence operations (useful in worker teardown and tests). */
  public flushPersistence(): Promise<void> {
    return this.persistChain;
  }

  private enqueuePersistence(opName: string, fn: () => void | Promise<void>): void {
    if (!this.persistentBacking) {
      this.persistenceState = 'volatile';
      return;
    }
    const seq = ++this.persistOpSeq;
    this.persistenceState = 'pending';
    this.persistenceError = null;
    this.onPersistenceUpdate?.(this.getState());

    this.persistChain = this.persistChain
      .then(() => Promise.resolve().then(fn))
      .then(() => {
        if (seq === this.persistOpSeq) {
          this.persistenceState = 'committed';
          this.persistenceError = null;
          this.onPersistenceUpdate?.(this.getState());
        }
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        if (seq === this.persistOpSeq) {
          this.persistenceState = 'error';
          this.persistenceError = `${opName} failed: ${msg}`;
          this.lastErr = ESIM_ERR.PERSISTENCE_FAILED;
          this.onPersistenceUpdate?.(this.getState());
        }
      });
  }

  /**
   * Hydrates a persisted NVRAM record using strict schema validation without re-saving.
   * Invalid or future-version records are preserved untouched (not auto-deleted) and
   * transition the device to CORRUPT / UNSUPPORTED_VERSION rather than READY.
   */
  public hydrateProfile(rawRecord: unknown): EsimProfileStateName {
    this.quarantinedRawRecord = undefined;
    this.recordDiagnostic = null;

    if (rawRecord === null || rawRecord === undefined) {
      this.profile = null;
      this.writeCount = 0;
      this.syncStringBuffers();
      this.profileState = ESIM_PROFILE_STATE.NO_PROFILE;
      this.lastErr = ESIM_ERR.OK;
      this.onProfileChange?.(null);
      return 'NO_PROFILE';
    }

    const check = validateEsimNvramProfile(rawRecord);
    if (check.status === 'valid') {
      this.profile = { ...check.profile };
      this.writeCount = check.profile.writeCount;
      this.syncStringBuffers();
      this.profileState = ESIM_PROFILE_STATE.READY;
      this.lastErr = ESIM_ERR.OK;
      this.onProfileChange?.({ ...this.profile });
      return 'READY';
    }

    // Preserve raw payload untouched so recovery / future migration remains possible.
    this.profile = null;
    this.quarantinedRawRecord = rawRecord;
    this.recordDiagnostic = check.reason;
    this.syncStringBuffers();
    if (check.status === 'unsupported_version') {
      this.profileState = ESIM_PROFILE_STATE.UNSUPPORTED_VERSION;
      this.lastErr = ESIM_ERR.UNSUPPORTED_VERSION;
      this.onProfileChange?.(null);
      return 'UNSUPPORTED_VERSION';
    }

    this.profileState = ESIM_PROFILE_STATE.CORRUPT;
    this.lastErr = ESIM_ERR.CORRUPT_RECORD;
    this.onProfileChange?.(null);
    return 'CORRUPT';
  }

  /** Soft/hard board reset preserves eUICC NVRAM contents unless wipeNvram=true. */
  public reset(wipeNvram = false): void {
    this.actBuf.fill(0);
    this.actLen = 0;
    if (wipeNvram) {
      this.deleteProfile();
    } else if (
      this.profileState !== ESIM_PROFILE_STATE.CORRUPT &&
      this.profileState !== ESIM_PROFILE_STATE.UNSUPPORTED_VERSION &&
      this.persistenceState !== 'error'
    ) {
      this.lastErr = ESIM_ERR.OK;
    }
  }

  public hasActiveProfile(): boolean {
    return this.profile !== null && this.profileState === ESIM_PROFILE_STATE.READY;
  }

  public getProfile(): EsimNvramProfile | null {
    return this.profile ? { ...this.profile } : null;
  }

  public getQuarantinedRecord(): unknown {
    return this.quarantinedRawRecord;
  }

  /** Direct programmatic virtual provisioning helper (also invoked by MMIO CMD=PROVISION). */
  public provisionWithCode(
    activationCode: string,
  ): { ok: boolean; err: number; profile: EsimNvramProfile | null } {
    const clean = activationCode.replace(/\0/g, '').trim();
    if (!isValidBeCommActivationCode(clean)) {
      this.lastErr = ESIM_ERR.INVALID_CODE;
      return { ok: false, err: ESIM_ERR.INVALID_CODE, profile: null };
    }
    this.writeCount += 1;
    this.profile = deriveBeCommProfile(clean, this.writeCount);
    this.quarantinedRawRecord = undefined;
    this.recordDiagnostic = null;
    this.profileState = ESIM_PROFILE_STATE.READY;
    this.lastErr = ESIM_ERR.OK;
    this.syncStringBuffers();
    const snapshot = { ...this.profile };
    if (this.onSaveProfile) {
      this.enqueuePersistence('save', () => this.onSaveProfile!(snapshot));
    }
    this.onProfileChange?.({ ...snapshot });
    return { ok: true, err: ESIM_ERR.OK, profile: { ...snapshot } };
  }

  /** Explicitly clears active OR quarantined (CORRUPT / UNSUPPORTED_VERSION) profile record. */
  public deleteProfile(): boolean {
    const hasQuarantined = this.quarantinedRawRecord !== undefined;
    if (!this.profile && !hasQuarantined) {
      this.lastErr = ESIM_ERR.NO_PROFILE;
      return false;
    }
    this.profile = null;
    this.quarantinedRawRecord = undefined;
    this.recordDiagnostic = null;
    this.profileState = ESIM_PROFILE_STATE.NO_PROFILE;
    this.lastErr = ESIM_ERR.OK;
    this.writeCount += 1;
    this.syncStringBuffers();
    if (this.onClearProfile) {
      this.enqueuePersistence('delete', () => this.onClearProfile!());
    }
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
        if (this.persistenceState === 'pending') s |= ESIM_STATUS.BUSY;
        if (
          this.lastErr !== ESIM_ERR.OK ||
          this.profileState === ESIM_PROFILE_STATE.CORRUPT ||
          this.profileState === ESIM_PROFILE_STATE.UNSUPPORTED_VERSION
        ) {
          s |= ESIM_STATUS.ERROR;
        }
        if (this.persistentBacking) s |= ESIM_STATUS.PERSISTENT_NVRAM;
        if (this.persistenceState === 'error') s |= ESIM_STATUS.PERSISTENCE_ERROR;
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
          if (
            this.profileState === ESIM_PROFILE_STATE.CORRUPT ||
            this.profileState === ESIM_PROFILE_STATE.UNSUPPORTED_VERSION
          ) {
            this.lastErr =
              this.profileState === ESIM_PROFILE_STATE.UNSUPPORTED_VERSION
                ? ESIM_ERR.UNSUPPORTED_VERSION
                : ESIM_ERR.CORRUPT_RECORD;
          } else {
            this.profileState = this.profile ? ESIM_PROFILE_STATE.READY : ESIM_PROFILE_STATE.NO_PROFILE;
            this.lastErr = this.profile ? ESIM_ERR.OK : ESIM_ERR.NO_PROFILE;
          }
        } else {
          this.lastErr = ESIM_ERR.INVALID_CMD;
        }
        break;
      }
    }
  }

  public getState(): EsimState {
    const profileState: EsimProfileStateName =
      this.profileState === ESIM_PROFILE_STATE.READY
        ? 'READY'
        : this.profileState === ESIM_PROFILE_STATE.LOCKED
          ? 'LOCKED'
          : this.profileState === ESIM_PROFILE_STATE.CORRUPT
            ? 'CORRUPT'
            : this.profileState === ESIM_PROFILE_STATE.UNSUPPORTED_VERSION
              ? 'UNSUPPORTED_VERSION'
              : this.profileState === ESIM_PROFILE_STATE.ERROR
                ? 'ERROR'
                : 'NO_PROFILE';

    return {
      profileState,
      hasProfile: this.hasActiveProfile(),
      simulated: true,
      iccid: this.profile?.iccid ?? null,
      imsi: this.profile?.imsi ?? null,
      carrier: this.profile?.carrier ?? null,
      mccMnc: this.profile?.mccMnc ?? 0,
      writeCount: this.writeCount,
      persistentBacking: this.persistentBacking,
      persistenceState: this.persistenceState,
      persistenceError: this.persistenceError,
      recordDiagnostic: this.recordDiagnostic,
      lastErr: this.lastErr,
    };
  }
}
