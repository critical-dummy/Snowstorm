import { useEffect, useRef, useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../../../os/types';

interface TerminalLine {
  id: number;
  kind: 'cmd' | 'out' | 'err';
  text: string;
}

interface TerminalAppProps {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
}

const QUICK_CMDS = [
  'help',
  'ps',
  'df',
  'service list',
  'dumpsys wifi',
  'at AT+CPIN?',
] as const;

export function TerminalApp({ onCommand }: TerminalAppProps) {
  const [input, setInput] = useState('');
  const [lines, setLines] = useState<TerminalLine[]>([
    {
      id: 1,
      kind: 'out',
      text: 'Snowstrom OS shell (ADB-compatible). Type "help" for commands.',
    },
  ]);
  const nextIdRef = useRef(2);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  const runCommand = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd) return;
    if (cmd === 'clear') {
      setLines([]);
      setInput('');
      return;
    }

    const cmdId = nextIdRef.current++;
    setLines((prev) => [...prev, { id: cmdId, kind: 'cmd', text: `$ ${cmd}` }]);
    setInput('');

    const res = await onCommand({ type: 'SHELL_EXEC', command: cmd });
    const text = (res.output ?? res.message).trimEnd();
    if (text) {
      const outId = nextIdRef.current++;
      setLines((prev) => [
        ...prev,
        { id: outId, kind: res.ok ? 'out' : 'err', text },
      ]);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runCommand(input);
  };

  return (
    <div className="flex-1 flex flex-col bg-[#06090e] text-[#e2e8f0] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-white/5 flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-sm font-semibold text-white">Terminal</h1>
          <div className="text-[11px] text-[#94a3b8]">snowboard-m1:/ $</div>
        </div>
        <button
          type="button"
          onClick={() => setLines([])}
          className="h-8 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-[#cbd5e1] cursor-pointer"
        >
          Clear
        </button>
      </div>

      {/* Quick command row */}
      <div className="px-3 py-2 border-b border-white/5 flex gap-1.5 overflow-x-auto shrink-0">
        {QUICK_CMDS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => void runCommand(q)}
            className="h-7 px-2.5 rounded-lg bg-[#151d2b] hover:bg-[#1e293b] text-[11px] text-[#cbd5e1] whitespace-nowrap cursor-pointer shrink-0 tabular-nums"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Scrollback */}
      <div className="flex-1 overflow-y-auto px-3.5 py-2.5 space-y-1.5 text-[11px] leading-relaxed tabular-nums">
        {lines.map((line) => (
          <pre
            key={line.id}
            className={`whitespace-pre-wrap break-words font-sans ${
              line.kind === 'cmd'
                ? 'text-[#38bdf8] font-semibold'
                : line.kind === 'err'
                  ? 'text-[#f87171]'
                  : 'text-[#cbd5e1]'
            }`}
          >
            {line.text}
          </pre>
        ))}
        <div ref={endRef} />
      </div>

      {/* Prompt input */}
      <form onSubmit={handleSubmit} className="p-2.5 border-t border-white/5 bg-[#0a0e16] flex items-center gap-2 shrink-0">
        <span className="text-xs font-semibold text-[#f59e0b] pl-1">$</span>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="dumpsys telephony.registry"
          aria-label="Shell command"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="flex-1 h-9 px-2.5 rounded-lg bg-[#151d2b] text-xs text-white placeholder-[#64748b] focus:outline-none focus:ring-1 focus:ring-[#f59e0b]"
        />
        <button
          type="submit"
          className="h-9 px-3 rounded-lg bg-[#f59e0b] hover:bg-[#d97706] text-[#1c1202] text-xs font-semibold cursor-pointer"
        >
          Run
        </button>
      </form>
    </div>
  );
}
