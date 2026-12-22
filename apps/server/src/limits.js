// Slows down guessing and stops one visitor from running up the bill for text messages.
import { AppError } from './domain.js';

// Behind a proxy every request seems to come from the proxy, so its last entry names the visitor.
// TRUST_PROXY=1 says there is one. Without it the header is ignored, because anyone can write it.
export function addressOf(req, trustProxy = process.env.TRUST_PROXY === '1') {
  const named = trustProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim();
  return named || req.socket.remoteAddress || 'unknown';
}

export function createLimiter({ max, windowMs, now, message = 'Too many attempts, try again later' }) {
  const seen = new Map(); // key -> times
  const recent = (key) => (seen.get(key) ?? []).filter((t) => now() - t < windowMs);
  return {
    check(key) {
      if (recent(key).length >= max) throw new AppError(429, 'too_many', message);
    },
    add(key) {
      if (seen.size > 10_000) for (const k of seen.keys()) if (!recent(k).length) seen.delete(k);
      seen.set(key, [...recent(key), now()]);
    },
  };
}
