import React from 'react';
import { Sparkles, Flame } from 'lucide-react';

export function BallFeed({ balls, scorecard, inningsSummary }) {
  const inn = scorecard?.currentInnings === 2 && scorecard?.innings2
    ? scorecard.innings2
    : scorecard?.innings1;

  const strikerStats = inn?.batters?.[inn?.striker];
  const nonStrikerStats = inn?.batters?.[inn?.nonStriker];
  const bowlerStats = inn?.bowlers?.[inn?.bowler];

  return (
    <div className="space-y-4">
      {inningsSummary && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-300">
            <Sparkles className="h-4 w-4" />
            Innings {inningsSummary.innings} AI Summary
          </div>
          <p className="mt-1.5 text-sm text-slate-100">{inningsSummary.summary}</p>
          {Array.isArray(inningsSummary.highlights) && (
            <ul className="mt-2.5 space-y-1 text-xs text-slate-300">
              {inningsSummary.highlights.map((h, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Crease & Bowler Snapshot */}
      {inn && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Batters</div>
            <div className="mt-1.5 space-y-1 text-sm">
              {[strikerStats, nonStrikerStats].filter(Boolean).map((b, idx) => (
                <div key={b.name} className="flex items-center justify-between">
                  <span className={idx === 0 ? 'font-semibold text-emerald-300' : 'text-slate-300'}>
                    {b.name} {idx === 0 ? '*' : ''}
                  </span>
                  <span className="font-mono text-xs text-slate-300">
                    {b.runs} ({b.balls}) • {b.fours}x4 {b.sixes}x6
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Bowler</div>
            {bowlerStats ? (
              <div className="mt-1.5 flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-100">{bowlerStats.name}</span>
                <span className="font-mono text-xs text-slate-300">
                  {bowlerStats.overs} ov • {bowlerStats.wickets}/{bowlerStats.runs} • Econ {bowlerStats.economy}
                </span>
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-slate-500">Waiting for first delivery...</p>
            )}
          </div>
        </div>
      )}

      {/* Ball-by-ball Commentary */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400">
            <Flame className="h-3.5 w-3.5 text-emerald-400" />
            Ball-by-Ball Commentary
          </h2>
          <span className="text-[11px] text-slate-500">{balls.length} deliveries</span>
        </div>

        {balls.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">
            Waiting for the next delivery...
          </div>
        ) : (
          <div className="space-y-2.5">
            {[...balls].reverse().slice(0, 40).map((b) => {
              const badge = b.isWicket
                ? { text: 'W', cls: 'bg-rose-500 text-white' }
                : b.runs === 6
                ? { text: '6', cls: 'bg-amber-500 text-slate-950' }
                : b.runs === 4
                ? { text: '4', cls: 'bg-emerald-500 text-slate-950' }
                : b.extraType
                ? { text: `${b.runs + b.extras}${b.extraType === 'wide' ? 'Wd' : b.extraType === 'no_ball' ? 'Nb' : 'Ex'}`, cls: 'bg-sky-500/20 text-sky-300' }
                : { text: String(b.runs), cls: 'bg-slate-800 text-slate-200' };

              return (
                <div
                  key={b.seq}
                  className="flex items-start gap-3 rounded-lg border border-slate-800/70 bg-slate-950/40 p-2.5"
                >
                  <div className="flex flex-col items-center gap-1">
                    <span className="font-mono text-[11px] font-semibold text-slate-400">
                      {b.over - 1}.{b.ballInOver}
                    </span>
                    <span className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold ${badge.cls}`}>
                      {badge.text}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-300">
                      {b.bowler} to {b.batter}
                    </div>
                    <p className="mt-0.5 text-sm leading-snug text-slate-100">
                      {b.commentary}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
