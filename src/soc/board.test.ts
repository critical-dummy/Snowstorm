import test from 'node:test';
import assert from 'node:assert/strict';
import { SnowBoardM1 } from './board';
import {
  AUDIO_BASE,
  BASEBAND_BASE,
  BATTERY_BASE,
  BATTERY_ID_VALUE,
  BATTERY_REG,
  BOARD_ID_VALUE,
  BUS_FAULT_RETURN_32,
  BusFaultCode,
  DISPLAY_BASE,
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  DISPLAY_FB_ADDR,
  DISPLAY_ID_VALUE,
  DISP_REG,
  DTB_LOAD_ADDR,
  ESIM_BASE,
  FDT_MAGIC,
  GIC_BASE,
  GIC_REG,
  GIC_SPURIOUS_IRQ,
  GPU2D_BASE,
  GPU2D_CMD,
  GPU2D_ID_VALUE,
  GPU2D_REG,
  IRQ_ID,
  KERNEL_LOAD_ADDR,
  PMIC_BASE,
  PSCI_FN,
  PSCI_RET,
  PSCI_VERSION_1_1,
  RAM_TEST_ADDR,
  RTC_BASE,
  RTC_ID_VALUE,
  RTC_REG,
  SENSOR_BASE,
  SMP_CORE_COUNT,
  STORAGE_BASE,
  STORAGE_CMD,
  STORAGE_ID_VALUE,
  STORAGE_REG,
  STORAGE_SECTOR_COUNT,
  STORAGE_SECTOR_SIZE,
  TIMER_BASE,
  TIMER_ID_VALUE,
  TIMER_REG,
  TOUCH_BASE,
  TOUCH_ID_VALUE,
  TOUCH_REG,
  TOUCH_STATE,
  UART0_BASE,
  UFS_DMA_RX_ADDR,
  UFS_DMA_TX_ADDR,
  WDT_BASE,
  WDT_ID_VALUE,
  WDT_KICK_MAGIC,
  WDT_REG,
  WIFI_BASE,
} from './memoryMap';
import { COND, SYSREG, asm, disassemble } from './isa';
import { parseLinuxArm64ImageHeader, wrapWithLinuxArm64Header } from './fdt';

test('SystemBus routes RAM and all core MMIO peripherals cleanly', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  board.bus.write32(RAM_TEST_ADDR, 0x1234abcd);
  assert.equal(board.bus.read32(RAM_TEST_ADDR), 0x1234abcd);

  assert.equal(board.bus.read32(PMIC_BASE), BOARD_ID_VALUE);
  assert.equal(board.bus.read32(TIMER_BASE + TIMER_REG.ID), TIMER_ID_VALUE);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.ID), DISPLAY_ID_VALUE);
  assert.equal(board.bus.read32(TOUCH_BASE + TOUCH_REG.ID), TOUCH_ID_VALUE);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.ID), STORAGE_ID_VALUE);

  board.clearUartLog();
  board.bus.write32(UART0_BASE, 'A'.charCodeAt(0));
  board.bus.write32(UART0_BASE, 'Z'.charCodeAt(0));
  assert.equal(board.getUartLog(), 'AZ');
});

test('Display panel WIDTH, HEIGHT, and STRIDE registers are strictly read-only', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.WIDTH), DISPLAY_DEFAULT_WIDTH);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.HEIGHT), DISPLAY_DEFAULT_HEIGHT);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.STRIDE), DISPLAY_DEFAULT_WIDTH * 4);

  const wFault = board.probeBus('WRITE', DISPLAY_BASE + DISP_REG.WIDTH, 320);
  const hFault = board.probeBus('WRITE', DISPLAY_BASE + DISP_REG.HEIGHT, 640);
  const sFault = board.probeBus('WRITE', DISPLAY_BASE + DISP_REG.STRIDE, 1280);

  assert.equal(wFault.faulted, true);
  assert.equal(hFault.faulted, true);
  assert.equal(sFault.faulted, true);

  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.WIDTH), DISPLAY_DEFAULT_WIDTH);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.HEIGHT), DISPLAY_DEFAULT_HEIGHT);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.STRIDE), DISPLAY_DEFAULT_WIDTH * 4);
});

test('GIC routes pending interrupts via IAR/EOIR and returns spurious IRQ when empty', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  board.bus.write32(GIC_BASE + GIC_REG.GICD_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICD_ISENABLER0, (1 << IRQ_ID.TIMER) | (1 << IRQ_ID.TOUCH));

  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), GIC_SPURIOUS_IRQ);

  board.bus.write32(GIC_BASE + GIC_REG.GICD_ISPENDR0, (1 << IRQ_ID.TOUCH) | (1 << IRQ_ID.TIMER));
  // Lower IRQ ID has higher priority: Timer (1) before Touch (3)
  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), IRQ_ID.TIMER);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_EOIR, IRQ_ID.TIMER);
  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), IRQ_ID.TOUCH);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_EOIR, IRQ_ID.TOUCH);
  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), GIC_SPURIOUS_IRQ);
});

test('System Timer counts down monotonically and raises GIC IRQ 1', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  board.bus.write32(GIC_BASE + GIC_REG.GICD_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICD_ISENABLER0, 1 << IRQ_ID.TIMER);

  board.bus.write32(TIMER_BASE + TIMER_REG.LOAD, 10);
  board.bus.write32(TIMER_BASE + TIMER_REG.CTRL, 0b111); // ENABLE | PERIODIC | IRQ_ENABLE

  board.timer.tick(9);
  assert.equal(board.bus.read32(TIMER_BASE + TIMER_REG.INT_STATUS), 0);
  board.timer.tick(1);
  assert.equal(board.bus.read32(TIMER_BASE + TIMER_REG.INT_STATUS), 1);
  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), IRQ_ID.TIMER);

  board.bus.write32(TIMER_BASE + TIMER_REG.INT_CLEAR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_EOIR, IRQ_ID.TIMER);
  assert.equal(board.bus.read32(TIMER_BASE + TIMER_REG.INT_STATUS), 0);
});

test('UFS Block Storage performs 512B DMA sector write/read and persists across hard reset', () => {
  const persisted = new Map<number, Uint8Array>();
  const board = new SnowBoardM1({
    persistentStorage: true,
    onStorageSectorWrite: (lba, data) => persisted.set(lba, data),
  });
  board.powerOn();

  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.SECTOR_SIZE), STORAGE_SECTOR_SIZE);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.SECTOR_COUNT), STORAGE_SECTOR_COUNT);

  board.bus.write32(UFS_DMA_TX_ADDR, 0xcafebabe);
  board.bus.write32(UFS_DMA_TX_ADDR + 4, 0x00000042);

  board.bus.write32(STORAGE_BASE + STORAGE_REG.LBA, 7);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.DMA_ADDR, UFS_DMA_TX_ADDR);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.CMD, STORAGE_CMD.WRITE);
  assert.equal(persisted.has(7), true);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.INT_STATUS), 1);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.INT_CLEAR, 1);

  // Hard reset wipes RAM but preserves non-volatile UFS disk sectors
  board.hardReset(true);
  board.bus.write32(UFS_DMA_RX_ADDR, 0);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.LBA, 7);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.DMA_ADDR, UFS_DMA_RX_ADDR);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.CMD, STORAGE_CMD.READ);
  assert.equal(board.bus.read32(UFS_DMA_RX_ADDR), 0xcafebabe);
  assert.equal(board.bus.read32(UFS_DMA_RX_ADDR + 4), 0x00000042);
});

test('SystemBus strictly isolates all 5 unimplemented peripherals at 0x1000_6000..0x1000_A000', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const targets = [
    { id: 'baseband', addr: BASEBAND_BASE, code: BusFaultCode.MODEM_OFFLINE },
    { id: 'esim', addr: ESIM_BASE, code: BusFaultCode.HW_NO_SIM_IMSI },
    { id: 'wifi', addr: WIFI_BASE, code: BusFaultCode.DEV_NOT_IMPLEMENTED },
    { id: 'audio', addr: AUDIO_BASE, code: BusFaultCode.DEV_NOT_IMPLEMENTED },
    { id: 'sensor', addr: SENSOR_BASE, code: BusFaultCode.DEV_NOT_IMPLEMENTED },
  ] as const;

  for (const t of targets) {
    const res = board.probeBus('READ', t.addr);
    assert.equal(res.faulted, true, `${t.id} must fault`);
    assert.equal(res.value, BUS_FAULT_RETURN_32, `${t.id} must return 0xFFFFFFFF`);
    assert.equal(res.farEl1, t.addr);
  }

  const hole = board.probeBus('READ', 0xdead_bef0);
  assert.equal(hole.faulted, true);
  assert.equal(hole.value, BUS_FAULT_RETURN_32);

  const devices = board.bus.getDeviceSnapshots();
  const trace = board.bus.getTrace();
  for (const t of targets) {
    assert.equal(devices.find((d) => d.id === t.id)?.faultCount, 1);
    assert.equal(
      trace.some((e) => e.address === t.addr && e.faultCode === t.code),
      true,
    );
  }
});

test('CPU core executes AArch64-inspired arithmetic, branch, and memory instructions', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const program = new Uint32Array([
    asm.movz(1, 10, 0, 1),
    asm.movz(2, 32, 0, 1),
    asm.addReg(3, 1, 2, 1),
    asm.cmpImm(3, 42, 1),
    asm.bCond(COND.NE, 2),
    asm.movz(4, 0xbeef, 0, 1),
    asm.hlt(0),
  ]);

  board.bus.loadBinary(0x0000_0000, program);
  board.cpu.reset(0x0000_0000);

  let steps = 0;
  while (board.cpu.step() && steps < 20) {
    steps += 1;
  }

  assert.equal(board.cpu.x[3], 42n);
  assert.equal(board.cpu.x[4], 0xbeefn);
  assert.equal(board.cpu.halted, true);
  assert.equal(disassemble(asm.nop()), 'NOP');
  assert.equal(disassemble(asm.wfi()), 'WFI');
  assert.equal(disassemble(asm.ret()), 'RET');
});

test('BootROM POST verifies all 6 core blocks, isolates 5 unimplemented blocks, and handles Touch + UART IRQs', () => {
  let flushedFrames = 0;
  const board = new SnowBoardM1({
    onDisplayFlush: () => {
      flushedFrames += 1;
    },
  });

  board.powerOn();

  let guard = 0;
  while (!board.cpu.waitingInterrupt && !board.cpu.halted && guard < 450_000) {
    board.stepCycles(4000);
    guard += 4000;
  }

  assert.equal(board.cpu.waitingInterrupt, true, `CPU should reach WFI cleanly (reason: ${board.cpu.haltReason})`);
  assert.equal(board.cpu.halted, false);
  assert.equal(flushedFrames, 1);

  const log = board.getUartLog();
  assert.match(log, /\[Post\]\s+PMIC.*Ok/);
  assert.match(log, /\[Post\]\s+RAM.*Ok/);
  assert.match(log, /\[Post\]\s+CPU\/ISA.*Ok/);
  assert.match(log, /\[Post\]\s+FPU\/NEON.*Ok/);
  assert.match(log, /\[Post\]\s+Atomics\/Barriers.*Ok/);
  assert.match(log, /\[Post\]\s+DTB.*0xD00DFEED/);
  assert.match(log, /\[Post\]\s+SMP\/PSCI v1\.1.*4 cores.*CPU_ON Core1 verified/);
  assert.match(log, /\[Post\]\s+GIC.*Ok/);
  assert.match(log, /\[Post\]\s+Timer.*Ok/);
  assert.match(log, /\[Post\]\s+Display.*Ok/);
  assert.match(log, /\[Post\]\s+Touch.*Ok/);
  assert.match(log, /\[Post\]\s+RTC.*Ok/);
  assert.match(log, /\[Post\]\s+WDT.*Ok/);
  assert.match(log, /\[Post\]\s+GPU2D.*Ok/);
  assert.match(log, /\[Post\]\s+Battery.*Ok/);
  assert.match(log, /\[Post\]\s+Storage.*Ok.*boot#1/);
  assert.match(log, /\[Fault\]\s+Baseband\s+\(0x10006000\).*0xFFFFFFFF/);
  assert.match(log, /\[Fault\]\s+eSIM\/NVRAM\s+\(0x10007000\).*0xFFFFFFFF/);
  assert.match(log, /\[Fault\]\s+Wi-Fi\/WLAN\s+\(0x10008000\).*0xFFFFFFFF/);
  assert.match(log, /\[Fault\]\s+Audio\s+\(0x10009000\).*0xFFFFFFFF/);
  assert.match(log, /\[Fault\]\s+Sensor Hub\s+\(0x1000A000\).*0xFFFFFFFF/);

  const snap = board.getSnapshot();
  assert.equal(snap.totalFaults, 5);
  assert.equal(snap.display.enabled, true);
  assert.equal(snap.storage.writeSectors, 1);
  assert.equal(snap.storage.readSectors, 2);
  assert.equal(snap.coreCount, SMP_CORE_COUNT);
  assert.equal(snap.dtbAddr, DTB_LOAD_ADDR);
  assert.ok(snap.dtbSize > 0);

  // Verify Touch IRQ 3 wakes CPU from WFI and logs exact coordinates via UART0
  board.clearUartLog();
  assert.equal(board.sendTouchEvent(72, 128, TOUCH_STATE.DOWN), true);
  board.stepCycles(2000);
  assert.match(board.getUartLog(), /\[IRQ3\] Touch x=72 y=128 st=1/);
  assert.equal(board.cpu.waitingInterrupt, true);

  // Verify UART0 RX IRQ 2 wakes CPU from WFI and echoes input
  board.clearUartLog();
  board.sendUartRx('ok\n');
  board.stepCycles(1200);
  assert.equal(board.getUartLog().startsWith('ok\n'), true);

  // Verify center accent pixel in RAM framebuffer
  const accentOffset = DISPLAY_FB_ADDR + (128 * DISPLAY_DEFAULT_WIDTH + 10) * 4;
  assert.equal(board.bus.ramBytes[accentOffset], 0x38);
  assert.equal(board.bus.ramBytes[accentOffset + 1], 0xbd);
  assert.equal(board.bus.ramBytes[accentOffset + 2], 0xf8);
  assert.equal(board.bus.ramBytes[accentOffset + 3], 0xff);

  // Verify Hard Reset increments persistent UFS boot counter -> boot#2
  board.hardReset(true);
  let g2 = 0;
  while (!board.cpu.waitingInterrupt && !board.cpu.halted && g2 < 450_000) {
    board.stepCycles(4000);
    g2 += 4000;
  }
  assert.match(board.getUartLog(), /\[Post\]\s+Storage.*Ok.*boot#2/);
});

test('CPU executes extended ARM64 OS ISA (MUL, UDIV, shifts, CBZ/CBNZ, BR/BLR, LDP/STP, reg-offset LDR/STR)', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const program = new Uint32Array([
    ...asm.mov32(1, 0x0003_0000), // base addr
    asm.movz(2, 9, 0, 1),
    asm.movz(3, 7, 0, 1),
    asm.mul(4, 2, 3, 1), // 63
    asm.madd(5, 2, 3, 2, 1), // 72
    asm.udiv(6, 5, 2, 1), // 8
    asm.movz(7, 0, 0, 1),
    asm.udiv(8, 5, 7, 1), // div-by-zero => 0 per ARMv8 spec
    asm.movz(9, 2, 0, 1),
    asm.lslv(10, 3, 9, 1), // 7 << 2 = 28
    asm.lsrv(11, 10, 9, 1), // 28 >> 2 = 7
    // Negative ASRV 32-bit: -16 >> 2 = -4 (0xFFFFFFFC)
    ...asm.mov32(12, 0xffff_fff0),
    asm.asrv(13, 12, 9, 0),
    // STP pre-index, LDP signed-offset, LDP post-index
    asm.stp(4, 5, 1, 16, 3, 1), // [0x30010]=63, [0x30018]=72; X1=0x30010
    asm.ldp(14, 15, 1, 0, 2, 1), // X14=63, X15=72; X1 unchanged
    asm.ldp(16, 17, 1, 16, 1, 1), // X16=63, X17=72; X1=0x30020
    // STR/LDR register offset scaled by 4
    asm.movz(18, 3, 0, 1),
    asm.strReg(5, 1, 18, 2, 1), // [0x30020 + 12] = 72
    asm.ldrReg(19, 1, 18, 2, 1),
    // CBZ / CBNZ skip check
    asm.cbz(8, 2, 1),
    asm.movz(20, 0xbad, 0, 1),
    asm.cbnz(4, 2, 1),
    asm.movz(20, 0xbad, 0, 1),
    // BLR to subroutine at base+...
    ...asm.mov32(21, 0x0000_0400),
    asm.blr(21),
    asm.hlt(0),
  ]);

  const sub = new Uint32Array([
    asm.movz(22, 0x1337, 0, 1),
    asm.ret(),
  ]);

  board.bus.loadBinary(0x0000_0000, program);
  board.bus.loadBinary(0x0000_0400, sub);
  board.cpu.reset(0x0000_0000);

  let steps = 0;
  while (board.cpu.step() && steps < 100) steps += 1;

  assert.equal(board.cpu.x[4], 63n);
  assert.equal(board.cpu.x[5], 72n);
  assert.equal(board.cpu.x[6], 8n);
  assert.equal(board.cpu.x[8], 0n);
  assert.equal(board.cpu.x[10], 28n);
  assert.equal(board.cpu.x[11], 7n);
  assert.equal(board.cpu.x[13], 0xffff_fffcn);
  assert.equal(board.cpu.x[14], 63n);
  assert.equal(board.cpu.x[15], 72n);
  assert.equal(board.cpu.x[16], 63n);
  assert.equal(board.cpu.x[17], 72n);
  assert.equal(board.cpu.x[1], 0x0003_0020n);
  assert.equal(board.cpu.x[19], 72n);
  assert.equal(board.cpu.x[20], 0n);
  assert.equal(board.cpu.x[22], 0x1337n);
  assert.equal(disassemble(asm.eret()), 'ERET');
  assert.equal(disassemble(asm.mul(3, 1, 2)), 'MUL X3, X1, X2');
  assert.equal(disassemble(asm.udiv(4, 3, 2)), 'UDIV X4, X3, X2');
});

test('Preemptive Timer IRQ 1 traps to VBAR_EL1+0x280, saves context, and switches tasks via ERET', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const VBAR = 0x0000_2000;
  const STATE_ADDR = 0x0004_0000; // [0]=activeTask(0/1), [4]=countA, [8]=countB, [12]=savedElrA, [16]=savedElrB
  const TASK_A = 0x0000_0500;
  const TASK_B = 0x0000_0600;

  const init = new Uint32Array([
    ...asm.mov32(9, 0x0005_0000),
    asm.addImm(31, 9, 0, 1, 0), // SP_EL1
    ...asm.mov32(9, VBAR),
    asm.msr(SYSREG.VBAR_EL1, 9),
    // Seed saved ELR for Task B
    ...asm.mov32(20, STATE_ADDR),
    ...asm.mov32(9, TASK_B),
    asm.str(9, 20, 16, 2),
    // Enable GIC & IRQ 1
    ...asm.mov32(24, GIC_BASE),
    asm.movz(1, 1, 0, 0),
    asm.str(1, 24, GIC_REG.GICD_CTLR, 2),
    asm.str(1, 24, GIC_REG.GICC_CTLR, 2),
    asm.movz(1, 1 << IRQ_ID.TIMER, 0, 0),
    asm.str(1, 24, GIC_REG.GICD_ISENABLER0, 2),
    // Periodic timer every 40 cycles (> ~16-cycle context-switch ISR duration)
    ...asm.mov32(25, TIMER_BASE),
    asm.movz(1, 40, 0, 0),
    asm.str(1, 25, TIMER_REG.LOAD, 2),
    asm.movz(1, 0b111, 0, 0),
    asm.str(1, 25, TIMER_REG.CTRL, 2),
    // Unmask IRQ (DAIFClr #2) and jump into Task A
    asm.msrDaifClr(2),
    ...asm.mov32(9, TASK_A),
    asm.br(9),
  ]);

  // Task A increments STATE[4] forever
  const taskA = new Uint32Array([
    asm.ldr(1, 20, 4, 2),
    asm.addImm(1, 1, 1, 0, 0),
    asm.str(1, 20, 4, 2),
    asm.b(-3),
  ]);

  // Task B increments STATE[8] forever
  const taskB = new Uint32Array([
    asm.ldr(2, 20, 8, 2),
    asm.addImm(2, 2, 1, 0, 0),
    asm.str(2, 20, 8, 2),
    asm.b(-3),
  ]);

  // VBAR_EL1 + 0x280 preemptive round-robin IRQ handler
  const h: number[] = [
    asm.stp(0, 1, 31, -16, 3, 1),
    asm.ldr(0, 24, GIC_REG.GICC_IAR, 2),
    asm.movz(1, 1, 0, 0),
    asm.str(1, 25, TIMER_REG.INT_CLEAR, 2),
    asm.str(0, 24, GIC_REG.GICC_EOIR, 2),
    asm.ldr(0, 20, 0, 2),
    asm.cmpImm(0, 0, 0),
    asm.mrs(1, SYSREG.ELR_EL1),
    asm.bCond(COND.NE, 6), // skip to switch_to_a (6 insns ahead)
    // Save A ELR, load B ELR, set active=1
    asm.str(1, 20, 12, 2),
    asm.ldr(1, 20, 16, 2),
    asm.movz(0, 1, 0, 0),
    asm.str(0, 20, 0, 2),
    asm.b(5), // skip to finish (5 insns ahead)
    // switch_to_a: save B ELR, load A ELR, set active=0
    asm.str(1, 20, 16, 2),
    asm.ldr(1, 20, 12, 2),
    asm.movz(0, 0, 0, 0),
    asm.str(0, 20, 0, 2),
    // finish
    asm.msr(SYSREG.ELR_EL1, 1),
    asm.ldp(0, 1, 31, 16, 1, 1),
    asm.eret(),
  ];

  board.bus.loadBinary(0x0000_0000, init);
  board.bus.loadBinary(TASK_A, taskA);
  board.bus.loadBinary(TASK_B, taskB);
  board.bus.loadBinary(VBAR + 0x280, new Uint32Array(h));
  board.cpu.reset(0x0000_0000);

  for (let i = 0; i < 400; i += 1) {
    assert.equal(board.cpu.step(), true);
  }

  const countA = board.bus.read32(STATE_ADDR + 4);
  const countB = board.bus.read32(STATE_ADDR + 8);
  assert.ok(countA > 0, `Task A should have run (got ${countA})`);
  assert.ok(countB > 0, `Task B should have run (got ${countB})`);
});

test('EL0 executes SVC syscall and 4KB granule MMU traps unauthorized EL0 write to EL1-only page', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const VBAR = 0x0000_4000;
  const L1_TABLE = 0x0001_0000; // 4KB aligned
  const L2_TABLE = 0x0001_1000;
  const L3_TABLE = 0x0001_2000;
  const USER_CODE_PA = 0x0000_3000; // page 3 (EL0 RX/RW)
  const USER_DATA_PA = 0x0002_0000; // page 0x20 (EL0 RW)
  const KERN_DATA_PA = 0x0002_1000; // page 0x21 (EL1-only RW, AP=0b00)

  const writeDesc = (tablePa: number, idx: number, lo: number, hi = 0) => {
    board.bus.ramView.setUint32(tablePa + idx * 8, lo >>> 0, true);
    board.bus.ramView.setUint32(tablePa + idx * 8 + 4, hi >>> 0, true);
  };

  // L1[0] -> L2 table (0b11)
  writeDesc(L1_TABLE, 0, L2_TABLE | 0b11);
  // L2[0] -> L3 table covering 0x0000_0000 .. 0x001F_FFFF
  writeDesc(L2_TABLE, 0, L3_TABLE | 0b11);

  // Map 4KB pages: AP[2:1] in bits[7:6] => 0x40 = EL0/EL1 RW, 0x00 = EL1-only RW
  writeDesc(L3_TABLE, 0, 0x0000_0000 | 0b11); // boot code (EL1)
  writeDesc(L3_TABLE, 3, USER_CODE_PA | 0x40 | 0b11); // EL0 code
  writeDesc(L3_TABLE, 4, VBAR | 0b11); // EL1 vector table
  writeDesc(L3_TABLE, 0x20, USER_DATA_PA | 0x40 | 0b11); // EL0 data RW
  writeDesc(L3_TABLE, 0x21, KERN_DATA_PA | 0x00 | 0b11); // EL1-only data

  const boot = new Uint32Array([
    ...asm.mov32(9, 0x0005_0000),
    asm.addImm(31, 9, 0, 1, 0),
    ...asm.mov32(9, VBAR),
    asm.msr(SYSREG.VBAR_EL1, 9),
    ...asm.mov32(9, L1_TABLE),
    asm.msr(SYSREG.TTBR0_EL1, 9),
    asm.movz(9, 1, 0, 1),
    asm.msr(SYSREG.SCTLR_EL1, 9), // enable MMU
    // Drop to EL0t (SPSR.M = 0x0) at USER_CODE_PA
    asm.movz(9, 0, 0, 1),
    asm.msr(SYSREG.SPSR_EL1, 9),
    ...asm.mov32(9, USER_CODE_PA),
    asm.msr(SYSREG.ELR_EL1, 9),
    asm.eret(),
  ]);

  const userCode = new Uint32Array([
    // Allowed write to EL0 page
    ...asm.mov32(1, USER_DATA_PA),
    asm.movz(2, 0x1234, 0, 1),
    asm.str(2, 1, 0, 2),
    // Syscall to EL1
    asm.svc(42),
    // Forbidden write to EL1-only page -> must trap to VBAR + 0x400 with MMU_PERMISSION_FAULT
    ...asm.mov32(3, KERN_DATA_PA),
    asm.movz(4, 0xdead, 0, 1),
    asm.str(4, 3, 0, 2),
    asm.hlt(1),
  ]);

  // EL0 Sync handler @ VBAR + 0x400: record syscall count / fault ESR then halt on fault
  const el0Sync = new Uint32Array([
    asm.mrs(10, SYSREG.ESR_EL1),
    asm.movz(11, 26, 0, 1),
    asm.lsrv(12, 10, 11, 1), // EC
    asm.cmpImm(12, 0x15, 0), // SVC?
    asm.bCond(COND.NE, 3),
    asm.movz(13, 42, 0, 1), // mark syscall handled
    asm.eret(),
    asm.mrs(14, SYSREG.FAR_EL1),
    asm.hlt(0xee),
  ]);

  board.bus.loadBinary(0x0000_0000, boot);
  board.bus.loadBinary(USER_CODE_PA, userCode);
  board.bus.loadBinary(VBAR + 0x400, el0Sync);
  board.cpu.reset(0x0000_0000);

  let steps = 0;
  while (board.cpu.step() && steps < 80) steps += 1;

  assert.equal(board.bus.read32(USER_DATA_PA), 0x1234); // EL0 write succeeded
  assert.equal(board.bus.read32(KERN_DATA_PA), 0); // EL1-only page remained untouched!
  assert.equal(board.cpu.x[13], 42n); // SVC #42 handled
  assert.equal(board.cpu.x[14], BigInt(KERN_DATA_PA)); // Fault address captured
  assert.equal(board.cpu.lastFault?.code, BusFaultCode.MMU_PERMISSION_FAULT);
  assert.equal(board.cpu.halted, true);
});

test('RTC, Watchdog hard-reset, GPU2D blitter, Battery honest state, and Display double-buffer VSync IRQ 6 work', () => {
  let flushCount = 0;
  const board = new SnowBoardM1({
    onDisplayFlush: () => {
      flushCount += 1;
    },
  });
  board.powerOn();

  // RTC exposes current Unix epoch seconds (> 2024)
  assert.equal(board.bus.read32(RTC_BASE + RTC_REG.ID), RTC_ID_VALUE);
  assert.ok(board.bus.read32(RTC_BASE + RTC_REG.EPOCH_LO) > 1_700_000_000);
  assert.equal(board.probeBus('WRITE', RTC_BASE + RTC_REG.EPOCH_LO, 0).faulted, true);

  // Battery honestly reports unavailable SOC (0xFFFFFFFF) by default on external power
  assert.equal(board.bus.read32(BATTERY_BASE + BATTERY_REG.ID), BATTERY_ID_VALUE);
  assert.equal(board.bus.read32(BATTERY_BASE + BATTERY_REG.SOC_PCT), 0xffffffff);
  board.battery.setTelemetry({ present: true, externalPower: false, socPct: 87, voltageMv: 4120 });
  assert.equal(board.bus.read32(BATTERY_BASE + BATTERY_REG.SOC_PCT), 87);
  assert.equal(board.bus.read32(BATTERY_BASE + BATTERY_REG.VOLTAGE_MV), 4120);

  // GPU2D FILL_RECT + ALPHA_FILL_RECT + BLIT_COPY
  assert.equal(board.bus.read32(GPU2D_BASE + GPU2D_REG.ID), GPU2D_ID_VALUE);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.FB_ADDR, DISPLAY_FB_ADDR);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.FB_WIDTH, DISPLAY_DEFAULT_WIDTH);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.FB_HEIGHT, DISPLAY_DEFAULT_HEIGHT);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.DST_X, 0);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.DST_Y, 0);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.RECT_W, 4);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.RECT_H, 4);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.COLOR, 0xff0000ff); // R=255,G=0,B=0,A=255
  board.bus.write32(GPU2D_BASE + GPU2D_REG.CMD, GPU2D_CMD.FILL_RECT);
  assert.equal(board.bus.ramBytes[DISPLAY_FB_ADDR], 0xff);
  assert.equal(board.bus.ramBytes[DISPLAY_FB_ADDR + 2], 0x00);

  board.bus.write32(GPU2D_BASE + GPU2D_REG.COLOR, 0x80ff0000); // ~50% blue overlay
  board.bus.write32(GPU2D_BASE + GPU2D_REG.CMD, GPU2D_CMD.ALPHA_FILL_RECT);
  assert.ok(board.bus.ramBytes[DISPLAY_FB_ADDR] > 100 && board.bus.ramBytes[DISPLAY_FB_ADDR] < 140);
  assert.ok(board.bus.ramBytes[DISPLAY_FB_ADDR + 2] > 100 && board.bus.ramBytes[DISPLAY_FB_ADDR + 2] < 140);

  board.bus.write32(GPU2D_BASE + GPU2D_REG.SRC_ADDR, DISPLAY_FB_ADDR);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.SRC_STRIDE, DISPLAY_DEFAULT_WIDTH * 4);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.DST_X, 10);
  board.bus.write32(GPU2D_BASE + GPU2D_REG.CMD, GPU2D_CMD.BLIT_COPY);
  assert.equal(board.bus.ramBytes[DISPLAY_FB_ADDR + 10 * 4], board.bus.ramBytes[DISPLAY_FB_ADDR]);
  assert.equal(board.bus.read32(GPU2D_BASE + GPU2D_REG.OPS_CNT), 3);

  // Display double-buffer swap & VSync IRQ 6
  const BACK_FB = 0x0210_0000;
  board.bus.write32(GIC_BASE + GIC_REG.GICD_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICD_ISENABLER0, 1 << IRQ_ID.VSYNC);
  board.bus.write32(DISPLAY_BASE + DISP_REG.BACK_FB_ADDR, BACK_FB);
  board.bus.write32(DISPLAY_BASE + DISP_REG.CTRL, 0b11); // ENABLE | VSYNC_IRQ_ENABLE
  board.bus.write32(DISPLAY_BASE + DISP_REG.CMD, 2); // swap
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.FB_ADDR), BACK_FB);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.BACK_FB_ADDR), DISPLAY_FB_ADDR);
  assert.equal(flushCount, 1);

  board.display.tickVsync(10_000);
  assert.equal(board.bus.read32(DISPLAY_BASE + DISP_REG.VSYNC_INT_STATUS), 1);
  assert.equal(board.bus.read32(GIC_BASE + GIC_REG.GICC_IAR), IRQ_ID.VSYNC);
  board.bus.write32(DISPLAY_BASE + DISP_REG.VSYNC_INT_CLEAR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_EOIR, IRQ_ID.VSYNC);

  // Watchdog kick delays reset, expiration triggers real hard reset
  assert.equal(board.bus.read32(WDT_BASE + WDT_REG.ID), WDT_ID_VALUE);
  board.bus.write32(WDT_BASE + WDT_REG.TIMEOUT, 20);
  board.bus.write32(WDT_BASE + WDT_REG.CTRL, 1);
  board.wdt.tick(15);
  assert.equal(board.bus.read32(WDT_BASE + WDT_REG.EXPIRED_CNT), 0);
  board.bus.write32(WDT_BASE + WDT_REG.KICK, WDT_KICK_MAGIC);
  assert.equal(board.bus.read32(WDT_BASE + WDT_REG.COUNT), 20);
  board.bus.write32(RAM_TEST_ADDR, 0xdeadbeef);
  board.wdt.tick(20);
  assert.equal(board.bus.read32(WDT_BASE + WDT_REG.EXPIRED_CNT), 1);
  assert.equal(board.bus.read32(RAM_TEST_ADDR), 0); // RAM wiped by hardware reset!
});

test('CPU executes scalar FPU (SCVTF, FADD, FSUB, FMUL, FDIV, FSQRT, FCMP, FCVTZS) and NEON vector ops', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const VEC_ADDR = 0x0003_8000;
  // Seed two 4x32-bit integer vectors in RAM
  const aLanes = [1, 2, 3, 4];
  const bLanes = [10, 20, 30, 40];
  for (let i = 0; i < 4; i += 1) {
    board.bus.ramView.setUint32(VEC_ADDR + i * 4, aLanes[i], true);
    board.bus.ramView.setUint32(VEC_ADDR + 16 + i * 4, bLanes[i], true);
  }
  // Seed two 4x32-bit float vectors in RAM
  const faLanes = [1.5, 2.5, 3.5, 4.5];
  const fbLanes = [0.5, 1.5, 2.5, 3.5];
  for (let i = 0; i < 4; i += 1) {
    board.bus.ramView.setFloat32(VEC_ADDR + 48 + i * 4, faLanes[i], true);
    board.bus.ramView.setFloat32(VEC_ADDR + 64 + i * 4, fbLanes[i], true);
  }

  const program = new Uint32Array([
    asm.movz(1, 16, 0, 0),
    asm.movz(2, 5, 0, 0),
    asm.scvtf(0, 1, 0, 0), // S0 = 16.0
    asm.scvtf(1, 2, 0, 0), // S1 = 5.0
    asm.fsqrt(2, 0, 0), // S2 = 4.0
    asm.fadd(3, 2, 1, 0), // S3 = 9.0
    asm.fsub(4, 3, 2, 0), // S4 = 5.0
    asm.fmul(5, 4, 2, 0), // S5 = 20.0
    asm.fdiv(6, 5, 2, 0), // S6 = 5.0
    asm.fcvtzs(3, 6, 0, 0), // W3 = 5
    asm.fcmp(3, 4), // 9.0 > 5.0 -> GT
    asm.bCond(COND.LE, 2),
    asm.movz(4, 1, 0, 0),
    // Load/Store Q vectors + integer NEON ops
    ...asm.mov32(10, VEC_ADDR),
    asm.ldrFp(10, 10, 0, 'Q'),
    asm.ldrFp(11, 10, 16, 'Q'),
    asm.vadd(12, 10, 11, 2), // [11, 22, 33, 44]
    asm.vsub(13, 11, 10, 2), // [9, 18, 27, 36]
    asm.vmul(14, 10, 11, 2), // [10, 40, 90, 160]
    asm.strFp(12, 10, 32, 'Q'),
    // Float NEON FADD.4S
    asm.ldrFp(15, 10, 48, 'Q'),
    asm.ldrFp(16, 10, 64, 'Q'),
    asm.vfadd(17, 15, 16), // [2.0, 4.0, 6.0, 8.0]
    asm.strFp(17, 10, 80, 'Q'),
    asm.hlt(0),
  ]);

  board.bus.loadBinary(0x0000_0000, program);
  board.cpu.reset(0x0000_0000);

  let steps = 0;
  while (board.cpu.step() && steps < 100) steps += 1;

  assert.equal(board.cpu.x[3], 5n);
  assert.equal(board.cpu.x[4], 1n);
  assert.equal(board.bus.ramView.getUint32(VEC_ADDR + 32, true), 11);
  assert.equal(board.bus.ramView.getUint32(VEC_ADDR + 36, true), 22);
  assert.equal(board.bus.ramView.getUint32(VEC_ADDR + 40, true), 33);
  assert.equal(board.bus.ramView.getUint32(VEC_ADDR + 44, true), 44);
  assert.equal(board.cpu.vView.getUint32(13 * 16 + 12, true), 36);
  assert.equal(board.cpu.vView.getUint32(14 * 16 + 12, true), 160);
  assert.equal(board.bus.ramView.getFloat32(VEC_ADDR + 80, true), 2.0);
  assert.equal(board.bus.ramView.getFloat32(VEC_ADDR + 92, true), 8.0);
  assert.ok(board.cpu.fpOpsCount > 10);
});

test('Barriers, LDXR/STXR ExclusiveMonitor cross-core invalidation, LDADD, and CAS work', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const ATOM_ADDR = 0x0003_9000;
  board.bus.write32(ATOM_ADDR, 100);

  // Core 0 reserves ATOM_ADDR with LDXR; Core 1 writes same cacheline -> invalidates Core 0 reservation
  board.bus.loadBinary(
    0x0000_0000,
    new Uint32Array([
      ...asm.mov32(1, ATOM_ADDR),
      asm.dmb(0xf),
      asm.dsb(0xf),
      asm.isb(0xf),
      asm.ldxr(2, 1, 0),
      asm.nop(),
      asm.stxr(3, 2, 1, 0), // expected to FAIL (W3=1) after Core 1 invalidates monitor
      asm.ldxr(4, 1, 0),
      asm.addImm(4, 4, 5, 0, 0),
      asm.stxr(5, 4, 1, 0), // succeeds (W5=0)
      asm.movz(6, 10, 0, 0),
      asm.ldadd(6, 7, 1, 0), // returns old, adds 10
      asm.movReg(8, 7),
      asm.addImm(8, 8, 10, 0, 0), // expected = old + 10
      asm.movz(9, 777, 0, 0),
      asm.cas(8, 9, 1, 0), // replaces with 777
      asm.hlt(0),
    ]),
  );

  // Core 1 program executes a single store to ATOM_ADDR then powers off
  board.bus.loadBinary(
    0x0000_0400,
    new Uint32Array([
      ...asm.mov32(1, ATOM_ADDR),
      asm.movz(2, 200, 0, 0),
      asm.str(2, 1, 0, 2),
      asm.hlt(0),
    ]),
  );

  board.cores[0].reset(0x0000_0000, true);
  board.cores[1].reset(0x0000_0400, true);

  // Step Core 0 past LDXR
  for (let i = 0; i < 6; i += 1) board.cores[0].step(false);
  // Step Core 1 so it writes 200 to ATOM_ADDR and clears Core 0's exclusive monitor
  for (let i = 0; i < 10; i += 1) board.cores[1].step(false);
  // Finish Core 0
  let steps = 0;
  while (board.cores[0].step(false) && steps < 40) steps += 1;

  assert.equal(board.cores[0].x[3], 1n); // STXR failed due to cross-core contention
  assert.equal(board.cores[0].x[5], 0n); // retry STXR succeeded
  assert.equal(board.cores[0].x[7], 205n); // LDADD saw 200+5
  assert.equal(board.bus.read32(ATOM_ADDR), 777); // CAS wrote 777
  assert.equal(board.cores[0].barrierCount, 3);
  assert.ok(board.cores[0].atomicCount >= 4);
});

test('4-core SMP and ARM PSCI v1.1 wake all secondary cores, query AFFINITY_INFO, and power off', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const COUNTER_ADDR = 0x0003_a000;
  board.bus.write32(COUNTER_ADDR, 0);

  // Secondary trampoline: atomically increment [X0], SEV, CPU_OFF
  board.bus.loadBinary(
    0x0000_0500,
    new Uint32Array([
      asm.movz(1, 1, 0, 0),
      asm.ldadd(1, 2, 0, 0),
      asm.dmb(0xf),
      asm.sev(),
      ...asm.mov32(0, PSCI_FN.CPU_OFF),
      asm.smc(0),
      asm.wfi(),
    ]),
  );

  // Primary: check VERSION, PSCI_FEATURES(CPU_ON_64), AFFINITY_INFO(1) before/after, wake Cores 1..3
  board.bus.loadBinary(
    0x0000_0000,
    new Uint32Array([
      ...asm.mov32(0, PSCI_FN.VERSION),
      asm.smc(0),
      asm.movReg(10, 0), // X10 = PSCI version
      ...asm.mov32(0, PSCI_FN.PSCI_FEATURES),
      ...asm.mov32(1, PSCI_FN.CPU_ON_64),
      asm.smc(0),
      asm.movReg(11, 0), // X11 = 0 (supported)
      ...asm.mov32(0, PSCI_FN.AFFINITY_INFO_64),
      asm.movz(1, 1, 0, 1),
      asm.movz(2, 0, 0, 1),
      asm.smc(0),
      asm.movReg(12, 0), // X12 = 1 (OFF before boot)
      ...asm.mov32(20, COUNTER_ADDR),
      ...asm.mov32(21, 0x0000_0500),
      // Wake core 1, 2, 3
      ...asm.mov32(0, PSCI_FN.CPU_ON_64),
      asm.movz(1, 1, 0, 1),
      asm.movReg(2, 21),
      asm.movReg(3, 20),
      asm.smc(0),
      ...asm.mov32(0, PSCI_FN.CPU_ON_64),
      asm.movz(1, 2, 0, 1),
      asm.movReg(2, 21),
      asm.movReg(3, 20),
      asm.smc(0),
      ...asm.mov32(0, PSCI_FN.CPU_ON_64),
      asm.movz(1, 3, 0, 1),
      asm.movReg(2, 21),
      asm.movReg(3, 20),
      asm.smc(0),
      // Verify AFFINITY_INFO(1) == 0 (ON) before secondaries turn off
      ...asm.mov32(0, PSCI_FN.AFFINITY_INFO_64),
      asm.movz(1, 1, 0, 1),
      asm.movz(2, 0, 0, 1),
      asm.smc(0),
      asm.movReg(13, 0),
      asm.hlt(0),
    ]),
  );

  board.cpu.reset(0x0000_0000);
  let steps = 0;
  while (board.cpu.step(false) && steps < 100) steps += 1;

  assert.equal(board.cores[0].x[10], BigInt(PSCI_VERSION_1_1));
  assert.equal(board.cores[0].x[11], BigInt(PSCI_RET.SUCCESS));
  assert.equal(board.cores[0].x[12], 1n); // OFF
  assert.equal(board.cores[0].x[13], 0n); // ON
  assert.equal(board.cores[1].powered, true);
  assert.equal(board.cores[2].powered, true);
  assert.equal(board.cores[3].powered, true);

  // Run all 3 secondary cores so they increment COUNTER_ADDR and power themselves off
  for (let tick = 0; tick < 20; tick += 1) {
    for (let id = 1; id < SMP_CORE_COUNT; id += 1) {
      if (board.cores[id].powered && !board.cores[id].halted) {
        board.cores[id].step(false);
      }
    }
  }
  assert.equal(board.bus.read32(COUNTER_ADDR), 3);
  assert.equal(board.cores[1].powered, false);
  assert.equal(board.cores[2].powered, false);
  assert.equal(board.cores[3].powered, false);
  // Verify each core reports its own MPIDR_EL1 Aff0 (0..3) via real MRS instruction
  for (let id = 0; id < SMP_CORE_COUNT; id += 1) {
    const mpidrAddr = 0x0000_0700 + id * 16;
    board.bus.loadBinary(
      mpidrAddr,
      new Uint32Array([asm.mrs(5, SYSREG.MPIDR_EL1), asm.hlt(0)]),
    );
    board.cores[id].reset(mpidrAddr, true);
    board.cores[id].step(false);
    assert.equal(board.cores[id].x[5], BigInt(id));
  }
});

test('DTB exposes 4 CPUs and 5 disabled chips; bootLinuxImage follows ARM64 Boot Protocol', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const summary = board.getDtbSummary();
  assert.equal(summary.valid, true);
  assert.equal(summary.magic, FDT_MAGIC);
  assert.equal(summary.cpuNodes.length, SMP_CORE_COUNT);
  assert.equal(summary.disabledNodes.length, 5);
  assert.ok(summary.nodes.includes('psci'));
  assert.ok(summary.nodes.includes('chosen'));
  assert.ok(summary.nodes.includes('cpu@3'));

  // Minimal ARM64 payload that reads DTB magic from [X0] into X10 and halts
  const payload = new Uint32Array([
    asm.ldr(10, 0, 0, 2),
    asm.movReg(11, 1),
    asm.movReg(12, 2),
    asm.movReg(13, 3),
    asm.hlt(0),
  ]);
  // Build valid Linux ARM64 Image header starting at offset 0x40 (branch over header at offset 0x0)
  const image = wrapWithLinuxArm64Header(payload, 0x0000_0000n);
  const header = parseLinuxArm64ImageHeader(image);
  assert.equal(header.valid, true);
  assert.equal(header.magic, 0x644d5241);

  const result = board.bootLinuxImage(image, KERNEL_LOAD_ADDR);
  assert.equal(result.ok, true);
  assert.equal(result.entryPc, KERNEL_LOAD_ADDR);
  assert.equal(result.dtbAddr, DTB_LOAD_ADDR);
  assert.equal(board.cpu.pc, KERNEL_LOAD_ADDR);
  assert.equal(board.cpu.x[0], BigInt(DTB_LOAD_ADDR));
  assert.equal(board.cpu.x[1], 0n);
  assert.equal(board.cpu.x[2], 0n);
  assert.equal(board.cpu.x[3], 0n);
  assert.equal(board.cpu.el, 1);
  assert.equal((board.cpu.sctlrEl1 & 1) !== 0, false);

  // Also check invalid image rejection
  const bad = board.bootLinuxImage(new Uint8Array(128));
  assert.equal(bad.ok, false);

  // Execute the wrapped Image directly (code0 B +0x40 jumps into payload) and verify X0 -> 0xD00DFEED (LE 0xEDFE0DD0)
  let steps = 0;
  while (board.cpu.step(false) && steps < 10) steps += 1;
  assert.equal(board.cpu.x[10], 0xedfe_0dd0n);
  assert.equal(board.cpu.x[11], 0n);
  assert.equal(board.cpu.x[12], 0n);
  assert.equal(board.cpu.x[13], 0n);
});
