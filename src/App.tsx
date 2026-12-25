import { useState } from 'react';
import { DisplayFramebuffer } from './components/DisplayFramebuffer';
import { UartConsoleOverlay } from './components/UartConsole';
import { SnowstromShell } from './components/os/SnowstromShell';
import {
  Win10ConsoleIcon,
  Win10PauseIcon,
  Win10PlayIcon,
  Win10PowerIcon,
  Win10ResetIcon,
} from './components/Win10Icons';
import { useSnowBoard } from './hooks/useSnowBoard';

export default function App() {
  const {
    snapshot,
    osSnapshot,
    uartLog,
    frame,
    workerError,
    crossOriginIsolatedHost,
    powerOn,
    powerOff,
    pause,
    resume,
    hardReset,
    clearUart,
    sendUartTx,
    sendTouchEvent,
    sendOsCommand,
  } = useSnowBoard();

  const [consoleOpen, setConsoleOpen] = useState(false);

  const powered = snapshot?.powered ?? false;
  const running = snapshot?.running ?? false;
  const halted = snapshot?.cpu.halted ?? false;
  const totalFaults = snapshot?.totalFaults ?? 0;
  const memoryMode =
    snapshot?.sharedMemoryMode ??
    (crossOriginIsolatedHost ? 'SharedArrayBuffer' : 'ArrayBuffer');

  return (
    <main className="h-screen w-screen bg-canvas flex items-center justify-center p-4 sm:p-6 overflow-hidden select-none">
      {/* Centered minimal mobile hardware viewport + flush vertical button bar */}
      <div className="flex items-stretch h-[min(88vh,780px)] max-w-full">
        {/* Sharp-cornered (0px radius) mobile framebuffer canvas + Snowstrom OS */}
        <div
          className="relative h-full border border-hairline bg-black overflow-hidden shrink"
          data-state={powered ? (running ? 'running' : 'paused') : 'off'}
        >
          <DisplayFramebuffer
            powered={powered}
            displayState={snapshot?.display ?? null}
            frame={frame}
            onTouchEvent={sendTouchEvent}
          />
          <SnowstromShell
            powered={powered}
            os={osSnapshot}
            onCommand={sendOsCommand}
            onTouchEvent={sendTouchEvent}
          />
        </div>

        {/* Flush vertical physical button bar */}
        <aside
          aria-label="Hardware controls"
          className="w-11 shrink-0 border-y border-r border-hairline bg-panel flex flex-col items-center justify-between"
        >
          {/* Top 3 physical icon buttons: Power, Pause/Resume, Hard Reset */}
          <div className="flex flex-col w-full border-b border-hairline">
            <button
              type="button"
              onClick={powered ? powerOff : powerOn}
              aria-label={powered ? 'Power Off' : 'Power On'}
              title={powered ? 'Power Off' : 'Power On'}
              className={`w-full h-11 flex items-center justify-center border-b border-hairline transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${
                powered
                  ? 'text-accent hover:bg-[#1f1f1f]'
                  : 'text-ink-secondary hover:text-ink-primary hover:bg-[#1f1f1f]'
              }`}
            >
              <Win10PowerIcon className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={running ? pause : resume}
              disabled={!powered || halted}
              aria-label={running ? 'Pause' : 'Resume'}
              title={running ? 'Pause' : 'Resume'}
              className="w-full h-11 flex items-center justify-center border-b border-hairline text-ink-secondary hover:text-ink-primary hover:bg-[#1f1f1f] disabled:text-ink-muted/40 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-not-allowed focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
            >
              {running ? (
                <Win10PauseIcon className="w-4 h-4" />
              ) : (
                <Win10PlayIcon className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={hardReset}
              aria-label="Hard Reset"
              title="Hard Reset"
              className="w-full h-11 flex items-center justify-center text-ink-secondary hover:text-warn hover:bg-[#1f1f1f] transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
            >
              <Win10ResetIcon className="w-4 h-4" />
            </button>
          </div>

          {/* Vertical subtle hardware watermark in empty space */}
          <div
            aria-hidden="true"
            className="flex-1 flex items-center justify-center py-4 overflow-hidden"
          >
            <span className="vertical-watermark text-[11px] tracking-[0.14em] text-ink-muted/80 font-normal whitespace-nowrap">
              SnowBoard-M1
            </span>
          </div>

          {/* Bottom UART0 serial console overlay toggle */}
          <button
            type="button"
            onClick={() => setConsoleOpen((prev) => !prev)}
            aria-label="Toggle Serial Console"
            aria-expanded={consoleOpen}
            title="Serial Console"
            className={`w-full h-11 flex items-center justify-center border-t border-hairline transition-colors cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent ${
              consoleOpen
                ? 'bg-[#1f1f1f] text-accent'
                : 'text-ink-secondary hover:text-ink-primary hover:bg-[#1f1f1f]'
            }`}
          >
            <Win10ConsoleIcon className="w-4 h-4" />
          </button>
        </aside>
      </div>

      {/* UART0 overlay dialog (hidden by default) */}
      <UartConsoleOverlay
        open={consoleOpen}
        onClose={() => setConsoleOpen(false)}
        log={uartLog}
        powered={powered}
        memoryMode={memoryMode}
        faultCount={totalFaults}
        workerError={workerError}
        onSend={sendUartTx}
        onClear={clearUart}
      />
    </main>
  );
}
