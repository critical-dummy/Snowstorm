import { useEffect, useState } from 'react';
import type { OsActionResult, OsCommand, OsSnapshot } from '../../../os/types';
import { OsDeleteIcon, OsSendIcon } from '../OsIcons';

interface MessagesAppProps {
  os: OsSnapshot;
  onCommand: (cmd: OsCommand) => Promise<OsActionResult>;
}

export function MessagesApp({ os, onCommand }: MessagesAppProps) {
  const [peer, setPeer] = useState('Be:Comm');
  const [body, setBody] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const hasUnread = os.smsMessages.some((m) => !m.read);
  useEffect(() => {
    if (hasUnread) {
      void onCommand({ type: 'SMS_MARK_ALL_READ' });
    }
  }, [hasUnread, onCommand]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onCommand({ type: 'SMS_SEND', peer, body });
    setFeedback({ ok: res.ok, text: res.message });
    if (res.ok) setBody('');
  };

  const handleReceiveTest = async () => {
    const res = await onCommand({
      type: 'MODEM_RECEIVE_TEST_SMS',
      sender: 'Be:Comm',
      body: `Welcome to Be:Comm (${os.rtc.timeHHMMSS}). SMS IRQ routed on SPI 37.`,
    });
    setFeedback({ ok: res.ok, text: res.message });
  };

  return (
    <div className="flex-1 flex flex-col bg-[#0b1019] text-white overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between gap-2 shrink-0">
        <div>
          <h1 className="text-sm font-semibold">Messages</h1>
          <div className="text-[11px] text-[#94a3b8]">
            {os.esim.hasProfile
              ? `${os.smsMessages.length} stored · ${os.telephony.operatorLabel}`
              : 'SIM not inserted'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleReceiveTest()}
          className="h-9 px-3 rounded-xl bg-white/8 hover:bg-white/14 text-[11px] font-medium text-[#e2e8f0] cursor-pointer whitespace-nowrap"
        >
          Receive test SMS
        </button>
      </div>

      {/* Honest no-SIM banner */}
      {!os.esim.hasProfile && (
        <div className="mx-3 mt-3 px-3.5 py-2.5 rounded-2xl bg-[#7f1d1d]/30 border border-[#ef4444]/30 text-[11px] text-[#fca5a5]">
          No Be:Comm eSIM profile found. Open Settings → SIM &amp; Be:Comm to activate before sending SMS.
        </div>
      )}

      {/* Feedback strip */}
      {feedback && (
        <div
          className={`mx-3 mt-2 px-3 py-2 rounded-xl text-[11px] ${
            feedback.ok
              ? 'bg-[#064e3b]/40 text-[#6ee7b7]'
              : 'bg-[#7f1d1d]/30 text-[#fca5a5]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Message list */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {os.smsMessages.length === 0 ? (
          <div className="text-center text-xs text-[#64748b] py-12">
            No messages yet. Send an SMS or inject a test message over SPI 37.
          </div>
        ) : (
          os.smsMessages.map((msg) => {
            const isOut = msg.direction === 'OUT';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 ${
                    isOut ? 'bg-[#0284c7] text-white' : 'bg-[#151d2b] text-[#e2e8f0]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-0.5">
                    <span className="text-[11px] font-semibold opacity-90">{msg.peer}</span>
                    <button
                      type="button"
                      onClick={() => void onCommand({ type: 'SMS_DELETE', id: msg.id })}
                      aria-label="Delete message"
                      className="opacity-60 hover:opacity-100 cursor-pointer"
                    >
                      <OsDeleteIcon className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-xs leading-relaxed break-words">{msg.body}</div>
                  <div className="text-[10px] opacity-65 mt-1 tabular-nums">
                    {new Date(msg.timestampMs).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <form onSubmit={handleSend} className="p-3 border-t border-white/5 bg-[#0a0e16] space-y-2 shrink-0">
        <input
          type="text"
          value={peer}
          onChange={(e) => setPeer(e.target.value)}
          placeholder="Recipient"
          aria-label="Recipient"
          className="w-full h-9 px-3 rounded-xl bg-[#151d2b] text-xs text-white placeholder-[#64748b] focus:outline-none focus:ring-1 focus:ring-[#38bdf8]"
        />
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Message text"
            aria-label="Message text"
            className="flex-1 h-10 px-3 rounded-xl bg-[#151d2b] text-xs text-white placeholder-[#64748b] focus:outline-none focus:ring-1 focus:ring-[#38bdf8]"
          />
          <button
            type="submit"
            disabled={!body.trim()}
            aria-label="Send SMS"
            className="w-10 h-10 rounded-xl bg-[#38bdf8] hover:bg-[#0ea5e9] disabled:bg-white/10 disabled:text-[#64748b] text-[#061826] flex items-center justify-center cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            <OsSendIcon className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
