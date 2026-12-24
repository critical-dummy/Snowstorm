import { useEffect, useRef, useState } from 'react';
import {
  Win10CloseIcon,
  Win10CopyIcon,
  Win10SendIcon,
  Win10TrashIcon,
} from './Win10Icons';

interface UartConsoleOverlayProps {
  open: boolean;
  onClose: () => void;
  log: string;
  powered: boolean;
  memoryMode: string;
  faultCount: number;
  workerError: string | null;
  onSend: (text: string) => void;
  onClear: () => void;
}

export function UartConsoleOverlay({
  open,
  onClose,
  log,
  powered,
  memoryMode,
  faultCount,
  workerError,
  onSend,
  onClear,
}: UartConsoleOverlayProps) {
  const [txInput, setTxInput] = useState('');
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [log, open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!log) return;
    try {
      await navigator.clipboard.writeText(log);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      // clipboard unavailable
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!txInput) return;
    onSend(`${txInput}\n`);
    setTxInput('');
    inputRef.current?.focus();
  };

  const lines = log ? log.split('\n') : [];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="UART0 Serial Console"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-[#0a0a0a] border border-hairline-strong flex flex-col">
        <div className="flex items-center justify-between gap-4 px-4 h-10 border-b border-hairline bg-panel">
          <div className="flex items-center gap-3 min-w-0 text-xs">
            <span className="text-ink-primary font-medium whitespace-nowrap">
              Serial Console (UART0 · 0x1000_1000)
            </span>
            <span className="text-ink-muted truncate tabular-nums">
              {memoryMode} · {faultCount} fault{faultCount === 1 ? '' : 's'}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!log}
              aria-label="Copy UART log"
              className="h-7 px-2 inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Win10CopyIcon className="w-3.5 h-3.5" />
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={onClear}
              disabled={!log}
              aria-label="Clear UART log"
              className="h-7 px-2 inline-flex items-center gap-1.5 text-xs text-ink-secondary hover:text-ink-primary disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Win10TrashIcon className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close UART console"
              className="h-7 w-7 inline-flex items-center justify-center text-ink-secondary hover:text-ink-primary transition-colors cursor-pointer"
            >
              <Win10CloseIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div
          ref={scrollRef}
          data-testid="uart-console-output"
          className="h-[360px] max-h-[60vh] overflow-y-auto px-4 py-3 text-xs tabular-nums leading-relaxed select-text"
        >
          {workerError && (
            <div className="text-fault mb-2">
              [Worker] {workerError}
            </div>
          )}

          {!log ? (
            <p className="text-ink-muted">
              {powered
                ? 'Waiting for UART0 TX...'
                : 'Board powered off. Press Power on the side bar to boot Snowstrom OS.'}
            </p>
          ) : (
            lines.map((line, idx) => {
              const lower = line.toLowerCase();
              let colorClass = 'text-ink-primary';
              if (lower.startsWith('[fault]') || lower.startsWith('[err]')) {
                colorClass = 'text-fault';
              } else if (lower.startsWith('[ok]') || lower.startsWith('[post]')) {
                colorClass = 'text-nominal';
              } else if (lower.startsWith('[boot]') || lower.startsWith('[irq')) {
                colorClass = 'text-accent';
              } else if (line.startsWith('===') || line.startsWith('---')) {
                colorClass = 'text-ink-secondary';
              }
              return (
                <div key={idx} className={`${colorClass} whitespace-pre-wrap break-all`}>
                  {line || ' '}
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-t border-hairline px-3 h-10 bg-panel"
        >
          <label htmlFor="uart-tx-input" className="sr-only">
            Send bytes to serial receive buffer
          </label>
          <span className="text-xs text-ink-muted select-none">Tx&gt;</span>
          <input
            ref={inputRef}
            id="uart-tx-input"
            type="text"
            value={txInput}
            onChange={(e) => setTxInput(e.target.value)}
            disabled={!powered}
            placeholder={
              powered ? 'Send message to serial console...' : 'Power on board to transmit'
            }
            className="flex-1 bg-transparent text-xs text-ink-primary placeholder:text-ink-muted focus:outline-none disabled:opacity-45"
          />
          <button
            type="submit"
            disabled={!powered || !txInput}
            aria-label="Send serial message"
            className="h-7 px-2.5 inline-flex items-center gap-1.5 border border-hairline text-xs text-ink-secondary hover:text-ink-primary hover:border-hairline-strong disabled:opacity-35 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          >
            <Win10SendIcon className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}
