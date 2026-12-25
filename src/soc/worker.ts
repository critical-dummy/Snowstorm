/**
 * SnowBoard-M1 Web Worker Runtime
 * Runs the CPU Fetch-Decode-Execute clock loop off the main React UI thread.
 * Uses SharedArrayBuffer for System RAM when crossOriginIsolated === true;
 * otherwise uses ArrayBuffer honestly and reports actual backing mode.
 * Coordinates IndexedDB hydration through a single readiness barrier and FIFO command queue.
 */

import { BoardSnapshot, ProbeResult, SnowBoardM1 } from './board';
import { DisplayState } from './display';
import { BoardHydrationController } from './hydration';
import { UfsIndexedDbStore } from './indexedDbStorage';
import { RAM_SIZE } from './memoryMap';
import { TouchEventState } from './touch';

export type WorkerCommand =
  | { type: 'INIT'; sharedRam?: SharedArrayBuffer }
  | { type: 'POWER_ON' }
  | { type: 'POWER_OFF' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'STEP'; count?: number }
  | { type: 'HARD_RESET' }
  | { type: 'UART_RX'; text: string }
  | { type: 'TOUCH_EVENT'; x: number; y: number; state: TouchEventState }
  | { type: 'PROBE'; reqId: number; kind: 'READ' | 'WRITE'; address: number; value?: number }
  | { type: 'READ_MEM'; reqId: number; address: number; length: number }
  | { type: 'CLEAR_TRACE' }
  | { type: 'SET_SPEED'; cyclesPerTick: number }
  | { type: 'REQUEST_SNAPSHOT' };

export type WorkerEvent =
  | { type: 'SNAPSHOT'; snapshot: BoardSnapshot }
  | { type: 'UART_CHUNK'; text: string }
  | { type: 'DISPLAY_FRAME'; state: DisplayState; pixels: ArrayBuffer }
  | { type: 'PROBE_RESULT'; reqId: number; result: ProbeResult }
  | { type: 'MEM_WINDOW'; reqId: number; address: number; bytes: ArrayBuffer };

let board: SnowBoardM1 | null = null;
let hydration: BoardHydrationController | null = null;
let pendingUart = '';
let cyclesPerTick = 25000;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let lastSnapshotAt = 0;

function post(msg: WorkerEvent, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as Worker).postMessage(msg, transfer);
  } else {
    (self as unknown as Worker).postMessage(msg);
  }
}

function postFrame(state: DisplayState, pixels: Uint8ClampedArray): void {
  const copy = new Uint8ClampedArray(pixels.byteLength);
  copy.set(pixels);
  post({ type: 'DISPLAY_FRAME', state, pixels: copy.buffer }, [copy.buffer]);
}

function flushUart(): void {
  if (pendingUart.length > 0) {
    const chunk = pendingUart;
    pendingUart = '';
    post({ type: 'UART_CHUNK', text: chunk });
  }
}

function emitSnapshot(force = false): void {
  if (!board) return;
  const now = performance.now();
  if (!force && now - lastSnapshotAt < 60) {
    return;
  }
  lastSnapshotAt = now;
  const snap = board.getSnapshot(120);
  if (hydration) {
    snap.storageHydration = hydration.getState();
  }
  post({ type: 'SNAPSHOT', snapshot: snap });
}

function ensureBoard(sharedRam?: SharedArrayBuffer): {
  board: SnowBoardM1;
  hydration: BoardHydrationController;
} {
  if (board && hydration) {
    return { board, hydration };
  }

  let backingBuffer: ArrayBuffer | SharedArrayBuffer;
  if (sharedRam && typeof SharedArrayBuffer !== 'undefined') {
    backingBuffer = sharedRam;
  } else if (self.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined') {
    try {
      backingBuffer = new SharedArrayBuffer(RAM_SIZE);
    } catch {
      backingBuffer = new ArrayBuffer(RAM_SIZE);
    }
  } else {
    backingBuffer = new ArrayBuffer(RAM_SIZE);
  }

  const createdBoard = new SnowBoardM1({
    buffer: backingBuffer,
    onUartChunk: (ch) => {
      pendingUart += ch;
    },
    onDisplayFlush: (state, pixels) => {
      postFrame(state, pixels);
    },
  });

  const store = new UfsIndexedDbStore();
  const createdHydration = new BoardHydrationController(store, () => {
    emitSnapshot(true);
  });

  createdBoard.esim.setOnPersistenceUpdate(() => {
    emitSnapshot(true);
  });

  board = createdBoard;
  hydration = createdHydration;
  void createdHydration.ensureHydrated(createdBoard);
  return { board: createdBoard, hydration: createdHydration };
}

function startLoop(): void {
  if (tickTimer !== null) return;
  tickTimer = setInterval(() => {
    if (!board || !board.isPowered() || !board.isRunning()) {
      flushUart();
      return;
    }

    const ran = board.stepCycles(cyclesPerTick);
    flushUart();

    if (ran > 0 || board.cpu.waitingInterrupt || board.cpu.halted) {
      emitSnapshot(board.cpu.waitingInterrupt || board.cpu.halted);
    }
  }, 16);
}

self.addEventListener('message', (ev: MessageEvent<WorkerCommand>) => {
  const cmd = ev.data;
  const ctx = ensureBoard(cmd.type === 'INIT' ? cmd.sharedRam : undefined);
  const b = ctx.board;
  const h = ctx.hydration;

  const needsHydration =
    cmd.type === 'POWER_ON' ||
    cmd.type === 'STEP' ||
    cmd.type === 'HARD_RESET' ||
    (cmd.type === 'PROBE' && cmd.kind === 'WRITE');

  void h.enqueue(b, needsHydration, () => {
    switch (cmd.type) {
      case 'INIT': {
        startLoop();
        emitSnapshot(true);
        break;
      }
      case 'POWER_ON': {
        pendingUart = '';
        b.powerOn();
        b.stepCycles(Math.min(4000, cyclesPerTick));
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'POWER_OFF': {
        flushUart();
        b.powerOff();
        postFrame(b.display.getState(), b.extractFramebufferPixels());
        emitSnapshot(true);
        break;
      }
      case 'PAUSE': {
        b.setRunning(false);
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'RESUME': {
        b.setRunning(true);
        emitSnapshot(true);
        break;
      }
      case 'STEP': {
        if (!b.isPowered()) {
          b.powerOn();
        }
        b.setRunning(false);
        b.stepCycles(cmd.count ?? 1);
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'HARD_RESET': {
        pendingUart = '';
        b.hardReset(true);
        postFrame(b.display.getState(), b.extractFramebufferPixels());
        emitSnapshot(true);
        break;
      }
      case 'UART_RX': {
        b.sendUartRx(cmd.text);
        if (b.isPowered() && !b.cpu.halted) {
          b.stepCycles(1600);
        }
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'TOUCH_EVENT': {
        const accepted = b.sendTouchEvent(cmd.x, cmd.y, cmd.state);
        if (accepted && b.isPowered() && !b.cpu.halted) {
          b.stepCycles(1600);
        }
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'PROBE': {
        const result = b.probeBus(cmd.kind, cmd.address, cmd.value ?? 0);
        emitSnapshot(true);
        post({ type: 'PROBE_RESULT', reqId: cmd.reqId, result });
        break;
      }
      case 'READ_MEM': {
        const win = b.readMemoryWindow(cmd.address, cmd.length);
        const copy = new Uint8Array(win.bytes.byteLength);
        copy.set(win.bytes);
        post({ type: 'MEM_WINDOW', reqId: cmd.reqId, address: win.address, bytes: copy.buffer }, [
          copy.buffer,
        ]);
        break;
      }
      case 'CLEAR_TRACE': {
        b.bus.clearTrace();
        emitSnapshot(true);
        break;
      }
      case 'SET_SPEED': {
        cyclesPerTick = Math.max(100, Math.min(200_000, cmd.cyclesPerTick));
        break;
      }
      case 'REQUEST_SNAPSHOT': {
        emitSnapshot(true);
        break;
      }
    }
  });
});
