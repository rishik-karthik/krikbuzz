import React, { useState } from 'react';
import { TrendingUp, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';

export function WinPredictorCard({ winProbability, timeline = [] }) {
  const [expanded, setExpanded] = useState(true);
  const [selectedWhatIf, setSelectedWhatIf] = useState(null);

  if (!winProbability) return null;

  const {
    battingTeam,
    bowlingTeam,
    battingTeamWinPct,
    bowlingTeamWinPct,
    projectedScore,
    keyFactors = [],
    whatIf,
    calibrationSampleSize = 25,
  } = winProbability;

  // Build SVG polyline points for the swing chart
  const chartW = 320;
  const chartH = 88;
  const pad = 8;
  const points = timeline.length > 0
    ? timeline
    : [{ seq: 0, battingTeamWinPct, isWicket: false, runs: 0 }];

  const coords = points.map((pt, idx) => {
    const x =
      points.length === 1
        ? chartW / 2
        : pad + (idx / Math.max(1, points.length - 1)) * (chartW - pad * 2);
    const y = pad + ((100 - pt.battingTeamWinPct) / 100) * (chartH - pad * 2);
    return { ...pt, x, y };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  const whatIfItems = whatIf
    ? [
        { id: 'dot', label: 'Dot', pct: whatIf.dot },
        { id: 'four', label: '4', pct: whatIf.four },
        { id: 'six', label: '6', pct: whatIf.six },
        { id: 'wicket', label: 'Wicket', pct: whatIf.wicket },
      ]
    : [];

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Live Win Predictor & Momentum
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
        >
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>{expanded ? 'Hide' : 'Show'}</span>
        </button>
      </div>

      {expanded && (
        <div className="mt-3 space-y-3">
          {/* Swing Graph */}
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-400">
              <span>
                {battingTeam} <strong className="text-emerald-400">{battingTeamWinPct}%</strong> vs {bowlingTeam}{' '}
                <strong className="text-sky-400">{bowlingTeamWinPct}%</strong>
              </span>
              <span>Proj: {projectedScore}</span>
            </div>
            <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-20 w-full overflow-visible" role="img" aria-label="Win probability swing chart">
              <line x1={pad} y1={chartH / 2} x2={chartW - pad} y2={chartH / 2} stroke="#334155" strokeDasharray="3 3" strokeWidth="1" />
              {coords.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polyline}
                />
              )}
              {coords.map((c) => {
                if (!c.isWicket && c.runs < 4 && c !== coords[coords.length - 1]) return null;
                const fill = c.isWicket ? '#f43f5e' : c.runs >= 6 ? '#f59e0b' : '#10b981';
                return <circle key={c.seq} cx={c.x} cy={c.y} r={c.isWicket ? 3.8 : 3} fill={fill} />;
              })}
            </svg>
          </div>

          {/* What-If Next Ball Previews */}
          {whatIfItems.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                What-If Next Ball ({battingTeam} Win %)
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {whatIfItems.map((item) => {
                  const diff = item.pct - battingTeamWinPct;
                  const active = selectedWhatIf === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedWhatIf(active ? null : item.id)}
                      className={`rounded-lg border px-2 py-1.5 text-center transition ${
                        active
                          ? 'border-emerald-500 bg-emerald-500/15'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-[11px] font-semibold text-slate-300">{item.label}</div>
                      <div className="text-xs font-bold text-white">{item.pct}%</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          diff > 0 ? 'text-emerald-400' : diff < 0 ? 'text-rose-400' : 'text-slate-500'
                        }`}
                      >
                        {diff > 0 ? `+${diff}%` : `${diff}%`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Key Factors + Model Calibration Badge */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <div className="flex flex-wrap gap-1.5">
              {keyFactors.map((f, i) => (
                <span key={i} className="rounded bg-slate-800/80 px-2 py-0.5 text-slate-300">
                  {f}
                </span>
              ))}
            </div>
            <span className="inline-flex items-center gap-1 text-[10px] text-slate-500">
              <Sparkles className="h-3 w-3 text-amber-400" />
              Calibrated on {calibrationSampleSize} historical T20 + live demo matches
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
