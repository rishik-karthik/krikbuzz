import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

const localEmitter = new EventEmitter();
localEmitter.setMaxListeners(0);

// In-memory sliding window store: key -> array of timestamps (ms)
const memoryRateWindows = new Map();

let pubClient = null;
let subClient = null;
let redisMode = 'memory';

export async function initRedis(redisUrl = process.env.REDIS_URL) {
  if (!redisUrl) {
    redisMode = 'memory';
    return { mode: 'memory' };
  }

  try {
    pubClient = new Redis(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });
    subClient = new Redis(redisUrl, { maxRetriesPerRequest: 3, lazyConnect: true });
    await Promise.all([pubClient.connect(), subClient.connect()]);

    subClient.on('message', (channel, message) => {
      try {
        const parsed = JSON.parse(message);
        localEmitter.emit(channel, parsed);
      } catch {
        // Ignore malformed pub/sub payloads
      }
    });

    redisMode = 'redis';
    return { mode: 'redis' };
  } catch (err) {
    console.warn('[Redis] Failed to connect, falling back to in-memory:', err.message);
    if (pubClient) pubClient.disconnect();
    if (subClient) subClient.disconnect();
    pubClient = null;
    subClient = null;
    redisMode = 'memory';
    return { mode: 'memory' };
  }
}

export function getRedisMode() {
  return redisMode;
}

export async function publishEvent(channel, payload) {
  if (redisMode === 'redis' && pubClient) {
    await pubClient.publish(channel, JSON.stringify(payload));
  } else {
    localEmitter.emit(channel, payload);
  }
}

export async function subscribeChannel(channel, handler) {
  if (redisMode === 'redis' && subClient) {
    await subClient.subscribe(channel);
  }
  localEmitter.on(channel, handler);
  return () => {
    localEmitter.off(channel, handler);
  };
}

/**
 * Sliding-window rate limiter: maxCount requests per windowMs.
 * Uses Redis sorted set when available, or in-memory timestamps otherwise.
 */
export async function checkRateLimit(key, maxCount = 5, windowMs = 10_000) {
  const now = Date.now();
  const windowStart = now - windowMs;

  if (redisMode === 'redis' && pubClient) {
    const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const multi = pubClient.multi();
    multi.zremrangebyscore(key, 0, windowStart);
    multi.zcard(key);
    multi.zadd(key, now, member);
    multi.pexpire(key, windowMs);
    const results = await multi.exec();
    const currentCount = results?.[1]?.[1] ?? 0;
    if (currentCount >= maxCount) {
      // Remove the member we optimistically added so blocked attempts don't extend window unfairly
      await pubClient.zrem(key, member);
      return { allowed: false, remaining: 0, retryAfterMs: windowMs };
    }
    return { allowed: true, remaining: Math.max(0, maxCount - currentCount - 1) };
  }

  const timestamps = (memoryRateWindows.get(key) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= maxCount) {
    memoryRateWindows.set(key, timestamps);
    const oldest = timestamps[0];
    return { allowed: false, remaining: 0, retryAfterMs: Math.max(100, oldest + windowMs - now) };
  }
  timestamps.push(now);
  memoryRateWindows.set(key, timestamps);
  return { allowed: true, remaining: Math.max(0, maxCount - timestamps.length) };
}

export function resetMemoryRateLimits() {
  memoryRateWindows.clear();
}

/**
 * Distributed lock for the demo match simulator so only one API instance emits a ball per tick.
 * Returns true if acquired (or if running in single-node memory mode).
 */
export async function acquireSimulatorLock(matchId = 'demo', ttlMs = 2500) {
  if (redisMode === 'redis' && pubClient) {
    const instanceId = process.env.INSTANCE_ID || `pid-${process.pid}`;
    const res = await pubClient.set(`krikbuzz:sim:lock:${matchId}`, instanceId, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }
  return true;
}

export async function closeRedis() {
  if (pubClient) {
    await pubClient.quit().catch(() => {});
    pubClient = null;
  }
  if (subClient) {
    await subClient.quit().catch(() => {});
    subClient = null;
  }
  redisMode = 'memory';
  localEmitter.removeAllListeners();
}
