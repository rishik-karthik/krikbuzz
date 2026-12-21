# Krikbuzz Live

A real-time, mobile-first cricket match centre built with Node.js (ESM), Express, native RFC 6455 WebSockets (`ws`), PostgreSQL, Redis Pub/Sub, and a React + Tailwind CSS PWA.

## Quick Start (Local Single-Node)

```bash
npm install
npm run build
npm start
```

The server starts on `http://localhost:3001` (using embedded PGlite PostgreSQL + in-memory Pub/Sub & rate limiter when `DATABASE_URL` and `REDIS_URL` are unset).

For frontend hot-reload development:
```bash
npm run dev          # Terminal 1: API + WS server on :3001
npm run dev:client   # Terminal 2: Vite dev server on :5173
```

## Production Stack (Docker Compose: 2 API Instances + Nginx + Postgres + Redis)

```bash
docker compose up --build
```
Nginx load-balances `/api/*` and `/ws` across `api-1` and `api-2` on `http://localhost:8080`.

## Environment Variables

See `.env.example`:
- `PORT` (default `3001`)
- `JWT_SECRET`
- `ADMIN_EMAIL` (default `admin@krikbuzz.live`)
- `ADMIN_PASSWORD` (default `Admin@12345`)
- `DATABASE_URL` (optional; PostgreSQL connection string)
- `REDIS_URL` (optional; Redis connection string for multi-instance Pub/Sub & rate limiting)
- `GEMINI_API_KEY` / `GROQ_API_KEY` / `OPENROUTER_API_KEY` (optional; deterministic fallback used if unset)
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (optional; ephemeral VAPID keys generated if unset)

## Seeded Admin Credentials

- **Email**: `admin@krikbuzz.live`
- **Password**: `Admin@12345`

## Example API Calls

```bash
# Health check
curl http://localhost:3001/api/health

# Signup fan
curl -X POST http://localhost:3001/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"email":"fan@test.com","password":"password123","name":"Fan"}'

# Login admin
curl -X POST http://localhost:3001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@krikbuzz.live","password":"Admin@12345"}'

# Ask the Match (grounded stats)
curl -X POST http://localhost:3001/api/matches/demo/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"Who is the top scorer?"}'
```

## Running Tests

```bash
npm test       # Unit & full API/WS contract tests (Vitest)
npm run test:load  # 50-client concurrent WS fan-out & 10s reconnect-replay test
```
