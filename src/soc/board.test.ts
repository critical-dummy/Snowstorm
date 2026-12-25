import test from 'node:test';
import assert from 'node:assert/strict';
import { SnowBoardM1 } from './board';
import { SnowstromOs } from '../os/services/systemServer';
import {
  AUDIO_BASE,
  AUDIO_CMD,
  AUDIO_CTRL,
  AUDIO_ERR,
  AUDIO_HOST_STATE,
  AUDIO_ID_VALUE,
  AUDIO_INT,
  AUDIO_REG,
  AUDIO_RING_ADDR,
  AUDIO_STATUS,
  BASEBAND_BASE,
  BASEBAND_CMD,
  BASEBAND_ID_VALUE,
  BASEBAND_INT,
  BASEBAND_REG,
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
  ESIM_CMD,
  ESIM_ERR,
  ESIM_ID_VALUE,
  ESIM_PROFILE_STATE,
  ESIM_REG,
  ESIM_STATUS,
  FDT_MAGIC,
  GICD_BASE,
  GICR_BASE,
  GICR_STRIDE,
  GICV3_REG,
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
  PPI_ID,
  PSCI_FN,
  PSCI_RET,
  PSCI_VERSION_1_1,
  RAM_TEST_ADDR,
  RTC_BASE,
  RTC_ID_VALUE,
  RTC_REG,
  SENSOR_BASE,
  SENSOR_CMD,
  SENSOR_ID_VALUE,
  SENSOR_INT,
  SENSOR_REG,
  SENSOR_SOURCE,
  SENSOR_STATUS,
  SMP_CORE_COUNT,
  SPI_BASE,
  SPI_INTID,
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
  VIRTIO_BLK_BASE,
  VIRTIO_BLK_S,
  VIRTIO_BLK_T,
  VIRTIO_CONSOLE_BASE,
  VIRTIO_DEV_ID,
  VIRTIO_MMIO_MAGIC,
  VIRTIO_MMIO_REG,
  VIRTIO_MMIO_VERSION,
  VIRTIO_STATUS,
  VIRTQ_DESC_F,
  WDT_BASE,
  WDT_ID_VALUE,
  WDT_KICK_MAGIC,
  WDT_REG,
  WIFI_BASE,
  WIFI_CMD,
  WIFI_ERR,
  WIFI_ID_VALUE,
  WIFI_INT,
  WIFI_REG,
  WIFI_SECURITY,
  WIFI_STATE,
  WIFI_STATUS,
  spiNumberFromIntid,
} from './memoryMap';
import { ARCH_SYSREG, COND, SYSREG, asm, disassemble } from './isa';
import { parseFdtInterrupts, parseLinuxArm64ImageHeader, wrapWithLinuxArm64Header } from './fdt';
import {
  EsimNvramProfile,
  EsimSecureElement,
  isValidIccidLuhn,
  validateEsimNvramProfile,
} from './esim';
import {
  BoardHydrationController,
  StoragePersistenceAdapter,
  shouldHydrateForCommand,
} from './hydration';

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

test('UFS Block Storage performs 512B DMA sector write/read and persists across hard reset', async () => {
  const persisted = new Map<number, Uint8Array>();
  const board = new SnowBoardM1({
    persistentStorage: true,
    onStorageSectorWrite: (lba, data) => {
      persisted.set(lba, data);
    },
  });
  board.powerOn();

  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.SECTOR_SIZE), STORAGE_SECTOR_SIZE);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.SECTOR_COUNT), STORAGE_SECTOR_COUNT);

  board.bus.write32(UFS_DMA_TX_ADDR, 0xcafebabe);
  board.bus.write32(UFS_DMA_TX_ADDR + 4, 0x00000042);

  board.bus.write32(STORAGE_BASE + STORAGE_REG.LBA, 7);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.DMA_ADDR, UFS_DMA_TX_ADDR);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.CMD, STORAGE_CMD.WRITE);
  await board.storage.flushPersistence();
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

test('All 20 bus blocks including Wi-Fi, Audio, and Sensor Hub are online while unmapped addresses still fault', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const onlineTargets = [
    { id: 'wifi', addr: WIFI_BASE, expectedId: WIFI_ID_VALUE },
    { id: 'audio', addr: AUDIO_BASE, expectedId: AUDIO_ID_VALUE },
    { id: 'sensor', addr: SENSOR_BASE, expectedId: SENSOR_ID_VALUE },
  ] as const;

  for (const t of onlineTargets) {
    const res = board.probeBus('READ', t.addr);
    assert.equal(res.faulted, false, `${t.id} must be online`);
    assert.equal(res.value, t.expectedId, `${t.id} must return hardware ID`);
  }

  const hole = board.probeBus('READ', 0xdead_bef0);
  assert.equal(hole.faulted, true);
  assert.equal(hole.value, BUS_FAULT_RETURN_32);

  const devices = board.bus.getDeviceSnapshots();
  assert.equal(devices.every((d) => d.implemented && d.state === 'ONLINE'), true);
  const trace = board.bus.getTrace();
  assert.equal(
    trace.some((e) => e.address === 0xdead_bef0 && e.faultCode === BusFaultCode.UNMAPPED_ADDRESS),
    true,
  );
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

test('BootROM POST verifies all hardware blocks including Wi-Fi, Audio sine DMA, and Sensor Hub with 0 faults', () => {
  let flushedFrames = 0;
  let audioChunks = 0;
  const board = new SnowBoardM1({
    initialAudioHostState: AUDIO_HOST_STATE.SUSPENDED,
    onDisplayFlush: () => {
      flushedFrames += 1;
    },
    onAudioPcm: (chunk) => {
      if (chunk.samples.some((s) => Math.abs(s) > 0.01)) {
        audioChunks += 1;
      }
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
  assert.match(log, /\[Post\]\s+GICv3.*Ok.*GICD\/GICR Rev3/);
  assert.match(log, /\[Post\]\s+VirtIO-MMIO v2.*Ok.*virtio-blk & virtio-console/);
  assert.match(log, /\[Post\]\s+GIC.*Ok/);
  assert.match(log, /\[Post\]\s+Timer.*Ok/);
  assert.match(log, /\[Post\]\s+Display.*Ok/);
  assert.match(log, /\[Post\]\s+Touch.*Ok/);
  assert.match(log, /\[Post\]\s+RTC.*Ok/);
  assert.match(log, /\[Post\]\s+WDT.*Ok/);
  assert.match(log, /\[Post\]\s+GPU2D.*Ok/);
  assert.match(log, /\[Post\]\s+Battery.*Ok/);
  assert.match(log, /\[Post\]\s+Storage.*Ok.*boot#1/);
  assert.match(log, /\[Post\]\s+eSIM \(0x10007000\): Ok, ESIM NO_PROFILE \(factory empty, virtual\)/);
  assert.match(log, /\[Post\]\s+Baseband \(0x10006000\): Ok, BCM1 virtual AT\+CPIN\? -> \+CME ERROR: SIM not inserted/);
  assert.match(log, /\[Post\]\s+Wi-Fi \(0x10008000\): Ok, WLAN scan\/IRQ38 verified/);
  assert.match(log, /\[Post\]\s+Audio \(0x10009000\): Ok, AUD1 48kHz 16-bit sine DMA host=AUDIO_SUSPENDED/);
  assert.match(log, /\[Post\]\s+Sensor Hub \(0x1000A000\): Ok, SNS1 Z=\+9\.81m\/s2 ALS\/Prox ready/);
  assert.match(log, /\[Boot\] POST complete \(0 faults\)/);

  const snap = board.getSnapshot();
  assert.equal(snap.totalFaults, 0);
  assert.ok(audioChunks > 0, 'BootROM sine-wave chime must emit non-silent PCM frames via DMA');
  assert.ok(snap.audio.framesPlayed > 0, 'BootROM must advance Audio DMA FRAMES_PLAYED');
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

test('DTB exposes 4 CPUs and 0 disabled chips; bootLinuxImage follows ARM64 Boot Protocol', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const summary = board.getDtbSummary();
  assert.equal(summary.valid, true);
  assert.equal(summary.magic, FDT_MAGIC);
  assert.equal(summary.cpuNodes.length, SMP_CORE_COUNT);
  assert.equal(summary.disabledNodes.length, 0);
  assert.ok(summary.nodes.includes('baseband@10006000'));
  assert.ok(summary.nodes.includes('esim@10007000'));
  assert.ok(summary.nodes.includes('wifi@10008000'));
  assert.ok(summary.nodes.includes('audio@10009000'));
  assert.ok(summary.nodes.includes('sensor@1000a000'));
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

test('GICv3 GICD/GICR, ICC_* sysregs, cross-core SGI IPI, and ARM Generic Timer PPI 30/27 work', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  // Verify GICv3 arch rev 3 IDs & GICR_TYPER Last bit on core 3
  assert.equal(board.bus.read32(GICD_BASE + GICV3_REG.GICD_PIDR2), 0x30);
  assert.equal(board.bus.read32(GICR_BASE + GICV3_REG.GICR_PIDR2), 0x30);
  assert.equal((board.bus.read32(GICR_BASE + GICV3_REG.GICR_TYPER) & (1 << 4)) !== 0, false);
  assert.equal(
    (board.bus.read32(GICR_BASE + 3 * GICR_STRIDE + GICV3_REG.GICR_TYPER) & (1 << 4)) !== 0,
    true,
  );
  assert.equal(board.bus.read32(GICR_BASE + 2 * GICR_STRIDE + GICV3_REG.GICR_TYPER + 4), 2);

  // Wake Core 0 redistributor via GICR_WAKER handshake
  assert.equal((board.bus.read32(GICR_BASE + GICV3_REG.GICR_WAKER) & 0x6), 0x6);
  board.bus.write32(GICR_BASE + GICV3_REG.GICR_WAKER, 0);
  assert.equal(board.bus.read32(GICR_BASE + GICV3_REG.GICR_WAKER), 0);

  // Enable Distributor Grp1NS + Core 0 PPI 30 (CNTP), PPI 27 (CNTV), and SGI 5
  board.bus.write32(GICD_BASE + GICV3_REG.GICD_CTLR, 0x2);
  board.bus.write32(
    GICR_BASE + GICV3_REG.GICR_ISENABLER0,
    (1 << PPI_ID.CNTP) | (1 << PPI_ID.CNTV) | (1 << 5),
  );
  // Enable Core 1 SGI 5 as well
  board.bus.write32(GICR_BASE + GICR_STRIDE + GICV3_REG.GICR_ISENABLER0, 1 << 5);

  // Core 0 program: enable ICC_IGRPEN1_EL1, read CNTFRQ_EL0, arm CNTP_TVAL=4 & CNTV_TVAL=8, send SGI 5 to Core 1
  const prog = new Uint32Array([
    asm.mrs(1, ARCH_SYSREG.ICC_SRE_EL1),
    asm.movz(2, 0xff, 0, 1),
    asm.msr(ARCH_SYSREG.ICC_PMR_EL1, 2),
    asm.movz(2, 1, 0, 1),
    asm.msr(ARCH_SYSREG.ICC_IGRPEN1_EL1, 2),
    asm.mrs(3, ARCH_SYSREG.CNTFRQ_EL0),
    // Send SGI INTID=5 to Core 1 (TargetList=0b0010, INTID<<24)
    asm.movz(4, 0x0002, 0, 1),
    asm.movk(4, 0x0500, 1, 1),
    asm.msr(ARCH_SYSREG.ICC_SGI1R_EL1, 4),
    // Arm physical timer (CNTP_TVAL = 4, CNTP_CTL = 1)
    asm.movz(5, 4, 0, 1),
    asm.msr(ARCH_SYSREG.CNTP_TVAL_EL0, 5),
    asm.movz(5, 1, 0, 1),
    asm.msr(ARCH_SYSREG.CNTP_CTL_EL0, 5),
    // Burn a few cycles so CNTP expires
    asm.nop(),
    asm.nop(),
    asm.nop(),
    asm.nop(),
    asm.nop(),
    asm.mrs(6, ARCH_SYSREG.ICC_IAR1_EL1), // should return PPI 30
    asm.msr(ARCH_SYSREG.ICC_EOIR1_EL1, 6),
    // Arm virtual timer (CNTV_TVAL = 3, CNTV_CTL = 1)
    asm.movz(5, 3, 0, 1),
    asm.msr(ARCH_SYSREG.CNTV_TVAL_EL0, 5),
    asm.movz(5, 1, 0, 1),
    asm.msr(ARCH_SYSREG.CNTV_CTL_EL0, 5),
    asm.nop(),
    asm.nop(),
    asm.nop(),
    asm.nop(),
    asm.mrs(7, ARCH_SYSREG.ICC_IAR1_EL1), // should return PPI 27
    asm.msr(ARCH_SYSREG.ICC_EOIR1_EL1, 7),
    asm.hlt(0),
  ]);

  board.bus.loadBinary(0x0000_0000, prog);
  board.cpu.reset(0x0000_0000, true);
  // Enable Core 1 ICC_IGRPEN1_EL1 directly so we can inspect SGI 5 delivery
  board.gicv3.writeIccReg('ICC_IGRPEN1_EL1', 1, 1n);

  let steps = 0;
  while (board.cpu.step(false) && steps < 60) steps += 1;

  assert.equal(board.cpu.x[1], 7n); // ICC_SRE_EL1
  assert.equal(board.cpu.x[3], 62_500_000n); // CNTFRQ_EL0
  assert.equal(board.cpu.x[6], BigInt(PPI_ID.CNTP)); // PPI 30
  assert.equal(board.cpu.x[7], BigInt(PPI_ID.CNTV)); // PPI 27
  assert.equal(board.gicv3.acknowledgeIrq(1), 5); // Cross-core SGI 5 arrived on Core 1
  assert.equal(board.gicv3.getSnapshot().ipiCount, 1);

  // Verify DTB advertises arm,gic-v3, both virtio_mmio nodes, and 0 disabled chips
  const summary = board.getDtbSummary();
  assert.ok(summary.nodes.includes('intc@8000000'));
  assert.ok(summary.nodes.includes('virtio_mmio@a000000'));
  assert.ok(summary.nodes.includes('virtio_mmio@a000200'));
  assert.equal(summary.disabledNodes.length, 0);
});

test('EL2 hypervisor state configures HCR_EL2/VBAR_EL2/CNTHCTL_EL2 and drops cleanly to EL1h via ERET', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const EL1_ENTRY = KERNEL_LOAD_ADDR + 0x100;
  const payload = new Uint32Array([
    asm.mrs(10, ARCH_SYSREG.CurrentEL), // 0x8 (EL2)
    asm.movz(1, 1, 0, 1),
    asm.movk(1, 0x8000, 1, 1), // HCR_EL2.RW = 1 (bit 31 -> AArch64 EL1)
    asm.msr(ARCH_SYSREG.HCR_EL2, 1),
    asm.mrs(11, ARCH_SYSREG.HCR_EL2),
    asm.movz(1, 0x3, 0, 1),
    asm.msr(ARCH_SYSREG.CNTHCTL_EL2, 1),
    asm.movz(1, 0x0, 0, 1),
    asm.msr(ARCH_SYSREG.CNTVOFF_EL2, 1),
    asm.movz(1, 0x5, 0, 1), // SPSR_EL2 = EL1h
    asm.msr(ARCH_SYSREG.SPSR_EL2, 1),
    ...asm.mov32(1, EL1_ENTRY),
    asm.msr(ARCH_SYSREG.ELR_EL2, 1),
    asm.eret(),
  ]);
  const el1Code = new Uint32Array([
    asm.mrs(12, ARCH_SYSREG.CurrentEL), // 0x4 (EL1)
    asm.ldr(13, 0, 0, 2), // X0 still holds DTB address!
    asm.hlt(0),
  ]);

  const img = wrapWithLinuxArm64Header(payload, 0n);
  const res = board.bootLinuxImage(img, KERNEL_LOAD_ADDR, { startEl: 2 });
  assert.equal(res.ok, true);
  assert.equal(res.startEl, 2);
  assert.equal(board.cpu.el, 2);
  board.bus.loadBinary(EL1_ENTRY, el1Code);

  let steps = 0;
  while (board.cpu.step(false) && steps < 40) steps += 1;

  assert.equal(board.cpu.x[10], 0x8n); // Started at EL2
  assert.equal(board.cpu.x[11], 0x8000_0001n); // HCR_EL2 latched
  assert.equal(board.cpu.x[12], 0x4n); // Dropped to EL1
  assert.equal(board.cpu.el, 1);
  assert.equal(board.cpu.x[13], 0xedfe_0dd0n); // DTB magic intact across ERET
});

test('VirtIO-MMIO v2 virtio-blk shares UfsStorageDevice via split virtqueue DMA and virtio-console handles TX/RX', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  // Enable GICv3 distributor for SPI 16 (48) & SPI 17 (49)
  board.bus.write32(GICD_BASE + GICV3_REG.GICD_CTLR, 0x2);
  board.bus.write32(GICD_BASE + GICV3_REG.GICD_ISENABLER0 + 4, (1 << (SPI_INTID.VIRTIO_BLK - 32)) | (1 << (SPI_INTID.VIRTIO_CONSOLE - 32)));
  board.bus.write32(GICR_BASE + GICV3_REG.GICR_WAKER, 0);
  board.gicv3.writeIccReg('ICC_IGRPEN1_EL1', 0, 1n);

  // Verify VirtIO-MMIO v2 identification registers
  assert.equal(board.bus.read32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.MAGIC_VALUE), VIRTIO_MMIO_MAGIC);
  assert.equal(board.bus.read32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.VERSION), VIRTIO_MMIO_VERSION);
  assert.equal(board.bus.read32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.DEVICE_ID), VIRTIO_DEV_ID.BLK);
  assert.equal(board.bus.read32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.CONFIG), STORAGE_SECTOR_COUNT);
  assert.equal(board.bus.read32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.DEVICE_ID), VIRTIO_DEV_ID.CONSOLE);

  // Set up virtio-blk Queue 0 (Desc @ 0x050000, Avail @ 0x051000, Used @ 0x052000)
  const DESC = 0x05_0000;
  const AVAIL = 0x05_1000;
  const USED = 0x05_2000;
  const HDR = 0x05_3000;
  const DATA = 0x05_4000;
  const STATUS = 0x05_5000;

  const writeDesc = (base: number, idx: number, addr: number, len: number, flags: number, next: number) => {
    const off = base + idx * 16;
    board.bus.ramView.setBigUint64(off, BigInt(addr), true);
    board.bus.ramView.setUint32(off + 8, len, true);
    board.bus.ramView.setUint16(off + 12, flags, true);
    board.bus.ramView.setUint16(off + 14, next, true);
  };

  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.STATUS, VIRTIO_STATUS.ACKNOWLEDGE | VIRTIO_STATUS.DRIVER | VIRTIO_STATUS.FEATURES_OK | VIRTIO_STATUS.DRIVER_OK);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_SEL, 0);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_NUM, 8);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_DESC_LOW, DESC);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_DRIVER_LOW, AVAIL);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_DEVICE_LOW, USED);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_READY, 1);

  // Submit VIRTIO_BLK_T_OUT to sector 12
  board.bus.ramView.setUint32(HDR, VIRTIO_BLK_T.OUT, true);
  board.bus.ramView.setBigUint64(HDR + 8, 12n, true);
  board.bus.ramView.setUint32(DATA, 0x5649_5254, true); // "VIRT"
  board.bus.ramBytes[STATUS] = 0xff;
  writeDesc(DESC, 0, HDR, 16, VIRTQ_DESC_F.NEXT, 1);
  writeDesc(DESC, 1, DATA, 512, VIRTQ_DESC_F.NEXT, 2);
  writeDesc(DESC, 2, STATUS, 1, VIRTQ_DESC_F.WRITE, 0);
  board.bus.ramView.setUint16(AVAIL + 4, 0, true);
  board.bus.ramView.setUint16(AVAIL + 2, 1, true);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_NOTIFY, 0);

  assert.equal(board.bus.ramBytes[STATUS], VIRTIO_BLK_S.OK);
  assert.equal(board.bus.ramView.getUint16(USED + 2, true), 1);
  assert.equal(board.bus.read32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.INTERRUPT_STATUS), 1);
  assert.equal(board.gicv3.acknowledgeIrq(0), SPI_INTID.VIRTIO_BLK);
  board.gicv3.endOfInterrupt(0, SPI_INTID.VIRTIO_BLK);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.INTERRUPT_ACK, 1);

  // Verify the written sector is genuinely stored inside UfsStorageDevice
  const readBackDirect = board.storage.readSectorDirect(12);
  assert.equal(new DataView(readBackDirect.buffer).getUint32(0, true), 0x5649_5254);

  // Submit VIRTIO_BLK_T_IN from sector 12 into wiped buffer
  board.bus.ramView.setUint32(DATA, 0, true);
  board.bus.ramView.setUint32(HDR, VIRTIO_BLK_T.IN, true);
  board.bus.ramView.setBigUint64(HDR + 8, 12n, true);
  writeDesc(DESC, 1, DATA, 512, VIRTQ_DESC_F.WRITE | VIRTQ_DESC_F.NEXT, 2);
  board.bus.ramView.setUint16(AVAIL + 6, 0, true);
  board.bus.ramView.setUint16(AVAIL + 2, 2, true);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.QUEUE_NOTIFY, 0);
  assert.equal(board.bus.ramView.getUint32(DATA, true), 0x5649_5254);
  assert.equal(board.bus.ramView.getUint16(USED + 2, true), 2);
  board.bus.write32(VIRTIO_BLK_BASE + VIRTIO_MMIO_REG.INTERRUPT_ACK, 1);

  // virtio-console TX queue 1 -> UART0 log & RX queue 0 <- host input
  const C_DESC = 0x06_0000;
  const C_AVAIL = 0x06_1000;
  const C_USED = 0x06_2000;
  const C_BUF = 0x06_3000;
  const msg = 'Hi!';
  for (let i = 0; i < msg.length; i += 1) board.bus.ramBytes[C_BUF + i] = msg.charCodeAt(i);
  board.clearUartLog();

  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_SEL, 1);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_NUM, 8);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DESC_LOW, C_DESC);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DRIVER_LOW, C_AVAIL);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DEVICE_LOW, C_USED);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_READY, 1);
  writeDesc(C_DESC, 0, C_BUF, msg.length, 0, 0);
  board.bus.ramView.setUint16(C_AVAIL + 4, 0, true);
  board.bus.ramView.setUint16(C_AVAIL + 2, 1, true);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_NOTIFY, 1);
  assert.equal(board.getUartLog(), 'Hi!');

  // RX queue 0
  const RX_DESC = 0x06_4000;
  const RX_AVAIL = 0x06_5000;
  const RX_USED = 0x06_6000;
  const RX_BUF = 0x06_7000;
  board.sendUartRx('OK');
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_SEL, 0);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_NUM, 8);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DESC_LOW, RX_DESC);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DRIVER_LOW, RX_AVAIL);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_DEVICE_LOW, RX_USED);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_READY, 1);
  writeDesc(RX_DESC, 0, RX_BUF, 16, VIRTQ_DESC_F.WRITE, 0);
  board.bus.ramView.setUint16(RX_AVAIL + 4, 0, true);
  board.bus.ramView.setUint16(RX_AVAIL + 2, 1, true);
  board.bus.write32(VIRTIO_CONSOLE_BASE + VIRTIO_MMIO_REG.QUEUE_NOTIFY, 0);
  assert.equal(String.fromCharCode(board.bus.ramBytes[RX_BUF], board.bus.ramBytes[RX_BUF + 1]), 'OK');
});

test('Extended ARMv8-A instructions (ADR/ADRP, CSEL*, CLZ/RBIT/REV*, SBFM/UBFM/EXTR, DC ZVA, LDRH/STRH/LDRSB/LDRSH/LDRSW) and ID sysregs work', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  const ZVA_ADDR = 0x0007_0000;
  board.bus.ramBytes.fill(0xaa, ZVA_ADDR, ZVA_ADDR + 64);

  const MEM_ADDR = 0x0007_0100;
  const program = new Uint32Array([
    asm.adr(1, 0x10), // PC(0) + 0x10 = 0x10
    asm.adrp(2, 2), // page(0) + 2*4096 = 0x2000
    asm.movz(3, 5, 0, 0),
    asm.movz(4, 9, 0, 0),
    asm.cmpImm(3, 5, 0), // Z=1
    asm.csel(5, 3, 4, COND.EQ, 0), // 5
    asm.csinc(6, 3, 4, COND.NE, 0), // 9 + 1 = 10
    asm.csneg(7, 3, 4, COND.NE, 0), // -9 = 0xFFFFFFF7
    asm.movz(8, 0x00ff, 0, 0),
    asm.clz(9, 8, 0), // 24
    ...asm.mov32(10, 0x1234_5678),
    asm.rev(11, 10, 0), // 0x78563412
    asm.rev16(12, 10, 0), // 0x34127856
    // SBFM sign-extend byte 0x80 -> -128 (64-bit)
    asm.movz(13, 0x80, 0, 1),
    asm.sbfm(14, 13, 0, 7, 1),
    // UBFM extract bits [7:4] from 0xAB -> 0xA
    asm.movz(15, 0xab, 0, 1),
    asm.ubfm(16, 15, 4, 7, 1),
    // EXTR rotate right 32-bit 0x12345678 by 8 -> 0x78123456
    asm.extr(17, 10, 10, 8, 0),
    // DC ZVA zeroes 64 bytes @ ZVA_ADDR + IC/TLBI no-op
    ...asm.mov32(18, ZVA_ADDR),
    asm.dcZva(18),
    asm.icIallu(),
    asm.tlbiVmalle1(),
    // Halfword / signed loads & stores
    ...asm.mov32(19, MEM_ADDR),
    asm.movz(20, 0xfff0, 0, 0),
    asm.strh(20, 19, 0),
    asm.ldrh(21, 19, 0), // 0x0000FFF0
    asm.ldrsh(22, 19, 0, 1), // -16 (64-bit)
    asm.movz(20, 0xfe, 0, 0),
    asm.strb(20, 19, 4),
    asm.ldrsb(23, 19, 4, 1), // -2 (64-bit)
    // ID & Cache sysregs
    asm.mrs(24, ARCH_SYSREG.MIDR_EL1),
    asm.mrs(25, ARCH_SYSREG.ID_AA64PFR0_EL1),
    asm.mrs(26, ARCH_SYSREG.DCZID_EL0),
    asm.mrs(27, ARCH_SYSREG.CTR_EL0),
    asm.hlt(0),
  ]);

  board.bus.loadBinary(0x0000_0000, program);
  board.cpu.reset(0x0000_0000);
  let steps = 0;
  while (board.cpu.step(false) && steps < 80) steps += 1;

  assert.equal(board.cpu.x[1], 0x10n);
  assert.equal(board.cpu.x[2], 0x2000n);
  assert.equal(board.cpu.x[5], 5n);
  assert.equal(board.cpu.x[6], 10n);
  assert.equal(board.cpu.x[7], 0xffff_fff7n);
  assert.equal(board.cpu.x[9], 24n);
  assert.equal(board.cpu.x[11], 0x7856_3412n);
  assert.equal(board.cpu.x[12], 0x3412_7856n);
  assert.equal(board.cpu.x[14], 0xffff_ffff_ffff_ff80n);
  assert.equal(board.cpu.x[16], 0xan);
  assert.equal(board.cpu.x[17], 0x7812_3456n);
  assert.equal(board.bus.ramBytes.subarray(ZVA_ADDR, ZVA_ADDR + 64).every((b) => b === 0), true);
  assert.equal(board.cpu.x[21], 0xfff0n);
  assert.equal(board.cpu.x[22], 0xffff_ffff_ffff_fff0n);
  assert.equal(board.cpu.x[23], 0xffff_ffff_ffff_fffen);
  assert.equal(board.cpu.x[24], 0x410f_d0b0n);
  assert.equal(board.cpu.x[25], 0x0100_0111n);
  assert.equal(board.cpu.x[26], 0x4n);
  assert.equal(board.cpu.x[27], 0x8444_8004n);
  assert.equal(disassemble(asm.adrp(2, 2), 0), 'ADRP X2, 0x00002000');
  assert.equal(disassemble(asm.dcZva(18)), 'DC ZVA, X18');
  assert.equal(disassemble(asm.icIallu()), 'IC IALLU');
  assert.equal(disassemble(asm.tlbiVmalle1()), 'TLBI');
});

test('eSIM Secure Element ships NO_PROFILE, validates LPA activation code, and persists across hard reset', async () => {
  const capture: { savedProfile: ReturnType<SnowBoardM1['esim']['getProfile']> } = {
    savedProfile: null,
  };
  let clearedCount = 0;

  const board = new SnowBoardM1({
    persistentEsim: true,
    onEsimSave: (p) => {
      capture.savedProfile = p;
    },
    onEsimClear: () => {
      clearedCount += 1;
      capture.savedProfile = null;
    },
  });
  board.powerOn();

  // Factory empty verification over MMIO
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.ID), ESIM_ID_VALUE);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.PROFILE_STATE), ESIM_PROFILE_STATE.NO_PROFILE);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.ICCID_LEN), 0);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.IMSI_LEN), 0);

  // Reject invalid activation code over MMIO
  const bad = 'INVALID';
  for (let i = 0; i < bad.length; i += 1) {
    board.bus.write8(ESIM_BASE + ESIM_REG.ACT_CODE_DATA, bad.charCodeAt(i));
  }
  board.bus.write32(ESIM_BASE + ESIM_REG.CMD, ESIM_CMD.PROVISION);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.LAST_ERR), ESIM_ERR.INVALID_CODE);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.PROFILE_STATE), ESIM_PROFILE_STATE.NO_PROFILE);

  // Provision valid Be:Comm LPA/SM-DP+ activation code over MMIO
  const code = 'LPA:1$smdp.becomm.kr$ACT-2026-ALPHA';
  for (let i = 0; i < code.length; i += 1) {
    board.bus.write8(ESIM_BASE + ESIM_REG.ACT_CODE_DATA, code.charCodeAt(i));
  }
  board.bus.write32(ESIM_BASE + ESIM_REG.CMD, ESIM_CMD.PROVISION);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.LAST_ERR), ESIM_ERR.OK);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.PROFILE_STATE), ESIM_PROFILE_STATE.READY);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.MCC_MNC), 45005);
  await board.esim.flushPersistence();
  assert.ok(capture.savedProfile !== null);

  const readMmioCStr = (addr: number, maxLen: number): string => {
    let out = '';
    for (let i = 0; i < maxLen; i += 1) {
      const ch = board.bus.read8(addr + i);
      if (ch === 0) break;
      out += String.fromCharCode(ch);
    }
    return out;
  };
  const iccid = readMmioCStr(ESIM_BASE + ESIM_REG.ICCID_BUF, 32);
  const imsi = readMmioCStr(ESIM_BASE + ESIM_REG.IMSI_BUF, 32);
  const carrier = readMmioCStr(ESIM_BASE + ESIM_REG.CARRIER_BUF, 32);
  assert.match(iccid, /^898205\d{14}$/);
  assert.match(imsi, /^45005\d{10}$/);
  assert.equal(carrier, 'Be:Comm');

  // Survives hardReset (non-volatile eUICC NVRAM)
  board.hardReset(true);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.PROFILE_STATE), ESIM_PROFILE_STATE.READY);
  assert.equal(readMmioCStr(ESIM_BASE + ESIM_REG.ICCID_BUF, 32), iccid);
  assert.equal(readMmioCStr(ESIM_BASE + ESIM_REG.IMSI_BUF, 32), imsi);

  // Explicit DELETE_PROFILE wipes NVRAM back to NO_PROFILE
  board.bus.write32(ESIM_BASE + ESIM_REG.CMD, ESIM_CMD.DELETE_PROFILE);
  await board.esim.flushPersistence();
  assert.equal(clearedCount, 1);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.PROFILE_STATE), ESIM_PROFILE_STATE.NO_PROFILE);
  assert.equal(board.bus.read32(ESIM_BASE + ESIM_REG.ICCID_LEN), 0);
});

test('Baseband 3GPP AT modem strictly gates registration on eSIM and raises GICv3 SPI 37 IRQs', () => {
  const board = new SnowBoardM1();
  board.powerOn();
  board.gicv3.writeGicd32(GICV3_REG.GICD_CTLR, 2);
  // Enable SPI 37 (bit 5 in GICD_ISENABLER1 @ +0x104)
  board.gicv3.writeGicd32(GICV3_REG.GICD_ISENABLER0 + 4, 1 << (SPI_INTID.BASEBAND - 32));
  board.gicv3.writeIccReg('ICC_IGRPEN1_EL1', 0, 1n);

  assert.equal(board.bus.read32(BASEBAND_BASE + BASEBAND_REG.ID), BASEBAND_ID_VALUE);

  const sendAt = (cmd: string): string => {
    board.bus.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.CLEAR_RX);
    for (let i = 0; i < cmd.length; i += 1) {
      board.bus.write8(BASEBAND_BASE + BASEBAND_REG.TX_BUF + i, cmd.charCodeAt(i));
    }
    board.bus.write32(BASEBAND_BASE + BASEBAND_REG.TX_LEN, cmd.length);
    board.bus.write32(BASEBAND_BASE + BASEBAND_REG.CMD, BASEBAND_CMD.SEND_AT);
    let resp = '';
    while (board.bus.read32(BASEBAND_BASE + BASEBAND_REG.RX_LEN) > 0) {
      resp += String.fromCharCode(board.bus.read8(BASEBAND_BASE + BASEBAND_REG.RX_DATA));
    }
    return resp;
  };

  // Before eSIM provisioning: AT works, SIM queries fail cleanly, unregistered, CSQ 99,99
  assert.match(sendAt('AT'), /OK/);
  assert.match(sendAt('AT+CPIN?'), /\+CME ERROR: SIM not inserted/);
  assert.match(sendAt('AT+CIMI'), /\+CME ERROR: SIM not inserted/);
  assert.match(sendAt('AT+CCID'), /\+CME ERROR: SIM not inserted/);
  assert.match(sendAt('AT+COPS?'), /\+COPS: 0\r?\n/);
  assert.match(sendAt('AT+CSQ'), /\+CSQ: 99,99/);
  assert.equal(board.bus.read32(BASEBAND_BASE + BASEBAND_REG.REG_STATE), 0);

  // Provision Be:Comm eSIM -> modem registers & raises NET_STATE_CHANGED IRQ on GICv3 SPI 37
  const prov = board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$TEST-SIM-001');
  assert.equal(prov.ok, true);
  assert.ok(prov.profile !== null);
  assert.ok((board.bus.read32(BASEBAND_BASE + BASEBAND_REG.INT_STATUS) & BASEBAND_INT.NET_STATE_CHANGED) !== 0);
  assert.equal(board.gicv3.hasPendingIrq(0), true);
  assert.equal(board.gicv3.acknowledgeIrq(0), SPI_INTID.BASEBAND);
  board.gicv3.endOfInterrupt(0, SPI_INTID.BASEBAND);
  board.bus.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7);

  // After eSIM provisioning: real IMSI/ICCID, Be:Comm operator, live CSQ
  assert.match(sendAt('AT+CPIN?'), /\+CPIN: READY/);
  assert.ok(sendAt('AT+CIMI').includes(prov.profile.imsi));
  assert.ok(sendAt('AT+CCID').includes(prov.profile.iccid));
  assert.match(sendAt('AT+COPS?'), /\+COPS: 0,0,"Be:Comm",7/);
  assert.match(sendAt('AT+CREG?'), /\+CREG: 0,1/);
  assert.match(sendAt('AT+CSQ'), /\+CSQ: 24,0/);

  // Inbound SMS raises SMS_RECEIVED IRQ & AT+CMGR reads message body
  board.baseband.receiveSms('Be:Comm', 'Welcome to Be:Comm 5G');
  assert.ok((board.bus.read32(BASEBAND_BASE + BASEBAND_REG.INT_STATUS) & BASEBAND_INT.SMS_RECEIVED) !== 0);
  assert.equal(board.bus.read32(BASEBAND_BASE + BASEBAND_REG.SMS_COUNT), 1);
  assert.match(sendAt('AT+CMGR=1'), /Welcome to Be:Comm 5G/);
  assert.equal(board.bus.read32(BASEBAND_BASE + BASEBAND_REG.SMS_COUNT), 0);

  // Signal change updates live CSQ and raises NET_STATE_CHANGED
  board.bus.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7);
  board.baseband.setSignalStrength(18, 2);
  assert.ok((board.bus.read32(BASEBAND_BASE + BASEBAND_REG.INT_STATUS) & BASEBAND_INT.NET_STATE_CHANGED) !== 0);
  assert.match(sendAt('AT+CSQ'), /\+CSQ: 18,2/);

  // Deleting eSIM profile immediately drops registration back to No Service
  board.esim.deleteProfile();
  assert.equal(board.bus.read32(BASEBAND_BASE + BASEBAND_REG.REG_STATE), 0);
  assert.match(sendAt('AT+CPIN?'), /\+CME ERROR: SIM not inserted/);
  assert.match(sendAt('AT+CSQ'), /\+CSQ: 99,99/);
});

test('Hydration barrier prevents boot/write races, deduplicates reads, and reports volatile/degraded modes', async () => {
  const helperEsim = new EsimSecureElement();
  const seeded = helperEsim.provisionWithCode('LPA:1$smdp.becomm.kr$SEED-2026').profile!;
  const seededSector = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(seededSector.buffer).setUint32(0, 0xfeed_face, true);

  let loadSectorCalls = 0;
  let loadEsimCalls = 0;
  const capture: { savedDuringQueue: EsimNvramProfile | null } = { savedDuringQueue: null };
  let releaseHydration!: () => void;
  const gate = new Promise<void>((res) => {
    releaseHydration = res;
  });

  const delayedStore: StoragePersistenceAdapter = {
    async loadAllSectors() {
      loadSectorCalls += 1;
      await gate;
      return { available: true, sectors: [{ lba: 3, data: seededSector }] };
    },
    async putSector() {},
    async loadEsimProfile() {
      loadEsimCalls += 1;
      await gate;
      return { available: true, status: 'ok', profile: seeded, rawRecord: seeded, reason: null };
    },
    async saveEsimProfile(p) {
      capture.savedDuringQueue = p;
    },
    async clearEsimProfile() {},
  };

  const board = new SnowBoardM1();
  const controller = new BoardHydrationController(delayedStore);

  // Fire duplicate INIT/hydration calls plus POWER_ON and a write BEFORE hydration settles
  const p1 = controller.ensureHydrated(board);
  const p2 = controller.ensureHydrated(board);
  assert.equal(p1, p2);
  assert.equal(controller.getState().status, 'hydrating');

  let seenEsimOnBoot = false;
  let seenSectorOnBoot = 0;
  const bootTask = controller.enqueue(board, true, () => {
    board.powerOn();
    seenEsimOnBoot = board.esim.hasActiveProfile();
    seenSectorOnBoot = new DataView(board.storage.readSectorDirect(3).buffer).getUint32(0, true);
  });

  // Queue a new profile write while hydration is still pending -> must run AFTER restore
  const writeTask = controller.enqueue(board, true, async () => {
    const res = board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$QUEUED-NEW');
    assert.equal(res.ok, true);
    await board.esim.flushPersistence();
  });

  // Release delayed DB reads
  releaseHydration();
  await Promise.all([p1, bootTask, writeTask]);

  assert.equal(loadSectorCalls, 1);
  assert.equal(loadEsimCalls, 1);
  assert.equal(seenEsimOnBoot, true);
  assert.equal(seenSectorOnBoot, 0xfeed_face);
  assert.equal(controller.getState().status, 'persistent');
  assert.ok(capture.savedDuringQueue !== null);
  assert.notEqual(capture.savedDuringQueue.iccid, seeded.iccid);
  assert.equal(board.esim.getProfile()?.iccid, capture.savedDuringQueue.iccid);

  // Unavailable IndexedDB enters explicit volatile mode without hanging
  const volatileBoard = new SnowBoardM1();
  const volatileCtrl = new BoardHydrationController({
    async loadAllSectors() {
      return { available: false, sectors: [], reason: 'IndexedDB unavailable' };
    },
    async putSector() {
      throw new Error('unavailable');
    },
    async loadEsimProfile() {
      return { available: false, status: 'unavailable', profile: null, rawRecord: null, reason: 'unavailable' };
    },
    async saveEsimProfile() {
      throw new Error('unavailable');
    },
    async clearEsimProfile() {
      throw new Error('unavailable');
    },
  });
  const volState = await volatileCtrl.ensureHydrated(volatileBoard);
  assert.equal(volState.status, 'volatile');
  assert.equal(volatileBoard.esim.getState().persistenceState, 'volatile');

  // Rejected hydration exposes degraded state cleanly
  const badBoard = new SnowBoardM1();
  const badCtrl = new BoardHydrationController({
    async loadAllSectors() {
      throw new Error('disk exploded');
    },
    async putSector() {},
    async loadEsimProfile() {
      return { available: true, status: 'empty', profile: null, rawRecord: null, reason: null };
    },
    async saveEsimProfile() {},
    async clearEsimProfile() {},
  });
  const degState = await badCtrl.ensureHydrated(badBoard);
  assert.equal(degState.status, 'degraded');
  assert.match(degState.diagnostic ?? '', /disk exploded/);
});

test('GICv3 interrupt matrix & DTB SPI specifiers match end-to-end across all 11 SPI sources', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  // 1) Parse real big-endian DTB binary and assert every node matches SPI_INTID - SPI_BASE
  const dtbIrqs = parseFdtInterrupts(board.dtb);
  const expectedDtb: Array<[string, number, number]> = [
    ['sys-timer@10000c00', SPI_INTID.TIMER, 4],
    ['pl011@10001000', SPI_INTID.UART0, 4],
    ['touch@10003000', SPI_INTID.TOUCH, 4],
    ['ufs@10005000', SPI_INTID.STORAGE, 4],
    ['framebuffer@2000000', SPI_INTID.VSYNC, 4],
    ['baseband@10006000', SPI_INTID.BASEBAND, 4],
    ['wifi@10008000', SPI_INTID.WIFI, 4],
    ['audio@10009000', SPI_INTID.AUDIO, 4],
    ['sensor@1000a000', SPI_INTID.SENSOR, 4],
    ['virtio_mmio@a000000', SPI_INTID.VIRTIO_BLK, 1],
    ['virtio_mmio@a000200', SPI_INTID.VIRTIO_CONSOLE, 1],
  ];
  for (const [node, intid, flags] of expectedDtb) {
    assert.deepEqual(
      dtbIrqs[node],
      [0, spiNumberFromIntid(intid), flags],
      `DTB node ${node} must match GICv3 SPI ${intid - SPI_BASE}`,
    );
  }
  assert.notEqual(IRQ_ID.TOUCH, spiNumberFromIntid(SPI_INTID.TOUCH));
  assert.notEqual(IRQ_ID.STORAGE, spiNumberFromIntid(SPI_INTID.STORAGE));

  // Enable GICv3 Distributor + Core 0 CPU interface (legacy GIC intentionally OFF for GICv3-only test!)
  board.bus.write32(GICD_BASE + GICV3_REG.GICD_CTLR, 0x2);
  board.bus.write32(GICR_BASE + GICV3_REG.GICR_WAKER, 0);
  board.gicv3.writeIccReg('ICC_IGRPEN1_EL1', 0, 1n);

  const enableSpiOnCore = (intid: number, coreId: number) => {
    const spi = spiNumberFromIntid(intid);
    board.bus.write32(GICD_BASE + GICV3_REG.GICD_ISENABLER0 + 4, 1 << spi);
    board.bus.write32(GICD_BASE + GICV3_REG.GICD_IROUTER + 0x100 + spi * 8, coreId);
  };
  const verifyGicv3RoundTrip = (intid: number, coreId: number, clearFn: () => void) => {
    assert.equal(board.gicv3.hasPendingIrq(coreId), true, `INTID ${intid} must pend on core ${coreId}`);
    assert.equal(board.gicv3.acknowledgeIrq(coreId), intid, `IAR must return INTID ${intid}`);
    clearFn();
    board.gicv3.endOfInterrupt(coreId, intid);
    assert.equal(board.gicv3.hasPendingIrq(coreId), false, `INTID ${intid} must clear after EOI`);
  };

  // Timer (SPI 0, INTID 32)
  enableSpiOnCore(SPI_INTID.TIMER, 0);
  board.bus.write32(TIMER_BASE + TIMER_REG.LOAD, 2);
  board.bus.write32(TIMER_BASE + TIMER_REG.CTRL, 0b101);
  board.timer.tick(2);
  verifyGicv3RoundTrip(SPI_INTID.TIMER, 0, () => board.bus.write32(TIMER_BASE + TIMER_REG.INT_CLEAR, 1));

  // Display VSync (SPI 4, INTID 36)
  enableSpiOnCore(SPI_INTID.VSYNC, 0);
  board.bus.write32(DISPLAY_BASE + DISP_REG.CTRL, 0b11);
  board.display.tickVsync(10_000);
  verifyGicv3RoundTrip(SPI_INTID.VSYNC, 0, () =>
    board.bus.write32(DISPLAY_BASE + DISP_REG.VSYNC_INT_CLEAR, 1),
  );

  // Touch (SPI 2, INTID 34) + WFI wake-up under GICv3-only!
  enableSpiOnCore(SPI_INTID.TOUCH, 0);
  board.cpu.waitingInterrupt = true;
  assert.equal(board.sendTouchEvent(40, 80, TOUCH_STATE.DOWN), true);
  assert.equal(board.cpu.waitingInterrupt, false, 'Touch GICv3 SPI must wake CPU from WFI');
  verifyGicv3RoundTrip(SPI_INTID.TOUCH, 0, () => board.bus.write32(TOUCH_BASE + TOUCH_REG.INT_CLEAR, 1));

  // UFS Storage (SPI 3, INTID 35) routed to Core 1
  enableSpiOnCore(SPI_INTID.STORAGE, 1);
  board.gicv3.writeIccReg('ICC_IGRPEN1_EL1', 1, 1n);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.LBA, 0);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.DMA_ADDR, UFS_DMA_RX_ADDR);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.CMD, STORAGE_CMD.READ);
  verifyGicv3RoundTrip(SPI_INTID.STORAGE, 1, () =>
    board.bus.write32(STORAGE_BASE + STORAGE_REG.INT_CLEAR, 1),
  );

  // UART0 RX (SPI 1, INTID 33) + WFI wake-up under GICv3-only!
  enableSpiOnCore(SPI_INTID.UART0, 0);
  board.uart0.write32(0x38, 1 << 4); // IMSC RXIM
  board.cpu.waitingInterrupt = true;
  board.sendUartRx('x');
  assert.equal(board.cpu.waitingInterrupt, false, 'UART0 GICv3 SPI must wake CPU from WFI');
  verifyGicv3RoundTrip(SPI_INTID.UART0, 0, () => board.uart0.read32(0));

  // Baseband (SPI 5, INTID 37)
  enableSpiOnCore(SPI_INTID.BASEBAND, 0);
  board.baseband.executeAtCommand('AT');
  verifyGicv3RoundTrip(SPI_INTID.BASEBAND, 0, () =>
    board.bus.write32(BASEBAND_BASE + BASEBAND_REG.INT_CLEAR, 0x7),
  );

  // Wi-Fi (SPI 6, INTID 38)
  enableSpiOnCore(SPI_INTID.WIFI, 0);
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.POWER_ON);
  board.bus.write32(WIFI_BASE + WIFI_REG.SCAN_DELAY, 2);
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.SCAN);
  board.wifi.tick(2);
  verifyGicv3RoundTrip(SPI_INTID.WIFI, 0, () =>
    board.bus.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f),
  );

  // Audio (SPI 7, INTID 39)
  enableSpiOnCore(SPI_INTID.AUDIO, 0);
  board.setAudioHostState(AUDIO_HOST_STATE.SUSPENDED);
  verifyGicv3RoundTrip(SPI_INTID.AUDIO, 0, () =>
    board.bus.write32(AUDIO_BASE + AUDIO_REG.INT_CLEAR, 0x07),
  );

  // Sensor Hub (SPI 8, INTID 40)
  enableSpiOnCore(SPI_INTID.SENSOR, 0);
  board.updateSensorFromHost({ lux: 12, source: 'test' });
  verifyGicv3RoundTrip(SPI_INTID.SENSOR, 0, () =>
    board.bus.write32(SENSOR_BASE + SENSOR_REG.INT_CLEAR, 0x0f),
  );

  // Disabling Touch IRQ_ENABLE must deassert both legacy GIC and GICv3
  board.bus.write32(GIC_BASE + GIC_REG.GICD_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICC_CTLR, 1);
  board.bus.write32(GIC_BASE + GIC_REG.GICD_ISENABLER0, 1 << IRQ_ID.TOUCH);
  board.sendTouchEvent(10, 10, TOUCH_STATE.DOWN);
  assert.equal(board.gic.hasPendingIrq(), true);
  assert.equal(board.gicv3.hasPendingIrq(0), true);
  board.bus.write32(TOUCH_BASE + TOUCH_REG.CTRL, 0x1); // disable IRQ_ENABLE
  assert.equal(board.gic.hasPendingIrq(), false);
  assert.equal(board.gicv3.hasPendingIrq(0), false);
});

test('eSIM persistence is serialized/observable, rejects invalid schemas, and preserves CORRUPT/UNSUPPORTED_VERSION records', async () => {
  const ops: string[] = [];
  let failNextSave = false;
  let failNextClear = false;
  const capture: { lastSaved: EsimNvramProfile | null } = { lastSaved: null };
  let releaseFirstSave!: () => void;
  const firstSaveGate = new Promise<void>((res) => {
    releaseFirstSave = res;
  });

  const board = new SnowBoardM1({
    persistentEsim: true,
    onEsimSave: async (p) => {
      ops.push(`save-start:${p.writeCount}`);
      if (ops.length === 1) await firstSaveGate;
      if (failNextSave) {
        failNextSave = false;
        throw new Error('quota exceeded');
      }
      capture.lastSaved = p;
      ops.push(`save-end:${p.writeCount}`);
    },
    onEsimClear: async () => {
      ops.push('clear-start');
      if (failNextClear) {
        failNextClear = false;
        throw new Error('tx aborted');
      }
      capture.lastSaved = null;
      ops.push('clear-end');
    },
  });

  // Rapid provision -> delete -> provision must serialize in exact order
  const r1 = board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$ONE-0001');
  assert.equal(r1.ok, true);
  assert.equal(board.esim.getState().persistenceState, 'pending');
  assert.equal('activationCode' in (r1.profile as unknown as Record<string, unknown>), false);
  board.esim.deleteProfile();
  const r2 = board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$TWO-0002');
  assert.equal(r2.ok, true);

  releaseFirstSave();
  await board.esim.flushPersistence();

  assert.deepEqual(ops, [
    'save-start:1',
    'save-end:1',
    'clear-start',
    'clear-end',
    'save-start:3',
    'save-end:3',
  ]);
  assert.equal(board.esim.getState().persistenceState, 'committed');
  assert.ok(capture.lastSaved !== null);
  assert.equal(capture.lastSaved.iccid, r2.profile?.iccid);
  assert.equal(isValidIccidLuhn(capture.lastSaved.iccid), true);

  // Failed save exposes PERSISTENCE_ERROR distinctly from READY RAM profile
  failNextSave = true;
  board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$FAIL-SAVE');
  await board.esim.flushPersistence();
  assert.equal(board.esim.getState().profileState, 'READY');
  assert.equal(board.esim.getState().persistenceState, 'error');
  assert.match(board.esim.getState().persistenceError ?? '', /quota exceeded/);
  assert.ok((board.bus.read32(ESIM_BASE + ESIM_REG.STATUS) & ESIM_STATUS.PERSISTENCE_ERROR) !== 0);

  // Failed delete reports persistence error instead of claiming durable removal
  failNextClear = true;
  board.esim.deleteProfile();
  await board.esim.flushPersistence();
  assert.equal(board.esim.getState().persistenceState, 'error');
  assert.match(board.esim.getState().persistenceError ?? '', /tx aborted/);

  // Canonical schema validator rejects malformed records & flags future versions
  assert.equal(validateEsimNvramProfile(r2.profile).status, 'valid');
  assert.equal(validateEsimNvramProfile({ ...r2.profile!, version: 99 }).status, 'unsupported_version');
  assert.equal(validateEsimNvramProfile({ ...r2.profile!, iccid: '898205123' }).status, 'corrupt');
  assert.equal(
    validateEsimNvramProfile({
      ...r2.profile!,
      iccid: `${r2.profile!.iccid.slice(0, 19)}${(Number(r2.profile!.iccid[19]) + 1) % 10}`,
    }).status,
    'corrupt',
  );
  assert.equal(validateEsimNvramProfile({ ...r2.profile!, imsi: '45005ABCDE12345' }).status, 'corrupt');
  assert.equal(validateEsimNvramProfile({ ...r2.profile!, mccMnc: 45008 }).status, 'corrupt');

  // Corrupt & unsupported-version records are preserved untouched (not auto-deleted)
  let deletedOnHydrate = 0;
  const qBoard = new SnowBoardM1({
    persistentEsim: true,
    onEsimClear: () => {
      deletedOnHydrate += 1;
    },
  });
  const corruptRaw = { version: 1, iccid: 'BAD', imsi: 'BAD' };
  assert.equal(qBoard.esim.hydrateProfile(corruptRaw), 'CORRUPT');
  assert.equal(qBoard.esim.hasActiveProfile(), false);
  assert.deepEqual(qBoard.esim.getQuarantinedRecord(), corruptRaw);
  assert.equal(deletedOnHydrate, 0);
  assert.match(qBoard.baseband.executeAtCommand('AT+CPIN?'), /\+CME ERROR: SIM failure/);

  const futureRaw = { ...r2.profile!, version: 2 };
  assert.equal(qBoard.esim.hydrateProfile(futureRaw), 'UNSUPPORTED_VERSION');
  assert.equal(qBoard.esim.hasActiveProfile(), false);
  assert.deepEqual(qBoard.esim.getQuarantinedRecord(), futureRaw);
  assert.equal(deletedOnHydrate, 0);
  assert.match(qBoard.baseband.executeAtCommand('AT+CPIN?'), /\+CME ERROR: SIM wrong/);

  // Explicit user delete clears quarantined record
  assert.equal(qBoard.esim.deleteProfile(), true);
  await qBoard.esim.flushPersistence();
  assert.equal(qBoard.esim.getState().profileState, 'NO_PROFILE');
  assert.equal(deletedOnHydrate, 1);
});

test('Baseband decouples SIM readiness from virtual cell state (NO_SERVICE/SEARCHING/HOME/ROAMING/DENIED)', () => {
  const board = new SnowBoardM1({ initialVirtualCellMode: 'NO_SERVICE' });
  board.powerOn();

  // Active eSIM with NO_SERVICE: CPIN READY, but unregistered & unknown signal (99,99)
  const prov = board.esim.provisionWithCode('LPA:1$smdp.becomm.kr$CELL-TEST');
  assert.equal(prov.ok, true);
  assert.match(board.baseband.executeAtCommand('AT+CPIN?'), /\+CPIN: READY/);
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,0/);
  assert.match(board.baseband.executeAtCommand('AT+COPS?'), /\+COPS: 0\r?\n/);
  assert.match(board.baseband.executeAtCommand('AT+CSQ'), /\+CSQ: 99,99/);

  // SEARCHING -> CREG 0,2, no operator, unknown signal
  board.baseband.setVirtualCellMode('SEARCHING');
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,2/);
  assert.match(board.baseband.executeAtCommand('AT+CSQ'), /\+CSQ: 99,99/);

  // DENIED -> CREG 0,3, no operator, unknown signal
  board.baseband.setVirtualCellMode('DENIED');
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,3/);
  assert.match(board.baseband.executeAtCommand('AT+COPS?'), /\+COPS: 0\r?\n/);

  // HOME -> CREG 0,1, Be:Comm operator, live signal
  board.baseband.setVirtualCellMode('HOME');
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,1/);
  assert.match(board.baseband.executeAtCommand('AT+COPS?'), /\+COPS: 0,0,"Be:Comm",7/);
  assert.match(board.baseband.executeAtCommand('AT+CSQ'), /\+CSQ: 24,0/);

  // ROAMING -> CREG 0,5, roaming operator
  board.baseband.setVirtualCellMode('ROAMING');
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,5/);
  assert.match(board.baseband.executeAtCommand('AT+COPS?'), /\+COPS: 0,0,"Be:Comm \(Roaming\)",7/);

  // Removing SIM drops registration even when virtual cell is HOME
  board.baseband.setVirtualCellMode('HOME');
  board.esim.deleteProfile();
  assert.match(board.baseband.executeAtCommand('AT+CREG?'), /\+CREG: 0,0/);
  assert.match(board.baseband.executeAtCommand('AT+CSQ'), /\+CSQ: 99,99/);
  assert.equal(board.baseband.getState().simulatedNetwork, true);
});

test('PROBE READ is gated behind hydration and observes restored eSIM/UFS state', async () => {
  assert.equal(shouldHydrateForCommand({ type: 'PROBE' }), true);
  assert.equal(shouldHydrateForCommand({ type: 'POWER_ON' }), true);
  assert.equal(shouldHydrateForCommand({ type: 'STEP' }), true);
  assert.equal(shouldHydrateForCommand({ type: 'HARD_RESET' }), true);
  assert.equal(shouldHydrateForCommand({ type: 'REQUEST_SNAPSHOT' }), false);

  const helperEsim = new EsimSecureElement();
  const seeded = helperEsim.provisionWithCode('LPA:1$smdp.becomm.kr$PROBE-READ').profile!;
  const seededSector = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(seededSector.buffer).setUint32(0, 0x1234_abcd, true);

  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });

  const delayedStore: StoragePersistenceAdapter = {
    async loadAllSectors() {
      await gate;
      return { available: true, sectors: [{ lba: 2, data: seededSector }] };
    },
    async putSector() {},
    async loadEsimProfile() {
      await gate;
      return { available: true, status: 'ok', profile: seeded, rawRecord: seeded, reason: null };
    },
    async saveEsimProfile() {},
    async clearEsimProfile() {},
  };

  const board = new SnowBoardM1();
  const controller = new BoardHydrationController(delayedStore);
  const hydrationTask = controller.ensureHydrated(board);

  let probeCompleted = false;
  const probeReadPromise = controller.enqueue(
    board,
    shouldHydrateForCommand({ type: 'PROBE' }),
    () => {
      probeCompleted = true;
      return board.probeBus('READ', ESIM_BASE + ESIM_REG.PROFILE_STATE);
    },
  );

  // Flush microtasks to prove PROBE READ did NOT run before hydration settled
  await Promise.resolve();
  assert.equal(probeCompleted, false);

  release();
  await hydrationTask;
  const res = await probeReadPromise;
  assert.equal(probeCompleted, true);
  assert.equal(res.faulted, false);
  assert.equal(res.value, ESIM_PROFILE_STATE.READY);
  assert.equal(new DataView(board.storage.readSectorDirect(2).buffer).getUint32(0, true), 0x1234_abcd);
});

test('UFS tracks per-LBA durability independently, retries latest bytes, and keeps STATUS error set while any LBA is dirty', async () => {
  const failingLbas = new Set<number>([4]);
  const persisted = new Map<number, number>();
  const recordedStates: string[] = [];

  const board = new SnowBoardM1();
  board.storage.setOnPersistenceUpdate((st) => {
    recordedStates.push(st.persistenceState);
  });

  const controller = new BoardHydrationController({
    async loadAllSectors() {
      return { available: true, sectors: [] };
    },
    async putSector(lba, data) {
      const word = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true);
      if (failingLbas.has(lba)) {
        throw new Error(`quota full on LBA ${lba}`);
      }
      persisted.set(lba, word);
    },
    async loadEsimProfile() {
      return { available: true, status: 'empty', profile: null, rawRecord: null, reason: null };
    },
    async saveEsimProfile() {},
    async clearEsimProfile() {},
  });

  await controller.ensureHydrated(board);

  // 1) Fail LBA 4 via MMIO DMA -> RAM stays intact, snapshot & MMIO STATUS report error
  board.bus.write32(UFS_DMA_TX_ADDR, 0xcafe_babe);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.LBA, 4);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.DMA_ADDR, UFS_DMA_TX_ADDR);
  board.bus.write32(STORAGE_BASE + STORAGE_REG.CMD, STORAGE_CMD.WRITE);
  assert.equal(new DataView(board.storage.readSectorDirect(4).buffer).getUint32(0, true), 0xcafe_babe);
  await board.storage.flushPersistence();

  const s1 = board.getSnapshot(10).storage;
  assert.equal(s1.persistenceState, 'error');
  assert.deepEqual(s1.failedLbas, [4]);
  assert.deepEqual(s1.dirtyLbas, [4]);
  assert.match(s1.persistenceError ?? '', /write LBA 4 failed: quota full on LBA 4/);
  assert.ok((board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4)) !== 0);
  assert.ok(recordedStates.includes('pending'));
  assert.ok(recordedStates.includes('error'));

  // Successful unrelated write to LBA 5 MUST NOT clear LBA 4's error or dirty state
  const sector5 = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(sector5.buffer).setUint32(0, 0xdead_beef, true);
  board.storage.writeSectorDirect(5, sector5);
  await board.storage.flushPersistence();

  const s2 = board.getSnapshot(10).storage;
  assert.equal(s2.persistenceState, 'error');
  assert.deepEqual(s2.failedLbas, [4]);
  assert.deepEqual(s2.dirtyLbas, [4]);
  assert.equal(persisted.get(5), 0xdead_beef);
  assert.equal(persisted.has(4), false);
  assert.ok((board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4)) !== 0);

  // Resetting controller registers preserves active dirty/error tracking
  board.storage.reset();
  assert.equal(board.storage.getState().persistenceState, 'error');
  assert.deepEqual(board.storage.getState().failedLbas, [4]);

  // 2) Retry dirty LBA 4 after updating RAM -> writes latest bytes and transitions to committed
  failingLbas.delete(4);
  const sector4Latest = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(sector4Latest.buffer).setUint32(0, 0x4444_0002, true);
  board.storage.hydrateSector(4, sector4Latest);
  await board.storage.retryDirtySectors();

  const s3 = board.getSnapshot(10).storage;
  assert.equal(s3.persistenceState, 'committed');
  assert.deepEqual(s3.failedLbas, []);
  assert.deepEqual(s3.dirtyLbas, []);
  assert.equal(s3.persistenceError, null);
  assert.equal(persisted.get(4), 0x4444_0002);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4), 0);

  // 3) Fail earlier gen of LBA 4, then overwrite LBA 4 with newer succeeding gen -> clears LBA 4
  failingLbas.add(4);
  const gen1 = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(gen1.buffer).setUint32(0, 0x0001_0001, true);
  board.storage.writeSectorDirect(4, gen1);
  await board.storage.flushPersistence();
  assert.deepEqual(board.storage.getState().failedLbas, [4]);

  failingLbas.delete(4);
  const gen2 = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(gen2.buffer).setUint32(0, 0x0002_0002, true);
  board.storage.writeSectorDirect(4, gen2);
  await board.storage.flushPersistence();

  assert.equal(board.storage.getState().persistenceState, 'committed');
  assert.deepEqual(board.storage.getState().failedLbas, []);
  assert.deepEqual(board.storage.getState().dirtyLbas, []);
  assert.equal(persisted.get(4), 0x0002_0002);

  // 4 & 5) Fail two separate LBAs (6 and 9); committing only LBA 6 keeps error asserted for LBA 9
  failingLbas.add(6);
  failingLbas.add(9);
  const s6 = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(s6.buffer).setUint32(0, 0x6666_6666, true);
  const s9 = new Uint8Array(STORAGE_SECTOR_SIZE);
  new DataView(s9.buffer).setUint32(0, 0x9999_9999, true);
  board.storage.writeSectorDirect(6, s6);
  board.storage.writeSectorDirect(9, s9);
  await board.storage.flushPersistence();

  const bothFailed = board.getSnapshot(10).storage;
  assert.equal(bothFailed.persistenceState, 'error');
  assert.deepEqual(bothFailed.failedLbas, [6, 9]);
  assert.match(bothFailed.persistenceError ?? '', /LBA 6/);
  assert.match(bothFailed.persistenceError ?? '', /LBA 9/);
  assert.ok((board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4)) !== 0);

  // Fix only LBA 6 -> LBA 9 must remain dirty/error and STATUS bit 4 must remain asserted
  failingLbas.delete(6);
  await board.storage.retryDirtySectors();
  const oneLeft = board.getSnapshot(10).storage;
  assert.equal(oneLeft.persistenceState, 'error');
  assert.deepEqual(oneLeft.failedLbas, [9]);
  assert.deepEqual(oneLeft.dirtyLbas, [9]);
  assert.equal(persisted.get(6), 0x6666_6666);
  assert.ok((board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4)) !== 0);

  // Fix LBA 9 -> device finally returns to committed and STATUS bit 4 clears
  failingLbas.delete(9);
  await board.storage.retryDirtySectors();
  const allClean = board.getSnapshot(10).storage;
  assert.equal(allClean.persistenceState, 'committed');
  assert.deepEqual(allClean.failedLbas, []);
  assert.deepEqual(allClean.dirtyLbas, []);
  assert.equal(allClean.persistenceError, null);
  assert.equal(persisted.get(9), 0x9999_9999);
  assert.equal(board.bus.read32(STORAGE_BASE + STORAGE_REG.STATUS) & (1 << 4), 0);
});

test('Wi-Fi controller state machine, AP scan IRQ, write-only PSK auth, IP lease, and host link-down reflection work', () => {
  const board = new SnowBoardM1({ initialWifiHostOnline: true });
  board.powerOn();

  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.ID), WIFI_ID_VALUE);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.POWER_OFF);

  // POWER_OFF -> IDLE
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.POWER_ON);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.IDLE);

  // IDLE -> SCANNING -> IDLE with SCAN_DONE IRQ and populated virtual AP table
  board.bus.write32(WIFI_BASE + WIFI_REG.SCAN_DELAY, 5);
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.SCAN);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.SCANNING);
  board.wifi.tick(4);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.SCANNING);
  board.wifi.tick(1);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.IDLE);
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.INT_STATUS) & WIFI_INT.SCAN_DONE) !== 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.SCAN_COUNT), 3);
  assert.equal(board.bus.read8(WIFI_BASE + WIFI_REG.SCAN_BUF + 0x26), 36); // ch 36
  assert.equal(board.bus.read8(WIFI_BASE + WIFI_REG.SCAN_BUF + 0x27), WIFI_SECURITY.WPA3);
  board.bus.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, WIFI_INT.SCAN_DONE);

  const writeStr = (base: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      board.bus.write8(base + i, text.charCodeAt(i));
    }
  };

  // Write-only PSK check + wrong PSK returns AUTH_FAILED error & IRQ
  writeStr(WIFI_BASE + WIFI_REG.SSID_BUF, 'SnowBoard-Lab-5G');
  board.bus.write32(WIFI_BASE + WIFI_REG.SSID_LEN, 'SnowBoard-Lab-5G'.length);
  writeStr(WIFI_BASE + WIFI_REG.PSK_BUF, 'wrong-key');
  board.bus.write32(WIFI_BASE + WIFI_REG.PSK_LEN, 'wrong-key'.length);
  assert.equal(board.bus.read8(WIFI_BASE + WIFI_REG.PSK_BUF), 0); // strictly write-only!
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.CONNECT);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.AUTHENTICATING);
  board.wifi.tick(10);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.IDLE);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.LAST_ERR), WIFI_ERR.AUTH_FAILED);
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.INT_STATUS) & WIFI_INT.AUTH_FAILED) !== 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.IP_ADDR), 0);
  board.bus.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, WIFI_INT.AUTH_FAILED);

  // Correct PSK -> CONNECTED + active IP lease registers
  writeStr(WIFI_BASE + WIFI_REG.PSK_BUF, 'snowboard-m1-lab');
  board.bus.write32(WIFI_BASE + WIFI_REG.PSK_LEN, 'snowboard-m1-lab'.length);
  board.bus.write32(WIFI_BASE + WIFI_REG.CMD, WIFI_CMD.CONNECT);
  board.wifi.tick(10);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATE), WIFI_STATE.CONNECTED);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.IP_ADDR), 0xc0a82a64); // 192.168.42.100
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.STATUS) & WIFI_STATUS.LINK_UP) !== 0);
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.STATUS) & WIFI_STATUS.IP_VALID) !== 0);

  // Real browser offline propagates hardware Link Down + drops IP routing
  board.bus.write32(WIFI_BASE + WIFI_REG.INT_CLEAR, 0x1f);
  board.setWifiHostOnline(false);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATUS) & WIFI_STATUS.HOST_ONLINE, 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.STATUS) & WIFI_STATUS.LINK_UP, 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.IP_ADDR), 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.LAST_ERR), WIFI_ERR.HOST_OFFLINE);
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.INT_STATUS) & WIFI_INT.LINK_DOWN) !== 0);

  // Returning online restores LINK_UP and IP lease
  board.setWifiHostOnline(true);
  assert.ok((board.bus.read32(WIFI_BASE + WIFI_REG.STATUS) & WIFI_STATUS.LINK_UP) !== 0);
  assert.equal(board.bus.read32(WIFI_BASE + WIFI_REG.IP_ADDR), 0xc0a82a64);
});

test('Audio I2S PCM DMA streams real 16-bit sine wave from RAM, handles volume/mute/44.1kHz, underrun IRQ, and AUDIO_SUSPENDED', () => {
  const received: Array<{ sampleRate: number; samples: Float32Array }> = [];
  const board = new SnowBoardM1({
    initialAudioHostState: AUDIO_HOST_STATE.SUSPENDED,
    onAudioPcm: (chunk) => {
      received.push({ sampleRate: chunk.sampleRate, samples: chunk.samples });
    },
  });
  board.powerOn();

  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.ID), AUDIO_ID_VALUE);
  assert.ok((board.bus.read32(AUDIO_BASE + AUDIO_REG.STATUS) & AUDIO_STATUS.AUDIO_SUSPENDED) !== 0);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.HOST_STATE), AUDIO_HOST_STATE.SUSPENDED);

  // Reject unsupported sample rate & depth cleanly
  board.bus.write32(AUDIO_BASE + AUDIO_REG.SAMPLE_RATE, 12345);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.LAST_ERR), AUDIO_ERR.INVALID_RATE);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.SAMPLE_RATE, 44_100);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.SAMPLE_RATE), 44_100);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.BIT_DEPTH, 24);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.LAST_ERR), AUDIO_ERR.INVALID_DEPTH);

  // Write 64-sample 16-bit PCM sine wave into RAM ring buffer
  board.bus.write32(AUDIO_BASE + AUDIO_REG.RING_ADDR, AUDIO_RING_ADDR);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.RING_SIZE, 256);
  for (let i = 0; i < 64; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * i) / 32) * 16384);
    board.bus.ramView.setInt16(AUDIO_RING_ADDR + i * 2, sample, true);
  }
  board.bus.write32(AUDIO_BASE + AUDIO_REG.WRITE_PTR, 128);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.VOLUME, 50);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.INT_CLEAR, 0x07);
  board.bus.write32(AUDIO_BASE + AUDIO_REG.CMD, AUDIO_CMD.START);

  // Drain all 64 frames -> emits non-silent PCM scaled to 50% and raises UNDERRUN IRQ
  const consumed = board.audio.drainFrames(64, board.bus.ramBytes, (c) =>
    received.push({ sampleRate: c.sampleRate, samples: c.samples }),
  );
  assert.equal(consumed, 64);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.FRAMES_PLAYED), 64);
  assert.equal(board.bus.read32(AUDIO_BASE + AUDIO_REG.READ_PTR), 128);
  assert.ok((board.bus.read32(AUDIO_BASE + AUDIO_REG.INT_STATUS) & AUDIO_INT.UNDERRUN) !== 0);
  const peak = Math.max(...Array.from(received[0].samples, Math.abs));
  assert.ok(peak > 0.2 && peak < 0.3, `50% volume half-scale sine peak expected ~0.25, got ${peak}`);
  assert.equal(received[0].sampleRate, 44_100);

  // Mute outputs exact silence (all zeros)
  board.bus.write32(AUDIO_BASE + AUDIO_REG.WRITE_PTR, 192);
  board.bus.write32(
    AUDIO_BASE + AUDIO_REG.CTRL,
    AUDIO_CTRL.ENABLE | AUDIO_CTRL.DMA_RUN | AUDIO_CTRL.IRQ_ENABLE | AUDIO_CTRL.MUTE,
  );
  received.length = 0;
  board.audio.drainFrames(16, board.bus.ramBytes, (c) =>
    received.push({ sampleRate: c.sampleRate, samples: c.samples }),
  );
  assert.equal(received[0].samples.every((s) => s === 0), true);
});

test('Sensor Hub reports +9.81 m/s2 desktop baseline, ingests host DeviceMotion/ALS/Prox, and raises threshold IRQs', () => {
  const board = new SnowBoardM1();
  board.powerOn();

  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ID), SENSOR_ID_VALUE);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.DATA_SOURCE), SENSOR_SOURCE.DESKTOP_BASELINE);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Z) | 0, 9810);

  // Live host DeviceMotion / Orientation reading updates fixed-point registers & DATA_SOURCE
  board.updateSensorFromHost({
    accelX: -1.25,
    accelY: 2.5,
    accelZ: 9.4,
    gyroZ: 15.2,
    alpha: 90.0,
    source: 'host',
  });
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.DATA_SOURCE), SENSOR_SOURCE.HOST_SENSOR);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ACCEL_X) | 0, -1250);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Y) | 0, 2500);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Z) | 0, 9400);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.GYRO_Z) | 0, 15200);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ORIENT_ALPHA) | 0, 90000);
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.STATUS) & SENSOR_STATUS.LIVE_MOTION) !== 0);
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.INT_STATUS) & SENSOR_INT.MOTION_UPDATE) !== 0);

  // ALS low/high threshold interrupts
  board.bus.write32(SENSOR_BASE + SENSOR_REG.INT_CLEAR, 0x0f);
  board.bus.write32(SENSOR_BASE + SENSOR_REG.ALS_LOW_THR, 100);
  board.bus.write32(SENSOR_BASE + SENSOR_REG.ALS_HIGH_THR, 800);
  board.updateSensorFromHost({ lux: 40, source: 'host' });
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.INT_STATUS) & SENSOR_INT.ALS_LOW) !== 0);
  board.bus.write32(SENSOR_BASE + SENSOR_REG.INT_CLEAR, 0x0f);
  board.updateSensorFromHost({ lux: 1200, source: 'host' });
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.INT_STATUS) & SENSOR_INT.ALS_HIGH) !== 0);

  // Proximity near interrupt
  board.bus.write32(SENSOR_BASE + SENSOR_REG.INT_CLEAR, 0x0f);
  board.updateSensorFromHost({ proximity: 1, source: 'test' });
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.PROXIMITY), 1);
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.STATUS) & SENSOR_STATUS.PROX_NEAR) !== 0);
  assert.ok((board.bus.read32(SENSOR_BASE + SENSOR_REG.INT_STATUS) & SENSOR_INT.PROX_NEAR) !== 0);

  // CMD RESET_DEFAULTS restores +9.81 m/s2 gravity baseline
  board.bus.write32(SENSOR_BASE + SENSOR_REG.CMD, SENSOR_CMD.RESET_DEFAULTS);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.DATA_SOURCE), SENSOR_SOURCE.DESKTOP_BASELINE);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.ACCEL_Z) | 0, 9810);
  assert.equal(board.bus.read32(SENSOR_BASE + SENSOR_REG.PROXIMITY), 0);
});

test('Snowstrom OS SNFS mounts /system (RO), /vendor (RO), /data (RW) and persists across reboot without touching POST LBAs', () => {
  const sectors = new Map<number, Uint8Array>();
  const makeBoard = () => {
    const b = new SnowBoardM1({
      onStorageSectorWrite: (lba, data) => {
        sectors.set(lba, data.slice());
      },
      storagePersistent: true,
    });
    for (const [lba, data] of sectors.entries()) {
      b.storage.hydrateSector(lba, data);
    }
    b.powerOn();
    return b;
  };

  // Write sentinel in BootROM POST region (LBA 2)
  const b1 = makeBoard();
  const sentinel = new Uint8Array(512);
  sentinel[0] = 0xbe;
  sentinel[1] = 0xef;
  b1.storage.hydrateSector(2, sentinel);
  sectors.set(2, sentinel.slice());

  const os1 = new SnowstromOs(b1);
  os1.boot();
  const snap1 = os1.getSnapshot();
  assert.equal(snap1.bootStage, 'OOBE');
  assert.equal(snap1.partitions.length, 3);
  assert.deepEqual(
    snap1.partitions.map((p) => p.mount),
    ['/system', '/vendor', '/data'],
  );

  // Read-only protection on /system and /vendor
  assert.equal(os1.kernel.fs.writeFile('/system/hack.txt', 'nope').ok, false);
  assert.equal(os1.kernel.fs.writeFile('/vendor/hack.txt', 'nope').ok, false);

  // Persist user file + OOBE completion on /data
  os1.kernel.fs.writeFile('/data/note.txt', 'hello-snowstrom');
  os1.dispatch({ type: 'COMPLETE_OOBE' });
  assert.equal(b1.storage.readSectorDirect(2)[0], 0xbe);
  assert.equal(b1.storage.readSectorDirect(2)[1], 0xef);

  // Cold reboot with new board hydrated from the same sector store
  const b2 = makeBoard();
  const os2 = new SnowstromOs(b2);
  os2.boot();
  const snap2 = os2.getSnapshot();
  assert.equal(snap2.setupComplete, true);
  assert.equal(snap2.bootStage, 'LOCKED'); // Skips OOBE after /data persistence!
  assert.equal(os2.kernel.fs.readFile('/data/note.txt'), 'hello-snowstrom');
  assert.equal(b2.storage.readSectorDirect(2)[0], 0xbe);
});

test('Snowstrom OS HALs integrate 1:1 with GPU2D SurfaceFlinger, Audio PCM, Wi-Fi PSK, Sensor Hub, and Radio AT', () => {
  const board = new SnowBoardM1();
  board.powerOn();
  const pcmChunks: number[] = [];
  const os = new SnowstromOs(board, (chunk) => {
    pcmChunks.push(chunk.samples.length);
  });
  os.boot();

  // DTB resolution & SurfaceFlinger GPU2D frame composition
  const initialSnap = os.getSnapshot();
  assert.equal(initialSnap.dtbSummary.valid, true);
  assert.equal(initialSnap.displayWidth, DISPLAY_DEFAULT_WIDTH);
  assert.equal(initialSnap.displayHeight, DISPLAY_DEFAULT_HEIGHT);
  assert.ok(initialSnap.surfaceFrames >= 1);

  // Sensor Hub HAL baseline & proximity update
  assert.equal(initialSnap.sensor.accel.z, 9.81);
  os.dispatch({ type: 'SENSOR_SET_TEST', sample: { lux: 15, proximity: 1 } });
  const afterSensor = os.getSnapshot();
  assert.equal(afterSensor.sensor.alsLux, 15);
  assert.equal(afterSensor.sensor.proximity, 1);

  // Audio HAL real PCM synthesis & synchronous DMA drain
  const toneRes = os.dispatch({ type: 'AUDIO_PLAY_TEST_TONE', freqHz: 440, durationMs: 40 });
  assert.equal(toneRes.ok, true);
  assert.ok(board.audio.getState().framesPlayed > 0);
  assert.ok(pcmChunks.length > 0);

  // Wi-Fi HAL scan & write-only PSK auth failure vs success
  os.dispatch({ type: 'WIFI_SET_POWER', enabled: true });
  const scanRes = os.dispatch({ type: 'WIFI_SCAN' });
  assert.equal(scanRes.ok, true);
  assert.ok(os.getSnapshot().scannedAps.length >= 2);
  const badAuth = os.dispatch({ type: 'WIFI_CONNECT', ssid: 'SnowBoard-Lab-5G', psk: 'wrong-key' });
  assert.equal(badAuth.ok, false);
  const goodAuth = os.dispatch({ type: 'WIFI_CONNECT', ssid: 'SnowBoard-Lab-5G', psk: 'snowboard2026' });
  assert.equal(goodAuth.ok, true);
  assert.equal(os.getSnapshot().wifi.state, 'CONNECTED');
  assert.ok(os.getSnapshot().wifi.ipAddr !== null);
});

test('Snowstrom OS enforces honest Be:Comm No Service gating until eSIM activation, then enables Dialer & SMS', () => {
  const board = new SnowBoardM1();
  board.powerOn();
  const os = new SnowstromOs(board);
  os.boot();
  os.dispatch({ type: 'COMPLETE_OOBE' });
  os.dispatch({ type: 'UNLOCK' });

  // Without eSIM: honest No Service, SMS & Dialer blocked
  const noSim = os.getSnapshot();
  assert.equal(noSim.telephony.operatorLabel, 'No Service');
  assert.equal(noSim.telephony.registered, false);
  assert.equal(os.dispatch({ type: 'SMS_SEND', peer: '114', body: 'hi' }).ok, false);
  assert.equal(os.dispatch({ type: 'DIAL_START', number: '114' }).ok, false);

  // Provision Be:Comm eSIM through real 0x1000_7000 MMIO controller
  const prov = os.dispatch({ type: 'ESIM_PROVISION', activationCode: 'BECOMM-2026-0001' });
  assert.equal(prov.ok, true);
  const reg = os.getSnapshot();
  assert.equal(reg.telephony.simReady, true);
  assert.equal(reg.telephony.registered, true);
  assert.equal(reg.telephony.operatorLabel, 'Be:Comm');
  assert.ok(reg.telephony.signalBars > 0);

  // Now outgoing SMS, incoming test SMS over SPI 37, and voice call succeed
  assert.equal(os.dispatch({ type: 'SMS_SEND', peer: '114', body: 'hello' }).ok, true);
  assert.equal(os.dispatch({ type: 'MODEM_RECEIVE_TEST_SMS', sender: 'Be:Comm', body: 'Welcome!' }).ok, true);
  assert.equal(os.getSnapshot().smsMessages.length, 2);
  assert.equal(os.dispatch({ type: 'DIAL_START', number: '114' }).ok, true);
  assert.equal(os.getSnapshot().activeCall?.number, '114');
  assert.equal(os.dispatch({ type: 'DIAL_END' }).ok, true);
  assert.equal(os.getSnapshot().activeCall, null);
  assert.ok(os.getSnapshot().callLog.some((c) => c.number === '114' && c.direction === 'OUTGOING'));

  // ActivityManager launch / back / recents lifecycle
  os.dispatch({ type: 'LAUNCH_APP', packageName: 'com.snowstrom.settings' });
  assert.equal(os.getSnapshot().focusedPackage, 'com.snowstrom.settings');
  os.dispatch({ type: 'NAV_BACK' });
  assert.equal(os.getSnapshot().focusedPackage, 'com.snowstrom.launcher');
});

test('Snowstrom OS Binder IPC and ADB/Shell execute ps, df, service list, dumpsys, AT, and factory-reset', () => {
  const board = new SnowBoardM1();
  board.powerOn();
  const os = new SnowstromOs(board);
  os.boot();
  os.dispatch({ type: 'COMPLETE_OOBE' });
  os.dispatch({ type: 'UNLOCK' });
  os.dispatch({ type: 'ESIM_PROVISION', activationCode: 'BECOMM-2026-0001' });

  const ps = os.dispatch({ type: 'SHELL_EXEC', command: 'ps' });
  assert.equal(ps.ok, true);
  assert.ok((ps.output ?? '').includes('surfaceflinger'));
  assert.ok((ps.output ?? '').includes('rild'));

  const df = os.dispatch({ type: 'SHELL_EXEC', command: 'df' });
  assert.ok((df.output ?? '').includes('/system'));
  assert.ok((df.output ?? '').includes('/vendor'));
  assert.ok((df.output ?? '').includes('/data'));

  const svcs = os.dispatch({ type: 'SHELL_EXEC', command: 'service list' });
  assert.ok((svcs.output ?? '').includes('telephony.registry'));
  assert.ok((svcs.output ?? '').includes('wifi'));

  const dump = os.dispatch({ type: 'SHELL_EXEC', command: 'dumpsys telephony.registry' });
  assert.ok((dump.output ?? '').includes('Be:Comm'));

  const at = os.dispatch({ type: 'SHELL_EXEC', command: 'at AT+CPIN?' });
  assert.ok((at.output ?? '').includes('+CPIN: READY'));

  const reset = os.dispatch({ type: 'FACTORY_RESET' });
  assert.equal(reset.ok, true);
  const afterReset = os.getSnapshot();
  assert.equal(afterReset.setupComplete, false);
  assert.equal(afterReset.bootStage, 'OOBE');
  assert.equal(afterReset.esim.hasProfile, false);
});
