// Partner apps: keys, messages sent to them, their test stage and their statements.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';

const MAX_EVENTS = 500; // kept per partner
const MAX_TRIES = 6;
const TYPES = {
  offered: 'offer', declined: 'offer_withdrawn', offer_expired: 'offer_withdrawn', ACCEPTED: 'accepted', ARRIVED: 'arrived',
  IN_PROGRESS: 'started', COMPLETED: 'completed', CANCELLED: 'cancelled', NO_DRIVER: 'no_driver', SEARCHING: 'searching_again', sos: 'sos',
};

const sha = (s) => createHash('sha256').update(s).digest();
export const sign = (secret, timestamp, method, path, body) =>
  createHmac('sha256', secret).update(`${timestamp}.${method}.${path}.${body}`).digest('hex');

// Only operations may set where messages go: HTTPS, or a program on this computer for testing.
export function checkWebhook(url) {
  if (!url) return '';
  let u;
  try { u = new URL(url); } catch { throw new AppError(400, 'bad_url', 'Enter a full web address'); }
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (u.username || u.password || !(u.protocol === 'https:' || (u.protocol === 'http:' && local))) {
    throw new AppError(400, 'bad_url', 'The address must start with https://');
  }
  return u.href;
}

// A spreadsheet must not run text that a partner chose.
const cell = (v) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@]/.test(s) && typeof v === 'string' ? `'${s}` : s).replaceAll('"', '""')}"`;
};

export class PartnerHub {
  // key seals partner secrets before they are saved.
  constructor(platform, key = randomBytes(32), send = fetch) {
    this.platform = platform;
    this.key = sha(key);
    this.send = send;
    this.events = []; // { seq, partnerId, type, at, data, tries, nextTry, delivered }
    this.seq = 0;
    platform.onLog = (order, type) => this.#record(order, type);
  }

  // ---- secrets ----
  #seal(text) {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  }

  #open(sealed) {
    const raw = Buffer.from(sealed, 'base64');
    const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }

  partner(id) {
    const p = Object.hasOwn(this.platform.partners, id) ? this.platform.partners[id] : null;
    if (!p || p.managed) throw new AppError(404, 'not_found', 'Partner not found');
    return p;
  }

  // The partner behind a portal sign-in. New keys end every earlier sign-in.
  signedIn(session) {
    const [id, version] = session.split('~');
    if (String(this.partner(id).keyVersion) !== version) throw new AppError(401, 'unauthorised', 'Sign in again with your new portal key');
    return id;
  }

  // How this partner's cars look on the passenger's map.
  setBrand(id, look) {
    const p = this.partner(id);
    p.brand = { ...p.brand, ...look };
    this.#settings(id).brand = p.brand;
    return p.brand;
  }

  #settings(id) {
    return (this.platform.partnerSettings[id] ??= {});
  }

  // Puts saved partners and changes back on top of the configuration after a restart.
  restore() {
    for (const [id, s] of Object.entries(this.platform.partnerSettings)) {
      if (s.added && !Object.hasOwn(this.platform.partners, id)) this.platform.partners[id] = { name: s.added.name, supplyBps: 0, demandBps: 0 };
      const p = this.platform.partners[id];
      if (!p) continue;
      const { added, sealedSecret, ...rest } = s;
      Object.assign(p, rest);
      if (sealedSecret) {
        try { p.secret = this.#open(sealedSecret); } catch {
          p.secret = null;
          console.error(`Cannot read the saved key of partner ${id}. Issue new keys in operations.`);
        }
      }
    }
  }

  // A new partner starts in testing. Keys are shown once.
  add({ id, name, supplyBps = 500, demandBps = 500 }) {
    const slug = String(id ?? '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(slug)) throw new AppError(400, 'bad_id', 'The short name needs 2 to 31 lowercase letters, digits or dashes');
    if (Object.hasOwn(this.platform.partners, slug) || slug in Object.prototype) throw new AppError(409, 'duplicate', 'That short name is taken');
    const title = String(name ?? '').trim().slice(0, 60);
    if (!title) throw new AppError(400, 'missing_field', 'Company name is required');
    for (const v of [supplyBps, demandBps]) {
      if (!Number.isInteger(v) || v < 0 || v > 1000) throw new AppError(400, 'out_of_range', 'A share must be between 0% and 10%');
    }
    this.platform.partners[slug] = { name: title, supplyBps, demandBps, testing: true };
    Object.assign(this.#settings(slug), { added: { name: title }, supplyBps, demandBps, testing: true });
    return { id: slug, ...this.issueKeys(slug) };
  }

  // A portal key can be replaced without cutting off the partner's app.
  // The built-in test partner keeps its secret, or its app would stop working for good.
  issueKeys(id, { portalOnly = false } = {}) {
    const p = this.partner(id);
    const secret = portalOnly || p.fixedSecret ? undefined : randomBytes(32).toString('base64url');
    const portalKey = randomBytes(18).toString('base64url');
    const portalHash = sha(portalKey).toString('hex');
    const keyVersion = (p.keyVersion ?? 0) + 1;
    Object.assign(p, { portalHash, keyVersion, ...(secret && { secret }) });
    Object.assign(this.#settings(id), { portalHash, keyVersion, ...(secret && { sealedSecret: this.#seal(secret) }) });
    return { ...(secret && { secret }), portalKey };
  }

  portalLogin(id, key) {
    const p = Object.hasOwn(this.platform.partners, id) ? this.platform.partners[id] : null;
    if (!p?.portalHash || !timingSafeEqual(sha(String(key ?? '')), Buffer.from(p.portalHash, 'hex'))) {
      throw new AppError(401, 'unauthorised', 'Wrong partner name or portal key');
    }
    return p.keyVersion;
  }

  setWebhook(id, url) {
    const p = this.partner(id);
    p.webhookUrl = checkWebhook(url);
    this.#settings(id).webhookUrl = p.webhookUrl;
  }

  setStage(id, testing) {
    const p = this.partner(id);
    p.testing = !!testing;
    this.#settings(id).testing = !!testing;
    // Drivers accepted without checks while testing must be reviewed before they meet real riders.
    if (!testing) {
      for (const d of this.platform.drivers.values()) {
        if (d.partnerId === id && d.sandbox) Object.assign(d, { sandbox: false, verified: false, online: false, rejection: '' });
      }
    }
  }

  // ---- messages to partners ----
  #record(order, type) {
    const name = TYPES[type];
    if (!name) return;
    if (type === 'offered') order.offeredTo = order.offer.driverId;
    const driver = this.platform.drivers.get(order.driverId ?? order.offeredTo);
    const supplier = driver?.partnerId;
    const source = order.sourcePartner;
    const targets = new Set();
    const isOffer = name === 'offer' || name === 'offer_withdrawn';
    for (const id of [source, supplier]) {
      const p = this.platform.partners[id];
      // The company that brought an order is not told which drivers passed on it.
      if (p && !p.managed && !(isOffer && id !== supplier)) targets.add(id);
    }
    for (const partnerId of targets) {
      const mine = partnerId === supplier;
      const brought = partnerId === source;
      const data = {
        orderId: order.id, partnerRef: brought ? order.partnerRef : undefined, driverRef: mine ? driver.externalRef : undefined,
        order: {
          state: order.state, mode: order.mode, vehicleClass: order.vehicleClass, pickup: order.pickup, dropoff: order.dropoff,
          km: Math.round(order.km * 10) / 10, fareKobo: order.fareKobo, payment: order.payment, test: !!order.test,
        },
        ...(name === 'offer' && { answerWithinSeconds: Math.round((order.offer.expiresAt - this.platform.now()) / 1000) }),
        // The ordering partner passes these to its own customer.
        ...(brought && name === 'accepted' && { pin: order.pin, dropoffCode: order.mode === 'delivery' ? order.dropoffCode : undefined }),
        ...(brought && driver && name === 'accepted' && { driver: { name: driver.name, plate: driver.plate } }),
      };
      this.events.push({ seq: ++this.seq, partnerId, type: name, at: this.platform.now(), data, tries: 0, nextTry: 0, delivered: false });
      const old = this.events.filter((e) => e.partnerId === partnerId);
      if (old.length > MAX_EVENTS) this.events.splice(this.events.indexOf(old[0]), 1);
    }
  }

  eventsFor(partnerId, after = 0) {
    return this.events.filter((e) => e.partnerId === partnerId && e.seq > after).slice(0, 100)
      .map((e) => ({ seq: e.seq, type: e.type, at: e.at, ...e.data }));
  }

  // Sends waiting messages. Failed ones are retried with growing gaps.
  async deliver() {
    const now = this.platform.now();
    const due = this.events.filter((e) => !e.delivered && !e.sending && e.tries < MAX_TRIES && e.nextTry <= now && this.platform.partners[e.partnerId]?.webhookUrl);
    await Promise.all(due.slice(0, 20).map(async (e) => {
      const p = this.platform.partners[e.partnerId];
      e.sending = true;
      const body = JSON.stringify({ seq: e.seq, type: e.type, at: e.at, ...e.data });
      const ts = Math.floor(now / 1000);
      try {
        const res = await this.send(p.webhookUrl, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000), body,
          headers: { 'content-type': 'application/json', 'x-timestamp': String(ts), 'x-signature': sign(p.secret, ts, 'POST', new URL(p.webhookUrl).pathname, body) },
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

  resend(partnerId, seq) {
    const e = this.events.find((x) => x.partnerId === partnerId && x.seq === seq);
    if (!e) throw new AppError(404, 'not_found', 'Message not found');
    Object.assign(e, { delivered: false, tries: 0, nextTry: 0 });
  }

  // ---- statements. Records only: no money moves here. ----
  // Positive: Junction owes the partner. Negative: the partner owes Junction.
  statement(partnerId) {
    const rows = [];
    for (const o of this.platform.orders.values()) {
      if (o.state !== 'COMPLETED' || !o.split || o.test) continue;
      const supplied = this.platform.drivers.get(o.driverId)?.partnerId === partnerId;
      const brought = o.sourcePartner === partnerId;
      if (!supplied && !brought) continue;
      const s = o.split;
      let balance = 0;
      if (brought) balance -= s.fare - s.demandPartner; // they collected the fare from their customer
      if (supplied) {
        // Fare collected by whoever ordered: we owe the supplier. Collected by the driver: the supplier owes us.
        balance += o.payment === 'partner' ? s.driverNet + s.supplyPartner : -(s.platform + s.demandPartner + s.levy);
      }
      rows.push({
        at: o.completedAt ?? o.createdAt, orderId: o.id, partnerRef: brought ? o.partnerRef : '',
        role: supplied && brought ? 'brought and supplied' : supplied ? 'supplied driver' : 'brought order',
        fareKobo: s.fare, shareKobo: (supplied ? s.supplyPartner : 0) + (brought ? s.demandPartner : 0), platformKobo: s.platform, balanceKobo: balance,
      });
    }
    rows.sort((a, b) => b.at - a.at);
    return { rows, balanceKobo: rows.reduce((n, r) => n + r.balanceKobo, 0) };
  }

  csv(partnerId) {
    const head = ['date', 'order', 'your reference', 'role', 'fare (NGN)', 'your share (NGN)', 'platform fee (NGN)', 'balance (NGN)'];
    const lines = this.statement(partnerId).rows.map((r) => [new Date(r.at).toISOString(), r.orderId, r.partnerRef, r.role,
      r.fareKobo / 100, r.shareKobo / 100, r.platformKobo / 100, r.balanceKobo / 100]);
    return [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n');
  }

  // The steps a partner tries before going live.
  checklist(partnerId) {
    const p = this.platform.partners[partnerId];
    const drivers = [...this.platform.drivers.values()].filter((d) => d.partnerId === partnerId);
    const orders = [...this.platform.orders.values()];
    const supplied = orders.filter((o) => this.platform.drivers.get(o.driverId)?.partnerId === partnerId);
    const brought = orders.filter((o) => o.sourcePartner === partnerId);
    return [
      { step: 'Send a signed request', done: !!p.lastSeen },
      { step: 'Register a driver', done: drivers.length > 0 },
      { step: 'Report a driver online', done: drivers.some((d) => d.lastSeen > 0) },
      { step: 'Complete a trip with your driver', done: supplied.some((o) => o.state === 'COMPLETED') },
      { step: 'Send us an order', done: brought.length > 0 },
      { step: 'Cancel an order', done: [...supplied, ...brought].some((o) => o.events.some((e) => e.type === 'CANCELLED')) },
    ];
  }
}
