import type { OsActionResult, OsCommand, OsSnapshot } from '../../os/types';
import { TOUCH_STATE } from '../../soc/memoryMap';
import type { TouchEventState } from '../../soc/touch';
import {
  HomeLauncher,
  LockScreen,
  NavigationBar,
  RecentsOverlay,
} from './LockAndLauncher';
import { OobeWizard } from './OobeWizard';
import { OsCancelIcon } from './OsIcons';
import { QuickSettingsShade } from './QuickSettingsShade';
import { StatusBar } from './StatusBar';
import { DialerApp } from './apps/DialerApp';
import { MessagesApp } from './apps/MessagesApp';
import { SettingsApp } from './apps/SettingsApp';
import { TerminalApp } from './apps/TerminalApp';

interface SnowstromShellProps {
  powered: boolean;
  os: OsSnapshot | null;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
  onTouchEvent: (x: number, y: number, state: TouchEventState) => void;
}

export function SnowstromShell({
  powered,
  os,
  onCommand,
  onTouchEvent,
}: SnowstromShellProps) {
  // When powered off or running BootROM POST, let the raw GPU2D framebuffer canvas show straight through
  if (!powered || !os || os.bootStage === 'OFF' || os.bootStage === 'POST') {
    return null;
  }

  // User explicitly asked to view the raw hardware GPU2D framebuffer underneath
  if (os.rawFramebufferMode) {
    return (
      <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="pointer-events-auto px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-[11px] text-[#e2e8f0] tabular-nums">
            GPU2D Framebuffer · {os.displayWidth}×{os.displayHeight} · {os.surfaceFrames}f
          </div>
          <button
            type="button"
            onClick={() => void onCommand({ type: 'SET_RAW_FB_MODE', enabled: false })}
            aria-label="Return to Snowstrom OS"
            className="pointer-events-auto h-8 px-2.5 rounded-lg bg-[#0b1019]/90 border border-white/20 text-[11px] text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <OsCancelIcon className="w-3 h-3" />
            <span>OS</span>
          </button>
        </div>
      </div>
    );
  }

  // Kernel & System Server boot screen
  if (os.bootStage === 'KERNEL_INIT' || os.bootStage === 'SYSTEM_SERVER') {
    return (
      <div className="absolute inset-0 z-10 bg-[#070b12] text-white flex flex-col items-center justify-center px-8">
        <div className="text-xl font-semibold tracking-tight">Snowstrom OS</div>
        <div className="text-[11px] text-[#94a3b8] mt-1 tabular-nums">
          {os.bootStage === 'KERNEL_INIT' ? 'EL1 Kernel' : 'EL0 System Server'} · SnowBoard-M1
        </div>
        <div className="w-44 h-1 rounded-full bg-white/10 overflow-hidden mt-5">
          <div
            className="h-full bg-[#38bdf8] transition-all duration-200"
            style={{ width: `${Math.max(8, Math.min(100, os.bootProgress))}%` }}
          />
        </div>
        <div className="text-[11px] text-[#64748b] mt-2 text-center">{os.bootMessage}</div>
      </div>
    );
  }

  const forwardPanelTouch = (normX: number, normY: number, state: 0 | 1 | 2) => {
    const x = Math.max(0, Math.min(os.displayWidth - 1, Math.round(normX * (os.displayWidth - 1))));
    const y = Math.max(0, Math.min(os.displayHeight - 1, Math.round(normY * (os.displayHeight - 1))));
    const mapped =
      state === 1 ? TOUCH_STATE.DOWN : state === 2 ? TOUCH_STATE.MOVE : TOUCH_STATE.UP;
    onTouchEvent(x, y, mapped);
  };

  const handleContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    forwardPanelTouch((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, 1);
  };

  const handleContainerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    forwardPanelTouch((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, 0);
  };

  // Compute honest brightness overlay opacity from DisplayManager/ALS setting (15..100%)
  const dimAlpha = Math.max(0, Math.min(0.68, (100 - os.settings.brightness) / 120));

  const renderMainContent = () => {
    if (os.bootStage === 'OOBE' || !os.setupComplete) {
      return <OobeWizard os={os} onCommand={onCommand} />;
    }
    if (os.bootStage === 'LOCKED' || os.locked) {
      return <LockScreen os={os} onCommand={onCommand} />;
    }
    switch (os.focusedPackage) {
      case 'com.snowstrom.dialer':
        return <DialerApp os={os} onCommand={onCommand} />;
      case 'com.snowstrom.messages':
        return <MessagesApp os={os} onCommand={onCommand} />;
      case 'com.snowstrom.settings':
        return <SettingsApp os={os} onCommand={onCommand} />;
      case 'com.snowstrom.terminal':
        return <TerminalApp os={os} onCommand={onCommand} />;
      default:
        return <HomeLauncher os={os} onCommand={onCommand} />;
    }
  };

  return (
    <div
      className="absolute inset-0 z-10 flex flex-col bg-[#0b1019] overflow-hidden"
      data-testid="snowstrom-os-shell"
      data-os-stage={os.bootStage}
      data-focused-pkg={os.focusedPackage}
      onPointerDown={handleContainerPointerDown}
      onPointerUp={handleContainerPointerUp}
    >
      <StatusBar
        os={os}
        onOpenShade={() => void onCommand({ type: 'SET_QUICK_SETTINGS', open: !os.quickSettingsOpen })}
        onPanelTouch={forwardPanelTouch}
      />

      <div className="flex-1 relative flex flex-col overflow-hidden">
        {renderMainContent()}

        {os.recentsOpen && !os.locked && os.setupComplete && (
          <RecentsOverlay os={os} onCommand={(cmd) => void onCommand(cmd)} />
        )}

        {os.quickSettingsOpen && (
          <QuickSettingsShade
            os={os}
            onClose={() => void onCommand({ type: 'SET_QUICK_SETTINGS', open: false })}
            onCommand={(cmd) => void onCommand(cmd)}
          />
        )}
      </div>

      {os.setupComplete && !os.locked && (
        <NavigationBar onCommand={(cmd) => void onCommand(cmd)} />
      )}

      {/* Flashlight visual indicator (top-edge subtle beam) */}
      {os.settings.flashlight && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-gradient-to-b from-white/90 to-transparent z-40"
        />
      )}

      {/* DisplayManager / ALS brightness dimming layer */}
      {dimAlpha > 0.01 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-black z-50 transition-opacity duration-200"
          style={{ opacity: dimAlpha }}
        />
      )}
    </div>
  );
}
