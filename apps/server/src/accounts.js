// Phone-number sign-in with a one-time code. There is no SMS provider yet: in demo mode the
// code is returned to the screen. Production must send it by SMS and never return it.
import { createHash, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';

export const ROLES = ['rider', 'driver', 'company'];
const CODE_MS = 5 * 60_000;
const WINDOW_MS = 10 * 60_000;
const MAX_CODES = 3;
const MAX_TRIES = 5;

export function normalisePhone(input) {
  let s = String(input ?? '').replace(/[\s()-]/g, '');
  if (/^0\d{10}$/.test(s)) s = `+234${s.slice(1)}`; // Nigerian local format
  if (!/^\+\d{10,15}$/.test(s)) throw new AppError(400, 'bad_phone', 'Enter a phone number such as 0803 000 0000 or +234 803 000 0000');
  return s;
}

const hash = (code) => createHash('sha256').update(code).digest();

export class Accounts {
  constructor(now = Date.now) {
    this.now = now;
    this.accounts = new Map(); // "role:phone" -> { id, role, phone, name, subjectId, createdAt }
    this.codes = new Map(); // "role:phone" -> { hash, expiresAt, tries, sent: [] }
    this.deleted = new Set(); // ids whose sessions must no longer work
    this.ended = new Map(); // tag of a signed-out session -> when it would have run out
    this.endedAll = new Map(); // "role.id" -> sessions begun up to this moment are over
  }

  start(role, phone) {
    if (!ROLES.includes(role)) throw new AppError(400, 'bad_role', 'Unknown account type');
    const key = `${role}:${normalisePhone(phone)}`;
    const now = this.now();
    const sent = (this.codes.get(key)?.sent ?? []).filter((t) => now - t < WINDOW_MS);
    if (sent.length >= MAX_CODES) throw new AppError(429, 'too_many', 'Too many codes requested. Wait 10 minutes.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.codes.set(key, { hash: hash(code), expiresAt: now + CODE_MS, tries: 0, sent: [...sent, now] });
    return code;
  }

  verify(role, phone, code, name) {
    const number = normalisePhone(phone);
    const key = `${role}:${number}`;
    const pending = this.codes.get(key);
    if (!pending?.hash || pending.expiresAt < this.now()) throw new AppError(400, 'code_expired', 'Ask for a new code');
    if (pending.tries >= MAX_TRIES) throw new AppError(429, 'too_many', 'Too many wrong codes. Ask for a new one.');
    if (!timingSafeEqual(hash(String(code ?? '')), pending.hash)) {
      pending.tries += 1;
      throw new AppError(400, 'wrong_code', 'Wrong code');
    }
    pending.hash = null; // single use; the send history stays for rate limiting
    let account = this.accounts.get(key);
    if (!account) {
      this.mayJoin?.(role);
      account = { id: randomUUID(), role, phone: number, name: '', subjectId: null, createdAt: this.now() };
      this.accounts.set(key, account);
    }
    if (name) account.name = String(name).trim().slice(0, 40);
    return account;
  }

  signOut(person, tag, expires, everywhere) {
    for (const [old, at] of this.ended) if (at < this.now()) this.ended.delete(old);
    this.ended.set(tag, expires);
    if (everywhere) this.endedAll.set(person, this.now());
  }

  signedOut(person, tag, begunAt) {
    return this.ended.has(tag) || begunAt <= (this.endedAll.get(person) ?? -Infinity);
  }

  byId(id) {
    return [...this.accounts.values()].find((a) => a.id === id) ?? null;
  }

  // A passenger books only once we know their name and who to call in an emergency.
  incomplete(id) {
    const a = this.byId(id);
    return !!a && a.role === 'rider' && !(a.name && a.emergencyPhone);
  }

  // Someone our safety team can call. Checked in full before anything is saved.
  contact({ emergencyName, emergencyPhone }, ownPhone) {
    const who = String(emergencyName ?? '').trim().slice(0, 40);
    if (!who) throw new AppError(400, 'missing_field', 'Enter your emergency contact’s name');
    const number = normalisePhone(emergencyPhone);
    if (number === ownPhone) throw new AppError(400, 'bad_phone', 'Your emergency contact needs their own phone number');
    return { emergencyName: who, emergencyPhone: number };
  }

  updateRider(account, { name, email, home, work, emergencyName, emergencyPhone }, places) {
    if (name !== undefined && !String(name).trim()) throw new AppError(400, 'missing_field', 'Enter your name');
    const contact = emergencyName !== undefined || emergencyPhone !== undefined ? this.contact({ emergencyName, emergencyPhone }, account.phone) : null;
    if (name !== undefined) account.name = String(name).trim().slice(0, 40);
    Object.assign(account, contact);
    if (email !== undefined) {
      const e = String(email).trim().slice(0, 80);
      if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw new AppError(400, 'bad_email', 'Check the email address');
      account.email = e;
    }
    const known = (id) => (places.some((p) => p.id === id) ? id : '');
    if (home !== undefined) account.home = known(home);
    if (work !== undefined) account.work = known(work);
    return { ok: true };
  }

  erase(role, subjectId) {
    for (const [key, a] of this.accounts) {
      if (a.role === role && (role === 'rider' ? a.id : a.subjectId) === subjectId) this.accounts.delete(key);
    }
    this.deleted.add(subjectId);
  }

  // ---- company staff. The person who registered is the owner. ----
  team(companyId) {
    return [...this.accounts.values()].filter((a) => a.role === 'company' && a.subjectId === companyId)
      .map((a) => ({ id: a.id, name: a.staffName ?? '', phone: a.phone, staffRole: a.staffRole ?? 'owner' }));
  }

  invite(companyId, { phone, name, staffRole }) {
    if (!['manager', 'finance', 'viewer'].includes(staffRole)) throw new AppError(400, 'bad_role', 'Choose manager, finance or viewer');
    const number = normalisePhone(phone);
    const staffName = String(name ?? '').trim().slice(0, 40);
    if (!staffName) throw new AppError(400, 'missing_field', 'Name is required');
    if (this.team(companyId).length >= 20) throw new AppError(429, 'too_many', 'A company can have 20 staff');
    const key = `company:${number}`;
    const existing = this.accounts.get(key);
    if (existing?.subjectId) throw new AppError(409, 'duplicate', 'That number already belongs to a company account');
    const account = existing ?? { id: randomUUID(), role: 'company', phone: number, name: '', createdAt: this.now() };
    Object.assign(account, { subjectId: companyId, staffRole, staffName });
    this.accounts.set(key, account);
    return { id: account.id };
  }

  removeStaff(companyId, accountId) {
    const a = this.byId(accountId);
    if (!a || a.role !== 'company' || a.subjectId !== companyId) throw new AppError(404, 'not_found', 'Staff member not found');
    if (!a.staffRole) throw new AppError(409, 'owner', 'The owner cannot be removed');
    Object.assign(a, { subjectId: null, staffRole: undefined, staffName: undefined });
    return { ok: true };
  }

  // Finds the account behind a signed-in session.
  forSubject(role, subjectId) {
    return [...this.accounts.values()].find((a) => a.role === role && (role === 'rider' ? a.id : a.subjectId) === subjectId) ?? null;
  }
}
