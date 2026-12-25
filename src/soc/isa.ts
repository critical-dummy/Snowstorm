/**
 * SnowBoard-M1 AArch64-Inspired Fixed 32-bit RISC ISA
 * Pure TypeScript assembler + disassembler matching ARMv8 AArch64 bit layouts.
 */

export const REG_XZR = 31;
export const REG_SP = 31;
export const REG_LR = 30;
export const REG_FP = 29;

export const COND = {
  EQ: 0x0,
  NE: 0x1,
  CS: 0x2,
  CC: 0x3,
  GE: 0xa,
  LT: 0xb,
  GT: 0xc,
  LE: 0xd,
  AL: 0xe,
} as const;

export type CondCode = (typeof COND)[keyof typeof COND];

export const COND_NAME: Record<number, string> = {
  0x0: 'EQ',
  0x1: 'NE',
  0x2: 'CS',
  0x3: 'CC',
  0xa: 'GE',
  0xb: 'LT',
  0xc: 'GT',
  0xd: 'LE',
  0xe: 'AL',
};

/** Encodes an official ARMv8-A (op0, op1, CRn, CRm, op2) 15-bit system register key matching (insn >>> 5) & 0x7fff. */
export function sysRegEnc(op0: number, op1: number, crn: number, crm: number, op2: number): number {
  return (
    ((op0 & 1) << 14) |
    ((op1 & 7) << 11) |
    ((crn & 15) << 7) |
    ((crm & 15) << 3) |
    (op2 & 7)
  );
}

/** Exact ARMv8-A architectural system register encodings (all have bit14=1 for op0=3, zero collision with legacy IDs 1..18). */
export const ARCH_SYSREG = {
  // ID / Cache / Thread
  MIDR_EL1: sysRegEnc(3, 0, 0, 0, 0),
  MPIDR_EL1: sysRegEnc(3, 0, 0, 0, 5),
  ID_AA64PFR0_EL1: sysRegEnc(3, 0, 0, 4, 0),
  ID_AA64DFR0_EL1: sysRegEnc(3, 0, 0, 5, 0),
  ID_AA64ISAR0_EL1: sysRegEnc(3, 0, 0, 6, 0),
  ID_AA64MMFR0_EL1: sysRegEnc(3, 0, 0, 7, 0),
  ID_AA64MMFR1_EL1: sysRegEnc(3, 0, 0, 7, 1),
  CCSIDR_EL1: sysRegEnc(3, 1, 0, 0, 0),
  CLIDR_EL1: sysRegEnc(3, 1, 0, 0, 1),
  CSSELR_EL1: sysRegEnc(3, 2, 0, 0, 0),
  CTR_EL0: sysRegEnc(3, 3, 0, 0, 1),
  DCZID_EL0: sysRegEnc(3, 3, 0, 0, 7),
  TPIDR_EL0: sysRegEnc(3, 3, 13, 0, 2),
  TPIDRRO_EL0: sysRegEnc(3, 3, 13, 0, 3),
  TPIDR_EL1: sysRegEnc(3, 0, 13, 0, 4),
  // EL1
  SCTLR_EL1: sysRegEnc(3, 0, 1, 0, 0),
  TTBR0_EL1: sysRegEnc(3, 0, 2, 0, 0),
  TTBR1_EL1: sysRegEnc(3, 0, 2, 0, 1),
  TCR_EL1: sysRegEnc(3, 0, 2, 0, 2),
  SPSR_EL1: sysRegEnc(3, 0, 4, 0, 0),
  ELR_EL1: sysRegEnc(3, 0, 4, 0, 1),
  SP_EL0: sysRegEnc(3, 0, 4, 1, 0),
  CurrentEL: sysRegEnc(3, 0, 4, 2, 2),
  DAIF: sysRegEnc(3, 3, 4, 2, 1),
  FPCR: sysRegEnc(3, 3, 4, 4, 0),
  FPSR: sysRegEnc(3, 3, 4, 4, 1),
  ESR_EL1: sysRegEnc(3, 0, 5, 2, 0),
  FAR_EL1: sysRegEnc(3, 0, 6, 0, 0),
  MAIR_EL1: sysRegEnc(3, 0, 10, 2, 0),
  VBAR_EL1: sysRegEnc(3, 0, 12, 0, 0),
  // EL2 (Hypervisor)
  SCTLR_EL2: sysRegEnc(3, 4, 1, 0, 0),
  HCR_EL2: sysRegEnc(3, 4, 1, 1, 0),
  CPTR_EL2: sysRegEnc(3, 4, 1, 1, 3),
  TTBR0_EL2: sysRegEnc(3, 4, 2, 0, 0),
  TCR_EL2: sysRegEnc(3, 4, 2, 0, 2),
  SPSR_EL2: sysRegEnc(3, 4, 4, 0, 0),
  ELR_EL2: sysRegEnc(3, 4, 4, 0, 1),
  SP_EL1: sysRegEnc(3, 4, 4, 1, 0),
  ESR_EL2: sysRegEnc(3, 4, 5, 2, 0),
  FAR_EL2: sysRegEnc(3, 4, 6, 0, 0),
  MAIR_EL2: sysRegEnc(3, 4, 10, 2, 0),
  VBAR_EL2: sysRegEnc(3, 4, 12, 0, 0),
  TPIDR_EL2: sysRegEnc(3, 4, 13, 0, 2),
  CNTVOFF_EL2: sysRegEnc(3, 4, 14, 0, 3),
  CNTHCTL_EL2: sysRegEnc(3, 4, 14, 1, 0),
  // ARM Generic Timer
  CNTFRQ_EL0: sysRegEnc(3, 3, 14, 0, 0),
  CNTPCT_EL0: sysRegEnc(3, 3, 14, 0, 1),
  CNTVCT_EL0: sysRegEnc(3, 3, 14, 0, 2),
  CNTP_TVAL_EL0: sysRegEnc(3, 3, 14, 2, 0),
  CNTP_CTL_EL0: sysRegEnc(3, 3, 14, 2, 1),
  CNTP_CVAL_EL0: sysRegEnc(3, 3, 14, 2, 2),
  CNTV_TVAL_EL0: sysRegEnc(3, 3, 14, 3, 0),
  CNTV_CTL_EL0: sysRegEnc(3, 3, 14, 3, 1),
  CNTV_CVAL_EL0: sysRegEnc(3, 3, 14, 3, 2),
  // GICv3 ICC_* System Registers
  ICC_PMR_EL1: sysRegEnc(3, 0, 4, 6, 0),
  ICC_RPR_EL1: sysRegEnc(3, 0, 12, 11, 3),
  ICC_SGI1R_EL1: sysRegEnc(3, 0, 12, 11, 5),
  ICC_IAR1_EL1: sysRegEnc(3, 0, 12, 12, 0),
  ICC_EOIR1_EL1: sysRegEnc(3, 0, 12, 12, 1),
  ICC_BPR1_EL1: sysRegEnc(3, 0, 12, 12, 3),
  ICC_CTLR_EL1: sysRegEnc(3, 0, 12, 12, 4),
  ICC_SRE_EL1: sysRegEnc(3, 0, 12, 12, 5),
  ICC_IGRPEN1_EL1: sysRegEnc(3, 0, 12, 12, 7),
  ICC_SRE_EL2: sysRegEnc(3, 4, 12, 9, 5),
} as const;

export const SYSREG = {
  ESR_EL1: 1,
  FAR_EL1: 2,
  MPIDR_EL1: 3,
  CNTPCT_EL0: 4,
  VBAR_EL1: 5,
  ELR_EL1: 6,
  SPSR_EL1: 7,
  SP_EL0: 8,
  TTBR0_EL1: 9,
  TTBR1_EL1: 10,
  TCR_EL1: 11,
  MAIR_EL1: 12,
  SCTLR_EL1: 13,
  DAIF: 14,
  CNTFRQ_EL0: 15,
  MIDR_EL1: 16,
  FPCR: 17,
  FPSR: 18,
} as const;

export const SYSREG_NAME: Record<number, string> = {
  1: 'ESR_EL1',
  2: 'FAR_EL1',
  3: 'MPIDR_EL1',
  4: 'CNTPCT_EL0',
  5: 'VBAR_EL1',
  6: 'ELR_EL1',
  7: 'SPSR_EL1',
  8: 'SP_EL0',
  9: 'TTBR0_EL1',
  10: 'TTBR1_EL1',
  11: 'TCR_EL1',
  12: 'MAIR_EL1',
  13: 'SCTLR_EL1',
  14: 'DAIF',
  15: 'CNTFRQ_EL0',
  16: 'MIDR_EL1',
  17: 'FPCR',
  18: 'FPSR',
  ...Object.fromEntries(Object.entries(ARCH_SYSREG).map(([k, v]) => [v, k])),
};

// Exact ARMv8 constant encodings
export const INSN_NOP = 0xd503_201f;
export const INSN_WFE = 0xd503_205f;
export const INSN_WFI = 0xd503_207f;
export const INSN_SEV = 0xd503_209f;
export const INSN_CLREX = 0xd503_3f5f;
export const INSN_ERET = 0xd69f_03e0;

export function regName(r: number, sf = 1, allowSp = false): string {
  const idx = r & 31;
  if (idx === 31) {
    if (allowSp) return sf ? 'SP' : 'WSP';
    return sf ? 'XZR' : 'WZR';
  }
  return `${sf ? 'X' : 'W'}${idx}`;
}

export const asm = {
  nop(): number {
    return INSN_NOP >>> 0;
  },

  wfe(): number {
    return INSN_WFE >>> 0;
  },

  wfi(): number {
    return INSN_WFI >>> 0;
  },

  sev(): number {
    return INSN_SEV >>> 0;
  },

  clrex(): number {
    return INSN_CLREX >>> 0;
  },

  dsb(crm = 0xf): number {
    return (0xd503_309f | ((crm & 0xf) << 8)) >>> 0;
  },

  dmb(crm = 0xf): number {
    return (0xd503_30bf | ((crm & 0xf) << 8)) >>> 0;
  },

  isb(crm = 0xf): number {
    return (0xd503_30df | ((crm & 0xf) << 8)) >>> 0;
  },

  hlt(imm16 = 0): number {
    return (0xd440_0000 | ((imm16 & 0xffff) << 5)) >>> 0;
  },

  svc(imm16 = 0): number {
    return (0xd400_0001 | ((imm16 & 0xffff) << 5)) >>> 0;
  },

  hvc(imm16 = 0): number {
    return (0xd400_0002 | ((imm16 & 0xffff) << 5)) >>> 0;
  },

  smc(imm16 = 0): number {
    return (0xd400_0003 | ((imm16 & 0xffff) << 5)) >>> 0;
  },

  movz(rd: number, imm16: number, hw = 0, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b10 << 29) |
      (0b100101 << 23) |
      ((hw & 3) << 21) |
      ((imm16 & 0xffff) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  movk(rd: number, imm16: number, hw = 0, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b11 << 29) |
      (0b100101 << 23) |
      ((hw & 3) << 21) |
      ((imm16 & 0xffff) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  /** Helper: emits MOVZ + optional MOVK to load any 32-bit unsigned constant */
  mov32(rd: number, value: number): number[] {
    const v = value >>> 0;
    const lo = v & 0xffff;
    const hi = (v >>> 16) & 0xffff;
    const out = [asm.movz(rd, lo, 0, 1)];
    if (hi !== 0) {
      out.push(asm.movk(rd, hi, 1, 1));
    }
    return out;
  },

  addImm(rd: number, rn: number, imm12: number, sf = 1, setFlags = 0): number {
    return (
      ((sf & 1) << 31) |
      (0 << 30) |
      ((setFlags & 1) << 29) |
      (0b100010 << 23) |
      ((imm12 & 0xfff) << 10) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  subImm(rd: number, rn: number, imm12: number, sf = 1, setFlags = 0): number {
    return (
      ((sf & 1) << 31) |
      (1 << 30) |
      ((setFlags & 1) << 29) |
      (0b100010 << 23) |
      ((imm12 & 0xfff) << 10) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  cmpImm(rn: number, imm12: number, sf = 1): number {
    return asm.subImm(REG_XZR, rn, imm12, sf, 1);
  },

  addReg(rd: number, rn: number, rm: number, sf = 1, setFlags = 0): number {
    return (
      ((sf & 1) << 31) |
      (0 << 30) |
      ((setFlags & 1) << 29) |
      (0b01011 << 24) |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  subReg(rd: number, rn: number, rm: number, sf = 1, setFlags = 0): number {
    return (
      ((sf & 1) << 31) |
      (1 << 30) |
      ((setFlags & 1) << 29) |
      (0b01011 << 24) |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  cmpReg(rn: number, rm: number, sf = 1): number {
    return asm.subReg(REG_XZR, rn, rm, sf, 1);
  },

  andReg(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b00 << 29) |
      (0b01010 << 24) |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  orrReg(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b01 << 29) |
      (0b01010 << 24) |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  eorReg(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b10 << 29) |
      (0b01010 << 24) |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  movReg(rd: number, rm: number, sf = 1): number {
    return asm.orrReg(rd, REG_XZR, rm, sf);
  },

  // Unsigned immediate Load / Store: size 0=8b, 2=32b, 3=64b
  ldr(rt: number, rn: number, byteOffset = 0, size: 0 | 2 | 3 = 2): number {
    const scale = size === 0 ? 1 : size === 2 ? 4 : 8;
    const imm12 = Math.floor(byteOffset / scale) & 0xfff;
    return (
      ((size & 3) << 30) |
      (0b111001 << 24) |
      (0b01 << 22) |
      (imm12 << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  str(rt: number, rn: number, byteOffset = 0, size: 0 | 2 | 3 = 2): number {
    const scale = size === 0 ? 1 : size === 2 ? 4 : 8;
    const imm12 = Math.floor(byteOffset / scale) & 0xfff;
    return (
      ((size & 3) << 30) |
      (0b111001 << 24) |
      (0b00 << 22) |
      (imm12 << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  ldrb(rt: number, rn: number, byteOffset = 0): number {
    return asm.ldr(rt, rn, byteOffset, 0);
  },

  strb(rt: number, rn: number, byteOffset = 0): number {
    return asm.str(rt, rn, byteOffset, 0);
  },

  b(wordOffset: number): number {
    return (0x1400_0000 | (wordOffset & 0x03ff_ffff)) >>> 0;
  },

  bl(wordOffset: number): number {
    return (0x9400_0000 | (wordOffset & 0x03ff_ffff)) >>> 0;
  },

  bCond(cond: CondCode, wordOffset: number): number {
    return (0x5400_0000 | ((wordOffset & 0x7ffff) << 5) | (cond & 0xf)) >>> 0;
  },

  ret(rn = REG_LR): number {
    return (0xd65f_0000 | ((rn & 31) << 5)) >>> 0;
  },

  eret(): number {
    return INSN_ERET >>> 0;
  },

  br(rn: number): number {
    return (0xd61f_0000 | ((rn & 31) << 5)) >>> 0;
  },

  blr(rn: number): number {
    return (0xd63f_0000 | ((rn & 31) << 5)) >>> 0;
  },

  cbz(rt: number, wordOffset: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b011010 << 25) |
      (0 << 24) |
      ((wordOffset & 0x7ffff) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  cbnz(rt: number, wordOffset: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      (0b011010 << 25) |
      (1 << 24) |
      ((wordOffset & 0x7ffff) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  madd(rd: number, rn: number, rm: number, ra: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      0x1b00_0000 |
      ((rm & 31) << 16) |
      ((ra & 31) << 10) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  mul(rd: number, rn: number, rm: number, sf = 1): number {
    return asm.madd(rd, rn, rm, REG_XZR, sf);
  },

  udiv(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      0x1ac0_0800 |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  lslv(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      0x1ac0_2000 |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  lsrv(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      0x1ac0_2400 |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  asrv(rd: number, rn: number, rm: number, sf = 1): number {
    return (
      ((sf & 1) << 31) |
      0x1ac0_2800 |
      ((rm & 31) << 16) |
      ((rn & 31) << 5) |
      (rd & 31)
    ) >>> 0;
  },

  // LDP / STP (mode: 1=post-index, 2=signed offset, 3=pre-index)
  ldp(
    rt: number,
    rt2: number,
    rn: number,
    byteOffset = 0,
    mode: 1 | 2 | 3 = 2,
    sf = 1,
  ): number {
    const opc = sf ? 0b10 : 0b00;
    const scale = sf ? 8 : 4;
    const imm7 = Math.trunc(byteOffset / scale) & 0x7f;
    return (
      ((opc & 3) << 30) |
      (0b10100 << 25) |
      ((mode & 3) << 23) |
      (1 << 22) |
      (imm7 << 15) |
      ((rt2 & 31) << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  stp(
    rt: number,
    rt2: number,
    rn: number,
    byteOffset = 0,
    mode: 1 | 2 | 3 = 2,
    sf = 1,
  ): number {
    const opc = sf ? 0b10 : 0b00;
    const scale = sf ? 8 : 4;
    const imm7 = Math.trunc(byteOffset / scale) & 0x7f;
    return (
      ((opc & 3) << 30) |
      (0b10100 << 25) |
      ((mode & 3) << 23) |
      (0 << 22) |
      (imm7 << 15) |
      ((rt2 & 31) << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  // LDR / STR (register offset, UXTX/LSL)
  ldrReg(rt: number, rn: number, rm: number, size: 0 | 2 | 3 = 2, scaleBySize = 1): number {
    return (
      ((size & 3) << 30) |
      (0b111000 << 24) |
      (1 << 22) |
      (1 << 21) |
      ((rm & 31) << 16) |
      (0b011 << 13) |
      ((scaleBySize & 1) << 12) |
      (0b10 << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  strReg(rt: number, rn: number, rm: number, size: 0 | 2 | 3 = 2, scaleBySize = 1): number {
    return (
      ((size & 3) << 30) |
      (0b111000 << 24) |
      (0 << 22) |
      (1 << 21) |
      ((rm & 31) << 16) |
      (0b011 << 13) |
      ((scaleBySize & 1) << 12) |
      (0b10 << 10) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  msrDaifSet(imm4: number): number {
    return (0xd503_40df | ((imm4 & 0xf) << 8)) >>> 0;
  },

  msrDaifClr(imm4: number): number {
    return (0xd503_40ff | ((imm4 & 0xf) << 8)) >>> 0;
  },

  mrs(rt: number, sysregId: number): number {
    return (0xd530_0000 | ((sysregId & 0x7fff) << 5) | (rt & 31)) >>> 0;
  },

  msr(sysregId: number, rt: number): number {
    return (0xd510_0000 | ((sysregId & 0x7fff) << 5) | (rt & 31)) >>> 0;
  },

  // ── Exclusive Load/Store & LSE Atomics (ARMv8.0 / ARMv8.1) ──
  // size: 2 = 32-bit (W), 3 = 64-bit (X)
  ldxr(rt: number, rn: number, sf: 0 | 1 = 1, acquire = false): number {
    const size = sf ? 3 : 2;
    return ((size << 30) | 0x085f_7c00 | (acquire ? 1 << 15 : 0) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  ldaxr(rt: number, rn: number, sf: 0 | 1 = 1): number {
    return asm.ldxr(rt, rn, sf, true);
  },

  stxr(rs: number, rt: number, rn: number, sf: 0 | 1 = 1, release = false): number {
    const size = sf ? 3 : 2;
    return (
      (size << 30) |
      0x0800_7c00 |
      ((rs & 31) << 16) |
      (release ? 1 << 15 : 0) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  stlxr(rs: number, rt: number, rn: number, sf: 0 | 1 = 1): number {
    return asm.stxr(rs, rt, rn, sf, true);
  },

  ldadd(rs: number, rt: number, rn: number, sf: 0 | 1 = 1, acquire = false, release = false): number {
    const size = sf ? 3 : 2;
    return (
      (size << 30) |
      0x3820_0000 |
      (acquire ? 1 << 23 : 0) |
      (release ? 1 << 22 : 0) |
      ((rs & 31) << 16) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  cas(rs: number, rt: number, rn: number, sf: 0 | 1 = 1, acquire = false, release = false): number {
    const size = sf ? 3 : 2;
    return (
      (size << 30) |
      0x08a0_7c00 |
      (acquire ? 1 << 22 : 0) |
      ((rs & 31) << 16) |
      (release ? 1 << 15 : 0) |
      ((rn & 31) << 5) |
      (rt & 31)
    ) >>> 0;
  },

  // ── Scalar Floating-Point (S = 0, D = 1) ──
  fmovGpToFp(vd: number, rn: number, isDouble: 0 | 1 = 0): number {
    const sf = isDouble;
    const type = isDouble;
    return ((sf << 31) | 0x1e27_0000 | (type << 22) | ((rn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fmovFpToGp(rd: number, vn: number, isDouble: 0 | 1 = 0): number {
    const sf = isDouble;
    const type = isDouble;
    return ((sf << 31) | 0x1e26_0000 | (type << 22) | ((vn & 31) << 5) | (rd & 31)) >>> 0;
  },

  fmovFp(vd: number, vn: number, isDouble: 0 | 1 = 0): number {
    return (0x1e20_4000 | (isDouble << 22) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fsqrt(vd: number, vn: number, isDouble: 0 | 1 = 0): number {
    return (0x1e21_c000 | (isDouble << 22) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fadd(vd: number, vn: number, vm: number, isDouble: 0 | 1 = 0): number {
    return (0x1e20_2800 | (isDouble << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fsub(vd: number, vn: number, vm: number, isDouble: 0 | 1 = 0): number {
    return (0x1e20_3800 | (isDouble << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fmul(vd: number, vn: number, vm: number, isDouble: 0 | 1 = 0): number {
    return (0x1e20_0800 | (isDouble << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fdiv(vd: number, vn: number, vm: number, isDouble: 0 | 1 = 0): number {
    return (0x1e20_1800 | (isDouble << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fcmp(vn: number, vm: number, isDouble: 0 | 1 = 0, withZero = false): number {
    return (
      0x1e20_2000 |
      (isDouble << 22) |
      (((withZero ? 0 : vm) & 31) << 16) |
      ((vn & 31) << 5) |
      (withZero ? 0x8 : 0x0)
    ) >>> 0;
  },

  scvtf(vd: number, rn: number, isDouble: 0 | 1 = 0, src64: 0 | 1 = 0): number {
    return ((src64 << 31) | 0x1e22_0000 | (isDouble << 22) | ((rn & 31) << 5) | (vd & 31)) >>> 0;
  },

  fcvtzs(rd: number, vn: number, isDouble: 0 | 1 = 0, dst64: 0 | 1 = 0): number {
    return ((dst64 << 31) | 0x1e38_0000 | (isDouble << 22) | ((vn & 31) << 5) | (rd & 31)) >>> 0;
  },

  // ── SIMD / FP Unsigned Immediate Load & Store (0=S/4B, 1=D/8B, 2=Q/16B) ──
  ldrFp(vt: number, rn: number, byteOffset = 0, width: 'S' | 'D' | 'Q' = 'Q'): number {
    const scale = width === 'S' ? 4 : width === 'D' ? 8 : 16;
    const base = width === 'S' ? 0xbd40_0000 : width === 'D' ? 0xfd40_0000 : 0x3dc0_0000;
    const imm12 = Math.floor(byteOffset / scale) & 0xfff;
    return (base | (imm12 << 10) | ((rn & 31) << 5) | (vt & 31)) >>> 0;
  },

  strFp(vt: number, rn: number, byteOffset = 0, width: 'S' | 'D' | 'Q' = 'Q'): number {
    const scale = width === 'S' ? 4 : width === 'D' ? 8 : 16;
    const base = width === 'S' ? 0xbd00_0000 : width === 'D' ? 0xfd00_0000 : 0x3d80_0000;
    const imm12 = Math.floor(byteOffset / scale) & 0xfff;
    return (base | (imm12 << 10) | ((rn & 31) << 5) | (vt & 31)) >>> 0;
  },

  // ── NEON Vector Integer (size: 0=.16B, 1=.8H, 2=.4S, 3=.2D) ──
  vadd(vd: number, vn: number, vm: number, size: 0 | 1 | 2 | 3 = 2): number {
    return (0x4e20_8400 | (size << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  vsub(vd: number, vn: number, vm: number, size: 0 | 1 | 2 | 3 = 2): number {
    return (0x6e20_8400 | (size << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  vmul(vd: number, vn: number, vm: number, size: 0 | 1 | 2 = 2): number {
    return (0x4e20_9c00 | (size << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  // ── NEON Vector Float (sz: 0=.4S, 1=.2D) ──
  vfadd(vd: number, vn: number, vm: number, sz: 0 | 1 = 0): number {
    return (0x4e20_d400 | (sz << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  vfsub(vd: number, vn: number, vm: number, sz: 0 | 1 = 0): number {
    return (0x4ea0_d400 | (sz << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  vfmul(vd: number, vn: number, vm: number, sz: 0 | 1 = 0): number {
    return (0x6e20_dc00 | (sz << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  vfdiv(vd: number, vn: number, vm: number, sz: 0 | 1 = 0): number {
    return (0x6e20_fc00 | (sz << 22) | ((vm & 31) << 16) | ((vn & 31) << 5) | (vd & 31)) >>> 0;
  },

  // ── PC-relative Addressing (ADR / ADRP) ──
  adr(rd: number, byteOffset: number): number {
    const imm = byteOffset & 0x1f_ffff;
    const immlo = imm & 3;
    const immhi = (imm >>> 2) & 0x7_ffff;
    return (0x1000_0000 | (immlo << 29) | (immhi << 5) | (rd & 31)) >>> 0;
  },

  adrp(rd: number, pageOffset: number): number {
    const imm = pageOffset & 0x1f_ffff;
    const immlo = imm & 3;
    const immhi = (imm >>> 2) & 0x7_ffff;
    return (0x9000_0000 | (immlo << 29) | (immhi << 5) | (rd & 31)) >>> 0;
  },

  // ── Conditional Select (CSEL / CSINC / CSINV / CSNEG) ──
  csel(rd: number, rn: number, rm: number, cond: CondCode, sf = 1): number {
    return ((sf << 31) | 0x1a80_0000 | ((rm & 31) << 16) | ((cond & 0xf) << 12) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  csinc(rd: number, rn: number, rm: number, cond: CondCode, sf = 1): number {
    return ((sf << 31) | 0x1a80_0400 | ((rm & 31) << 16) | ((cond & 0xf) << 12) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  csinv(rd: number, rn: number, rm: number, cond: CondCode, sf = 1): number {
    return ((sf << 31) | 0x5a80_0000 | ((rm & 31) << 16) | ((cond & 0xf) << 12) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  csneg(rd: number, rn: number, rm: number, cond: CondCode, sf = 1): number {
    return ((sf << 31) | 0x5a80_0400 | ((rm & 31) << 16) | ((cond & 0xf) << 12) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  // ── Bit Manipulation (RBIT / REV16 / REV32 / REV / CLZ) ──
  rbit(rd: number, rn: number, sf = 1): number {
    return ((sf << 31) | 0x5ac0_0000 | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  rev16(rd: number, rn: number, sf = 1): number {
    return ((sf << 31) | 0x5ac0_0400 | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  rev32(rd: number, rn: number): number {
    return (0xdac0_0800 | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  rev(rd: number, rn: number, sf = 1): number {
    const base = sf ? 0xdac0_0c00 : 0x5ac0_0800;
    return (base | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  clz(rd: number, rn: number, sf = 1): number {
    return ((sf << 31) | 0x5ac0_1000 | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  // ── Bitfield & Extract (SBFM / BFM / UBFM / EXTR) ──
  sbfm(rd: number, rn: number, immr: number, imms: number, sf = 1): number {
    return ((sf << 31) | 0x1300_0000 | (sf << 22) | ((immr & 0x3f) << 16) | ((imms & 0x3f) << 10) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  bfm(rd: number, rn: number, immr: number, imms: number, sf = 1): number {
    return ((sf << 31) | 0x3300_0000 | (sf << 22) | ((immr & 0x3f) << 16) | ((imms & 0x3f) << 10) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  ubfm(rd: number, rn: number, immr: number, imms: number, sf = 1): number {
    return ((sf << 31) | 0x5300_0000 | (sf << 22) | ((immr & 0x3f) << 16) | ((imms & 0x3f) << 10) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  extr(rd: number, rn: number, rm: number, imms: number, sf = 1): number {
    return ((sf << 31) | 0x1380_0000 | (sf << 22) | ((rm & 31) << 16) | ((imms & 0x3f) << 10) | ((rn & 31) << 5) | (rd & 31)) >>> 0;
  },

  // ── Halfword / Signed Unsigned-Immediate Loads & Stores ──
  ldrh(rt: number, rn: number, byteOffset = 0): number {
    const imm12 = Math.floor(byteOffset / 2) & 0xfff;
    return (0x7940_0000 | (imm12 << 10) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  strh(rt: number, rn: number, byteOffset = 0): number {
    const imm12 = Math.floor(byteOffset / 2) & 0xfff;
    return (0x7900_0000 | (imm12 << 10) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  ldrsb(rt: number, rn: number, byteOffset = 0, sf = 1): number {
    const imm12 = byteOffset & 0xfff;
    const opc = sf ? 0b10 : 0b11;
    return (0x3900_0000 | (opc << 22) | (imm12 << 10) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  ldrsh(rt: number, rn: number, byteOffset = 0, sf = 1): number {
    const imm12 = Math.floor(byteOffset / 2) & 0xfff;
    const opc = sf ? 0b10 : 0b11;
    return (0x7900_0000 | (opc << 22) | (imm12 << 10) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  ldrsw(rt: number, rn: number, byteOffset = 0): number {
    const imm12 = Math.floor(byteOffset / 4) & 0xfff;
    return (0xb980_0000 | (imm12 << 10) | ((rn & 31) << 5) | (rt & 31)) >>> 0;
  },

  // ── Cache / TLB Maintenance (DC ZVA, IC IALLU, TLBI VMALLE1) ──
  dcZva(rt: number): number {
    return (0xd50b_7420 | (rt & 31)) >>> 0;
  },

  icIallu(): number {
    return 0xd508_751f;
  },

  tlbiVmalle1(): number {
    return 0xd508_871f;
  },
};

export function signExtend(value: number, bits: number): number {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}

export function disassemble(raw: number, pc = 0): string {
  const w = raw >>> 0;
  if (w === INSN_NOP) return 'NOP';
  if (w === INSN_WFE) return 'WFE';
  if (w === INSN_WFI) return 'WFI';
  if (w === INSN_SEV) return 'SEV';
  if (w === INSN_CLREX) return 'CLREX';
  if (w === INSN_ERET) return 'ERET';
  if (((w & 0xffff_f0ff) >>> 0) === 0xd503_309f) {
    return `DSB #0x${((w >>> 8) & 0xf).toString(16).toUpperCase()}`;
  }
  if (((w & 0xffff_f0ff) >>> 0) === 0xd503_30bf) {
    return `DMB #0x${((w >>> 8) & 0xf).toString(16).toUpperCase()}`;
  }
  if (((w & 0xffff_f0ff) >>> 0) === 0xd503_30df) {
    return `ISB #0x${((w >>> 8) & 0xf).toString(16).toUpperCase()}`;
  }
  if (((w & 0xffff_f0ff) >>> 0) === 0xd503_40df) {
    return `MSR DAIFSet, #0x${((w >>> 8) & 0xf).toString(16).toUpperCase()}`;
  }
  if (((w & 0xffff_f0ff) >>> 0) === 0xd503_40ff) {
    return `MSR DAIFClr, #0x${((w >>> 8) & 0xf).toString(16).toUpperCase()}`;
  }
  if (((w & 0xffe0_001f) >>> 0) === 0xd440_0000) {
    const imm = (w >>> 5) & 0xffff;
    return `HLT #0x${imm.toString(16).toUpperCase()}`;
  }
  if (((w & 0xffe0_001f) >>> 0) === 0xd400_0001) {
    const imm = (w >>> 5) & 0xffff;
    return `SVC #0x${imm.toString(16).toUpperCase()}`;
  }
  if (((w & 0xffe0_001f) >>> 0) === 0xd400_0002) {
    const imm = (w >>> 5) & 0xffff;
    return `HVC #0x${imm.toString(16).toUpperCase()}`;
  }
  if (((w & 0xffe0_001f) >>> 0) === 0xd400_0003) {
    const imm = (w >>> 5) & 0xffff;
    return `SMC #0x${imm.toString(16).toUpperCase()}`;
  }
  if (((w & 0xffff_fc1f) >>> 0) === 0xd65f_0000) {
    const rn = (w >>> 5) & 31;
    return rn === 30 ? 'RET' : `RET X${rn}`;
  }
  if (((w & 0xffff_fc1f) >>> 0) === 0xd61f_0000) {
    return `BR X${(w >>> 5) & 31}`;
  }
  if (((w & 0xffff_fc1f) >>> 0) === 0xd63f_0000) {
    return `BLR X${(w >>> 5) & 31}`;
  }
  if (((w & 0xfff0_0000) >>> 0) === 0xd530_0000) {
    const rt = w & 31;
    const sys = (w >>> 5) & 0x7fff;
    return `MRS ${regName(rt, 1)}, ${SYSREG_NAME[sys] ?? `S_${sys}`}`;
  }
  if (((w & 0xfff0_0000) >>> 0) === 0xd510_0000) {
    const rt = w & 31;
    const sys = (w >>> 5) & 0x7fff;
    return `MSR ${SYSREG_NAME[sys] ?? `S_${sys}`}, ${regName(rt, 1)}`;
  }

  // B / BL
  const top6 = w >>> 26;
  if (top6 === 0b000101 || top6 === 0b100101) {
    const off = signExtend(w & 0x03ff_ffff, 26) * 4;
    const target = (pc + off) >>> 0;
    return `${top6 === 0b100101 ? 'BL' : 'B'} 0x${target.toString(16).toUpperCase().padStart(8, '0')}`;
  }

  // B.cond
  if (((w & 0xff00_0010) >>> 0) === 0x5400_0000) {
    const cond = w & 0xf;
    const off = signExtend((w >>> 5) & 0x7ffff, 19) * 4;
    const target = (pc + off) >>> 0;
    return `B.${COND_NAME[cond] ?? cond} 0x${target.toString(16).toUpperCase().padStart(8, '0')}`;
  }

  const sf = (w >>> 31) & 1;

  // MOVZ / MOVK
  if ((w & 0x1f80_0000) === 0x1280_0000) {
    const opc = (w >>> 29) & 3;
    const hw = (w >>> 21) & 3;
    const imm16 = (w >>> 5) & 0xffff;
    const rd = w & 31;
    const mnem = opc === 0b10 ? 'MOVZ' : opc === 0b11 ? 'MOVK' : 'MOV?';
    const shiftStr = hw > 0 ? `, LSL #${hw * 16}` : '';
    return `${mnem} ${regName(rd, sf)}, #0x${imm16.toString(16).toUpperCase()}${shiftStr}`;
  }

  // ADD / SUB / SUBS (immediate)
  if ((w & 0x1f80_0000) === 0x1100_0000) {
    const op = (w >>> 30) & 1;
    const s = (w >>> 29) & 1;
    const imm12 = (w >>> 10) & 0xfff;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    if (op === 1 && s === 1 && rd === 31) {
      return `CMP ${regName(rn, sf, false)}, #0x${imm12.toString(16).toUpperCase()}`;
    }
    const mnem = op === 0 ? (s ? 'ADDS' : 'ADD') : s ? 'SUBS' : 'SUB';
    return `${mnem} ${regName(rd, sf, s === 0)}, ${regName(rn, sf, true)}, #0x${imm12.toString(16).toUpperCase()}`;
  }

  // ADD / SUB / SUBS (register)
  if ((w & 0x1f20_0000) === 0x0b00_0000) {
    const op = (w >>> 30) & 1;
    const s = (w >>> 29) & 1;
    const rm = (w >>> 16) & 31;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    if (op === 1 && s === 1 && rd === 31) {
      return `CMP ${regName(rn, sf)}, ${regName(rm, sf)}`;
    }
    const mnem = op === 0 ? (s ? 'ADDS' : 'ADD') : s ? 'SUBS' : 'SUB';
    return `${mnem} ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}`;
  }

  // Logical (AND / ORR / EOR)
  if ((w & 0x1f20_0000) === 0x0a00_0000) {
    const opc = (w >>> 29) & 3;
    const rm = (w >>> 16) & 31;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    if (opc === 0b01 && rn === 31) {
      return `MOV ${regName(rd, sf)}, ${regName(rm, sf)}`;
    }
    const mnem = opc === 0 ? 'AND' : opc === 1 ? 'ORR' : opc === 2 ? 'EOR' : 'LOG?';
    return `${mnem} ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}`;
  }

  // CBZ / CBNZ
  if (((w & 0x7e00_0000) >>> 0) === 0x3400_0000) {
    const op = (w >>> 24) & 1;
    const rt = w & 31;
    const off = signExtend((w >>> 5) & 0x7ffff, 19) * 4;
    const target = (pc + off) >>> 0;
    return `${op ? 'CBNZ' : 'CBZ'} ${regName(rt, sf)}, 0x${target.toString(16).toUpperCase().padStart(8, '0')}`;
  }

  // MADD / MUL
  if (((w & 0x7fe0_8000) >>> 0) === 0x1b00_0000) {
    const rm = (w >>> 16) & 31;
    const ra = (w >>> 10) & 31;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    if (ra === 31) {
      return `MUL ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}`;
    }
    return `MADD ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}, ${regName(ra, sf)}`;
  }

  // UDIV / LSLV / LSRV / ASRV
  if (((w & 0x7fe0_0000) >>> 0) === 0x1ac0_0000) {
    const rm = (w >>> 16) & 31;
    const op2 = (w >>> 10) & 0x3f;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    const mnem =
      op2 === 0b000010
        ? 'UDIV'
        : op2 === 0b001000
          ? 'LSLV'
          : op2 === 0b001001
            ? 'LSRV'
            : op2 === 0b001010
              ? 'ASRV'
              : null;
    if (mnem) {
      return `${mnem} ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}`;
    }
  }

  // LDP / STP
  if (((w & 0x3e00_0000) >>> 0) === 0x2800_0000) {
    const opc = (w >>> 30) & 3;
    const mode = (w >>> 23) & 3;
    const load = (w >>> 22) & 1;
    const imm7 = signExtend((w >>> 15) & 0x7f, 7);
    const rt2 = (w >>> 10) & 31;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    const pairSf = opc === 0b10 ? 1 : 0;
    const off = imm7 * (pairSf ? 8 : 4);
    const base = regName(rn, 1, true);
    const mnem = load ? 'LDP' : 'STP';
    if (mode === 1) {
      return `${mnem} ${regName(rt, pairSf)}, ${regName(rt2, pairSf)}, [${base}], #${off}`;
    }
    if (mode === 3) {
      return `${mnem} ${regName(rt, pairSf)}, ${regName(rt2, pairSf)}, [${base}, #${off}]!`;
    }
    return `${mnem} ${regName(rt, pairSf)}, ${regName(rt2, pairSf)}, [${base}, #${off}]`;
  }

  // LDR / STR (register offset)
  if (((w & 0x3f20_0c00) >>> 0) === 0x3820_0800) {
    const size = (w >>> 30) & 3;
    const opc = (w >>> 22) & 3;
    const rm = (w >>> 16) & 31;
    const s = (w >>> 12) & 1;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    const scale = s && size > 0 ? `, LSL #${size}` : '';
    const mnem = size === 0 ? (opc === 1 ? 'LDRB' : 'STRB') : opc === 1 ? 'LDR' : 'STR';
    return `${mnem} ${regName(rt, size === 3 ? 1 : 0)}, [${regName(rn, 1, true)}, ${regName(rm, 1)}${scale}]`;
  }

  // Load / Store unsigned immediate
  if ((w & 0x3f00_0000) === 0x3900_0000) {
    const size = (w >>> 30) & 3;
    const opc = (w >>> 22) & 3;
    const imm12 = (w >>> 10) & 0xfff;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    const scale = size === 0 ? 1 : size === 2 ? 4 : 8;
    const off = imm12 * scale;
    const baseStr = off === 0 ? `[${regName(rn, 1, true)}]` : `[${regName(rn, 1, true)}, #0x${off.toString(16).toUpperCase()}]`;
    if (size === 0) {
      return `${opc === 1 ? 'LDRB' : 'STRB'} ${regName(rt, 0)}, ${baseStr}`;
    }
    const sfLoad = size === 3 ? 1 : 0;
    return `${opc === 1 ? 'LDR' : 'STR'} ${regName(rt, sfLoad)}, ${baseStr}`;
  }

  // Exclusives: LDXR/LDAXR/STXR/STLXR
  if (
    ((w & 0x3fe0_7c00) >>> 0) === 0x0800_7c00 ||
    ((w & 0x3fe0_7c00) >>> 0) === 0x0840_7c00
  ) {
    const size = (w >>> 30) & 3;
    const isLoad = ((w >>> 22) & 1) === 1;
    const rs = (w >>> 16) & 31;
    const o0 = ((w >>> 15) & 1) === 1;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    const sfEx = size === 3 ? 1 : 0;
    if (isLoad) {
      return `${o0 ? 'LDAXR' : 'LDXR'} ${regName(rt, sfEx)}, [${regName(rn, 1, true)}]`;
    }
    return `${o0 ? 'STLXR' : 'STXR'} ${regName(rs, 0)}, ${regName(rt, sfEx)}, [${regName(rn, 1, true)}]`;
  }

  // LSE CAS
  if (((w & 0x3fa0_7c00) >>> 0) === 0x08a0_7c00) {
    const sfC = ((w >>> 30) & 3) === 3 ? 1 : 0;
    const rs = (w >>> 16) & 31;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    return `CAS ${regName(rs, sfC)}, ${regName(rt, sfC)}, [${regName(rn, 1, true)}]`;
  }

  // LSE LDADD
  if (((w & 0x3f20_fc00) >>> 0) === 0x3820_0000) {
    const sfA = ((w >>> 30) & 3) === 3 ? 1 : 0;
    const rs = (w >>> 16) & 31;
    const rn = (w >>> 5) & 31;
    const rt = w & 31;
    return `LDADD ${regName(rs, sfA)}, ${regName(rt, sfA)}, [${regName(rn, 1, true)}]`;
  }

  // Scalar FP 2-source (FMUL/FDIV/FADD/FSUB)
  if (((w & 0xff20_0c00) >>> 0) === 0x1e20_0800) {
    const isD = ((w >>> 22) & 1) === 1;
    const vm = (w >>> 16) & 31;
    const op = (w >>> 12) & 0xf;
    const vn = (w >>> 5) & 31;
    const vd = w & 31;
    const p = isD ? 'D' : 'S';
    const mnem = op === 0 ? 'FMUL' : op === 1 ? 'FDIV' : op === 2 ? 'FADD' : op === 3 ? 'FSUB' : null;
    if (mnem) return `${mnem} ${p}${vd}, ${p}${vn}, ${p}${vm}`;
  }

  // NEON Vector Integer & Float
  if (((w & 0x9f20_0400) >>> 0) === 0x0e20_0400) {
    const u = (w >>> 29) & 1;
    const szBits = (w >>> 22) & 3;
    const vm = (w >>> 16) & 31;
    const op = (w >>> 11) & 0x1f;
    const vn = (w >>> 5) & 31;
    const vd = w & 31;
    const arr = szBits === 0 ? '16B' : szBits === 1 ? '8H' : szBits === 2 ? '4S' : '2D';
    const farr = (szBits & 1) === 0 ? '4S' : '2D';
    if (op === 0b10000) return `${u ? 'SUB' : 'ADD'} V${vd}.${arr}, V${vn}.${arr}, V${vm}.${arr}`;
    if (op === 0b10011 && u === 0) return `MUL V${vd}.${arr}, V${vn}.${arr}, V${vm}.${arr}`;
    if (op === 0b11010 && u === 0) return `${(szBits & 2) ? 'FSUB' : 'FADD'} V${vd}.${farr}, V${vn}.${farr}, V${vm}.${farr}`;
    if (op === 0b11011 && u === 1) return `FMUL V${vd}.${farr}, V${vn}.${farr}, V${vm}.${farr}`;
    if (op === 0b11111 && u === 1) return `FDIV V${vd}.${farr}, V${vn}.${farr}, V${vm}.${farr}`;
  }

  // SIMD / FP Load/Store unsigned offset (S/D/Q)
  if (
    ((w & 0xff80_0000) >>> 0) === 0xbd00_0000 ||
    ((w & 0xff80_0000) >>> 0) === 0xfd00_0000 ||
    ((w & 0xff80_0000) >>> 0) === 0x3d80_0000
  ) {
    const isLoad = ((w >>> 22) & 1) === 1;
    const isQ = (w >>> 30) === 0;
    const isD = (w >>> 30) === 3;
    const p = isQ ? 'Q' : isD ? 'D' : 'S';
    const scale = isQ ? 16 : isD ? 8 : 4;
    const off = ((w >>> 10) & 0xfff) * scale;
    const rn = (w >>> 5) & 31;
    const vt = w & 31;
    return `${isLoad ? 'LDR' : 'STR'} ${p}${vt}, [${regName(rn, 1, true)}, #0x${off.toString(16).toUpperCase()}]`;
  }

  if (((w & 0xffff_ffe0) >>> 0) === 0xd50b_7420) return `DC ZVA, ${regName(w & 31, 1)}`;
  if (w === 0xd508_751f) return 'IC IALLU';
  if (((w & 0xfff8_f000) >>> 0) === 0xd508_8000) return 'TLBI';

  // ADR / ADRP
  if (((w & 0x1f00_0000) >>> 0) === 0x1000_0000) {
    const op = (w >>> 31) & 1;
    const rd = w & 31;
    const immlo = (w >>> 29) & 3;
    const immhi = (w >>> 5) & 0x7ffff;
    const imm = signExtend((immhi << 2) | immlo, 21);
    const target = op ? ((pc & ~0xfff) + imm * 4096) >>> 0 : (pc + imm) >>> 0;
    return `${op ? 'ADRP' : 'ADR'} ${regName(rd, 1)}, 0x${target.toString(16).toUpperCase().padStart(8, '0')}`;
  }

  // CSEL / CSINC / CSINV / CSNEG
  if (((w & 0x1fe0_0c00) >>> 0) === 0x1a80_0000) {
    const op = (w >>> 30) & 1;
    const op2 = (w >>> 10) & 1;
    const rm = (w >>> 16) & 31;
    const cond = (w >>> 12) & 0xf;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    const mnem = op === 0 ? (op2 ? 'CSINC' : 'CSEL') : op2 ? 'CSNEG' : 'CSINV';
    return `${mnem} ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}, ${COND_NAME[cond] ?? cond}`;
  }

  // RBIT / REV16 / REV32 / REV / CLZ
  if (((w & 0x7fff_fc00) >>> 0) === 0x5ac0_0000) return `RBIT ${regName(w & 31, sf)}, ${regName((w >>> 5) & 31, sf)}`;
  if (((w & 0x7fff_fc00) >>> 0) === 0x5ac0_0400) return `REV16 ${regName(w & 31, sf)}, ${regName((w >>> 5) & 31, sf)}`;
  if (((w & 0x7fff_fc00) >>> 0) === 0x5ac0_0800) return `${sf ? 'REV32' : 'REV'} ${regName(w & 31, sf)}, ${regName((w >>> 5) & 31, sf)}`;
  if (((w & 0x7fff_fc00) >>> 0) === 0x5ac0_0c00) return `REV ${regName(w & 31, sf)}, ${regName((w >>> 5) & 31, sf)}`;
  if (((w & 0x7fff_fc00) >>> 0) === 0x5ac0_1000) return `CLZ ${regName(w & 31, sf)}, ${regName((w >>> 5) & 31, sf)}`;

  // SBFM / BFM / UBFM
  if (((w & 0x1f80_0000) >>> 0) === 0x1300_0000) {
    const opc = (w >>> 29) & 3;
    const immr = (w >>> 16) & 0x3f;
    const imms = (w >>> 10) & 0x3f;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    const mnem = opc === 0 ? 'SBFM' : opc === 1 ? 'BFM' : 'UBFM';
    return `${mnem} ${regName(rd, sf)}, ${regName(rn, sf)}, #${immr}, #${imms}`;
  }

  // EXTR
  if (((w & 0x1fa0_0000) >>> 0) === 0x1380_0000) {
    const rm = (w >>> 16) & 31;
    const imms = (w >>> 10) & 0x3f;
    const rn = (w >>> 5) & 31;
    const rd = w & 31;
    return `EXTR ${regName(rd, sf)}, ${regName(rn, sf)}, ${regName(rm, sf)}, #${imms}`;
  }

  return `.WORD 0x${w.toString(16).toUpperCase().padStart(8, '0')}`;
}
