import { useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../../../os/types';
import type { VirtualCellMode } from '../../../soc/baseband';
import {
  OsBackIcon,
  OsBrightnessIcon,
  OsChevronRightIcon,
  OsInfoIcon,
  OsRefreshIcon,
  OsTowerIcon,
  OsVolumeIcon,
  OsVolumeOffIcon,
  WifiArcsSvg,
} from '../OsIcons';

type SettingsSection = 'root' | 'wifi' | 'sim' | 'audio' | 'sensors' | 'about';

interface SettingsAppProps {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
}

const CELL_MODES: VirtualCellMode[] = ['HOME', 'ROAMING', 'SEARCHING', 'NO_SERVICE', 'DENIED'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

export function SettingsApp({ os, onCommand }: SettingsAppProps) {
  const [section, setSection] = useState<SettingsSection>('root');
  const [selectedSsid, setSelectedSsid] = useState<string>('');
  const [psk, setPsk] = useState('');
  const [activationCode, setActivationCode] = useState('BECOMM-2026-0001');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const runAction = async (cmd: OsCommand) => {
    const res = await onCommand(cmd);
    setFeedback({ ok: res.ok, text: res.message });
    return res;
  };

  const openSection = (next: SettingsSection) => {
    setSection(next);
    setFeedback(null);
    setConfirmReset(false);
  };

  const titleMap: Record<SettingsSection, string> = {
    root: 'Settings',
    wifi: 'Wi-Fi',
    sim: 'SIM & Be:Comm',
    audio: 'Sound & Audio',
    sensors: 'Display & Sensors',
    about: 'About Phone',
  };

  return (
    <div className="flex-1 flex flex-col bg-[#0b1019] text-white overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/5 flex items-center gap-2 shrink-0">
        {section !== 'root' && (
          <button
            type="button"
            onClick={() => openSection('root')}
            aria-label="Back to Settings"
            className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-[#cbd5e1] cursor-pointer"
          >
            <OsBackIcon className="w-4 h-4" />
          </button>
        )}
        <h1 className="text-sm font-semibold">{titleMap[section]}</h1>
      </div>

      {feedback && (
        <div
          className={`mx-3 mt-2.5 px-3 py-2 rounded-xl text-[11px] shrink-0 ${
            feedback.ok
              ? 'bg-[#064e3b]/40 text-[#6ee7b7]'
              : 'bg-[#7f1d1d]/30 text-[#fca5a5]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5">
        {/* ROOT MENU */}
        {section === 'root' && (
          <>
            <button
              type="button"
              onClick={() => openSection('wifi')}
              className="w-full px-3.5 py-3.5 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between gap-3 cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <WifiArcsSvg
                  powered={os.wifi.powered}
                  linkUp={os.wifi.linkUp}
                  connected={os.wifi.state === 'CONNECTED'}
                  className="w-5 h-5 text-[#38bdf8] shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Wi-Fi</div>
                  <div className="text-[11px] text-[#94a3b8] truncate">
                    {os.wifi.state === 'CONNECTED'
                      ? `${os.wifi.activeSsid} · ${os.wifi.linkUp ? 'Online' : 'Offline'}`
                      : os.wifi.powered
                        ? 'Disconnected'
                        : 'Off'}
                  </div>
                </div>
              </div>
              <OsChevronRightIcon className="w-3.5 h-3.5 text-[#64748b]" />
            </button>

            <button
              type="button"
              onClick={() => openSection('sim')}
              className="w-full px-3.5 py-3.5 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between gap-3 cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <OsTowerIcon className="w-5 h-5 text-[#34d399] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">SIM &amp; Be:Comm</div>
                  <div className="text-[11px] text-[#94a3b8] truncate">
                    {os.esim.hasProfile ? `${os.telephony.operatorLabel} · ${os.esim.iccid}` : 'No eSIM profile'}
                  </div>
                </div>
              </div>
              <OsChevronRightIcon className="w-3.5 h-3.5 text-[#64748b]" />
            </button>

            <button
              type="button"
              onClick={() => openSection('audio')}
              className="w-full px-3.5 py-3.5 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between gap-3 cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                {os.audio.muted ? (
                  <OsVolumeOffIcon className="w-5 h-5 text-[#f59e0b] shrink-0" />
                ) : (
                  <OsVolumeIcon className="w-5 h-5 text-[#f59e0b] shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Sound &amp; Audio</div>
                  <div className="text-[11px] text-[#94a3b8] truncate tabular-nums">
                    {os.audio.muted ? 'Muted' : `${os.audio.volume}%`} · {os.audio.sampleRate} Hz · {os.audio.hostState}
                  </div>
                </div>
              </div>
              <OsChevronRightIcon className="w-3.5 h-3.5 text-[#64748b]" />
            </button>

            <button
              type="button"
              onClick={() => openSection('sensors')}
              className="w-full px-3.5 py-3.5 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between gap-3 cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <OsBrightnessIcon className="w-5 h-5 text-[#a78bfa] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">Display &amp; Sensors</div>
                  <div className="text-[11px] text-[#94a3b8] truncate tabular-nums">
                    {os.settings.brightness}% · {os.sensor.alsLux} lux · {os.sensor.source}
                  </div>
                </div>
              </div>
              <OsChevronRightIcon className="w-3.5 h-3.5 text-[#64748b]" />
            </button>

            <button
              type="button"
              onClick={() => openSection('about')}
              className="w-full px-3.5 py-3.5 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between gap-3 cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <OsInfoIcon className="w-5 h-5 text-[#94a3b8] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold">About Phone</div>
                  <div className="text-[11px] text-[#94a3b8] truncate">
                    Snowstrom OS · SnowBoard-M1 (ARM64)
                  </div>
                </div>
              </div>
              <OsChevronRightIcon className="w-3.5 h-3.5 text-[#64748b]" />
            </button>
          </>
        )}

        {/* WI-FI */}
        {section === 'wifi' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">WLAN Controller (0x1000_8000)</span>
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'WIFI_SET_POWER', enabled: !os.wifi.powered })}
                  className={`h-8 px-3 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    os.wifi.powered ? 'bg-[#38bdf8] text-[#061826]' : 'bg-white/10 text-[#cbd5e1]'
                  }`}
                >
                  {os.wifi.powered ? 'On' : 'Off'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] text-[#94a3b8] tabular-nums">
                <div>State: <span className="text-[#e2e8f0]">{os.wifi.state}</span></div>
                <div>Host link: <span className={os.wifi.hostOnline ? 'text-[#34d399]' : 'text-[#fbbf24]'}>{os.wifi.hostOnline ? 'Online' : 'Offline'}</span></div>
                <div>IPv4: <span className="text-[#e2e8f0]">{os.wifi.ipAddr ?? '—'}</span></div>
                <div>Scans: <span className="text-[#e2e8f0]">{os.wifi.scanCount}</span></div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={!os.wifi.powered}
                  onClick={() => void runAction({ type: 'WIFI_SCAN' })}
                  className="flex-1 h-9 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <OsRefreshIcon className="w-3.5 h-3.5" />
                  <span>Scan APs</span>
                </button>
                {os.wifi.state === 'CONNECTED' && (
                  <button
                    type="button"
                    onClick={() => void runAction({ type: 'WIFI_DISCONNECT' })}
                    className="h-9 px-3 rounded-xl bg-[#7f1d1d]/40 text-xs text-[#fca5a5] cursor-pointer"
                  >
                    Disconnect
                  </button>
                )}
              </div>
            </div>

            {os.scannedAps.length > 0 && (
              <div className="space-y-1.5">
                {os.scannedAps.map((ap) => {
                  const active = os.wifi.activeSsid === ap.ssid && os.wifi.state === 'CONNECTED';
                  const picked = selectedSsid === ap.ssid;
                  return (
                    <button
                      key={ap.bssid}
                      type="button"
                      onClick={() => {
                        setSelectedSsid(ap.ssid);
                        setFeedback(null);
                      }}
                      className={`w-full px-3.5 py-2.5 rounded-2xl text-left flex items-center justify-between cursor-pointer border ${
                        picked || active
                          ? 'bg-[#1e293b] border-[#38bdf8]/50'
                          : 'bg-[#151d2b] border-transparent hover:bg-[#1a2436]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{ap.ssid}</div>
                        <div className="text-[11px] text-[#94a3b8] tabular-nums">
                          {ap.security} · Ch {ap.channel} · {ap.rssiDbm} dBm
                        </div>
                      </div>
                      <span className="text-[11px] text-[#38bdf8] shrink-0">
                        {active ? 'Connected' : picked ? 'Selected' : 'Select'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {selectedSsid && (
              <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2">
                <div className="text-xs font-medium">Connect to {selectedSsid}</div>
                <input
                  type="password"
                  value={psk}
                  onChange={(e) => setPsk(e.target.value)}
                  placeholder="WPA2/WPA3 PSK (leave empty for Open)"
                  className="w-full h-10 px-3 rounded-xl bg-[#0b1019] text-xs text-white placeholder-[#64748b] focus:outline-none focus:ring-1 focus:ring-[#38bdf8]"
                />
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'WIFI_CONNECT', ssid: selectedSsid, psk })}
                  className="w-full h-10 rounded-xl bg-[#38bdf8] hover:bg-[#0ea5e9] text-[#061826] text-xs font-semibold cursor-pointer"
                >
                  Authenticate &amp; connect
                </button>
              </div>
            )}
          </div>
        )}

        {/* SIM & BE:COMM */}
        {section === 'sim' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2 text-[11px]">
              <div className="text-xs font-semibold text-white">eSIM Secure Element (0x1000_7000)</div>
              <div className="grid grid-cols-1 gap-1 text-[#94a3b8] tabular-nums">
                <div>State: <span className="text-white">{os.esim.profileState}</span></div>
                <div>Carrier: <span className="text-white">{os.esim.carrier ?? 'No Service'}</span></div>
                <div>ICCID: <span className="text-white">{os.esim.iccid ?? '—'}</span></div>
                <div>IMSI: <span className="text-white">{os.esim.imsi ?? '—'}</span></div>
                <div>NVRAM: <span className="text-white">{os.esim.persistenceState}</span></div>
              </div>
              {os.esim.hasProfile ? (
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'ESIM_DELETE' })}
                  className="w-full h-9 rounded-xl bg-[#7f1d1d]/40 hover:bg-[#7f1d1d]/60 text-[#fca5a5] text-xs font-medium cursor-pointer"
                >
                  Delete eSIM profile
                </button>
              ) : (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={activationCode}
                    onChange={(e) => setActivationCode(e.target.value)}
                    placeholder="BECOMM-2026-0001"
                    className="w-full h-10 px-3 rounded-xl bg-[#0b1019] text-xs text-white placeholder-[#64748b] focus:outline-none focus:ring-1 focus:ring-[#34d399]"
                  />
                  <button
                    type="button"
                    onClick={() => void runAction({ type: 'ESIM_PROVISION', activationCode })}
                    className="w-full h-10 rounded-xl bg-[#10b981] hover:bg-[#059669] text-[#052318] text-xs font-semibold cursor-pointer"
                  >
                    Activate Be:Comm eSIM
                  </button>
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2 text-[11px]">
              <div className="text-xs font-semibold text-white">Baseband Radio (0x1000_6000)</div>
              <div className="grid grid-cols-2 gap-1 text-[#94a3b8] tabular-nums">
                <div>SIM ready: <span className="text-white">{os.telephony.simReady ? 'Yes' : 'No'}</span></div>
                <div>Registered: <span className="text-white">{os.telephony.registered ? 'Yes' : 'No'}</span></div>
                <div>RSSI: <span className="text-white">{os.telephony.rssiDbm !== null ? `${os.telephony.rssiDbm} dBm` : '—'}</span></div>
                <div>AT cmds: <span className="text-white">{os.baseband.cmdCount}</span></div>
              </div>
              <label className="block text-[11px] text-[#94a3b8] pt-1">
                Virtual cell environment
                <select
                  value={os.telephony.cellMode}
                  onChange={(e) =>
                    void runAction({
                      type: 'MODEM_SET_CELL_MODE',
                      mode: e.target.value as VirtualCellMode,
                    })
                  }
                  className="mt-1 w-full h-9 px-2.5 rounded-xl bg-[#0b1019] text-xs text-white focus:outline-none focus:ring-1 focus:ring-[#34d399]"
                >
                  {CELL_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}

        {/* SOUND & AUDIO */}
        {section === 'audio' && (
          <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">I2S PCM DSP (0x1000_9000)</span>
              <span className="text-[11px] text-[#94a3b8]">{os.audio.hostState}</span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-[#cbd5e1] tabular-nums">
                <span>Master volume</span>
                <span>{os.audio.muted ? 'Muted' : `${os.audio.volume}%`}</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={os.audio.volume}
                onChange={(e) => void onCommand({ type: 'AUDIO_SET_VOLUME', volume: Number(e.target.value) })}
                className="w-full accent-[#f59e0b]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void runAction({ type: 'AUDIO_SET_MUTE', muted: !os.audio.muted })}
                className="h-9 rounded-xl bg-white/10 hover:bg-white/15 text-xs cursor-pointer"
              >
                {os.audio.muted ? 'Unmute' : 'Mute'}
              </button>
              <button
                type="button"
                onClick={() => void runAction({ type: 'AUDIO_PLAY_TEST_TONE', freqHz: 660, durationMs: 140 })}
                className="h-9 rounded-xl bg-[#f59e0b] hover:bg-[#d97706] text-[#1c1202] text-xs font-semibold cursor-pointer"
              >
                Play test tone
              </button>
            </div>

            <div className="flex gap-2">
              {([44100, 48000] as const).map((sr) => (
                <button
                  key={sr}
                  type="button"
                  onClick={() => void runAction({ type: 'AUDIO_SET_SAMPLE_RATE', sampleRate: sr })}
                  className={`flex-1 h-9 rounded-xl text-xs tabular-nums cursor-pointer ${
                    os.audio.sampleRate === sr ? 'bg-[#1e293b] text-[#f59e0b]' : 'bg-white/5 text-[#94a3b8]'
                  }`}
                >
                  {sr} Hz
                </button>
              ))}
            </div>

            <div className="text-[11px] text-[#94a3b8] tabular-nums grid grid-cols-2 gap-1">
              <div>Bit depth: <span className="text-white">{os.audio.bitDepth}-bit</span></div>
              <div>Underruns: <span className="text-white">{os.audio.underrunCount}</span></div>
              <div>Frames: <span className="text-white">{os.audio.framesPlayed}</span></div>
              <div>Ring avail: <span className="text-white">{os.audio.availBytes} B</span></div>
            </div>
          </div>
        )}

        {/* DISPLAY & SENSORS */}
        {section === 'sensors' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Brightness</span>
                <button
                  type="button"
                  onClick={() =>
                    void onCommand({
                      type: 'SETTINGS_UPDATE',
                      patch: { autoBrightness: !os.settings.autoBrightness },
                    })
                  }
                  className={`h-7 px-2.5 rounded-lg text-[11px] cursor-pointer ${
                    os.settings.autoBrightness ? 'bg-[#a78bfa] text-[#170f2e]' : 'bg-white/10 text-[#cbd5e1]'
                  }`}
                >
                  ALS auto: {os.settings.autoBrightness ? 'On' : 'Off'}
                </button>
              </div>
              <input
                type="range"
                min={15}
                max={100}
                value={os.settings.brightness}
                onChange={(e) =>
                  void onCommand({
                    type: 'SETTINGS_UPDATE',
                    patch: { brightness: Number(e.target.value), autoBrightness: false },
                  })
                }
                className="w-full accent-[#a78bfa]"
              />
            </div>

            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2 text-[11px] tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white">Sensor Hub (0x1000_A000)</span>
                <span className="text-[#a78bfa]">{os.sensor.source}</span>
              </div>
              <div className="text-[#94a3b8]">
                Accel: <span className="text-white">{os.sensor.accel.x.toFixed(2)}, {os.sensor.accel.y.toFixed(2)}, {os.sensor.accel.z.toFixed(2)} m/s²</span>
              </div>
              <div className="text-[#94a3b8]">
                Gyro: <span className="text-white">{os.sensor.gyro.x.toFixed(1)}, {os.sensor.gyro.y.toFixed(1)}, {os.sensor.gyro.z.toFixed(1)} °/s</span>
              </div>
              <div className="text-[#94a3b8]">
                ALS: <span className="text-white">{os.sensor.alsLux} lux</span> · Proximity: <span className="text-white">{os.sensor.proximity === 1 ? 'Near (1)' : 'Far (0)'}</span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 pt-2">
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'SENSOR_SET_TEST', sample: { accelX: 3.2, accelY: 0, accelZ: 9.27 } })}
                  className="h-9 rounded-xl bg-white/8 hover:bg-white/14 text-[11px] cursor-pointer"
                >
                  Tilt right
                </button>
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'SENSOR_SET_TEST', sample: { lux: os.sensor.alsLux > 100 ? 20 : 1200 } })}
                  className="h-9 rounded-xl bg-white/8 hover:bg-white/14 text-[11px] cursor-pointer"
                >
                  Toggle lux
                </button>
                <button
                  type="button"
                  onClick={() => void runAction({ type: 'SENSOR_SET_TEST', sample: { proximity: os.sensor.proximity === 1 ? 0 : 1 } })}
                  className="h-9 rounded-xl bg-white/8 hover:bg-white/14 text-[11px] cursor-pointer"
                >
                  Near/Far
                </button>
              </div>
              <button
                type="button"
                onClick={() => void runAction({ type: 'SENSOR_RESET_DEFAULTS' })}
                className="w-full h-8 rounded-xl bg-white/5 hover:bg-white/10 text-[11px] text-[#cbd5e1] cursor-pointer"
              >
                Reset to baseline (+9.81 m/s²)
              </button>
            </div>
          </div>
        )}

        {/* ABOUT PHONE */}
        {section === 'about' && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-1.5 text-[11px] tabular-nums">
              <div className="text-xs font-semibold text-white mb-1">Device info</div>
              <div className="text-[#94a3b8]">OS: <span className="text-white">Snowstrom OS (Phase 6 · AOSP 4-Tier)</span></div>
              <div className="text-[#94a3b8]">Hardware: <span className="text-white">SnowBoard-M1 ARM64</span></div>
              <div className="text-[#94a3b8]">Display: <span className="text-white">{os.displayWidth}×{os.displayHeight} ({os.surfaceFrames} frames)</span></div>
              <div className="text-[#94a3b8]">DTB: <span className="text-white">{os.dtbSummary.valid ? `valid · ${os.dtbSummary.totalSize} B` : 'invalid'}</span></div>
              <div className="text-[#94a3b8]">Binder tx: <span className="text-white">{os.binderTxCount}</span> · Tasks: <span className="text-white">{os.tasks.length}</span></div>
            </div>

            <div className="rounded-2xl bg-[#151d2b] p-3.5 space-y-2 text-[11px] tabular-nums">
              <div className="text-xs font-semibold text-white">SNFS Partitions (UFS / IndexedDB)</div>
              {os.partitions.map((p) => (
                <div key={p.mount} className="flex items-center justify-between text-[#cbd5e1]">
                  <span>{p.mount} ({p.readOnly ? 'ro' : 'rw'})</span>
                  <span className="text-[#94a3b8]">
                    {formatBytes(p.usedBytes)} / {formatBytes(p.sizeBytes)}
                  </span>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void onCommand({ type: 'SET_RAW_FB_MODE', enabled: true })}
              className="w-full h-10 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium cursor-pointer"
            >
              Inspect raw GPU2D framebuffer
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="w-full h-10 rounded-xl bg-[#7f1d1d]/30 hover:bg-[#7f1d1d]/50 text-[#fca5a5] text-xs font-medium cursor-pointer"
              >
                Factory reset (/data &amp; eSIM)
              </button>
            ) : (
              <div className="rounded-2xl bg-[#7f1d1d]/30 border border-[#ef4444]/40 p-3 space-y-2">
                <div className="text-[11px] text-[#fca5a5]">
                  Wipe /data partition, SMS, call log, and Be:Comm eSIM profile?
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="flex-1 h-9 rounded-xl bg-white/10 text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void runAction({ type: 'FACTORY_RESET' })}
                    className="flex-1 h-9 rounded-xl bg-[#ef4444] text-white text-xs font-semibold cursor-pointer"
                  >
                    Erase all
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
