# Krikbuzz Live — Architecture & Engineering Walkthrough

## 1. How a Reconnecting Fan Gets Missed Balls (Race-Free Replay)

When a client connects or reconnects to `/ws?matchId=<id>&since=<seq>`, the server executes a 5-step **Buffer-Query-Drain** protocol in `server/src/ws/hub.js`:

1. **Subscribe in `BUFFERING` mode first**: Before querying PostgreSQL, the socket is registered on `match:<id>` with `mode = 'BUFFERING'`. Any live ball emitted during the DB query is pushed into a per-socket in-memory `buffer` rather than written directly to the socket.
2. **Query missed history**: PostgreSQL is queried for `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
3. **Stream DB balls**: Missed balls are sent in strict ascending `seq` order while tracking `lastSentSeq`.
4. **Drain & deduplicate buffer**: Queued live events are drained in order; any `ball` event with `seq <= lastSentSeq` is dropped, eliminating overlap between the DB snapshot and live stream.
5. **Switch to `LIVE` mode**: Subsequent events stream immediately with the same `seq > lastSentSeq` guard.

**Guarantee**: Zero missed balls, zero duplicates, and strict ascending `seq` ordering even if a delivery is committed mid-replay.

---

## 2. How We Stop the AI from Inventing Stats (Anti-Hallucination Grounding)

`POST /api/matches/:id/ask` (`server/src/routes/ask.js` + `server/src/ai/facts.js`) enforces a three-layer grounding pipeline:

1. **Deterministic `MatchFacts` Extraction**: Before any LLM call, `computeMatchFacts(matchId)` reads the persisted `balls` rows for the current match cycle from PostgreSQL and computes exact team totals, wickets, overs, run rates, batter stats, bowler stats, partnerships, extras, and recent balls in code.
2. **Out-of-Scope Pre-Filter**: Questions asking for external, unrecorded, or predictive information (weather, stadium capacity, toss, career stats, future outcomes) are intercepted and explicitly refused with an explanation of what live match data is available.
3. **Closed-World Prompt + Deterministic Fallback**: When an LLM key is configured, ONLY `MatchFacts` + the user's question are passed with strict instructions never to invent or extrapolate numbers. If no LLM key is set or the request times out (`3500ms`), `answerDeterministically()` answers standard stat queries directly from `MatchFacts`.

---

## 3. What Breaks First at 100,000 Concurrent Fans (and Exact Mitigations)

At 100,000 concurrent fans, four bottlenecks emerge in order:

1. **Single-Node Socket / Memory / File Descriptor Ceiling**: A single Node.js process hits OS `ulimit -n` and V8 heap limits long before 100k TLS/WebSocket connections.
   - *Mitigation*: Horizontally scale stateless WS gateway pods behind Layer-4/7 load balancers (`nginx` / Envoy), tune `fs.file-max` and `ulimit -n`, and shard by `matchId`.
2. **PostgreSQL Read Amplification on Reconnect Storms**: If 50,000 mobile clients drop and reconnect simultaneously after a network blip, 50,000 `SELECT * FROM balls WHERE seq > $since` queries will saturate Postgres connections and IOPS.
   - *Mitigation*: Serve replay slices from an in-memory **Redis Stream / Sorted Set hot cache** (`ZRANGEBYSCORE match:demo:balls (since +inf`) with Postgres as cold fallback, plus client-side exponential backoff with jitter (`random(0, 3000ms)`).
3. **Redis Pub/Sub Single-Threaded Fan-Out**: A single Redis Pub/Sub instance broadcasting every ball to 100+ gateway nodes can become CPU-bound.
   - *Mitigation*: Use Redis Cluster sharded by `matchId` (or Kafka/NATS JetStream) and batch non-critical updates (e.g. leaderboard snapshots).
4. **LLM Rate Limits & Cost on Ball Commentary / Ask**: Calling an external LLM on every ball or fan question at 100k scale hits API rate limits.
   - *Mitigation*: Ball commentary is generated once per ball centrally (not per fan) and cached; `POST /api/matches/:id/ask` should cache identical normalized questions in Redis keyed by `(matchId, lastSeq)` with a short TTL.

---

## 4. Historically Calibrated Live Win Predictor (Zero-Latency Math)

`server/src/cricket/winPredictor.js` and `server/src/cricket/historicalData.js` compute live win probabilities in `<1ms` without any external LLM call:

- **DLS Resource Normalization**: A 2D resource-remaining table indexed by wickets lost (`0..10`) and normalized overs remaining fraction (`0.0..1.0`) scales seamlessly across both 5-over `demo` matches and 20-over T20s.
- **Historical Priors + Self-Calibration**: `historical_matches` in PostgreSQL is seeded with 25 T20/IPL match outcomes and automatically appends each completed `demo` cycle, refreshing the in-memory `avgFirstInningsParRpo` and `chaseWinRate` cache.
- **What-If Conditional Previews**: For each live delivery, the engine runs the exact `applyBall()` + `computeWinProbability()` pipeline on 4 simulated next-ball outcomes (`dot`, `4`, `6`, `wicket`) so fans see instantaneous conditional probability shifts.

---

## 5. 250ms-Batched Stadium Pulse (Preventing Fan-Out Storms)

If 100,000 fans tap reactions at 2 taps/sec, naive per-tap broadcasting would emit 200,000 Redis Pub/Sub messages/sec and 20 billion WebSocket frames/sec. Instead, `server/src/routes/reactions.js`:

- Enforces a 15-taps/10s rate limit per user/IP/socket (`429` on excess).
- Aggregates taps in an in-memory per-match counter map (`{ fire, wicket, clap, six }`).
- Flushes at most **4 frames/sec** (`250ms` tick, skipped when idle) over Redis Pub/Sub as a single `reaction_batch` event with a rolling 10-second `hypeScore` (`0–100`), keeping `type: "ball"` p99 latency unaffected.
