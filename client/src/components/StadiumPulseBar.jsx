import React, { useState, useEffect } from 'react';
import { Flame } from 'lucide-react';

const REACTIONS = [
  { id: 'fire', emoji: '🔥', label: 'Fire' },
  { id: 'wicket', emoji: '😱', label: 'Wicket' },
  { id: 'clap', emoji: '👏', label: 'Clap' },
  { id: 'six', emoji: '🚀', label: 'Six' },
];

function getRoarLevel(hypeScore) {
  if (hypeScore >= 80) return { label: 'Deafening', barCls: 'bg-rose-500', textCls: 'text-rose-400' };
  if (hypeScore >= 50) return { label: 'Electric', barCls: 'bg-amber-500', textCls: 'text-amber-400' };
  if (hypeScore >= 20) return { label: 'Buzzing', barCls: 'bg-emerald-500', textCls: 'text-emerald-400' };
  return { label: 'Quiet', barCls: 'bg-slate-500', textCls: 'text-slate-400' };
}

export function StadiumPulseBar({ reactionCounts, hypeScore = 0, onReact }) {
  const [bursts, setBursts] = useState([]);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) setReducedMotion(mq.matches);
  }, []);

  const triggerReaction = (r) => {
    onReact(r.id);
    if (!reducedMotion) {
      const id = `${Date.now()}-${Math.random()}`;
      setBursts((prev) => [...prev.slice(-6), { id, emoji: r.emoji }]);
      setTimeout(() => {
        setBursts((prev) => prev.filter((b) => b.id !== id));
      }, 700);
    }
  };

  const roar = getRoarLevel(hypeScore);

  return (
    <div className="relative rounded-xl border border-slate-800 bg-slate-900/70 p-3">
      {/* Lightweight floating bursts */}
      {bursts.length > 0 && (
        <div className="pointer-events-none absolute right-4 -top-3 flex gap-1.5" aria-hidden="true">
          {bursts.map((b) => (
            <span key={b.id} className="animate-bounce text-lg">
              {b.emoji}
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1.5">
          {REACTIONS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => triggerReaction(r)}
              aria-label={`React ${r.label}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:bg-slate-800 active:scale-95"
            >
              <span>{r.emoji}</span>
              <span className="font-mono text-[11px] text-slate-400">
                {reactionCounts?.[r.id] || 0}
              </span>
            </button>
          ))}
        </div>

        {/* Stadium Roar / Hype Meter */}
        <div className="flex min-w-[180px] items-center gap-2.5">
          <div className="flex items-center gap-1 text-[11px] font-semibold">
            <Flame className={`h-3.5 w-3.5 ${roar.textCls}`} />
            <span className={roar.textCls}>{roar.label}</span>
          </div>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-800" role="progressbar" aria-valuenow={hypeScore} aria-valuemin={0} aria-valuemax={100}>
            <div
              className={`h-full transition-all duration-300 ${roar.barCls}`}
              style={{ width: `${Math.max(4, hypeScore)}%` }}
            />
          </div>
          <span className="font-mono text-[11px] text-slate-400">{hypeScore}</span>
        </div>
      </div>
    </div>
  );
}
