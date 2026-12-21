import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Flame, Trophy, MessageSquare, Bot, WifiOff, RefreshCw } from 'lucide-react';
import { ScoreboardHeader } from './components/ScoreboardHeader.jsx';
import { BallFeed } from './components/BallFeed.jsx';
import { PredictionsPanel } from './components/PredictionsPanel.jsx';
import { ChatPanel } from './components/ChatPanel.jsx';
import { AskPanel } from './components/AskPanel.jsx';
import { AuthModal } from './components/AuthModal.jsx';
import { WinPredictorCard } from './components/WinPredictorCard.jsx';
import { StadiumPulseBar } from './components/StadiumPulseBar.jsx';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './utils/offlineCache.js';
import { enableWicketPushAlerts } from './utils/pushNotifications.js';

const MATCH_ID = 'demo';

export default function App() {
  const [match, setMatch] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [winProbability, setWinProbability] = useState(null);
  const [winTimeline, setWinTimeline] = useState([]);
  const [reactionCounts, setReactionCounts] = useState({ fire: 0, wicket: 0, clap: 0, six: 0 });
  const [hypeScore, setHypeScore] = useState(0);
  const [balls, setBalls] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [myPredictions, setMyPredictions] = useState([]);
  const [inningsSummary, setInningsSummary] = useState(null);
  const [connStatus, setConnStatus] = useState(navigator.onLine ? 'reconnecting' : 'offline');
  const [activeTab, setActiveTab] = useState('feed');
  const [errorMsg, setErrorMsg] = useState(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);

  const [auth, setAuth] = useState(() => {
    try {
      const saved = localStorage.getItem('krikbuzz_auth');
      return saved ? JSON.parse(saved) : { token: null, user: null };
    } catch {
      return { token: null, user: null };
    }
  });

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const alertsRef = useRef(alertsEnabled);
  alertsRef.current = alertsEnabled;

  const persistSnapshot = useCallback((nextMatch, nextScorecard, nextBalls, seq) => {
    saveOfflineSnapshot(MATCH_ID, {
      match: nextMatch,
      scorecard: nextScorecard,
      balls: nextBalls.slice(-100),
      lastSeq: seq,
      savedAt: Date.now(),
    });
  }, []);

  const hydrateInitialData = useCallback(async () => {
    try {
      const [mRes, cRes, lRes, wpRes] = await Promise.all([
        fetch('/api/matches'),
        fetch(`/api/matches/${MATCH_ID}/chat`),
        fetch(`/api/matches/${MATCH_ID}/leaderboard`),
        fetch(`/api/matches/${MATCH_ID}/win-probability`),
      ]);
      if (mRes.ok) {
        const { matches } = await mRes.json();
        const demo = matches.find((m) => m.id === MATCH_ID) || matches[0];
        if (demo) {
          setMatch(demo);
          setScorecard(demo.scorecard);
          if (demo.winProbability) setWinProbability(demo.winProbability);
        }
      }
      if (wpRes.ok) {
        const wpData = await wpRes.json();
        setWinProbability(wpData);
        if (Array.isArray(wpData.timeline)) setWinTimeline(wpData.timeline);
      }
      if (cRes.ok) {
        const { messages } = await cRes.json();
        setChatMessages(messages);
      }
      if (lRes.ok) {
        const { leaderboard: lb } = await lRes.json();
        setLeaderboard(lb);
      }
      setErrorMsg(null);
    } catch {
      const cached = await loadOfflineSnapshot(MATCH_ID);
      if (cached) {
        setMatch(cached.match);
        setScorecard(cached.scorecard);
        setBalls(cached.balls || []);
        lastSeqRef.current = cached.lastSeq || 0;
      } else {
        setErrorMsg('Unable to reach Krikbuzz server. Check your connection and retry.');
      }
    }
  }, []);

  useEffect(() => {
    if (!auth.token) {
      setMyPredictions([]);
      return;
    }
    fetch(`/api/matches/${MATCH_ID}/predictions`, {
      headers: { Authorization: `Bearer ${auth.token}` },
    })
      .then((r) => (r.ok ? r.json() : { predictions: [] }))
      .then((d) => setMyPredictions(d.predictions || []))
      .catch(() => {});
  }, [auth.token]);

  useEffect(() => {
    let closed = false;
    let reconnectTimer = null;

    const connectWs = () => {
      if (closed) return;
      if (!navigator.onLine) {
        setConnStatus('offline');
        return;
      }
      setConnStatus('reconnecting');
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?matchId=${MATCH_ID}&since=${lastSeqRef.current}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!closed) setConnStatus('live');
      };

      ws.onmessage = (evt) => {
        const data = JSON.parse(evt.data);
        if (data.type === 'ball') {
          if (data.seq > lastSeqRef.current) {
            lastSeqRef.current = data.seq;
          }
          setScorecard(data.scorecard);
          if (data.winProbability) {
            setWinProbability(data.winProbability);
            setWinTimeline((prev) => {
              if (prev.some((pt) => pt.seq === data.seq)) return prev;
              return [
                ...prev.slice(-119),
                {
                  seq: data.seq,
                  overLabel: `${data.over - 1}.${data.ballInOver}`,
                  battingTeam: data.winProbability.battingTeam,
                  battingTeamWinPct: data.winProbability.battingTeamWinPct,
                  delta: data.winProbability.deltaFromPrevBall,
                  isWicket: data.isWicket,
                  runs: data.runs + data.extras,
                },
              ];
            });
          }
          setBalls((prev) => {
            if (prev.some((b) => b.seq === data.seq)) return prev;
            const next = [...prev, data].slice(-120);
            persistSnapshot(match, data.scorecard, next, lastSeqRef.current);
            return next;
          });
          if (data.isWicket && alertsRef.current && 'Notification' in window && Notification.permission === 'granted') {
            new Notification(`WICKET! ${data.batter} OUT`, {
              body: `${data.bowler} strikes!`,
              icon: '/icon.svg',
            });
          }
        } else if (data.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) => (b.seq === data.seq ? { ...b, commentary: data.commentary } : b))
          );
        } else if (data.type === 'chat') {
          setChatMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
        } else if (data.type === 'leaderboard_update') {
          setLeaderboard(data.leaderboard || []);
        } else if (data.type === 'innings_summary') {
          setInningsSummary(data);
        } else if (data.type === 'reaction_batch') {
          setReactionCounts((prev) => ({
            fire: prev.fire + (data.counts?.fire || 0),
            wicket: prev.wicket + (data.counts?.wicket || 0),
            clap: prev.clap + (data.counts?.clap || 0),
            six: prev.six + (data.counts?.six || 0),
          }));
          setHypeScore(data.hypeScore ?? 0);
        }
      };

      ws.onclose = () => {
        if (closed) return;
        setConnStatus(navigator.onLine ? 'reconnecting' : 'offline');
        reconnectTimer = setTimeout(connectWs, 2000);
      };
    };

    hydrateInitialData().then(connectWs);

    const onOnline = () => {
      hydrateInitialData();
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        connectWs();
      }
    };
    const onOffline = () => setConnStatus('offline');

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      closed = true;
      clearTimeout(reconnectTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (wsRef.current) wsRef.current.close();
    };
  }, [hydrateInitialData, persistSnapshot]);

  const handleAuthSuccess = (data) => {
    const next = { token: data.token, user: data.user };
    setAuth(next);
    localStorage.setItem('krikbuzz_auth', JSON.stringify(next));
  };

  const handleLogout = () => {
    setAuth({ token: null, user: null });
    localStorage.removeItem('krikbuzz_auth');
  };

  const handleToggleAlerts = async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    try {
      await enableWicketPushAlerts();
      setAlertsEnabled(true);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleSubmitPrediction = async (payload) => {
    const res = await fetch(`/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Prediction failed');
    setMyPredictions((prev) => [...prev, data.prediction]);
  };

  const handleSendChat = async (text) => {
    const res = await fetch(`/api/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ text }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.reason || data.error || 'Failed to send message');
  };

  const handleAsk = async (question) => {
    const res = await fetch(`/api/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Ask failed');
    return data;
  };

  const handleAdminAction = async (action) => {
    await fetch(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ action }),
    });
  };

  const handleReaction = async (reactionType) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'reaction', reaction: reactionType }));
      return;
    }
    try {
      await fetch(`/api/matches/${MATCH_ID}/reactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
        body: JSON.stringify({ type: reactionType }),
      });
    } catch {
      // ignore reaction network error
    }
  };

  return (
    <div className="min-h-screen bg-[#070b14] pb-20 text-slate-100 md:pb-8">
      <ScoreboardHeader
        match={match}
        scorecard={scorecard}
        winProbability={winProbability}
        connStatus={connStatus}
        user={auth.user}
        alertsEnabled={alertsEnabled}
        onToggleAlerts={handleToggleAlerts}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onAdminAction={handleAdminAction}
      />

      {connStatus === 'offline' && (
        <div className="mx-auto mt-3 flex max-w-6xl items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <WifiOff className="h-4 w-4" />
            <span>Offline Mode — showing last synced scorecard. Missed balls will replay automatically when back online.</span>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="mx-auto mt-3 flex max-w-6xl items-center justify-between rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={hydrateInitialData}
            className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-2 py-1 font-semibold hover:bg-amber-500/30"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {/* Main Content: Multi-panel on Desktop, Tabbed on Mobile */}
      <main className="mx-auto max-w-6xl space-y-4 px-4 pt-4">
        <StadiumPulseBar
          reactionCounts={reactionCounts}
          hypeScore={hypeScore}
          onReact={handleReaction}
        />

        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <section className={`${activeTab === 'feed' ? 'block' : 'hidden'} space-y-4 md:col-span-5 md:block`}>
            <WinPredictorCard winProbability={winProbability} timeline={winTimeline} />
            <BallFeed balls={balls} scorecard={scorecard} inningsSummary={inningsSummary} />
          </section>

          <section className={`${activeTab === 'predict' ? 'block' : 'hidden'} md:col-span-3 md:block`}>
            <PredictionsPanel
              scorecard={scorecard}
              user={auth.user}
              myPredictions={myPredictions}
              leaderboard={leaderboard}
              onSubmitPrediction={handleSubmitPrediction}
              onOpenAuth={() => setAuthOpen(true)}
            />
          </section>

          <section className={`${activeTab === 'chat' || activeTab === 'ask' ? 'block' : 'hidden'} space-y-4 md:col-span-4 md:block`}>
            <div className={`${activeTab === 'chat' ? 'block' : 'hidden'} md:block`}>
              <ChatPanel
                messages={chatMessages}
                user={auth.user}
                onSendMessage={handleSendChat}
                onOpenAuth={() => setAuthOpen(true)}
              />
            </div>
            <div className={`${activeTab === 'ask' ? 'block' : 'hidden'} md:block`}>
              <AskPanel onAsk={handleAsk} />
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Match sections"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-4 border-t border-slate-800 bg-[#070b14]/95 backdrop-blur-md md:hidden"
      >
        {[
          { id: 'feed', label: 'Feed', icon: Flame },
          { id: 'predict', label: 'Predict', icon: Trophy },
          { id: 'chat', label: 'Chat', icon: MessageSquare },
          { id: 'ask', label: 'Ask AI', icon: Bot },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium ${
                active ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
