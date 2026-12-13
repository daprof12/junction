// Who a wallet belongs to. Money is only paid to a bank account in that person's own name.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';

export const PIN_TRIES = 5;
const LOCK_MS = 30 * 60_000;
const IGNORE = new Set(['LTD', 'LIMITED', 'PLC']);

const words = (name) => new Set(String(name ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().split(/[^A-Z]+/).filter((w) => w.length > 1 && !IGNORE.has(w)));

// Banks write names in any order and often leave a middle name out, so every word of the shorter
// name must be in the longer one. A person needs at least two words to agree.
export function namesMatch(a, b, { business = false } = {}) {
  const [small, big] = [words(a), words(b)].sort((x, y) => x.size - y.size);
  if (!small.size || ![...small].every((w) => big.has(w))) return false;
  return small.size >= 2 || (business && big.size === 1);
}

const hash = (pin, salt) => scryptSync(pin, salt, 32);

export function setPin(map, key, pin) {
  if (!/^\d{4}$/.test(String(pin ?? ''))) throw new AppError(400, 'bad_pin', 'Choose a 4-digit PIN');
  if (map.has(key)) throw new AppError(409, 'has_pin', 'You already have a PIN. Contact support to reset it.');
  if (/^(\d)\1{3}$/.test(pin) || '01234567890'.includes(pin)) throw new AppError(400, 'weak_pin', 'That PIN is too easy to guess');
  const salt = randomBytes(16).toString('hex');
  map.set(key, { salt, hash: hash(pin, salt).toString('hex'), fails: 0, lockedUntil: 0 });
}

export function checkPin(map, key, pin, now) {
  const stored = map.get(key);
  if (!stored) throw new AppError(400, 'no_pin', 'Create your wallet PIN first');
  if (stored.lockedUntil > now) throw new AppError(429, 'pin_locked', 'Too many wrong PINs. Try again later or contact support.');
  if (timingSafeEqual(hash(String(pin ?? ''), stored.salt), Buffer.from(stored.hash, 'hex'))) {
    stored.fails = 0;
    return;
  }
  stored.fails += 1;
  if (stored.fails >= PIN_TRIES) Object.assign(stored, { fails: 0, lockedUntil: now + LOCK_MS });
  throw new AppError(400, 'wrong_pin', 'Wrong PIN');
}
