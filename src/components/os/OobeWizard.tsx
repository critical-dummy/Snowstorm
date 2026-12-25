import { useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../../os/types';
import { OsCheckIcon, OsRefreshIcon, WifiArcsSvg } from './OsIcons';

interface OobeWizardProps {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
}

export function OobeWizard({ os, onCommand }: OobeWizardProps) {
  const [step, setStep] = useState<'welcome' | 'wifi' | 'esim' | 'done'>('welcome');
  const [selectedSsid, setSelectedSsid] = useState<string | null>(null);
  const [psk, setPsk] = useState('');
  const [wifiMsg, setWifiMsg] = useState<string | null>(null);
  const [esimCode, setEsimCode] = useState('');
  const [esimMsg, setEsimMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleWifiConnect = async (ssid: string, security: 'OPEN' | 'WPA2' | 'WPA3') => {
    setBusy(true);
    setWifiMsg(null);
    const res = await onCommand({ type: 'WIFI_CONNECT', ssid, psk: security === 'OPEN' ? '' : psk });
    setBusy(false);
    setWifiMsg(res.message);
    if (res.ok) {
      setSelectedSsid(null);
      setPsk('');
    }
  };

  const handleEsimActivate = async () => {
    if (!esimCode.trim()) return;
    setBusy(true);
    setEsimMsg(null);
    const res = await onCommand({ type: 'ESIM_PROVISION', activationCode: esimCode.trim() });
    setBusy(false);
    setEsimMsg(res.message);
  };

  return (
    <div className="flex-1 flex flex-col bg-[#0c111b] text-[#e5e9f0] overflow-hidden">
      {/* Progress indicator */}
      <div className="px-5 pt-4 pb-2 flex items-center gap-1.5">
        {(['welcome', 'wifi', 'esim', 'done'] as const).map((s, idx) => {
          const curIdx = ['welcome', 'wifi', 'esim', 'done'].indexOf(step);
          return (
            <div
              key={s}
              className={`h-1 flex-1 rounded-full transition-colors ${
                idx <= curIdx ? 'bg-[#38bdf8]' : 'bg-white/15'
              }`}
            />
          );
        })}
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col">
        {step === 'welcome' && (
          <div className="flex-1 flex flex-col justify-between">
            <div className="pt-8 space-y-4">
              <div className="text-[11px] font-medium text-[#38bdf8]">Snowstrom OS 1.0</div>
              <h1 className="text-2xl font-semibold leading-tight text-white">
                Welcome to Snowstrom
              </h1>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                Running natively on SnowBoard-M1 hardware registers with persistent UFS storage.
              </p>

              <div className="pt-4 space-y-2 text-xs text-[#cbd5e1] border-t border-white/10 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Processor</span>
                  <span>ARM64 SMP · {os.dtbSummary.cpuCount} cores</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Display</span>
                  <span>{os.displayWidth}×{os.displayHeight} RGBA</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Partitions</span>
                  <span>/system · /vendor · /data</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Storage</span>
                  <span>{os.storage.persistentBacking ? 'IndexedDB' : 'Volatile RAM'}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStep('wifi')}
              className="w-full h-12 rounded-2xl bg-[#38bdf8] text-[#06121b] font-semibold text-sm cursor-pointer hover:opacity-95"
            >
              Get started
            </button>
          </div>
        )}

        {step === 'wifi' && (
          <div className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">Connect to Wi-Fi</h2>
                <button
                  type="button"
                  onClick={() => void onCommand({ type: 'WIFI_SCAN' })}
                  aria-label="Scan Wi-Fi"
                  className="h-9 px-2.5 inline-flex items-center gap-1.5 text-xs text-[#38bdf8] rounded-xl bg-[#161f2e] cursor-pointer"
                >
                  <OsRefreshIcon className="w-3.5 h-3.5" />
                  <span>Scan</span>
                </button>
              </div>
              <p className="text-xs text-[#94a3b8]">
                Virtual AP scan from 0x1000_8000 · Host link {os.wifi.hostOnline ? 'online' : 'offline'}.
              </p>

              <div className="space-y-2 pt-1">
                {os.scannedAps.map((ap) => {
                  const isConnected = os.wifi.activeSsid === ap.ssid;
                  const isExpanded = selectedSsid === ap.ssid;
                  return (
                    <div key={ap.ssid} className="bg-[#151d2b] rounded-2xl p-3 border border-white/5">
                      <button
                        type="button"
                        onClick={() => {
                          if (ap.security === 'OPEN') {
                            void handleWifiConnect(ap.ssid, 'OPEN');
                          } else {
                            setSelectedSsid(isExpanded ? null : ap.ssid);
                            setWifiMsg(null);
                          }
                        }}
                        className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <WifiArcsSvg powered linkUp={isConnected && os.wifi.hostOnline} connected={isConnected} />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-white truncate">{ap.ssid}</div>
                            <div className="text-[11px] text-[#94a3b8] tabular-nums">
                              {ap.security} · ch{ap.channel} · {ap.rssiDbm} dBm
                            </div>
                          </div>
                        </div>
                        {isConnected && <OsCheckIcon className="w-4 h-4 text-[#22c55e] shrink-0" />}
                      </button>

                      {isExpanded && ap.security !== 'OPEN' && (
                        <div className="mt-3 pt-2.5 border-t border-white/10 space-y-2">
                          <input
                            type="password"
                            value={psk}
                            onChange={(e) => setPsk(e.target.value)}
                            placeholder="Passphrase (write-only)"
                            className="w-full h-9 px-3 rounded-xl bg-[#0b1019] border border-white/10 text-xs text-white focus:outline-none focus:border-[#38bdf8]"
                          />
                          <button
                            type="button"
                            disabled={busy || !psk}
                            onClick={() => void handleWifiConnect(ap.ssid, ap.security)}
                            className="w-full h-9 rounded-xl bg-[#38bdf8] text-[#06121b] text-xs font-semibold disabled:opacity-40 cursor-pointer"
                          >
                            Connect
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {wifiMsg && (
                <div className={`text-xs px-1 ${wifiMsg.includes('AUTH_FAILED') ? 'text-[#ef4444]' : 'text-[#38bdf8]'}`}>
                  {wifiMsg}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setStep('welcome')}
                className="h-11 px-4 rounded-2xl bg-[#1a2230] text-xs text-[#cbd5e1] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep('esim')}
                className="flex-1 h-11 rounded-2xl bg-[#38bdf8] text-[#06121b] text-xs font-semibold cursor-pointer"
              >
                {os.wifi.activeSsid ? 'Next' : 'Skip Wi-Fi'}
              </button>
            </div>
          </div>
        )}

        {step === 'esim' && (
          <div className="flex-1 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-white">Activate Be:Comm eSIM</h2>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                Provision a virtual profile into eSIM NVRAM (0x1000_7000). Skip to keep cellular honestly at No Service.
              </p>

              <div className="bg-[#151d2b] rounded-2xl p-3.5 space-y-2.5 border border-white/5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#94a3b8]">SIM state</span>
                  <span className={os.esim.hasProfile ? 'text-[#22c55e] font-semibold' : 'text-[#f59e0b]'}>
                    {os.esim.profileState}
                  </span>
                </div>
                {os.esim.iccid && (
                  <div className="text-[11px] text-[#cbd5e1] tabular-nums break-all">
                    ICCID {os.esim.iccid}
                  </div>
                )}

                <input
                  type="text"
                  value={esimCode}
                  onChange={(e) => setEsimCode(e.target.value)}
                  placeholder="LPA:1$smdp.becomm.kr$CODE"
                  aria-label="Be:Comm activation code"
                  className="w-full h-10 px-3 rounded-xl bg-[#0b1019] border border-white/10 text-xs text-white focus:outline-none focus:border-[#38bdf8]"
                />
                <div className="text-[11px] text-[#64748b]">
                  Example: BECOMM-2026-0001
                </div>
                <button
                  type="button"
                  disabled={busy || !esimCode.trim()}
                  onClick={() => void handleEsimActivate()}
                  className="w-full h-10 rounded-xl bg-[#22c55e] text-[#05140a] text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Activate eSIM
                </button>
              </div>

              {esimMsg && (
                <div className={`text-xs px-1 ${esimMsg.toLowerCase().includes('invalid') ? 'text-[#ef4444]' : 'text-[#22c55e]'}`}>
                  {esimMsg}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setStep('wifi')}
                className="h-11 px-4 rounded-2xl bg-[#1a2230] text-xs text-[#cbd5e1] cursor-pointer"
              >
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep('done')}
                className="flex-1 h-11 rounded-2xl bg-[#38bdf8] text-[#06121b] text-xs font-semibold cursor-pointer"
              >
                {os.esim.hasProfile ? 'Continue' : 'Skip for now'}
              </button>
            </div>
          </div>
        )}

        {step === 'done' && (
          <div className="flex-1 flex flex-col justify-between">
            <div className="pt-10 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#38bdf8]/15 text-[#38bdf8] flex items-center justify-center">
                <OsCheckIcon className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-semibold text-white">You are all set</h2>
              <p className="text-xs text-[#94a3b8] leading-relaxed">
                Your configuration will be saved to the UFS /data partition so future reboots skip setup automatically.
              </p>

              <div className="pt-2 space-y-2 text-xs text-[#cbd5e1] border-t border-white/10">
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Wi-Fi</span>
                  <span>{os.wifi.activeSsid ?? 'Not connected'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#94a3b8]">Be:Comm</span>
                  <span>{os.telephony.operatorLabel}</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void onCommand({ type: 'COMPLETE_OOBE' })}
              className="w-full h-12 rounded-2xl bg-[#38bdf8] text-[#06121b] font-semibold text-sm cursor-pointer hover:opacity-95"
            >
              Start Snowstrom OS
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
