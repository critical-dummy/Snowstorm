/**
 * SnowBoard-M1 AArch64-Inspired CPU Core
 *
 * Implements:
 *   - X0 ~ X30 (64-bit general purpose, BigUint64Array)
 *   - Banked SP_EL0 / SP_EL1 with EL0t / EL1t / EL1h execution states
 *   - Preemptive IRQ trap (VBAR_EL1 + 0x280 / 0x480), SVC & MMU Sync trap (+0x200 / +0x400), ERET
 *   - 4KB Granule ARMv8-style MMU page table walker (TTBR0_EL1 / TTBR1_EL1 / SCTLR_EL1)
 *   - Essential OS ISA: MUL/MADD, UDIV, LSLV/LSRV/ASRV, CBZ/CBNZ, BR/BLR, LDP/STP, LDR/STR reg offset
 */

import { SystemBus } from './bus';
import {
  COND,
  INSN_CLREX,
  INSN_ERET,
  INSN_NOP,
  INSN_SEV,
  INSN_WFE,
  INSN_WFI,
  SYSREG,
  disassemble,
  signExtend,
} from './isa';
import {
  BOOT_VECTOR_ADDR,
  BusFault,
  BusFaultCode,
  RAM_SIZE,
  STACK_TOP_ADDR,
  faultCodeLabel,
} from './memoryMap';

export interface NzcvFlags {
  n: boolean;
  z: boolean;
  c: boolean;
  v: boolean;
}

export interface CpuSnapshot {
  coreId: number;
  powered: boolean;
  x: string[]; // hex strings for X0..X30
  sp: string;
  spEl0: string;
  spEl1: string;
  el: 0 | 1;
  daif: number;
  vbarEl1: number;
  elrEl1: number;
  spsrEl1: number;
  sctlrEl1: number;
  mmuEnabled: boolean;
  pc: number;
  cycles: number;
  nzcv: NzcvFlags;
  esrEl1: number;
  farEl1: number;
  halted: boolean;
  waitingInterrupt: boolean;
  waitingEvent: boolean;
  haltReason: string | null;
  faultCount: number;
  barrierCount: number;
  atomicCount: number;
  fpOpsCount: number;
  psciCallCount: number;
  lastInstruction: number;
  lastDisasm: string;
}

/** Shared SMP Exclusive Monitor across all CPU cores (64-byte cacheline granule). */
export class ExclusiveMonitor {
  private readonly reservations = new Map<number, number>(); // coreId -> cacheline addr

  public set(coreId: number, addr: number): void {
    this.reservations.set(coreId, (addr >>> 0) & ~63);
  }

  public clear(coreId: number): void {
    this.reservations.delete(coreId);
  }

  public checkAndConsume(coreId: number, addr: number): boolean {
    const line = (addr >>> 0) & ~63;
    const held = this.reservations.get(coreId);
    this.reservations.delete(coreId);
    if (held !== line) return false;
    // Invalidate other cores holding the same cacheline
    for (const [otherId, otherLine] of this.reservations.entries()) {
      if (otherId !== coreId && otherLine === line) {
        this.reservations.delete(otherId);
      }
    }
    return true;
  }

  public invalidateAddress(addr: number, writerCoreId?: number): void {
    const line = (addr >>> 0) & ~63;
    for (const [coreId, heldLine] of this.reservations.entries()) {
      if (heldLine === line && (writerCoreId === undefined || coreId !== writerCoreId)) {
        this.reservations.delete(coreId);
      }
    }
  }

  public reset(): void {
    this.reservations.clear();
  }
}

export type PsciCallHandler = (
  core: CpuCore,
  fnId: number,
  arg1: bigint,
  arg2: bigint,
  arg3: bigint,
) => bigint | null;

export interface CpuCoreOptions {
  coreId?: number;
  monitor?: ExclusiveMonitor;
  onPsciCall?: PsciCallHandler;
  onSendEvent?: () => void;
  isPrimary?: boolean;
}

const U64_MASK = 0xffff_ffff_ffff_ffffn;
const U32_MASK = 0xffff_ffffn;

export type MemAccessKind = 'READ' | 'WRITE' | 'FETCH';

interface MmuTranslation {
  ok: boolean;
  pa: number;
  faultCode?: BusFaultCode;
  faultMsg?: string;
}

export class CpuCore {
  public readonly coreId: number;
  public readonly isPrimary: boolean;
  public powered = true;

  public readonly x = new BigUint64Array(31);
  // 32 x 128-bit FP/NEON vector registers (V0..V31)
  public readonly vBytes = new Uint8Array(32 * 16);
  public readonly vView = new DataView(this.vBytes.buffer);
  public fpcr = 0;
  public fpsr = 0;

  public spEl0 = 0n;
  public spEl1 = BigInt(STACK_TOP_ADDR);
  public el: 0 | 1 = 1;
  public spSel: 0 | 1 = 1; // 0 = SP_EL0, 1 = SP_EL1
  public daif = 0b1111; // D(3) A(2) I(1) F(0) masked at reset

  public vbarEl1 = 0;
  public elrEl1 = 0;
  public spsrEl1 = 0;
  public ttbr0El1 = 0;
  public ttbr1El1 = 0;
  public tcrEl1 = 0;
  public mairEl1 = 0;
  public sctlrEl1 = 0;

  public pc = BOOT_VECTOR_ADDR;
  public cycles = 0;

  public nzcv: NzcvFlags = { n: false, z: false, c: false, v: false };
  public esrEl1 = 0;
  public farEl1 = 0;

  public halted = false;
  public waitingInterrupt = false;
  public waitingEvent = false;
  public eventRegister = false;
  public haltReason: string | null = null;
  public faultCount = 0;
  public barrierCount = 0;
  public atomicCount = 0;
  public fpOpsCount = 0;
  public psciCallCount = 0;
  public lastInstruction = 0;
  public lastDisasm = 'RESET';
  public lastFault: BusFault | null = null;

  private readonly bus: SystemBus;
  private readonly monitor: ExclusiveMonitor;
  private readonly onPsciCall?: PsciCallHandler;
  private readonly onSendEvent?: () => void;

  constructor(bus: SystemBus, options?: CpuCoreOptions) {
    this.bus = bus;
    this.coreId = options?.coreId ?? 0;
    this.isPrimary = options?.isPrimary ?? this.coreId === 0;
    this.monitor = options?.monitor ?? new ExclusiveMonitor();
    this.onPsciCall = options?.onPsciCall;
    this.onSendEvent = options?.onSendEvent;
    this.powered = this.isPrimary;
    if (this.isPrimary) {
      this.bus.setOnFault((fault) => this.handleBusFault(fault));
    }
  }

  public get sp(): bigint {
    return this.spSel === 0 ? this.spEl0 : this.spEl1;
  }

  public set sp(value: bigint) {
    const masked = value & U64_MASK;
    if (this.spSel === 0) {
      this.spEl0 = masked;
    } else {
      this.spEl1 = masked;
    }
  }

  public reset(entryPc = BOOT_VECTOR_ADDR, powered = this.isPrimary): void {
    this.x.fill(0n);
    this.vBytes.fill(0);
    this.fpcr = 0;
    this.fpsr = 0;
    this.spEl0 = 0n;
    this.spEl1 = BigInt(STACK_TOP_ADDR - this.coreId * 0x0001_0000);
    this.el = 1;
    this.spSel = 1;
    this.daif = 0b1111;
    this.vbarEl1 = 0;
    this.elrEl1 = 0;
    this.spsrEl1 = 0;
    this.ttbr0El1 = 0;
    this.ttbr1El1 = 0;
    this.tcrEl1 = 0;
    this.mairEl1 = 0;
    this.sctlrEl1 = 0;
    this.pc = entryPc >>> 0;
    this.cycles = 0;
    this.nzcv = { n: false, z: false, c: false, v: false };
    this.esrEl1 = 0;
    this.farEl1 = 0;
    this.powered = powered;
    this.halted = !powered;
    this.waitingInterrupt = false;
    this.waitingEvent = false;
    this.eventRegister = false;
    this.haltReason = powered ? null : 'Powered off (PSCI)';
    this.faultCount = 0;
    this.barrierCount = 0;
    this.atomicCount = 0;
    this.fpOpsCount = 0;
    this.psciCallCount = 0;
    this.lastInstruction = 0;
    this.lastDisasm = powered ? 'RESET' : 'OFF';
    this.lastFault = null;
    this.monitor.clear(this.coreId);
    if (this.isPrimary) {
      this.bus.setCycle(0);
    }
  }

  public wakeEvent(): void {
    this.eventRegister = true;
    this.waitingEvent = false;
  }

  public wakeInterrupt(): void {
    this.waitingInterrupt = false;
  }

  private encodeSpsr(): number {
    const nzcvBits =
      ((this.nzcv.n ? 1 : 0) << 31) |
      ((this.nzcv.z ? 1 : 0) << 30) |
      ((this.nzcv.c ? 1 : 0) << 29) |
      ((this.nzcv.v ? 1 : 0) << 28);
    const mode = this.el === 0 ? 0x0 : this.spSel === 0 ? 0x4 : 0x5;
    return (nzcvBits | ((this.daif & 0xf) << 6) | mode) >>> 0;
  }

  private decodeSpsr(spsr: number): void {
    const v = spsr >>> 0;
    this.nzcv = {
      n: ((v >>> 31) & 1) !== 0,
      z: ((v >>> 30) & 1) !== 0,
      c: ((v >>> 29) & 1) !== 0,
      v: ((v >>> 28) & 1) !== 0,
    };
    this.daif = (v >>> 6) & 0xf;
    const mode = v & 0x1f;
    if (mode === 0x0) {
      this.el = 0;
      this.spSel = 0;
    } else if (mode === 0x4) {
      this.el = 1;
      this.spSel = 0;
    } else {
      this.el = 1;
      this.spSel = 1;
    }
  }

  private takeException(vectorOffset: number, returnPc: number, esr: number, far?: number): void {
    this.spsrEl1 = this.encodeSpsr();
    this.elrEl1 = returnPc >>> 0;
    this.esrEl1 = esr >>> 0;
    if (far !== undefined) {
      this.farEl1 = far >>> 0;
    }
    this.el = 1;
    this.spSel = 1;
    this.daif = 0b1111; // Mask D/A/I/F on exception entry per ARMv8-A
    this.waitingInterrupt = false;
    this.pc = (this.vbarEl1 + vectorOffset) >>> 0;
  }

  private handleBusFault(fault: BusFault): void {
    const ec =
      fault.kind === 'FETCH'
        ? this.el === 0
          ? 0x20
          : 0x21
        : this.el === 0
          ? 0x24
          : 0x25;
    const iss = (fault.code & 0x3f) | (fault.kind === 'WRITE' ? 1 << 6 : 0);
    this.esrEl1 = (((ec & 0x3f) << 26) | (1 << 25) | iss) >>> 0;
    this.farEl1 = fault.address >>> 0;
    this.faultCount += 1;
    this.lastFault = fault;
  }

  private raiseMmuFault(va: number, access: MemAccessKind, code: BusFaultCode, msg: string): boolean {
    const wnr = access === 'WRITE' ? 1 << 6 : 0;
    const ec =
      access === 'FETCH'
        ? this.el === 0
          ? 0x20
          : 0x21
        : this.el === 0
          ? 0x24
          : 0x25;
    const esr = (((ec & 0x3f) << 26) | (1 << 25) | wnr | (code & 0x3f)) >>> 0;
    this.esrEl1 = esr;
    this.farEl1 = va >>> 0;
    this.faultCount += 1;
    this.lastFault = {
      code,
      codeName: faultCodeLabel(code),
      address: va >>> 0,
      width: 4,
      kind: access,
      deviceId: 'unmapped',
      message: msg,
      cycle: this.cycles,
      timestampMs: Date.now(),
    };

    if (this.vbarEl1 !== 0) {
      const vecOff = this.el === 0 ? 0x400 : 0x200;
      this.takeException(vecOff, this.pc >>> 0, esr, va >>> 0);
      return true; // Trapped to handler
    }

    if (access === 'FETCH') {
      this.halted = true;
      this.haltReason = msg;
    }
    return false;
  }

  private readDescriptor64(pa: number): { ok: boolean; lo: number; hi: number } {
    const addr = pa >>> 0;
    if ((addr & 7) !== 0 || addr + 8 > RAM_SIZE) {
      return { ok: false, lo: 0, hi: 0 };
    }
    const lo = this.bus.ramView.getUint32(addr, true) >>> 0;
    const hi = this.bus.ramView.getUint32(addr + 4, true) >>> 0;
    return { ok: true, lo, hi };
  }

  private checkPermissions(lo: number, hi: number, access: MemAccessKind, va: number): MmuTranslation | null {
    const ap = (lo >>> 6) & 0x3; // AP[2:1]
    const pxn = (hi >>> 21) & 1; // bit 53
    const uxn = (hi >>> 22) & 1; // bit 54

    if (access === 'FETCH') {
      if (this.el === 0 && (uxn === 1 || ap === 0 || ap === 2)) {
        return {
          ok: false,
          pa: 0,
          faultCode: BusFaultCode.MMU_PERMISSION_FAULT,
          faultMsg: `MMU EL0 exec denied at 0x${(va >>> 0).toString(16).toUpperCase()}`,
        };
      }
      if (this.el === 1 && pxn === 1) {
        return {
          ok: false,
          pa: 0,
          faultCode: BusFaultCode.MMU_PERMISSION_FAULT,
          faultMsg: `MMU EL1 PXN exec denied at 0x${(va >>> 0).toString(16).toUpperCase()}`,
        };
      }
      return null;
    }

    if (access === 'READ') {
      if (this.el === 0 && (ap === 0 || ap === 2)) {
        return {
          ok: false,
          pa: 0,
          faultCode: BusFaultCode.MMU_PERMISSION_FAULT,
          faultMsg: `MMU EL0 read denied at 0x${(va >>> 0).toString(16).toUpperCase()}`,
        };
      }
      return null;
    }

    // WRITE
    if (ap === 2 || ap === 3 || (this.el === 0 && ap === 0)) {
      return {
        ok: false,
        pa: 0,
        faultCode: BusFaultCode.MMU_PERMISSION_FAULT,
        faultMsg: `MMU EL${this.el} write denied at 0x${(va >>> 0).toString(16).toUpperCase()}`,
      };
    }
    return null;
  }

  /**
   * Translates a 32-bit virtual address using ARMv8-A 4KB granule descriptors:
   *   0b00 = Invalid, 0b01 = Block (L1 1GB / L2 2MB), 0b10 = Reserved, 0b11 = Table (L1/L2) or Page (L3).
   */
  public translateAddress(vaRaw: number, access: MemAccessKind): MmuTranslation {
    const va = vaRaw >>> 0;
    if ((this.sctlrEl1 & 1) === 0) {
      return { ok: true, pa: va };
    }

    const root =
      va >= 0x8000_0000 && this.ttbr1El1 !== 0
        ? this.ttbr1El1 & 0xffff_f000
        : this.ttbr0El1 & 0xffff_f000;

    // Level 1 (1 GiB entries, index = VA[31:30])
    const l1Idx = (va >>> 30) & 0x3;
    const l1 = this.readDescriptor64((root + l1Idx * 8) >>> 0);
    if (!l1.ok || (l1.lo & 3) === 0 || (l1.lo & 3) === 2) {
      return {
        ok: false,
        pa: 0,
        faultCode: BusFaultCode.MMU_TRANSLATION_FAULT,
        faultMsg: `MMU L1 translation fault at 0x${va.toString(16).toUpperCase()}`,
      };
    }
    if ((l1.lo & 3) === 1) {
      const permErr = this.checkPermissions(l1.lo, l1.hi, access, va);
      if (permErr) return permErr;
      const pa = ((l1.lo & 0xc000_0000) | (va & 0x3fff_ffff)) >>> 0;
      return { ok: true, pa };
    }

    // Level 2 (2 MiB entries, index = VA[29:21])
    const l2Base = l1.lo & 0xffff_f000;
    const l2Idx = (va >>> 21) & 0x1ff;
    const l2 = this.readDescriptor64((l2Base + l2Idx * 8) >>> 0);
    if (!l2.ok || (l2.lo & 3) === 0 || (l2.lo & 3) === 2) {
      return {
        ok: false,
        pa: 0,
        faultCode: BusFaultCode.MMU_TRANSLATION_FAULT,
        faultMsg: `MMU L2 translation fault at 0x${va.toString(16).toUpperCase()}`,
      };
    }
    if ((l2.lo & 3) === 1) {
      const permErr = this.checkPermissions(l2.lo, l2.hi, access, va);
      if (permErr) return permErr;
      const pa = ((l2.lo & 0xffe0_0000) | (va & 0x001f_ffff)) >>> 0;
      return { ok: true, pa };
    }

    // Level 3 (4 KiB pages, index = VA[20:12])
    const l3Base = l2.lo & 0xffff_f000;
    const l3Idx = (va >>> 12) & 0x1ff;
    const l3 = this.readDescriptor64((l3Base + l3Idx * 8) >>> 0);
    if (!l3.ok || (l3.lo & 3) !== 3) {
      return {
        ok: false,
        pa: 0,
        faultCode: BusFaultCode.MMU_TRANSLATION_FAULT,
        faultMsg: `MMU L3 translation fault at 0x${va.toString(16).toUpperCase()}`,
      };
    }
    const permErr = this.checkPermissions(l3.lo, l3.hi, access, va);
    if (permErr) return permErr;
    const pa = ((l3.lo & 0xffff_f000) | (va & 0x0000_0fff)) >>> 0;
    return { ok: true, pa };
  }

  private readReg(idx: number, sf: number, allowSp = false): bigint {
    const r = idx & 31;
    let val: bigint;
    if (r === 31) {
      val = allowSp ? this.sp : 0n;
    } else {
      val = this.x[r];
    }
    return sf ? val & U64_MASK : val & U32_MASK;
  }

  private writeReg(idx: number, value: bigint, sf: number, allowSp = false): void {
    const r = idx & 31;
    const masked = sf ? value & U64_MASK : value & U32_MASK;
    if (r === 31) {
      if (allowSp) {
        this.sp = masked;
      }
      return;
    }
    this.x[r] = masked;
  }

  private updateSubFlags(a: bigint, b: bigint, sf: number): bigint {
    const bits = sf ? 64n : 32n;
    const mask = (1n << bits) - 1n;
    const signBit = 1n << (bits - 1n);
    const ua = a & mask;
    const ub = b & mask;
    const res = (ua - ub) & mask;
    this.nzcv = {
      n: (res & signBit) !== 0n,
      z: res === 0n,
      c: ua >= ub,
      v: ((ua ^ ub) & (ua ^ res) & signBit) !== 0n,
    };
    return res;
  }

  private updateAddFlags(a: bigint, b: bigint, sf: number): bigint {
    const bits = sf ? 64n : 32n;
    const mask = (1n << bits) - 1n;
    const signBit = 1n << (bits - 1n);
    const ua = a & mask;
    const ub = b & mask;
    const sum = ua + ub;
    const res = sum & mask;
    this.nzcv = {
      n: (res & signBit) !== 0n,
      z: res === 0n,
      c: sum > mask,
      v: ((~(ua ^ ub)) & (ua ^ res) & signBit) !== 0n,
    };
    return res;
  }

  private evalCond(cond: number): boolean {
    const { n, z, c, v } = this.nzcv;
    switch (cond & 0xf) {
      case COND.EQ:
        return z;
      case COND.NE:
        return !z;
      case COND.CS:
        return c;
      case COND.CC:
        return !c;
      case COND.GE:
        return n === v;
      case COND.LT:
        return n !== v;
      case COND.GT:
        return !z && n === v;
      case COND.LE:
        return z || n !== v;
      case COND.AL:
      default:
        return true;
    }
  }

  private execLoad(rt: number, va: number, size: number): boolean {
    const tr = this.translateAddress(va, 'READ');
    if (!tr.ok) {
      this.raiseMmuFault(va, 'READ', tr.faultCode!, tr.faultMsg!);
      return false;
    }
    if (size === 0) {
      const b = this.bus.read8(tr.pa, true);
      this.writeReg(rt, BigInt(b), 0, false);
    } else if (size === 2) {
      const w = this.bus.read32(tr.pa, 'READ', true);
      this.writeReg(rt, BigInt(w >>> 0), 0, false);
    } else if (size === 3) {
      const q = this.bus.read64(tr.pa);
      this.writeReg(rt, q, 1, false);
    }
    return true;
  }

  private execStore(rt: number, va: number, size: number): boolean {
    const tr = this.translateAddress(va, 'WRITE');
    if (!tr.ok) {
      this.raiseMmuFault(va, 'WRITE', tr.faultCode!, tr.faultMsg!);
      return false;
    }
    if (size === 0) {
      const v = Number(this.readReg(rt, 0, false) & 0xffn);
      this.bus.write8(tr.pa, v, true);
    } else if (size === 2) {
      const v = Number(this.readReg(rt, 0, false) & U32_MASK) >>> 0;
      this.bus.write32(tr.pa, v, true);
    } else if (size === 3) {
      const v = this.readReg(rt, 1, false);
      this.bus.write64(tr.pa, v);
    }
    this.monitor.invalidateAddress(tr.pa, this.coreId);
    return true;
  }

  /**
   * Executes one Fetch-Decode-Execute cycle (plus peripheral ticks & IRQ preemption).
   * Returns true if CPU remains runnable, false if halted/waiting.
   */
  public step(tickPeripherals = this.isPrimary): boolean {
    if (!this.powered || this.halted) {
      return false;
    }

    if (this.waitingEvent) {
      if (this.eventRegister || this.bus.gic.hasPendingIrq()) {
        this.waitingEvent = false;
        this.eventRegister = false;
      } else {
        return false;
      }
    }

    if (this.waitingInterrupt) {
      if (this.bus.gic.hasPendingIrq()) {
        this.waitingInterrupt = false;
      } else {
        return false;
      }
    }

    const nextCycle = this.cycles + 1;
    this.cycles = nextCycle;
    if (tickPeripherals) {
      this.bus.setCycle(nextCycle);
      this.bus.timer.tick(1);
      this.bus.display.tickVsync(1);
      this.bus.wdt.tick(1);
      // If watchdog expired during tick and issued hard reset, stop current cycle cleanly
      if (this.cycles !== nextCycle) {
        return !this.halted;
      }
    }

    // Preemptive hardware IRQ trap when unmasked (DAIF.I == 0) and VBAR_EL1 is configured
    if (this.isPrimary && this.bus.gic.hasPendingIrq() && (this.daif & 2) === 0 && this.vbarEl1 !== 0) {
      const vecOff = this.el === 0 ? 0x480 : 0x280;
      this.takeException(vecOff, this.pc >>> 0, 0);
      return true;
    }

    const pc = this.pc >>> 0;

    // FETCH (with optional MMU translation)
    const fetchTr = this.translateAddress(pc, 'FETCH');
    if (!fetchTr.ok) {
      const trapped = this.raiseMmuFault(pc, 'FETCH', fetchTr.faultCode!, fetchTr.faultMsg!);
      return trapped;
    }

    const faultBeforeFetch = this.faultCount;
    const insn = this.bus.read32(fetchTr.pa, 'FETCH', false) >>> 0;
    this.lastInstruction = insn;
    this.lastDisasm = disassemble(insn, pc);

    if (this.faultCount > faultBeforeFetch) {
      this.halted = true;
      this.haltReason = `Instruction Fetch Abort at 0x${pc.toString(16).toUpperCase().padStart(8, '0')}`;
      return false;
    }

    let nextPc = (pc + 4) >>> 0;

    // DECODE & EXECUTE
    if (insn === INSN_NOP) {
      this.pc = nextPc;
      return true;
    }

    if (insn === INSN_WFE) {
      if (this.eventRegister) {
        this.eventRegister = false;
      } else {
        this.waitingEvent = true;
        this.haltReason = 'WFE (Waiting for event)';
      }
      this.pc = nextPc;
      return !this.waitingEvent;
    }

    if (insn === INSN_SEV) {
      this.eventRegister = true;
      this.onSendEvent?.();
      this.pc = nextPc;
      return true;
    }

    if (insn === INSN_CLREX) {
      this.monitor.clear(this.coreId);
      this.pc = nextPc;
      return true;
    }

    // DSB / DMB / ISB barriers
    if (
      ((insn & 0xffff_f0ff) >>> 0) === 0xd503_309f ||
      ((insn & 0xffff_f0ff) >>> 0) === 0xd503_30bf ||
      ((insn & 0xffff_f0ff) >>> 0) === 0xd503_30df
    ) {
      this.barrierCount += 1;
      this.pc = nextPc;
      return true;
    }

    if (insn === INSN_WFI) {
      this.waitingInterrupt = true;
      this.haltReason = 'WFI (Waiting for interrupt / UART RX)';
      this.pc = nextPc;
      return false;
    }

    if (insn === INSN_ERET) {
      this.decodeSpsr(this.spsrEl1);
      this.pc = this.elrEl1 >>> 0;
      return true;
    }

    // MSR DAIFSet / DAIFClr, #imm4
    if (((insn & 0xffff_f0ff) >>> 0) === 0xd503_40df) {
      this.daif = (this.daif | ((insn >>> 8) & 0xf)) & 0xf;
      this.pc = nextPc;
      return true;
    }
    if (((insn & 0xffff_f0ff) >>> 0) === 0xd503_40ff) {
      this.daif = (this.daif & ~((insn >>> 8) & 0xf)) & 0xf;
      this.pc = nextPc;
      return true;
    }

    // HLT #imm16
    if (((insn & 0xffe0_001f) >>> 0) === 0xd440_0000) {
      const imm16 = (insn >>> 5) & 0xffff;
      this.halted = true;
      this.haltReason = `HLT #0x${imm16.toString(16).toUpperCase()}`;
      this.pc = nextPc;
      return false;
    }

    // SMC #imm16 / HVC #imm16 — route PSCI v1.1 calls directly to firmware monitor
    if (
      ((insn & 0xffe0_001f) >>> 0) === 0xd400_0002 ||
      ((insn & 0xffe0_001f) >>> 0) === 0xd400_0003
    ) {
      const fnId = Number(this.x[0] & U32_MASK) >>> 0;
      if (this.onPsciCall) {
        const ret = this.onPsciCall(this, fnId, this.x[1], this.x[2], this.x[3]);
        if (ret !== null) {
          this.psciCallCount += 1;
          this.x[0] = ret & U64_MASK;
          if (!this.powered || this.halted) {
            this.pc = nextPc;
            return false;
          }
          // If SYSTEM_RESET wiped PC to 0, keep reset PC intact
          if (this.cycles === nextCycle) {
            this.pc = nextPc;
          }
          return true;
        }
      }
      this.pc = nextPc;
      return true;
    }

    // SVC #imm16
    if (((insn & 0xffe0_001f) >>> 0) === 0xd400_0001) {
      const imm16 = (insn >>> 5) & 0xffff;
      if (this.vbarEl1 !== 0) {
        const esr = ((0x15 << 26) | (1 << 25) | imm16) >>> 0;
        const vecOff = this.el === 0 ? 0x400 : 0x200;
        this.takeException(vecOff, nextPc, esr);
        return true;
      }
      this.pc = nextPc;
      return true;
    }

    // RET {Xn}
    if (((insn & 0xffff_fc1f) >>> 0) === 0xd65f_0000) {
      const rn = (insn >>> 5) & 31;
      const target = Number(this.readReg(rn, 1, false) & U32_MASK) >>> 0;
      this.pc = target;
      return true;
    }

    // BR Xn
    if (((insn & 0xffff_fc1f) >>> 0) === 0xd61f_0000) {
      const rn = (insn >>> 5) & 31;
      this.pc = Number(this.readReg(rn, 1, false) & U32_MASK) >>> 0;
      return true;
    }

    // BLR Xn
    if (((insn & 0xffff_fc1f) >>> 0) === 0xd63f_0000) {
      const rn = (insn >>> 5) & 31;
      const target = Number(this.readReg(rn, 1, false) & U32_MASK) >>> 0;
      this.x[30] = BigInt(nextPc);
      this.pc = target;
      return true;
    }

    // MRS Xt, sysreg
    if (((insn & 0xfff0_0000) >>> 0) === 0xd530_0000) {
      const rt = insn & 31;
      const sys = (insn >>> 5) & 0x7fff;
      let val = 0n;
      switch (sys) {
        case SYSREG.ESR_EL1:
          val = BigInt(this.esrEl1 >>> 0);
          break;
        case SYSREG.FAR_EL1:
          val = BigInt(this.farEl1 >>> 0);
          break;
        case SYSREG.MPIDR_EL1:
          // Multiprocessor bit U[30]=0, Aff0[7:0]=coreId
          val = BigInt(this.coreId & 0xff);
          break;
        case SYSREG.CNTPCT_EL0:
          val = BigInt(this.cycles);
          break;
        case SYSREG.CNTFRQ_EL0:
          val = 62_500_000n;
          break;
        case SYSREG.MIDR_EL1:
          val = 0x410f_d0b0n; // ARM Cortex-A76 implementer/part
          break;
        case SYSREG.FPCR:
          val = BigInt(this.fpcr >>> 0);
          break;
        case SYSREG.FPSR:
          val = BigInt(this.fpsr >>> 0);
          break;
        case SYSREG.VBAR_EL1:
          val = BigInt(this.vbarEl1 >>> 0);
          break;
        case SYSREG.ELR_EL1:
          val = BigInt(this.elrEl1 >>> 0);
          break;
        case SYSREG.SPSR_EL1:
          val = BigInt(this.spsrEl1 >>> 0);
          break;
        case SYSREG.SP_EL0:
          val = this.spEl0 & U64_MASK;
          break;
        case SYSREG.TTBR0_EL1:
          val = BigInt(this.ttbr0El1 >>> 0);
          break;
        case SYSREG.TTBR1_EL1:
          val = BigInt(this.ttbr1El1 >>> 0);
          break;
        case SYSREG.TCR_EL1:
          val = BigInt(this.tcrEl1 >>> 0);
          break;
        case SYSREG.MAIR_EL1:
          val = BigInt(this.mairEl1 >>> 0);
          break;
        case SYSREG.SCTLR_EL1:
          val = BigInt(this.sctlrEl1 >>> 0);
          break;
        case SYSREG.DAIF:
          val = BigInt((this.daif & 0xf) << 6);
          break;
      }
      this.writeReg(rt, val, 1, false);
      this.pc = nextPc;
      return true;
    }

    // MSR sysreg, Xt
    if (((insn & 0xfff0_0000) >>> 0) === 0xd510_0000) {
      const rt = insn & 31;
      const sys = (insn >>> 5) & 0x7fff;
      const val64 = this.readReg(rt, 1, false);
      const val32 = Number(val64 & U32_MASK) >>> 0;
      switch (sys) {
        case SYSREG.ESR_EL1:
          this.esrEl1 = val32;
          break;
        case SYSREG.FAR_EL1:
          this.farEl1 = val32;
          break;
        case SYSREG.VBAR_EL1:
          this.vbarEl1 = (val32 & ~0x7ff) >>> 0; // 2 KiB aligned
          break;
        case SYSREG.ELR_EL1:
          this.elrEl1 = val32;
          break;
        case SYSREG.SPSR_EL1:
          this.spsrEl1 = val32;
          break;
        case SYSREG.SP_EL0:
          this.spEl0 = val64 & U64_MASK;
          break;
        case SYSREG.TTBR0_EL1:
          this.ttbr0El1 = val32;
          break;
        case SYSREG.TTBR1_EL1:
          this.ttbr1El1 = val32;
          break;
        case SYSREG.TCR_EL1:
          this.tcrEl1 = val32;
          break;
        case SYSREG.MAIR_EL1:
          this.mairEl1 = val32;
          break;
        case SYSREG.SCTLR_EL1:
          this.sctlrEl1 = val32;
          break;
        case SYSREG.DAIF:
          this.daif = (val32 >>> 6) & 0xf;
          break;
        case SYSREG.FPCR:
          this.fpcr = val32;
          break;
        case SYSREG.FPSR:
          this.fpsr = val32;
          break;
      }
      this.pc = nextPc;
      return true;
    }

    // B / BL
    const top6 = insn >>> 26;
    if (top6 === 0b000101 || top6 === 0b100101) {
      const imm26 = signExtend(insn & 0x03ff_ffff, 26);
      if (top6 === 0b100101) {
        this.x[30] = BigInt(nextPc);
      }
      nextPc = (pc + imm26 * 4) >>> 0;
      this.pc = nextPc;
      return true;
    }

    // B.cond
    if (((insn & 0xff00_0010) >>> 0) === 0x5400_0000) {
      const cond = insn & 0xf;
      const imm19 = signExtend((insn >>> 5) & 0x7ffff, 19);
      if (this.evalCond(cond)) {
        nextPc = (pc + imm19 * 4) >>> 0;
      }
      this.pc = nextPc;
      return true;
    }

    const sf = (insn >>> 31) & 1;

    // CBZ / CBNZ
    if (((insn & 0x7e00_0000) >>> 0) === 0x3400_0000) {
      const op = (insn >>> 24) & 1;
      const rt = insn & 31;
      const imm19 = signExtend((insn >>> 5) & 0x7ffff, 19);
      const val = this.readReg(rt, sf, false);
      const take = op === 0 ? val === 0n : val !== 0n;
      if (take) {
        nextPc = (pc + imm19 * 4) >>> 0;
      }
      this.pc = nextPc;
      return true;
    }

    // MADD / MUL
    if (((insn & 0x7fe0_8000) >>> 0) === 0x1b00_0000) {
      const rm = (insn >>> 16) & 31;
      const ra = (insn >>> 10) & 31;
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      const a = this.readReg(rn, sf, false);
      const b = this.readReg(rm, sf, false);
      const c = this.readReg(ra, sf, false);
      this.writeReg(rd, c + a * b, sf, false);
      this.pc = nextPc;
      return true;
    }

    // UDIV / LSLV / LSRV / ASRV
    if (((insn & 0x7fe0_0000) >>> 0) === 0x1ac0_0000) {
      const rm = (insn >>> 16) & 31;
      const op2 = (insn >>> 10) & 0x3f;
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      const a = this.readReg(rn, sf, false);
      const b = this.readReg(rm, sf, false);
      const shiftMask = sf ? 63n : 31n;
      const sh = b & shiftMask;
      let res = 0n;
      if (op2 === 0b000010) {
        // UDIV (ARMv8: divide by zero yields 0)
        res = b === 0n ? 0n : a / b;
      } else if (op2 === 0b001000) {
        // LSLV
        res = a << sh;
      } else if (op2 === 0b001001) {
        // LSRV
        res = a >> sh;
      } else if (op2 === 0b001010) {
        // ASRV
        const signed = sf ? BigInt.asIntN(64, a) : BigInt.asIntN(32, a);
        res = signed >> sh;
      }
      this.writeReg(rd, res, sf, false);
      this.pc = nextPc;
      return true;
    }

    // LDP / STP (mode: 1=post-index, 2=signed offset, 3=pre-index)
    if (((insn & 0x3e00_0000) >>> 0) === 0x2800_0000) {
      const opc = (insn >>> 30) & 3;
      const mode = (insn >>> 23) & 3;
      const load = (insn >>> 22) & 1;
      const imm7 = signExtend((insn >>> 15) & 0x7f, 7);
      const rt2 = (insn >>> 10) & 31;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const pairSf = opc === 0b10 ? 1 : 0;
      const scale = pairSf ? 8 : 4;
      const size = pairSf ? 3 : 2;
      const offset = imm7 * scale;
      const base = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const addr = mode === 1 ? base : (base + offset) >>> 0;

      if (load === 1) {
        if (!this.execLoad(rt, addr, size) || !this.execLoad(rt2, (addr + scale) >>> 0, size)) {
          return true;
        }
      } else {
        if (!this.execStore(rt, addr, size) || !this.execStore(rt2, (addr + scale) >>> 0, size)) {
          return true;
        }
      }

      if (mode === 1 || mode === 3) {
        this.writeReg(rn, BigInt((base + offset) >>> 0), 1, true);
      }
      this.pc = nextPc;
      return true;
    }

    // LDR / STR (register offset)
    if (((insn & 0x3f20_0c00) >>> 0) === 0x3820_0800) {
      const size = (insn >>> 30) & 3;
      const opc = (insn >>> 22) & 3;
      const rm = (insn >>> 16) & 31;
      const s = (insn >>> 12) & 1;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const base = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const idx = Number(this.readReg(rm, 1, false) & U32_MASK) >>> 0;
      const off = s ? (idx << size) >>> 0 : idx;
      const va = (base + off) >>> 0;

      if (opc === 1) {
        if (!this.execLoad(rt, va, size)) return true;
      } else if (opc === 0) {
        if (!this.execStore(rt, va, size)) return true;
      }
      this.pc = nextPc;
      return true;
    }

    // MOVZ / MOVK
    if ((insn & 0x1f80_0000) === 0x1280_0000) {
      const opc = (insn >>> 29) & 3;
      const hw = (insn >>> 21) & 3;
      const imm16 = BigInt((insn >>> 5) & 0xffff);
      const rd = insn & 31;
      const shift = BigInt(hw * 16);
      if (opc === 0b10) {
        this.writeReg(rd, imm16 << shift, sf, false);
      } else if (opc === 0b11) {
        const clearMask = ~(0xffffn << shift);
        const cur = this.readReg(rd, sf, false);
        this.writeReg(rd, (cur & clearMask) | (imm16 << shift), sf, false);
      }
      this.pc = nextPc;
      return true;
    }

    // ADD / SUB / SUBS (immediate)
    if ((insn & 0x1f80_0000) === 0x1100_0000) {
      const op = (insn >>> 30) & 1;
      const s = (insn >>> 29) & 1;
      const imm12 = BigInt((insn >>> 10) & 0xfff);
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      const a = this.readReg(rn, sf, true);
      const res =
        op === 0
          ? s
            ? this.updateAddFlags(a, imm12, sf)
            : a + imm12
          : s
            ? this.updateSubFlags(a, imm12, sf)
            : a - imm12;
      this.writeReg(rd, res, sf, s === 0);
      this.pc = nextPc;
      return true;
    }

    // ADD / SUB / SUBS (register)
    if ((insn & 0x1f20_0000) === 0x0b00_0000) {
      const op = (insn >>> 30) & 1;
      const s = (insn >>> 29) & 1;
      const rm = (insn >>> 16) & 31;
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      const a = this.readReg(rn, sf, false);
      const b = this.readReg(rm, sf, false);
      const res =
        op === 0
          ? s
            ? this.updateAddFlags(a, b, sf)
            : a + b
          : s
            ? this.updateSubFlags(a, b, sf)
            : a - b;
      this.writeReg(rd, res, sf, false);
      this.pc = nextPc;
      return true;
    }

    // Logical (AND / ORR / EOR)
    if ((insn & 0x1f20_0000) === 0x0a00_0000) {
      const opc = (insn >>> 29) & 3;
      const rm = (insn >>> 16) & 31;
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      const a = this.readReg(rn, sf, false);
      const b = this.readReg(rm, sf, false);
      const res =
        opc === 0 ? a & b : opc === 1 ? a | b : opc === 2 ? a ^ b : a;
      this.writeReg(rd, res, sf, false);
      this.pc = nextPc;
      return true;
    }

    // LDR / STR (unsigned immediate offset)
    if ((insn & 0x3f00_0000) === 0x3900_0000) {
      const size = (insn >>> 30) & 3;
      const opc = (insn >>> 22) & 3;
      const imm12 = (insn >>> 10) & 0xfff;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const scale = size === 0 ? 1 : size === 2 ? 4 : 8;
      const base = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const va = (base + imm12 * scale) >>> 0;

      if (opc === 1) {
        if (!this.execLoad(rt, va, size)) return true;
      } else if (opc === 0) {
        if (!this.execStore(rt, va, size)) return true;
      }
      this.pc = nextPc;
      return true;
    }

    // ── Exclusives: LDXR / LDAXR / STXR / STLXR ──
    if (
      ((insn & 0x3fe0_7c00) >>> 0) === 0x0800_7c00 ||
      ((insn & 0x3fe0_7c00) >>> 0) === 0x0840_7c00
    ) {
      const size = (insn >>> 30) & 3;
      const isLoad = ((insn >>> 22) & 1) === 1;
      const rs = (insn >>> 16) & 31;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const sfEx = size === 3 ? 1 : 0;
      const va = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      this.atomicCount += 1;

      if (isLoad) {
        const tr = this.translateAddress(va, 'READ');
        if (!tr.ok) {
          this.raiseMmuFault(va, 'READ', tr.faultCode!, tr.faultMsg!);
          return true;
        }
        const val = sfEx ? this.bus.read64(tr.pa) : BigInt(this.bus.read32(tr.pa, 'READ', true) >>> 0);
        this.monitor.set(this.coreId, tr.pa);
        this.writeReg(rt, val, sfEx, false);
      } else {
        const tr = this.translateAddress(va, 'WRITE');
        if (!tr.ok) {
          this.raiseMmuFault(va, 'WRITE', tr.faultCode!, tr.faultMsg!);
          return true;
        }
        const ok = this.monitor.checkAndConsume(this.coreId, tr.pa);
        if (ok) {
          const val = this.readReg(rt, sfEx, false);
          if (sfEx) {
            this.bus.write64(tr.pa, val);
          } else {
            this.bus.write32(tr.pa, Number(val & U32_MASK) >>> 0, true);
          }
          this.writeReg(rs, 0n, 0, false); // 0 = success
        } else {
          this.writeReg(rs, 1n, 0, false); // 1 = retry
        }
      }
      this.pc = nextPc;
      return true;
    }

    // ── LSE Atomic CAS (Compare-and-Swap) ──
    if (((insn & 0x3fa0_7c00) >>> 0) === 0x08a0_7c00) {
      const sfC = ((insn >>> 30) & 3) === 3 ? 1 : 0;
      const rs = (insn >>> 16) & 31;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const va = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const tr = this.translateAddress(va, 'WRITE');
      if (!tr.ok) {
        this.raiseMmuFault(va, 'WRITE', tr.faultCode!, tr.faultMsg!);
        return true;
      }
      this.atomicCount += 1;
      const expected = this.readReg(rs, sfC, false);
      const desired = this.readReg(rt, sfC, false);
      const current = sfC ? this.bus.read64(tr.pa) : BigInt(this.bus.read32(tr.pa, 'READ', true) >>> 0);
      if (current === expected) {
        if (sfC) {
          this.bus.write64(tr.pa, desired);
        } else {
          this.bus.write32(tr.pa, Number(desired & U32_MASK) >>> 0, true);
        }
        this.monitor.invalidateAddress(tr.pa, this.coreId);
      }
      this.writeReg(rs, current, sfC, false);
      this.pc = nextPc;
      return true;
    }

    // ── LSE Atomic LDADD ──
    if (((insn & 0x3f20_fc00) >>> 0) === 0x3820_0000) {
      const sfA = ((insn >>> 30) & 3) === 3 ? 1 : 0;
      const rs = (insn >>> 16) & 31;
      const rn = (insn >>> 5) & 31;
      const rt = insn & 31;
      const va = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const tr = this.translateAddress(va, 'WRITE');
      if (!tr.ok) {
        this.raiseMmuFault(va, 'WRITE', tr.faultCode!, tr.faultMsg!);
        return true;
      }
      this.atomicCount += 1;
      const delta = this.readReg(rs, sfA, false);
      const oldVal = sfA ? this.bus.read64(tr.pa) : BigInt(this.bus.read32(tr.pa, 'READ', true) >>> 0);
      const newVal = sfA ? (oldVal + delta) & U64_MASK : (oldVal + delta) & U32_MASK;
      if (sfA) {
        this.bus.write64(tr.pa, newVal);
      } else {
        this.bus.write32(tr.pa, Number(newVal & U32_MASK) >>> 0, true);
      }
      this.monitor.invalidateAddress(tr.pa, this.coreId);
      this.writeReg(rt, oldVal, sfA, false);
      this.pc = nextPc;
      return true;
    }

    // ── Scalar Floating-Point: GP <-> FP, SCVTF, FCVTZS ──
    if (((insn & 0x7f20_fc00) >>> 0) === 0x1e20_0000) {
      const srcDst64 = ((insn >>> 31) & 1) === 1;
      const isD = ((insn >>> 22) & 1) === 1;
      const rmode = (insn >>> 19) & 3;
      const opcode = (insn >>> 16) & 7;
      const rn = (insn >>> 5) & 31;
      const rd = insn & 31;
      this.fpOpsCount += 1;

      if (rmode === 0 && opcode === 7) {
        // FMOV Vd, Rn (bitwise GP -> FP)
        const gp = this.readReg(rn, srcDst64 ? 1 : 0, false);
        if (isD) this.vView.setBigUint64(rd * 16, gp, true);
        else this.vView.setUint32(rd * 16, Number(gp & U32_MASK) >>> 0, true);
        this.pc = nextPc;
        return true;
      }
      if (rmode === 0 && opcode === 6) {
        // FMOV Rd, Vn (bitwise FP -> GP)
        const val = isD
          ? this.vView.getBigUint64(rn * 16, true)
          : BigInt(this.vView.getUint32(rn * 16, true) >>> 0);
        this.writeReg(rd, val, srcDst64 ? 1 : 0, false);
        this.pc = nextPc;
        return true;
      }
      if (rmode === 0 && opcode === 2) {
        // SCVTF Vd, Rn
        const signed = srcDst64
          ? Number(BigInt.asIntN(64, this.readReg(rn, 1, false)))
          : Number(BigInt.asIntN(32, this.readReg(rn, 0, false)));
        if (isD) this.vView.setFloat64(rd * 16, signed, true);
        else this.vView.setFloat32(rd * 16, signed, true);
        this.pc = nextPc;
        return true;
      }
      if (rmode === 3 && opcode === 0) {
        // FCVTZS Rd, Vn
        const fv = isD ? this.vView.getFloat64(rn * 16, true) : this.vView.getFloat32(rn * 16, true);
        const trunc = Number.isNaN(fv) ? 0 : Math.trunc(fv);
        this.writeReg(rd, BigInt(trunc), srcDst64 ? 1 : 0, false);
        this.pc = nextPc;
        return true;
      }
    }

    // ── Scalar Floating-Point 1-source: FMOV / FSQRT ──
    if (
      ((insn & 0xffbf_fc00) >>> 0) === 0x1e20_4000 ||
      ((insn & 0xffbf_fc00) >>> 0) === 0x1e21_c000
    ) {
      const isD = ((insn >>> 22) & 1) === 1;
      const isSqrt = ((insn >>> 15) & 1) === 1;
      const vn = (insn >>> 5) & 31;
      const vd = insn & 31;
      this.fpOpsCount += 1;
      const v = isD ? this.vView.getFloat64(vn * 16, true) : this.vView.getFloat32(vn * 16, true);
      const res = isSqrt ? Math.sqrt(v) : v;
      if (isD) this.vView.setFloat64(vd * 16, res, true);
      else this.vView.setFloat32(vd * 16, res, true);
      this.pc = nextPc;
      return true;
    }

    // ── Scalar Floating-Point 2-source: FMUL/FDIV/FADD/FSUB ──
    if (((insn & 0xff20_0c00) >>> 0) === 0x1e20_0800) {
      const isD = ((insn >>> 22) & 1) === 1;
      const vm = (insn >>> 16) & 31;
      const op = (insn >>> 12) & 0xf;
      const vn = (insn >>> 5) & 31;
      const vd = insn & 31;
      this.fpOpsCount += 1;
      const a = isD ? this.vView.getFloat64(vn * 16, true) : this.vView.getFloat32(vn * 16, true);
      const b = isD ? this.vView.getFloat64(vm * 16, true) : this.vView.getFloat32(vm * 16, true);
      const res = op === 0 ? a * b : op === 1 ? a / b : op === 2 ? a + b : a - b;
      if (isD) this.vView.setFloat64(vd * 16, res, true);
      else this.vView.setFloat32(vd * 16, res, true);
      this.pc = nextPc;
      return true;
    }

    // ── Scalar FCMP ──
    if (((insn & 0xffa0_fc17) >>> 0) === 0x1e20_2000) {
      const isD = ((insn >>> 22) & 1) === 1;
      const withZero = ((insn >>> 3) & 1) === 1;
      const vm = (insn >>> 16) & 31;
      const vn = (insn >>> 5) & 31;
      this.fpOpsCount += 1;
      const a = isD ? this.vView.getFloat64(vn * 16, true) : this.vView.getFloat32(vn * 16, true);
      const b = withZero
        ? 0
        : isD
          ? this.vView.getFloat64(vm * 16, true)
          : this.vView.getFloat32(vm * 16, true);
      if (Number.isNaN(a) || Number.isNaN(b)) {
        this.nzcv = { n: false, z: false, c: true, v: true };
      } else if (a === b) {
        this.nzcv = { n: false, z: true, c: true, v: false };
      } else if (a < b) {
        this.nzcv = { n: true, z: false, c: false, v: false };
      } else {
        this.nzcv = { n: false, z: false, c: true, v: false };
      }
      this.pc = nextPc;
      return true;
    }

    // ── NEON Vector Integer & Floating-Point ──
    if (((insn & 0x9f20_0400) >>> 0) === 0x0e20_0400) {
      const u = (insn >>> 29) & 1;
      const szBits = (insn >>> 22) & 3;
      const vm = (insn >>> 16) & 31;
      const op = (insn >>> 11) & 0x1f;
      const vn = (insn >>> 5) & 31;
      const vd = insn & 31;
      this.fpOpsCount += 1;
      const dOff = vd * 16;
      const nOff = vn * 16;
      const mOff = vm * 16;

      if (op === 0b10000 || (op === 0b10011 && u === 0)) {
        // Integer ADD/SUB/MUL across lanes
        if (szBits === 2) {
          for (let i = 0; i < 4; i += 1) {
            const a = this.vView.getUint32(nOff + i * 4, true);
            const b = this.vView.getUint32(mOff + i * 4, true);
            const r = op === 0b10011 ? Math.imul(a, b) >>> 0 : u ? (a - b) >>> 0 : (a + b) >>> 0;
            this.vView.setUint32(dOff + i * 4, r, true);
          }
        } else if (szBits === 3) {
          for (let i = 0; i < 2; i += 1) {
            const a = this.vView.getBigUint64(nOff + i * 8, true);
            const b = this.vView.getBigUint64(mOff + i * 8, true);
            const r = u ? (a - b) & U64_MASK : (a + b) & U64_MASK;
            this.vView.setBigUint64(dOff + i * 8, r, true);
          }
        } else if (szBits === 1) {
          for (let i = 0; i < 8; i += 1) {
            const a = this.vView.getUint16(nOff + i * 2, true);
            const b = this.vView.getUint16(mOff + i * 2, true);
            const r = op === 0b10011 ? (a * b) & 0xffff : u ? (a - b) & 0xffff : (a + b) & 0xffff;
            this.vView.setUint16(dOff + i * 2, r, true);
          }
        } else {
          for (let i = 0; i < 16; i += 1) {
            const a = this.vBytes[nOff + i];
            const b = this.vBytes[mOff + i];
            this.vBytes[dOff + i] = op === 0b10011 ? (a * b) & 0xff : u ? (a - b) & 0xff : (a + b) & 0xff;
          }
        }
        this.pc = nextPc;
        return true;
      }

      if (op === 0b11010 || op === 0b11011 || op === 0b11111) {
        // Float FADD/FSUB/FMUL/FDIV (.4S or .2D)
        const isD = (szBits & 1) === 1;
        const isSub = op === 0b11010 && (szBits & 2) !== 0;
        const isMul = op === 0b11011;
        const isDiv = op === 0b11111;
        const lanes = isD ? 2 : 4;
        const stride = isD ? 8 : 4;
        for (let i = 0; i < lanes; i += 1) {
          const a = isD ? this.vView.getFloat64(nOff + i * stride, true) : this.vView.getFloat32(nOff + i * stride, true);
          const b = isD ? this.vView.getFloat64(mOff + i * stride, true) : this.vView.getFloat32(mOff + i * stride, true);
          const r = isMul ? a * b : isDiv ? a / b : isSub ? a - b : a + b;
          if (isD) this.vView.setFloat64(dOff + i * stride, r, true);
          else this.vView.setFloat32(dOff + i * stride, r, true);
        }
        this.pc = nextPc;
        return true;
      }
    }

    // ── SIMD / FP Unsigned Immediate Load & Store (S / D / Q) ──
    if (
      ((insn & 0xff80_0000) >>> 0) === 0xbd00_0000 ||
      ((insn & 0xff80_0000) >>> 0) === 0xfd00_0000 ||
      ((insn & 0xff80_0000) >>> 0) === 0x3d80_0000
    ) {
      const isLoad = ((insn >>> 22) & 1) === 1;
      const isQ = (insn >>> 30) === 0;
      const isD = (insn >>> 30) === 3;
      const scale = isQ ? 16 : isD ? 8 : 4;
      const imm12 = (insn >>> 10) & 0xfff;
      const rn = (insn >>> 5) & 31;
      const vt = insn & 31;
      const base = Number(this.readReg(rn, 1, true) & U32_MASK) >>> 0;
      const va = (base + imm12 * scale) >>> 0;
      const tr = this.translateAddress(va, isLoad ? 'READ' : 'WRITE');
      if (!tr.ok) {
        this.raiseMmuFault(va, isLoad ? 'READ' : 'WRITE', tr.faultCode!, tr.faultMsg!);
        return true;
      }
      this.fpOpsCount += 1;
      const vOff = vt * 16;
      if (isLoad) {
        if (isQ) {
          this.vBytes.set(this.bus.ramBytes.subarray(tr.pa, tr.pa + 16), vOff);
        } else if (isD) {
          this.vView.setBigUint64(vOff, this.bus.read64(tr.pa), true);
        } else {
          this.vView.setUint32(vOff, this.bus.read32(tr.pa, 'READ', true) >>> 0, true);
        }
      } else {
        if (isQ) {
          if (tr.pa + 16 <= RAM_SIZE) {
            this.bus.ramBytes.set(this.vBytes.subarray(vOff, vOff + 16), tr.pa);
          }
        } else if (isD) {
          this.bus.write64(tr.pa, this.vView.getBigUint64(vOff, true));
        } else {
          this.bus.write32(tr.pa, this.vView.getUint32(vOff, true) >>> 0, true);
        }
        this.monitor.invalidateAddress(tr.pa, this.coreId);
      }
      this.pc = nextPc;
      return true;
    }

    // Unknown opcode -> raise fault and halt cleanly
    this.halted = true;
    this.esrEl1 = (0x00 << 26) | (insn & 0xffff);
    this.farEl1 = pc;
    this.faultCount += 1;
    this.haltReason = `Illegal Instruction 0x${insn.toString(16).toUpperCase().padStart(8, '0')} at 0x${pc.toString(16).toUpperCase().padStart(8, '0')}`;
    this.lastFault = {
      code: BusFaultCode.UNMAPPED_ADDRESS,
      codeName: 'ILLEGAL_INSN',
      address: pc,
      width: 4,
      kind: 'FETCH',
      deviceId: 'unmapped',
      message: this.haltReason,
      cycle: this.cycles,
      timestampMs: Date.now(),
    };
    return false;
  }

  public getSnapshot(): CpuSnapshot {
    const regs: string[] = [];
    for (let i = 0; i < 31; i += 1) {
      regs.push(`0x${(this.x[i] & U64_MASK).toString(16).toUpperCase().padStart(16, '0')}`);
    }
    return {
      coreId: this.coreId,
      powered: this.powered,
      x: regs,
      sp: `0x${(this.sp & U64_MASK).toString(16).toUpperCase().padStart(16, '0')}`,
      spEl0: `0x${(this.spEl0 & U64_MASK).toString(16).toUpperCase().padStart(16, '0')}`,
      spEl1: `0x${(this.spEl1 & U64_MASK).toString(16).toUpperCase().padStart(16, '0')}`,
      el: this.el,
      daif: this.daif,
      vbarEl1: this.vbarEl1 >>> 0,
      elrEl1: this.elrEl1 >>> 0,
      spsrEl1: this.spsrEl1 >>> 0,
      sctlrEl1: this.sctlrEl1 >>> 0,
      mmuEnabled: (this.sctlrEl1 & 1) !== 0,
      pc: this.pc >>> 0,
      cycles: this.cycles,
      nzcv: { ...this.nzcv },
      esrEl1: this.esrEl1 >>> 0,
      farEl1: this.farEl1 >>> 0,
      halted: this.halted,
      waitingInterrupt: this.waitingInterrupt,
      waitingEvent: this.waitingEvent,
      haltReason: this.haltReason,
      faultCount: this.faultCount,
      barrierCount: this.barrierCount,
      atomicCount: this.atomicCount,
      fpOpsCount: this.fpOpsCount,
      psciCallCount: this.psciCallCount,
      lastInstruction: this.lastInstruction >>> 0,
      lastDisasm: this.lastDisasm,
    };
  }
}
