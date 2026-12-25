import { useRef } from 'react';
import type { OsCommand, OsSnapshot } from '../../os/types';
import {
  OsAirplaneIcon,
  OsBrightnessIcon,
  OsFlashlightIcon,
  OsTowerIcon,
  OsVolumeIcon,
  OsVolumeOffIcon,
  WifiArcsSvg,
} from './OsIcons';

interface QuickSettingsShadeProps {
  os: OsSnapshot;
  onClose: () => void;
  onCommand: (cmd: OsCommand) => void;
}

export function QuickSettingsShade({ os, onClose, onCommand }: QuickSettingsShadeProps) {
  const startY = useRef<number | null>(null);

  const wifiActive = os.wifi.powered && !os.settings.airplaneMode;
  const wifiSubtitle = os.settings.airplaneMode
    ? 'Off'
    : !os.wifi.powered
      ? 'Off'
      : os.wifi.activeSsid
        ? os.wifi.hostOnline
          ? os.wifi.activeSsid
          : 'Host offline'
        : 'Ready';

  const cellActive = !os.settings.airplaneMode && os.telephony.registered;
  const audioMuted = os.audio.muted;

  return (
    <div
      className="absolute inset-0 z-30 flex flex-col bg-[#0b0f17]/95 backdrop-blur-xl text-[#e5e9f0] transition-opacity duration-150"
      role="region"
      aria-label="Quick Settings"
      onPointerDown={(e) => {
        startY.current = e.clientY;
      }}
      onPointerUp={(e) => {
        if (startY.current !== null && e.clientY - startY.current < -36) {
          onClose();
        }
        startY.current = null;
      }}
    >
      {/* Header */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between text-xs border-b border-white/10">
        <div className="flex items-center gap-2 tabular-nums">
          <span className="font-semibold">{os.rtc.timeHHMMSS}</span>
          <span className="text-[#94a3b8]">·</span>
          <span className="text-[#94a3b8]">{os.rtc.isoDate}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#38bdf8] font-medium px-2 py-1 hover:opacity-80 cursor-pointer whitespace-nowrap"
        >
          Done
        </button>
      </div>

      {/* Scrollable shade body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {/* Quick Settings 2-column hardware tiles */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onCommand({ type: 'WIFI_SET_POWER', enabled: !os.wifi.powered })}
            className={`min-h-[56px] px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
              wifiActive
                ? 'bg-[#38bdf8] text-[#081018]'
                : 'bg-[#1a2230] text-[#e5e9f0] hover:bg-[#222c3e]'
            }`}
          >
            <WifiArcsSvg
              powered={os.wifi.powered}
              linkUp={os.wifi.linkUp}
              connected={os.wifi.state === 'CONNECTED'}
              className="w-4 h-4 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Wi-Fi</div>
              <div className={`text-[11px] truncate ${wifiActive ? 'text-[#0b2333]' : 'text-[#94a3b8]'}`}>
                {wifiSubtitle}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onCommand({ type: 'LAUNCH_APP', packageName: 'com.snowstrom.settings' })}
            className={`min-h-[56px] px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
              cellActive
                ? 'bg-[#22c55e] text-[#07150c]'
                : 'bg-[#1a2230] text-[#e5e9f0] hover:bg-[#222c3e]'
            }`}
          >
            <OsTowerIcon className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Be:Comm</div>
              <div className={`text-[11px] truncate ${cellActive ? 'text-[#0d2c19]' : 'text-[#94a3b8]'}`}>
                {os.telephony.operatorLabel}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onCommand({ type: 'AUDIO_SET_MUTE', muted: !audioMuted })}
            className={`min-h-[56px] px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
              !audioMuted
                ? 'bg-[#1e293b] text-[#e5e9f0] ring-1 ring-[#38bdf8]/40'
                : 'bg-[#1a2230] text-[#94a3b8] hover:bg-[#222c3e]'
            }`}
          >
            {audioMuted ? (
              <OsVolumeOffIcon className="w-4 h-4 shrink-0" />
            ) : (
              <OsVolumeIcon className="w-4 h-4 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{audioMuted ? 'Muted' : 'Sound'}</div>
              <div className="text-[11px] truncate text-[#94a3b8] tabular-nums">
                {os.audio.volume}% · {os.audio.hostState}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              onCommand({ type: 'SETTINGS_UPDATE', patch: { airplaneMode: !os.settings.airplaneMode } })
            }
            className={`min-h-[56px] px-3 py-2.5 rounded-2xl flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
              os.settings.airplaneMode
                ? 'bg-[#f59e0b] text-[#1a1102]'
                : 'bg-[#1a2230] text-[#e5e9f0] hover:bg-[#222c3e]'
            }`}
          >
            <OsAirplaneIcon className="w-4 h-4 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Airplane</div>
              <div className={`text-[11px] truncate ${os.settings.airplaneMode ? 'text-[#3d2904]' : 'text-[#94a3b8]'}`}>
                {os.settings.airplaneMode ? 'Radios off' : 'Off'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              onCommand({ type: 'SETTINGS_UPDATE', patch: { flashlight: !os.settings.flashlight } })
            }
            className={`min-h-[52px] px-3 py-2 rounded-2xl flex items-center gap-2.5 text-left transition-colors cursor-pointer col-span-2 ${
              os.settings.flashlight
                ? 'bg-[#f8fafc] text-[#0f172a]'
                : 'bg-[#1a2230] text-[#e5e9f0] hover:bg-[#222c3e]'
            }`}
          >
            <OsFlashlightIcon className="w-4 h-4 shrink-0" />
            <span className="text-xs font-semibold">Flashlight</span>
            <span className={`ml-auto text-[11px] ${os.settings.flashlight ? 'text-[#334155]' : 'text-[#94a3b8]'}`}>
              {os.settings.flashlight ? 'On' : 'Off'}
            </span>
          </button>
        </div>

        {/* Display brightness slider (ALS auto-brightness aware) */}
        <div className="bg-[#151b26] rounded-2xl px-3.5 py-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#cbd5e1]">
              <OsBrightnessIcon className="w-3.5 h-3.5" />
              <span>Brightness</span>
            </span>
            <div className="flex items-center gap-2 text-[11px] text-[#94a3b8] tabular-nums">
              <span>{os.sensor.alsLux} lux</span>
              <span>·</span>
              <button
                type="button"
                onClick={() =>
                  onCommand({
                    type: 'SETTINGS_UPDATE',
                    patch: { autoBrightness: !os.settings.autoBrightness },
                  })
                }
                className={`cursor-pointer font-medium ${os.settings.autoBrightness ? 'text-[#38bdf8]' : 'text-[#94a3b8]'}`}
              >
                Auto {os.settings.autoBrightness ? 'on' : 'off'}
              </button>
            </div>
          </div>
          <input
            type="range"
            min={15}
            max={100}
            value={os.settings.brightness}
            aria-label="Screen brightness"
            onChange={(e) =>
              onCommand({
                type: 'SETTINGS_UPDATE',
                patch: { brightness: Number(e.target.value), autoBrightness: false },
              })
            }
            className="w-full accent-[#38bdf8]"
          />
        </div>

        {/* Notifications */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs px-1">
            <span className="font-semibold text-[#cbd5e1]">
              Notifications ({os.notifications.length})
            </span>
            {os.notifications.length > 0 && (
              <button
                type="button"
                onClick={() => onCommand({ type: 'NOTIF_CLEAR_ALL' })}
                className="text-[11px] text-[#38bdf8] cursor-pointer hover:opacity-80"
              >
                Clear all
              </button>
            )}
          </div>

          {os.notifications.length === 0 ? (
            <div className="text-xs text-[#64748b] text-center py-6 bg-[#131823] rounded-2xl">
              No notifications
            </div>
          ) : (
            <div className="space-y-2">
              {os.notifications.slice(0, 8).map((n) => (
                <div key={n.id} className="bg-[#151b26] rounded-2xl px-3.5 py-2.5 border border-white/5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#e5e9f0] truncate">{n.title}</span>
                    <span className="text-[10px] text-[#64748b] tabular-nums shrink-0">
                      {new Date(n.timestampMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94a3b8] mt-0.5 leading-snug break-words">{n.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Swipe-up grab handle */}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close Quick Settings"
        className="h-8 shrink-0 flex items-center justify-center cursor-pointer"
      >
        <span className="w-12 h-1 rounded-full bg-white/30" />
      </button>
    </div>
  );
}
