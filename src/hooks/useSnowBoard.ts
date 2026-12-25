import { useCallback, useEffect, useRef, useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../os/types';
import { BoardSnapshot, ProbeResult } from '../soc/board';
import { DisplayState } from '../soc/display';
import { RAM_SIZE } from '../soc/memoryMap';
import { HostSensorSample } from '../soc/sensor';
import { TouchEventState } from '../soc/touch';
import type { WorkerCommand, WorkerEvent } from '../soc/worker';
import SocWorker from '../soc/worker?worker';
import { useAudioOutput } from './useAudioOutput';
import { useSensorBridge } from './useSensorBridge';

export interface MemWindowData {
  address: number;
  bytes: Uint8Array;
}

export interface FramePayload {
  state: DisplayState;
  pixels: Uint8ClampedArray;
  seq: number;
}

export function useSnowBoard() {
  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(1);
  const probeResolversRef = useRef(new Map<number, (r: ProbeResult) => void>());
  const osResolversRef = useRef(new Map<number, (r: OsActionResult) => void>());
  const memResolversRef = useRef(new Map<number, (m: MemWindowData) => void>());
  const frameSeqRef = useRef(0);

  const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
  const [osSnapshot, setOsSnapshot] = useState<OsSnapshot | null>(null);
  const [uartLog, setUartLog] = useState('');
  const [frame, setFrame] = useState<FramePayload | null>(null);
  const [lastProbe, setLastProbe] = useState<ProbeResult | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [cyclesPerTick, setCyclesPerTickState] = useState(25000);
  const [crossOriginIsolatedHost] = useState(() =>
    typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : false,
  );

  const send = useCallback((cmd: WorkerCommand) => {
    workerRef.current?.postMessage(cmd);
  }, []);

  const onAudioHostState = useCallback(
    (stateCode: number) => {
      send({ type: 'AUDIO_HOST_STATE', stateCode });
    },
    [send],
  );
  const { reportInitialState, unlockAudio, enqueuePcm } = useAudioOutput(onAudioHostState);
  const enqueuePcmRef = useRef(enqueuePcm);
  enqueuePcmRef.current = enqueuePcm;

  const onSensorSample = useCallback(
    (sample: HostSensorSample) => {
      send({ type: 'SENSOR_INPUT', sample });
    },
    [send],
  );
  useSensorBridge(onSensorSample);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => send({ type: 'WIFI_HOST_LINK', online: true });
    const handleOffline = () => send({ type: 'WIFI_HOST_LINK', online: false });
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [send]);

  useEffect(() => {
    let worker: Worker;
    try {
      worker = new SocWorker();
    } catch (err) {
      setWorkerError(err instanceof Error ? err.message : 'Failed to initialize Web Worker');
      return;
    }
    workerRef.current = worker;

    const onMessage = (ev: MessageEvent<WorkerEvent>) => {
      const msg = ev.data;
      switch (msg.type) {
        case 'SNAPSHOT':
          setSnapshot(msg.snapshot);
          break;
        case 'OS_SNAPSHOT':
          setOsSnapshot(msg.os);
          break;
        case 'OS_RESULT': {
          const resolver = osResolversRef.current.get(msg.reqId);
          if (resolver) {
            osResolversRef.current.delete(msg.reqId);
            resolver(msg.result);
          }
          break;
        }
        case 'UART_CHUNK':
          setUartLog((prev) => {
            const next = prev + msg.text;
            return next.length > 24_000 ? next.slice(next.length - 24_000) : next;
          });
          break;
        case 'DISPLAY_FRAME': {
          frameSeqRef.current += 1;
          setFrame({
            state: msg.state,
            pixels: new Uint8ClampedArray(msg.pixels),
            seq: frameSeqRef.current,
          });
          break;
        }
        case 'AUDIO_PCM': {
          enqueuePcmRef.current(msg.sampleRate, msg.channels, new Float32Array(msg.samples));
          break;
        }
        case 'PROBE_RESULT': {
          setLastProbe(msg.result);
          const resolver = probeResolversRef.current.get(msg.reqId);
          if (resolver) {
            probeResolversRef.current.delete(msg.reqId);
            resolver(msg.result);
          }
          break;
        }
        case 'MEM_WINDOW': {
          const resolver = memResolversRef.current.get(msg.reqId);
          if (resolver) {
            memResolversRef.current.delete(msg.reqId);
            resolver({
              address: msg.address,
              bytes: new Uint8Array(msg.bytes),
            });
          }
          break;
        }
      }
    };

    const onError = (ev: ErrorEvent) => {
      setWorkerError(ev.message || 'Web Worker runtime error');
    };
    const onMessageError = () => {
      setWorkerError('Web Worker message deserialization error');
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onMessageError);

    let sharedRam: SharedArrayBuffer | undefined;
    if (
      typeof window !== 'undefined' &&
      window.crossOriginIsolated &&
      typeof SharedArrayBuffer !== 'undefined'
    ) {
      try {
        sharedRam = new SharedArrayBuffer(RAM_SIZE);
      } catch {
        sharedRam = undefined;
      }
    }

    const initialOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    try {
      worker.postMessage({ type: 'INIT', sharedRam, wifiHostOnline: initialOnline } satisfies WorkerCommand);
    } catch {
      worker.postMessage({ type: 'INIT', wifiHostOnline: initialOnline } satisfies WorkerCommand);
    }
    reportInitialState();

    return () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.removeEventListener('messageerror', onMessageError);
      worker.terminate();
      workerRef.current = null;
    };
  }, [reportInitialState]);

  const sendOsCommand = useCallback(
    (command: OsCommand): Promise<OsActionResult> => {
      const reqId = reqIdRef.current++;
      return new Promise((resolve) => {
        osResolversRef.current.set(reqId, resolve);
        send({ type: 'OS_CMD', reqId, command });
      });
    },
    [send],
  );

  const powerOn = useCallback(() => {
    setUartLog('');
    setLastProbe(null);
    unlockAudio();
    send({ type: 'POWER_ON' });
  }, [send, unlockAudio]);

  const powerOff = useCallback(() => {
    send({ type: 'POWER_OFF' });
  }, [send]);

  const pause = useCallback(() => {
    send({ type: 'PAUSE' });
  }, [send]);

  const resume = useCallback(() => {
    send({ type: 'RESUME' });
  }, [send]);

  const step = useCallback(
    (count = 1) => {
      send({ type: 'STEP', count });
    },
    [send],
  );

  const hardReset = useCallback(() => {
    setUartLog('');
    setLastProbe(null);
    unlockAudio();
    send({ type: 'HARD_RESET' });
  }, [send, unlockAudio]);

  const clearUart = useCallback(() => {
    setUartLog('');
  }, []);

  const sendUartTx = useCallback(
    (text: string) => {
      send({ type: 'UART_RX', text });
    },
    [send],
  );

  const sendTouchEvent = useCallback(
    (x: number, y: number, state: TouchEventState) => {
      send({ type: 'TOUCH_EVENT', x, y, state });
    },
    [send],
  );

  const clearTrace = useCallback(() => {
    send({ type: 'CLEAR_TRACE' });
  }, [send]);

  const setCyclesPerTick = useCallback(
    (value: number) => {
      setCyclesPerTickState(value);
      send({ type: 'SET_SPEED', cyclesPerTick: value });
    },
    [send],
  );

  const probeBus = useCallback(
    (kind: 'READ' | 'WRITE', address: number, value = 0): Promise<ProbeResult> => {
      const reqId = reqIdRef.current++;
      return new Promise((resolve) => {
        probeResolversRef.current.set(reqId, resolve);
        send({ type: 'PROBE', reqId, kind, address, value });
      });
    },
    [send],
  );

  const readMemory = useCallback(
    (address: number, length = 256): Promise<MemWindowData> => {
      const reqId = reqIdRef.current++;
      return new Promise((resolve) => {
        memResolversRef.current.set(reqId, resolve);
        send({ type: 'READ_MEM', reqId, address, length });
      });
    },
    [send],
  );

  return {
    snapshot,
    osSnapshot,
    uartLog,
    frame,
    lastProbe,
    workerError,
    cyclesPerTick,
    crossOriginIsolatedHost,
    powerOn,
    powerOff,
    pause,
    resume,
    step,
    hardReset,
    clearUart,
    sendUartTx,
    sendTouchEvent,
    sendOsCommand,
    clearTrace,
    setCyclesPerTick,
    probeBus,
    readMemory,
  };
}
