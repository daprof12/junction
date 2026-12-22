// A fleet company's own software: API keys, signed messages (webhooks) and the calls it may make.
// Separate from partner apps (partners.js), which exchange live trip requests.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { AppError } from './domain.js';
import { sign } from './partners.js';

const MAX_EVENTS = 300; // kept per company
const MAX_TRIES = 6;
const PER_MINUTE = 120;
export const EVENT_TYPES = ['application.received', 'application.expired', 'contract.started', 'contract.ended', 'payment.recorded', 'vehicle.added', 'vehicle.removed', 'trip.completed', 'ping'];

const sha = (s) => createHash('sha256').update(s).digest();
const privateAddress = (ip) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip)
  || /^(::|f[cd]|fe[89ab])/i.test(ip);

// A company types this address itself, so it must not be able to point at our own network.
export function companyWebhook(url, allowLocal = false) {
  if (!url) return '';
  let u;
  try { u = new URL(url); } catch { throw new AppError(400, 'bad_url', 'Enter a full web address'); }
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (allowLocal && local && !u.username && !u.password) return u.href;
  if (u.protocol !== 'https:' || u.username || u.password) throw new AppError(400, 'bad_url', 'The address must start with https://');
  if (local || isIP(u.hostname.replace(/^\[|\]$/g, '')) || !u.hostname.includes('.') || /\.(local|internal|localhost)$/.test(u.hostname)) {
    throw new AppError(400, 'bad_url', 'Use the public web address of your system');
  }
  return u.href;
}

export class Integrations {
  // key derives each company's signing secret, so no secret is saved.
  constructor(platform, fleet, { key = randomBytes(32), send = fetch, resolve = lookup, allowLocal = false } = {}) {
    Object.assign(this, { platform, fleet, send, resolve, allowLocal });
    this.key = sha(key);
    this.apps = new Map(); // companyId -> settings
    this.events = []; // { seq, companyId, type, at, data, tries, nextTry, delivered }
    this.seq = 0;
    this.calls = new Map(); // companyId -> recent call times
    this.#watch();
  }

  // Tells the company's system about changes, however they were made.
  #watch() {
    const after = (name, then) => {
      const original = this.fleet[name].bind(this.fleet);
      this.fleet[name] = (...args) => {
        const before = name === 'recordPayment' ? this.fleet.contracts.get(args[1])?.payments.length : 0;
        const result = original(...args);
        then(result, args, before);
        return result;
      };
    };
    const contract = (c) => ({ contractId: c.id, driverId: c.driverId, vehicleId: c.vehicleId, type: c.terms.type, status: c.status });
    after('apply', (a) => this.emit(a.companyId, 'application.received', { applicationId: a.id, planId: a.planId, driverId: a.driverId }));
    after('expire', (a) => this.emit(a.companyId, 'application.expired', { applicationId: a.id, planId: a.planId, driverId: a.driverId }));
    after('decide', (c, [companyId, , body]) => body.approve && this.emit(companyId, 'contract.started', contract(c)));
    after('endContract', (s, [companyId, contractId]) => this.emit(companyId, 'contract.ended', contract(this.fleet.contracts.get(contractId))));
    after('recordPayment', (s, [companyId, contractId], before) => {
      const c = this.fleet.contracts.get(contractId);
      if (c.payments.length === before) return; // the same reference again
      const p = c.payments.at(-1);
      this.emit(companyId, 'payment.recorded', { contractId, ref: p.ref, amountKobo: p.amountKobo, method: p.method, arrearsKobo: s.arrearsKobo });
    });
    after('addVehicle', (v, [companyId]) => this.emit(companyId, 'vehicle.added', { vehicleId: v.id, plate: v.plate, model: v.model }));
    after('retireVehicle', (v, [companyId]) => this.emit(companyId, 'vehicle.removed', { vehicleId: v.id, plate: v.plate }));
    this.platform.onComplete.push((order, driver) => {
      const c = this.fleet.activeContract(driver.id);
      if (!c) return;
      this.emit(c.companyId, 'trip.completed', {
        orderId: order.id, driverId: driver.id, vehicleId: c.vehicleId, mode: order.mode,
        km: Math.round(order.km * 10) / 10, fareKobo: order.fareKobo,
      });
    });
  }

  emit(companyId, type, data) {
    if (!this.apps.get(companyId)?.keyHash) return;
    this.events.push({ seq: ++this.seq, companyId, type, at: this.platform.now(), data, tries: 0, nextTry: 0, delivered: false });
    const own = this.events.filter((e) => e.companyId === companyId);
    if (own.length > MAX_EVENTS) this.events.splice(this.events.indexOf(own[0]), 1);
  }

  #secret(companyId, version) {
    return createHmac('sha256', this.key).update(`webhook.${companyId}.${version}`).digest('base64url');
  }

  // Both are shown once. New keys stop the old ones at once.
  issue(companyId) {
    if (this.fleet.company(companyId).status !== 'VERIFIED') throw new AppError(403, 'not_verified', 'Connect your system once your company is verified');
    const old = this.apps.get(companyId) ?? { companyId, webhookUrl: '', enabled: true, createdAt: this.platform.now() };
    const tail = randomBytes(24).toString('base64url');
    const apiKey = `jf_${companyId}.${tail}`;
    const version = (old.version ?? 0) + 1;
    this.apps.set(companyId, { ...old, keyHash: sha(apiKey).toString('hex'), keyHint: tail.slice(-4), version });
    return { apiKey, signingSecret: this.#secret(companyId, version) };
  }

  revoke(companyId) {
    const app = this.#app(companyId);
    Object.assign(app, { keyHash: null, keyHint: '', version: app.version + 1 });
    this.events = this.events.filter((e) => e.companyId !== companyId);
  }

  #app(companyId) {
    const app = this.apps.get(companyId);
    if (!app?.keyHash) throw new AppError(409, 'not_connected', 'Create an API key first');
    return app;
  }

  setWebhook(companyId, url) {
    this.#app(companyId).webhookUrl = companyWebhook(url, this.allowLocal);
  }

  ping(companyId) {
    if (!this.#app(companyId).webhookUrl) throw new AppError(409, 'no_address', 'Save a webhook address first');
    this.emit(companyId, 'ping', { message: 'Test message from Junction' });
  }

  resend(companyId, seq) {
    const e = this.events.find((x) => x.seq === seq && x.companyId === companyId);
    if (!e) throw new AppError(404, 'not_found', 'Message not found');
    Object.assign(e, { delivered: false, tries: 0, nextTry: 0 });
  }

  setEnabled(companyId, enabled) {
    this.#app(companyId).enabled = !!enabled;
  }

  view(companyId) {
    const app = this.apps.get(companyId);
    const own = this.events.filter((e) => e.companyId === companyId);
    return {
      connected: !!app?.keyHash, enabled: app?.enabled !== false, keyHint: app?.keyHint ?? '', webhookUrl: app?.webhookUrl ?? '',
      createdAt: app?.createdAt ?? null, lastApiCall: app?.lastApiCall ?? null,
      waiting: own.filter((e) => !e.delivered).length,
      messages: own.slice(-30).reverse().map(({ seq, type, at, delivered, tries }) => ({ seq, type, at, delivered, tries })),
    };
  }

  list() {
    return [...this.apps.keys()].map((companyId) => ({ companyId, name: this.fleet.companies.get(companyId)?.name ?? 'Deleted company', ...this.view(companyId) }));
  }

  // Which company a request's key belongs to.
  authenticate(header) {
    const given = String(header ?? '').replace(/^Bearer /, '');
    const companyId = given.startsWith('jf_') ? given.slice(3, given.indexOf('.')) : '';
    const app = this.apps.get(companyId);
    if (!app?.keyHash || !timingSafeEqual(sha(given), Buffer.from(app.keyHash, 'hex'))) throw new AppError(401, 'unauthorised', 'Wrong API key');
    if (app.enabled === false) throw new AppError(403, 'disabled', 'Junction has switched this connection off. Contact support.');
    const now = this.platform.now();
    const recent = (this.calls.get(companyId) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= PER_MINUTE) throw new AppError(429, 'too_many', 'Too many calls. Try again in a minute.');
    this.calls.set(companyId, [...recent, now]);
    app.lastApiCall = now;
    return companyId;
  }

  eventsFor(companyId, after = 0) {
    return this.events.filter((e) => e.companyId === companyId && e.seq > after).slice(0, 100)
      .map((e) => ({ seq: e.seq, type: e.type, at: e.at, data: e.data }));
  }

  // Sends waiting messages. Failed ones are retried with growing gaps.
  async deliver() {
    const now = this.platform.now();
    const due = this.events.filter((e) => {
      const app = this.apps.get(e.companyId);
      return !e.delivered && !e.sending && e.tries < MAX_TRIES && e.nextTry <= now && app?.webhookUrl && app.enabled !== false;
    });
    await Promise.all(due.slice(0, 20).map(async (e) => {
      const app = this.apps.get(e.companyId);
      e.sending = true;
      const body = JSON.stringify({ seq: e.seq, type: e.type, at: e.at, data: e.data });
      const ts = Math.floor(now / 1000);
      try {
        const url = new URL(app.webhookUrl);
        if (!this.allowLocal) {
          const found = await this.resolve(url.hostname, { all: true });
          if (found.some((a) => privateAddress(a.address))) throw new Error('private address');
        }
        const res = await this.send(url.href, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), body,
          headers: { 'content-type': 'application/json', 'x-timestamp': String(ts), 'x-signature': sign(this.#secret(e.companyId, app.version), ts, 'POST', url.pathname, body) },
        });
        e.delivered = res.ok;
      } catch {
        e.delivered = false;
      }
      e.tries += 1;
      e.nextTry = now + 2000 * 2 ** e.tries;
      delete e.sending;
    }));
  }
}
