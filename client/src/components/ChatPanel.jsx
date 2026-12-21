import React, { useState } from 'react';
import { MessageSquare, Send, AlertTriangle } from 'lucide-react';

export function ChatPanel({ messages, user, onSendMessage, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!text.trim()) return;
    setSending(true);
    setErrorBanner(null);
    try {
      await onSendMessage(text.trim());
      setText('');
    } catch (err) {
      setErrorBanner(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-400">
          <MessageSquare className="h-4 w-4" />
          Fan Chat
        </h2>
        <span className="text-[11px] text-slate-500">Max 5 msgs / 10s</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto pr-1">
        {messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No messages yet. Cheer on your team!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-lg bg-slate-950/60 px-3 py-2 text-sm">
              <span className="font-semibold text-emerald-300">{m.userName}: </span>
              <span className="text-slate-200">{m.text}</span>
            </div>
          ))
        )}
      </div>

      {errorBanner && (
        <div
          role="alert"
          className="mt-2 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Say something to the stadium...' : 'Sign in to join fan chat'}
          maxLength={500}
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send chat message"
          className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3.5 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
