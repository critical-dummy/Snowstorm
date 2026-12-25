/**
 * SnowBoard-M1 Web Worker Runtime
 * Runs the CPU Fetch-Decode-Execute clock loop off the main React UI thread.
 * Uses SharedArrayBuffer for System RAM when crossOriginIsolated === true;
 * otherwise uses ArrayBuffer honestly and reports actual backing mode.
 * Persists UFS storage sectors asynchronously in IndexedDB when available.
 */

import { BoardSnapshot, ProbeResult, SnowBoardM1 } from './board';
import { DisplayState } from './display';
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
let pendingUart = '';
let cyclesPerTick = 25000;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let lastSnapshotAt = 0;
let idbStore: UfsIndexedDbStore | null = null;
let storageHydrated = false;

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
  post({ type: 'SNAPSHOT', snapshot: board.getSnapshot(120) });
}

function hydrateStorageAsync(target: SnowBoardM1): void {
  if (storageHydrated) return;
  storageHydrated = true;
  if (!idbStore) {
    idbStore = new UfsIndexedDbStore();
  }
  const store = idbStore;
  void Promise.all([store.loadAllSectors(), store.loadEsimProfile()]).then(([ufs, esim]) => {
    if (ufs.available) {
      for (const sec of ufs.sectors) {
        target.storage.hydrateSector(sec.lba, sec.data);
      }
      target.storage.setPersistenceHooks({
        persistentBacking: true,
        onSectorWrite: (lba, data) => {
          store.putSector(lba, data);
        },
      });
    }
    if (esim.available) {
      target.esim.hydrateProfile(esim.profile);
      target.esim.setPersistenceHooks({
        persistentBacking: true,
        onSaveProfile: (profile) => store.saveEsimProfile(profile),
        onClearProfile: () => store.clearEsimProfile(),
      });
    }
    emitSnapshot(true);
  });
}

function ensureBoard(sharedRam?: SharedArrayBuffer): SnowBoardM1 {
  if (board) return board;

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

  board = new SnowBoardM1({
    buffer: backingBuffer,
    onUartChunk: (ch) => {
      pendingUart += ch;
    },
    onDisplayFlush: (state, pixels) => {
      postFrame(state, pixels);
    },
  });

  hydrateStorageAsync(board);
  return board;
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

  switch (cmd.type) {
    case 'INIT': {
      ensureBoard(cmd.sharedRam);
      startLoop();
      emitSnapshot(true);
      break;
    }
    case 'POWER_ON': {
      const b = ensureBoard();
      pendingUart = '';
      b.powerOn();
      b.stepCycles(Math.min(4000, cyclesPerTick));
      flushUart();
      emitSnapshot(true);
      break;
    }
    case 'POWER_OFF': {
      const b = ensureBoard();
      flushUart();
      b.powerOff();
      postFrame(b.display.getState(), b.extractFramebufferPixels());
      emitSnapshot(true);
      break;
    }
    case 'PAUSE': {
      const b = ensureBoard();
      b.setRunning(false);
      flushUart();
      emitSnapshot(true);
      break;
    }
    case 'RESUME': {
      const b = ensureBoard();
      b.setRunning(true);
      emitSnapshot(true);
      break;
    }
    case 'STEP': {
      const b = ensureBoard();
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
      const b = ensureBoard();
      pendingUart = '';
      b.hardReset(true);
      postFrame(b.display.getState(), b.extractFramebufferPixels());
      emitSnapshot(true);
      break;
    }
    case 'UART_RX': {
      const b = ensureBoard();
      b.sendUartRx(cmd.text);
      if (b.isPowered() && !b.cpu.halted) {
        b.stepCycles(1600);
      }
      flushUart();
      emitSnapshot(true);
      break;
    }
    case 'TOUCH_EVENT': {
      const b = ensureBoard();
      const accepted = b.sendTouchEvent(cmd.x, cmd.y, cmd.state);
      if (accepted && b.isPowered() && !b.cpu.halted) {
        b.stepCycles(1600);
      }
      flushUart();
      emitSnapshot(true);
      break;
    }
    case 'PROBE': {
      const b = ensureBoard();
      const result = b.probeBus(cmd.kind, cmd.address, cmd.value ?? 0);
      emitSnapshot(true);
      post({ type: 'PROBE_RESULT', reqId: cmd.reqId, result });
      break;
    }
    case 'READ_MEM': {
      const b = ensureBoard();
      const win = b.readMemoryWindow(cmd.address, cmd.length);
      const copy = new Uint8Array(win.bytes.byteLength);
      copy.set(win.bytes);
      post({ type: 'MEM_WINDOW', reqId: cmd.reqId, address: win.address, bytes: copy.buffer }, [
        copy.buffer,
      ]);
      break;
    }
    case 'CLEAR_TRACE': {
      const b = ensureBoard();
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
