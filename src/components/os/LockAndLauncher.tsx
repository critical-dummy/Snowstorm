import { useState } from 'react';
import type { OsCommand, OsPackageId, OsSnapshot } from '../../os/types';
import {
  OsBackIcon,
  OsCancelIcon,
  OsChatIcon,
  OsHomeIcon,
  OsLockIcon,
  OsPhoneIcon,
  OsRecentsIcon,
  OsSettingsIcon,
  OsTerminalIcon,
  OsUnlockIcon,
} from './OsIcons';

export function LockScreen({
  os,
  onCommand,
}: {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => void;
}) {
  return (
    <div className="flex-1 flex flex-col justify-between px-6 py-10 bg-gradient-to-b from-[#0b1220] via-[#0e172a] to-[#090d16] text-white select-none">
      <div className="text-center space-y-2 pt-8">
        <div className="text-5xl font-semibold tracking-tight tabular-nums">{os.rtc.timeHHMM}</div>
        <div className="text-xs text-[#94a3b8] tabular-nums">{os.rtc.isoDate}</div>
        <div className="text-xs text-[#cbd5e1] pt-1">
          {os.telephony.operatorLabel}
          {os.wifi.activeSsid ? ` · ${os.wifi.activeSsid}` : ''}
        </div>
      </div>

      {os.notifications.length > 0 && (
        <div className="space-y-2 my-4 max-h-48 overflow-y-auto">
          {os.notifications.slice(0, 3).map((n) => (
            <div key={n.id} className="bg-white/8 backdrop-blur-md rounded-2xl px-3.5 py-2.5 border border-white/10">
              <div className="text-xs font-semibold text-white truncate">{n.title}</div>
              <div className="text-[11px] text-[#cbd5e1] truncate">{n.body}</div>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col items-center gap-3 pb-2">
        <button
          type="button"
          onClick={() => onCommand({ type: 'UNLOCK' })}
          aria-label="Unlock screen"
          className="h-12 px-6 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-md inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer transition-colors"
        >
          <OsUnlockIcon className="w-4 h-4" />
          <span>Unlock</span>
        </button>
      </div>
    </div>
  );
}

const APP_META: Record<
  Exclude<OsPackageId, 'com.snowstrom.oobe' | 'com.snowstrom.launcher'>,
  { label: string; bg: string; fg: string; icon: (p: { className?: string }) => React.ReactNode }
> = {
  'com.snowstrom.dialer': {
    label: 'Phone',
    bg: 'bg-[#10b981]',
    fg: 'text-[#052318]',
    icon: (p) => <OsPhoneIcon {...p} />,
  },
  'com.snowstrom.messages': {
    label: 'Messages',
    bg: 'bg-[#38bdf8]',
    fg: 'text-[#061826]',
    icon: (p) => <OsChatIcon {...p} />,
  },
  'com.snowstrom.settings': {
    label: 'Settings',
    bg: 'bg-[#64748b]',
    fg: 'text-white',
    icon: (p) => <OsSettingsIcon {...p} />,
  },
  'com.snowstrom.terminal': {
    label: 'Terminal',
    bg: 'bg-[#f59e0b]',
    fg: 'text-[#1c1202]',
    icon: (p) => <OsTerminalIcon {...p} />,
  },
};

export function HomeLauncher({
  os,
  onCommand,
}: {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => void;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const dockApps: Array<Exclude<OsPackageId, 'com.snowstrom.oobe' | 'com.snowstrom.launcher'>> = [
    'com.snowstrom.dialer',
    'com.snowstrom.messages',
    'com.snowstrom.settings',
    'com.snowstrom.terminal',
  ];

  const unreadSms = os.smsMessages.filter((s) => !s.read).length;

  return (
    <div className="flex-1 relative flex flex-col justify-between bg-gradient-to-b from-[#0d1422] via-[#101829] to-[#0a0f18] px-5 pt-10 pb-5 overflow-hidden">
      {/* At-a-glance live hardware summary */}
      <div className="space-y-1.5">
        <div className="text-4xl font-semibold text-white tracking-tight tabular-nums">
          {os.rtc.timeHHMM}
        </div>
        <div className="text-xs text-[#94a3b8] tabular-nums">
          {os.rtc.isoDate} · {os.telephony.operatorLabel}
        </div>
        <div className="text-[11px] text-[#64748b] tabular-nums">
          {os.wifi.linkUp && os.wifi.activeSsid ? os.wifi.activeSsid : os.wifi.powered ? 'Wi-Fi idle' : 'Wi-Fi off'}
          {' · '}
          {os.sensor.alsLux} lux
          {' · '}
          {os.audio.hostState}
        </div>
      </div>

      {/* Middle subtle workspace info */}
      <div className="flex flex-col items-center gap-3 my-auto">
        <div className="grid grid-cols-2 gap-3 w-full">
          <button
            type="button"
            onClick={() => onCommand({ type: 'SET_RAW_FB_MODE', enabled: true })}
            className="h-14 px-3 rounded-2xl bg-white/5 hover:bg-white/10 text-left flex flex-col justify-center cursor-pointer transition-colors"
          >
            <span className="text-xs font-medium text-[#e2e8f0]">Framebuffer</span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {os.displayWidth}×{os.displayHeight} · {os.surfaceFrames}f
            </span>
          </button>
          <button
            type="button"
            onClick={() => onCommand({ type: 'LOCK' })}
            className="h-14 px-3 rounded-2xl bg-white/5 hover:bg-white/10 text-left flex flex-col justify-center cursor-pointer transition-colors"
          >
            <span className="text-xs font-medium text-[#e2e8f0] inline-flex items-center gap-1.5">
              <OsLockIcon className="w-3.5 h-3.5" />
              <span>Lock</span>
            </span>
            <span className="text-[11px] text-[#94a3b8] tabular-nums">
              {os.tasks.length} tasks
            </span>
          </button>
        </div>
      </div>

      {/* Bottom dock + App drawer trigger */}
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="w-full py-1.5 text-[11px] text-[#94a3b8] hover:text-white flex flex-col items-center gap-1 cursor-pointer"
        >
          <span className="w-8 h-1 rounded-full bg-white/25" />
          <span>{drawerOpen ? 'Close drawer' : 'All apps'}</span>
        </button>

        <div className="grid grid-cols-4 gap-3 bg-white/5 backdrop-blur-md rounded-3xl p-3 border border-white/5">
          {dockApps.map((pkg) => {
            const meta = APP_META[pkg];
            return (
              <button
                key={pkg}
                type="button"
                onClick={() => onCommand({ type: 'LAUNCH_APP', packageName: pkg })}
                aria-label={meta.label}
                className="flex flex-col items-center gap-1.5 cursor-pointer group"
              >
                <div
                  className={`relative w-12 h-12 rounded-2xl ${meta.bg} ${meta.fg} flex items-center justify-center transition-transform group-active:scale-95`}
                >
                  {meta.icon({ className: 'w-5 h-5' })}
                  {pkg === 'com.snowstrom.messages' && unreadSms > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#ef4444] text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                      {unreadSms}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#e2e8f0] whitespace-nowrap">{meta.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Slide-up App Drawer */}
      {drawerOpen && (
        <div className="absolute inset-0 z-20 bg-[#0b1019]/96 backdrop-blur-xl px-5 pt-6 pb-4 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-white">Installed packages</h2>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close app drawer"
              className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
            >
              <OsCancelIcon className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto space-y-2">
            {os.packages
              .filter((p) => p.exported)
              .map((pkg) => (
                <button
                  key={pkg.packageName}
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onCommand({ type: 'LAUNCH_APP', packageName: pkg.packageName });
                  }}
                  className="w-full px-3.5 py-3 rounded-2xl bg-[#151d2b] hover:bg-[#1e293b] flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <div className="text-xs font-semibold text-white">{pkg.label}</div>
                    <div className="text-[11px] text-[#94a3b8]">{pkg.packageName}</div>
                  </div>
                  <span className="text-[11px] text-[#64748b] tabular-nums">{pkg.partition}</span>
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function RecentsOverlay({
  os,
  onCommand,
}: {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => void;
}) {
  return (
    <div className="absolute inset-0 z-20 bg-[#080c14]/92 backdrop-blur-xl px-4 py-5 flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-xs font-semibold text-[#cbd5e1]">
          Recent apps ({os.recentTasks.length})
        </h2>
        <button
          type="button"
          onClick={() => onCommand({ type: 'NAV_RECENTS', open: false })}
          className="text-xs text-[#38bdf8] cursor-pointer"
        >
          Close
        </button>
      </div>
      <div className="flex-1 overflow-y-auto space-y-2.5">
        {os.recentTasks.map((t) => (
          <div
            key={t.taskId}
            className="bg-[#151d2b] rounded-2xl p-3.5 border border-white/10 flex items-center justify-between gap-2"
          >
            <button
              type="button"
              onClick={() => onCommand({ type: 'LAUNCH_APP', packageName: t.packageName })}
              className="flex-1 text-left cursor-pointer min-w-0"
            >
              <div className="text-xs font-semibold text-white truncate">{t.label}</div>
              <div className="text-[11px] text-[#94a3b8] truncate">
                {t.packageName} · {t.state}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onCommand({ type: 'CLOSE_TASK', taskId: t.taskId })}
              aria-label={`Close ${t.label}`}
              className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-[#94a3b8] cursor-pointer shrink-0"
            >
              <OsCancelIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NavigationBar({ onCommand }: { onCommand: (cmd: OsCommand) => void }) {
  return (
    <nav
      aria-label="System navigation"
      className="h-11 shrink-0 bg-[#080b11]/95 border-t border-white/5 grid grid-cols-3 items-center"
    >
      <button
        type="button"
        onClick={() => onCommand({ type: 'NAV_BACK' })}
        aria-label="Back"
        className="h-full flex items-center justify-center text-[#cbd5e1] hover:text-white hover:bg-white/5 cursor-pointer"
      >
        <OsBackIcon className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onCommand({ type: 'NAV_HOME' })}
        aria-label="Home"
        className="h-full flex items-center justify-center text-[#cbd5e1] hover:text-white hover:bg-white/5 cursor-pointer"
      >
        <OsHomeIcon className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onCommand({ type: 'NAV_RECENTS' })}
        aria-label="Recent apps"
        className="h-full flex items-center justify-center text-[#cbd5e1] hover:text-white hover:bg-white/5 cursor-pointer"
      >
        <OsRecentsIcon className="w-4 h-4" />
      </button>
    </nav>
  );
}
