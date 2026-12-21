import React from 'react';
import { Bell, BellRing, Radio, WifiOff, RefreshCw, LogIn, LogOut, Shield } from 'lucide-react';

export function ScoreboardHeader({
  match,
  scorecard,
  winProbability,
  connStatus,
  user,
  alertsEnabled,
  onToggleAlerts,
  onOpenAuth,
  onLogout,
  onAdminAction,
}) {
  const inn = scorecard?.currentInnings === 2 && scorecard?.innings2
    ? scorecard.innings2
    : scorecard?.innings1;

  const statusBadge = {
    live: { label: 'LIVE', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', icon: Radio },
    reconnecting: { label: 'RECONNECTING', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', icon: RefreshCw },
    offline: { label: 'OFFLINE', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', icon: WifiOff },
  }[connStatus] || { label: 'LIVE', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', icon: Radio };

  const StatusIcon = statusBadge.icon;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/95 backdrop-blur-md">
      <div className="mx-auto max-w-6xl px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="Krikbuzz" className="h-7 w-7 rounded-lg" />
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
                Krikbuzz <span className="text-emerald-400">Live</span>
              </h1>
              <p className="text-[11px] text-slate-400 line-clamp-1">
                {match?.title || 'Mumbai Mavericks vs Bengaluru Blazers'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusBadge.cls}`}
            >
              <StatusIcon className={`h-3 w-3 ${connStatus === 'reconnecting' ? 'animate-spin' : ''}`} />
              {statusBadge.label}
            </span>

            <button
              type="button"
              onClick={onToggleAlerts}
              aria-label={alertsEnabled ? 'Wicket alerts enabled' : 'Enable wicket alerts'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                alertsEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {alertsEnabled ? <BellRing className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{alertsEnabled ? 'Alerts On' : 'Wicket Alerts'}</span>
            </button>

            {user ? (
              <div className="flex items-center gap-1.5">
                <span className="hidden rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 sm:inline-flex sm:items-center sm:gap-1">
                  {user.role === 'admin' && <Shield className="h-3 w-3 text-amber-400" />}
                  {user.name}
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Sign out"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Live Scoreboard Strip */}
        <div
          aria-live="polite"
          className="mt-3 rounded-xl border border-slate-800 bg-slate-900/80 p-3 shadow-lg"
        >
          {!inn ? (
            <div className="h-14 animate-pulse rounded-lg bg-slate-800/70" />
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-baseline gap-3">
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-300">
                  {inn.battingTeam}
                </span>
                <span className="text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                  {inn.totalRuns}/{inn.wickets}
                </span>
                <span className="text-sm font-medium text-slate-300">({inn.overs} ov)</span>
                <span className="text-xs text-slate-400">CRR {inn.runRate}</span>
                {inn.target !== null && (
                  <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-300">
                    Target {inn.target} • RRR {inn.requiredRunRate}
                  </span>
                )}
              </div>

              {/* Last 6 balls ticker */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Recent:</span>
                {(inn.recentBalls || []).slice(-6).map((b, i) => (
                  <span
                    key={`${b.over}-${i}`}
                    className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold ${
                      b.isWicket
                        ? 'bg-rose-500 text-white'
                        : b.label === '6'
                        ? 'bg-amber-500 text-slate-950'
                        : b.label === '4'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-slate-800 text-slate-200'
                    }`}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {scorecard?.result && (
            <div className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
              {scorecard.result} (Next match cycle starting automatically)
            </div>
          )}

          {winProbability && (
            <div className="mt-2.5 border-t border-slate-800/80 pt-2">
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-emerald-300">
                  {winProbability.battingTeam} {winProbability.battingTeamWinPct}%
                  {winProbability.deltaFromPrevBall !== 0 && (
                    <span className={`ml-1.5 ${winProbability.deltaFromPrevBall > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {winProbability.deltaFromPrevBall > 0
                        ? `▲ +${winProbability.deltaFromPrevBall}%`
                        : `▼ ${winProbability.deltaFromPrevBall}%`}
                    </span>
                  )}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-slate-500">Win Probability</span>
                <span className="font-semibold text-sky-300">
                  {winProbability.bowlingTeamWinPct}% {winProbability.bowlingTeam}
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="bg-emerald-500 transition-all duration-500"
                  style={{ width: `${winProbability.battingTeamWinPct}%` }}
                />
                <div
                  className="bg-sky-500 transition-all duration-500"
                  style={{ width: `${winProbability.bowlingTeamWinPct}%` }}
                />
              </div>
            </div>
          )}

          {user?.role === 'admin' && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-800 pt-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">Admin Sim:</span>
              {['next_ball', 'six', 'wicket', 'complete_over', 'end_innings', 'reset'].map((act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => onAdminAction(act)}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:border-amber-500/50 hover:text-amber-300"
                >
                  {act.replace('_', ' ')}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
