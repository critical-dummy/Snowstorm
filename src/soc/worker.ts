/**
 * SnowBoard-M1 Web Worker Runtime
 * Runs the CPU Fetch-Decode-Execute clock loop + Snowstrom OS System Server
 * off the main React UI thread.
 * Uses SharedArrayBuffer for System RAM when crossOriginIsolated === true;
 * otherwise uses ArrayBuffer honestly and reports actual backing mode.
 */

import { SnowstromOs } from '../os/services/systemServer';
import type { OsActionResult, OsCommand, OsSnapshot } from '../os/types';
import type { AudioPcmChunk } from './audio';
import { BoardSnapshot, ProbeResult, SnowBoardM1 } from './board';
import { DisplayState } from './display';
import { BoardHydrationController, shouldHydrateForCommand } from './hydration';
import { UfsIndexedDbStore } from './indexedDbStorage';
import { RAM_SIZE } from './memoryMap';
import type { HostSensorSample } from './sensor';
import { TouchEventState } from './touch';

export type WorkerCommand =
  | { type: 'INIT'; sharedRam?: SharedArrayBuffer; wifiHostOnline?: boolean }
  | { type: 'POWER_ON' }
  | { type: 'POWER_OFF' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'STEP'; count?: number }
  | { type: 'HARD_RESET' }
  | { type: 'UART_RX'; text: string }
  | { type: 'TOUCH_EVENT'; x: number; y: number; state: TouchEventState }
  | { type: 'WIFI_HOST_LINK'; online: boolean }
  | { type: 'AUDIO_HOST_STATE'; stateCode: number }
  | { type: 'SENSOR_INPUT'; sample: HostSensorSample }
  | { type: 'OS_CMD'; reqId: number; command: OsCommand }
  | { type: 'PROBE'; reqId: number; kind: 'READ' | 'WRITE'; address: number; value?: number }
  | { type: 'READ_MEM'; reqId: number; address: number; length: number }
  | { type: 'CLEAR_TRACE' }
  | { type: 'SET_SPEED'; cyclesPerTick: number }
  | { type: 'REQUEST_SNAPSHOT' };

export type WorkerEvent =
  | { type: 'SNAPSHOT'; snapshot: BoardSnapshot }
  | { type: 'OS_SNAPSHOT'; os: OsSnapshot }
  | { type: 'OS_RESULT'; reqId: number; result: OsActionResult }
  | { type: 'UART_CHUNK'; text: string }
  | { type: 'DISPLAY_FRAME'; state: DisplayState; pixels: ArrayBuffer }
  | { type: 'AUDIO_PCM'; sampleRate: number; channels: 1 | 2; samples: ArrayBuffer }
  | { type: 'PROBE_RESULT'; reqId: number; result: ProbeResult }
  | { type: 'MEM_WINDOW'; reqId: number; address: number; bytes: ArrayBuffer };

let board: SnowBoardM1 | null = null;
let os: SnowstromOs | null = null;
let hydration: BoardHydrationController | null = null;
let pendingUart = '';
let cyclesPerTick = 25000;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let osBootTimer: ReturnType<typeof setTimeout> | null = null;
let lastSnapshotAt = 0;
let lastOsSnapshotAt = 0;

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

function postAudio(chunk: AudioPcmChunk): void {
  const copy = new Float32Array(chunk.samples.length);
  copy.set(chunk.samples);
  post(
    {
      type: 'AUDIO_PCM',
      sampleRate: chunk.sampleRate,
      channels: chunk.channels,
      samples: copy.buffer,
    },
    [copy.buffer],
  );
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

function emitOsSnapshot(force = false): void {
  if (!os) return;
  const now = performance.now();
  if (!force && now - lastOsSnapshotAt < 250) {
    return;
  }
  lastOsSnapshotAt = now;
  post({ type: 'OS_SNAPSHOT', os: os.getSnapshot() });
}

function cancelPendingOsBoot(): void {
  if (osBootTimer !== null) {
    clearTimeout(osBootTimer);
    osBootTimer = null;
  }
}

function scheduleOsBoot(): void {
  cancelPendingOsBoot();
  osBootTimer = setTimeout(() => {
    osBootTimer = null;
    if (!board || !os || !hydration || !board.isPowered()) return;
    void hydration.enqueue(board, true, () => {
      if (!board || !os || !board.isPowered()) return;
      os.boot();
      pendingUart += '\r\n[Snowstrom] Kernel mounted /system, /vendor, /data on UFS1\r\n';
      pendingUart += '[Snowstrom] SystemServer online -> Binder services active\r\n';
      flushUart();
      emitSnapshot(true);
      emitOsSnapshot(true);
    });
  }, 650);
}

function ensureBoard(sharedRam?: SharedArrayBuffer, wifiHostOnline?: boolean): {
  board: SnowBoardM1;
  os: SnowstromOs;
  hydration: BoardHydrationController;
} {
  if (board && os && hydration) {
    return { board, os, hydration };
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
    initialWifiHostOnline: wifiHostOnline ?? (typeof navigator !== 'undefined' ? navigator.onLine : true),
    onUartChunk: (ch) => {
      pendingUart += ch;
    },
    onDisplayFlush: (state, pixels) => {
      postFrame(state, pixels);
    },
    onAudioPcm: (chunk) => {
      postAudio(chunk);
    },
  });

  const createdOs = new SnowstromOs(createdBoard, (chunk) => {
    postAudio(chunk);
  });

  const store = new UfsIndexedDbStore();
  const createdHydration = new BoardHydrationController(store, () => {
    emitSnapshot(true);
  });

  createdBoard.esim.setOnPersistenceUpdate(() => {
    emitSnapshot(true);
    emitOsSnapshot(true);
  });
  createdBoard.storage.setOnPersistenceUpdate(() => {
    emitSnapshot(true);
    emitOsSnapshot(false);
  });

  board = createdBoard;
  os = createdOs;
  hydration = createdHydration;
  void createdHydration.ensureHydrated(createdBoard);
  return { board: createdBoard, os: createdOs, hydration: createdHydration };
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
    if (os && os.isBooted()) {
      emitOsSnapshot(false);
    }
  }, 16);
}

self.addEventListener('message', (ev: MessageEvent<WorkerCommand>) => {
  const cmd = ev.data;
  const ctx = ensureBoard(
    cmd.type === 'INIT' ? cmd.sharedRam : undefined,
    cmd.type === 'INIT' ? cmd.wifiHostOnline : undefined,
  );
  const b = ctx.board;
  const o = ctx.os;
  const h = ctx.hydration;

  const needsHydration = shouldHydrateForCommand(cmd);

  void h.enqueue(b, needsHydration, () => {
    switch (cmd.type) {
      case 'INIT': {
        if (cmd.wifiHostOnline !== undefined) {
          b.setWifiHostOnline(cmd.wifiHostOnline);
        }
        startLoop();
        emitSnapshot(true);
        emitOsSnapshot(true);
        break;
      }
      case 'POWER_ON': {
        pendingUart = '';
        b.powerOn();
        b.stepCycles(Math.min(4000, cyclesPerTick));
        flushUart();
        emitSnapshot(true);
        emitOsSnapshot(true);
        scheduleOsBoot();
        break;
      }
      case 'POWER_OFF': {
        cancelPendingOsBoot();
        flushUart();
        o.powerOff();
        b.powerOff();
        postFrame(b.display.getState(), b.extractFramebufferPixels());
        emitSnapshot(true);
        emitOsSnapshot(true);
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
        cancelPendingOsBoot();
        pendingUart = '';
        o.powerOff();
        b.hardReset(true);
        b.stepCycles(Math.min(4000, cyclesPerTick));
        flushUart();
        postFrame(b.display.getState(), b.extractFramebufferPixels());
        emitSnapshot(true);
        emitOsSnapshot(true);
        scheduleOsBoot();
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
        if (accepted && o.isBooted()) {
          o.binder.transact('inputd', 'input', 'TOUCH', { x: cmd.x, y: cmd.y, state: cmd.state }, `${cmd.x},${cmd.y}`);
          emitOsSnapshot(true);
        }
        if (accepted && b.isPowered() && !b.cpu.halted) {
          b.stepCycles(1600);
        }
        flushUart();
        emitSnapshot(true);
        break;
      }
      case 'WIFI_HOST_LINK': {
        b.setWifiHostOnline(cmd.online);
        if (o.isBooted()) {
          o.kernel.log('W', 'Connectivity', `Host network link: ${cmd.online ? 'ONLINE' : 'OFFLINE'}`);
          emitOsSnapshot(true);
        }
        emitSnapshot(true);
        break;
      }
      case 'AUDIO_HOST_STATE': {
        b.setAudioHostState(cmd.stateCode);
        emitSnapshot(true);
        if (o.isBooted()) emitOsSnapshot(true);
        break;
      }
      case 'SENSOR_INPUT': {
        b.updateSensorFromHost(cmd.sample);
        emitSnapshot(false);
        if (o.isBooted()) emitOsSnapshot(false);
        break;
      }
      case 'OS_CMD': {
        const result = o.dispatch(cmd.command);
        emitSnapshot(true);
        emitOsSnapshot(true);
        post({ type: 'OS_RESULT', reqId: cmd.reqId, result });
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
        emitOsSnapshot(true);
        break;
      }
    }
  });
});
