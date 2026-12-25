import { useRef } from 'react';
import type { OsSnapshot } from '../../os/types';
import { OsAirplaneIcon, OsPlugIcon, SignalBarsSvg, WifiArcsSvg } from './OsIcons';

interface StatusBarProps {
  os: OsSnapshot;
  onOpenShade: () => void;
  onPanelTouch?: (normX: number, normY: number, state: 0 | 1 | 2) => void;
}

export function StatusBar({ os, onOpenShade, onPanelTouch }: StatusBarProps) {
  const dragStartY = useRef<number | null>(null);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartY.current = e.clientY;
    onPanelTouch?.(0.5, 0.02, 1);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    onPanelTouch?.(0.5, 0.14, 0);
    if (dragStartY.current !== null && e.clientY - dragStartY.current > 12) {
      onOpenShade();
    }
    dragStartY.current = null;
  };

  const carrier = os.settings.airplaneMode
    ? 'Airplane'
    : os.telephony.operatorLabel;

  const hasCell = !os.battery.present;
  const pct = os.battery.socPct;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Open Quick Settings"
      onClick={onOpenShade}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onOpenShade();
      }}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className="h-8 px-3.5 shrink-0 flex items-center justify-between gap-2 bg-[#0a0d14]/90 backdrop-blur-md text-[11px] text-[#e5e9f0] select-none cursor-pointer border-b border-white/5"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-semibold tabular-nums whitespace-nowrap">{os.rtc.timeHHMM}</span>
        <span className="text-[#94a3b8] truncate">{carrier}</span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {os.settings.airplaneMode ? (
          <OsAirplaneIcon className="w-3.5 h-3.5 text-[#f59e0b]" />
        ) : (
          <>
            <WifiArcsSvg
              powered={os.wifi.powered}
              linkUp={os.wifi.linkUp}
              connected={os.wifi.state === 'CONNECTED'}
            />
            <SignalBarsSvg bars={os.telephony.signalBars} />
          </>
        )}
        <span className="inline-flex items-center gap-0.5 text-[#cbd5e1] tabular-nums">
          {!hasCell && pct !== null ? (
            <span>{pct}%</span>
          ) : (
            <OsPlugIcon className="w-3 h-3 text-[#94a3b8]" />
          )}
        </span>
      </div>
    </div>
  );
}
