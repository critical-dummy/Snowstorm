import { useEffect, useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../../../os/types';
import {
  OsBackIcon,
  OsCancelIcon,
  OsCellPhoneIcon,
  OsDialpadIcon,
  OsHistoryIcon,
  OsPhoneIcon,
} from '../OsIcons';

interface DialerAppProps {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
}

const KEYS = [
  ['1', ''],
  ['2', 'ABC'],
  ['3', 'DEF'],
  ['4', 'GHI'],
  ['5', 'JKL'],
  ['6', 'MNO'],
  ['7', 'PQRS'],
  ['8', 'TUV'],
  ['9', 'WXYZ'],
  ['*', ''],
  ['0', '+'],
  ['#', ''],
] as const;

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function DialerApp({ os, onCommand }: DialerAppProps) {
  const [tab, setTab] = useState<'keypad' | 'recents'>('keypad');
  const [digits, setDigits] = useState('114');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const activeCall = os.activeCall;

  useEffect(() => {
    if (!activeCall) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - activeCall.startedAtMs) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [activeCall]);

  const handleDigit = (d: string) => {
    setDigits((prev) => (prev.length >= 20 ? prev : prev + d));
    setStatusMsg(null);
    void onCommand({ type: 'DIAL_DTMF', digit: d });
  };

  const handleBackspace = () => {
    setDigits((prev) => prev.slice(0, -1));
  };

  const handleCall = async () => {
    const trimmed = digits.trim();
    if (!trimmed) {
      setStatusMsg('Enter a number first.');
      return;
    }
    const res = await onCommand({ type: 'DIAL_START', number: trimmed });
    setStatusMsg(res.ok ? null : res.message);
  };

  const handleEnd = async () => {
    await onCommand({ type: 'DIAL_END' });
    setStatusMsg(null);
  };

  const toggleProximity = () => {
    const next: 0 | 1 = os.sensor.proximity === 1 ? 0 : 1;
    void onCommand({ type: 'SENSOR_SET_TEST', sample: { proximity: next } });
  };

  // Active call UI with genuine Sensor Hub proximity dimming
  if (activeCall) {
    const near = activeCall.proximityNear || os.sensor.proximity === 1;
    return (
      <div className="flex-1 relative flex flex-col justify-between bg-[#080e16] text-white px-5 py-8 select-none">
        <div className="text-center space-y-2 pt-6">
          <div className="text-xs text-[#34d399] font-medium">
            {activeCall.carrier} · Connected (simulated radio)
          </div>
          <div className="text-3xl font-semibold tracking-tight tabular-nums">
            {activeCall.number}
          </div>
          <div className="text-sm text-[#94a3b8] tabular-nums">{formatElapsed(elapsedSec)}</div>
          <div className="text-[11px] text-[#64748b] pt-2 tabular-nums">
            Audio {os.audio.hostState} · Proximity {near ? 'near (1)' : 'far (0)'}
          </div>
        </div>

        <div className="flex flex-col items-center gap-4 pb-4">
          <button
            type="button"
            onClick={toggleProximity}
            className="h-11 px-4 rounded-xl bg-white/8 hover:bg-white/14 text-xs text-[#cbd5e1] cursor-pointer"
          >
            {near ? 'Move away from ear' : 'Simulate ear proximity'}
          </button>

          <button
            type="button"
            onClick={() => void handleEnd()}
            aria-label="End call"
            className="w-16 h-16 rounded-full bg-[#ef4444] hover:bg-[#dc2626] flex items-center justify-center text-white cursor-pointer transition-colors"
          >
            <OsCancelIcon className="w-6 h-6" />
          </button>
        </div>

        {/* Real ear-proximity blanking layer */}
        {near && (
          <div
            onClick={toggleProximity}
            role="button"
            tabIndex={0}
            aria-label="Proximity screen blanked, tap to release"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') toggleProximity();
            }}
            className="absolute inset-0 z-30 bg-black/95 flex flex-col items-center justify-center text-center px-6 cursor-pointer"
          >
            <OsCellPhoneIcon className="w-6 h-6 text-[#64748b] mb-2" />
            <div className="text-xs text-[#94a3b8]">Proximity sensor near</div>
            <div className="text-[11px] text-[#64748b] mt-1">
              Display blanked via Sensor Hub (0x1000_A000). Tap to lift.
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col bg-[#0b1019] text-white overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="text-sm font-semibold">Phone</h1>
          <div className="text-[11px] text-[#94a3b8]">
            {os.settings.airplaneMode
              ? 'Airplane mode'
              : os.telephony.registered
                ? `${os.telephony.operatorLabel} · ${os.telephony.signalBars}/4 bars`
                : os.telephony.simReady
                  ? 'Searching / Not registered'
                  : 'No Service (eSIM empty)'}
          </div>
        </div>
        <div className="flex gap-1 bg-white/5 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('keypad')}
            aria-label="Keypad"
            className={`h-8 px-3 rounded-lg inline-flex items-center gap-1.5 text-xs cursor-pointer ${
              tab === 'keypad' ? 'bg-[#1e293b] text-white' : 'text-[#94a3b8]'
            }`}
          >
            <OsDialpadIcon className="w-3.5 h-3.5" />
            <span>Keypad</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('recents')}
            aria-label="Recents"
            className={`h-8 px-3 rounded-lg inline-flex items-center gap-1.5 text-xs cursor-pointer ${
              tab === 'recents' ? 'bg-[#1e293b] text-white' : 'text-[#94a3b8]'
            }`}
          >
            <OsHistoryIcon className="w-3.5 h-3.5" />
            <span>Log</span>
          </button>
        </div>
      </div>

      {tab === 'keypad' ? (
        <div className="flex-1 flex flex-col justify-between px-5 py-4 overflow-y-auto">
          {/* Number readout */}
          <div className="text-center min-h-[60px] flex flex-col justify-center">
            <div className="flex items-center justify-center gap-2">
              <div className="text-2xl font-semibold tracking-wide tabular-nums min-h-[32px]">
                {digits || <span className="text-[#475569]">Enter number</span>}
              </div>
              {digits.length > 0 && (
                <button
                  type="button"
                  onClick={handleBackspace}
                  aria-label="Delete digit"
                  className="w-9 h-9 rounded-full hover:bg-white/10 flex items-center justify-center text-[#94a3b8] cursor-pointer"
                >
                  <OsBackIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {statusMsg && (
              <div className="text-[11px] text-[#f87171] mt-1">{statusMsg}</div>
            )}
            {!statusMsg && !os.telephony.registered && (
              <div className="text-[11px] text-[#fbbf24] mt-1">
                Emergency/AT test only until Be:Comm registers.
              </div>
            )}
          </div>

          {/* 3x4 DTMF Keypad */}
          <div className="grid grid-cols-3 gap-2.5 my-2">
            {KEYS.map(([d, sub]) => (
              <button
                key={d}
                type="button"
                onClick={() => handleDigit(d)}
                className="h-14 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] active:bg-[#273549] flex flex-col items-center justify-center cursor-pointer transition-colors"
              >
                <span className="text-xl font-semibold leading-none tabular-nums">{d}</span>
                {sub && <span className="text-[9px] text-[#94a3b8] mt-1 tracking-wider">{sub}</span>}
              </button>
            ))}
          </div>

          {/* Call button */}
          <div className="flex justify-center pt-2">
            <button
              type="button"
              onClick={() => void handleCall()}
              aria-label="Place call"
              className="h-14 w-14 rounded-full bg-[#10b981] hover:bg-[#059669] active:scale-95 text-[#052318] flex items-center justify-center cursor-pointer transition-all"
            >
              <OsPhoneIcon className="w-6 h-6" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
          {os.callLog.length === 0 ? (
            <div className="text-center text-xs text-[#64748b] py-12">
              No call records in /data yet.
            </div>
          ) : (
            os.callLog.map((entry) => (
              <div
                key={entry.id}
                className="rounded-2xl bg-[#151d2b] px-3.5 py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white tabular-nums truncate">
                    {entry.number}
                  </div>
                  <div className="text-[11px] text-[#94a3b8] truncate">
                    {entry.direction === 'BLOCKED' ? 'Blocked' : `${entry.durationSec}s`} · {entry.note}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDigits(entry.number);
                    setTab('keypad');
                  }}
                  aria-label={`Dial ${entry.number}`}
                  className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#34d399] cursor-pointer shrink-0"
                >
                  <OsPhoneIcon className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
