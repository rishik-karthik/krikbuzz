import React, { useState } from 'react';
import { Trophy, Lock, CheckCircle2, Target } from 'lucide-react';

const BUCKETS = [
  { id: '0-5', label: '0 – 5 Runs', hint: 'Tight over' },
  { id: '6-10', label: '6 – 10 Runs', hint: 'Balanced over' },
  { id: '11+', label: '11+ Runs', hint: 'Big over!' },
];

export function PredictionsPanel({
  scorecard,
  user,
  myPredictions,
  leaderboard,
  onSubmitPrediction,
  onOpenAuth,
}) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const currentInnings = scorecard?.currentInnings || 1;
  const inn = currentInnings === 2 && scorecard?.innings2 ? scorecard.innings2 : scorecard?.innings1;
  const maxOvers = scorecard?.maxOvers || 5;

  // Next unstarted over
  const activeOver = inn ? Math.floor(inn.legalBalls / 6) + 1 : 1;
  const activeOverStarted = inn
    ? inn.legalBalls % 6 > 0 || (inn.overRuns && inn.overRuns[String(activeOver)] !== undefined)
    : false;
  const targetOver = activeOverStarted ? activeOver + 1 : activeOver;
  const canPredictOver = inn && !inn.completed && targetOver <= maxOvers;

  const existingPred = myPredictions.find(
    (p) => p.innings === currentInnings && p.over === targetOver
  );

  const handlePredict = async () => {
    if (!user) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await onSubmitPrediction({ innings: currentInnings, over: targetOver, bucket: selectedBucket });
      setFeedback({ type: 'ok', text: `Locked in "${selectedBucket}" for Innings ${currentInnings}, Over ${targetOver}!` });
    } catch (err) {
      setFeedback({ type: 'err', text: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Pre-Over Prediction Card */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
            <Target className="h-4 w-4" />
            Over Runs Predictor
          </h2>
          {canPredictOver ? (
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
              Innings {currentInnings} • Over {targetOver} Open
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-400">
              <Lock className="h-3 w-3" /> Innings Ending
            </span>
          )}
        </div>

        <p className="mt-1.5 text-xs text-slate-400">
          Exact match = <strong className="text-slate-200">10 pts</strong> • Adjacent = <strong className="text-slate-200">3 pts</strong>
        </p>

        {existingPred ? (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Your prediction for Over {targetOver}: <strong>{existingPred.bucket}</strong>
            </span>
          </div>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  disabled={!canPredictOver}
                  onClick={() => setSelectedBucket(b.id)}
                  className={`rounded-lg border p-2.5 text-left transition ${
                    selectedBucket === b.id
                      ? 'border-emerald-500 bg-emerald-500/15 text-white'
                      : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-slate-600'
                  } disabled:opacity-50`}
                >
                  <div className="text-sm font-bold">{b.label}</div>
                  <div className="text-[11px] text-slate-400">{b.hint}</div>
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={!canPredictOver || submitting}
              onClick={handlePredict}
              className="w-full rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {user ? (submitting ? 'Submitting...' : `Lock Prediction for Over ${targetOver}`) : 'Sign In to Predict'}
            </button>
          </div>
        )}

        {feedback && (
          <p className={`mt-2 text-xs ${feedback.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>
            {feedback.text}
          </p>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-400">
          <Trophy className="h-4 w-4" />
          Live Leaderboard
        </h3>

        {leaderboard.length === 0 ? (
          <p className="mt-3 text-xs text-slate-400">No scored predictions yet. Be the first on the board!</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-800/70">
            {leaderboard.map((row) => (
              <div key={row.userId} className="flex items-center justify-between py-2 text-sm">
                <div className="flex items-center gap-2.5">
                  <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                    row.rank === 1 ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                  }`}>
                    {row.rank}
                  </span>
                  <span className="font-medium text-slate-100">{row.name}</span>
                </div>
                <div className="text-right">
                  <span className="font-bold text-emerald-400">{row.points} pts</span>
                  <span className="ml-2 text-xs text-slate-500">({row.exactHits} exact)</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
