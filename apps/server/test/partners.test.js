import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Platform } from '../src/platform.js';
import { PartnerHub, checkWebhook, sign } from '../src/partners.js';
import { createApp } from '../src/server.js';
import { PLACES } from '../src/demo.js';

const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

test('saved keys are sealed, shown once, and come back after a restart', () => {
  const a = new Platform();
  const hubA = new PartnerHub(a, 'seal');
  const keys = hubA.add({ id: 'newco', name: 'New Co', supplyBps: 500, demandBps: 300 });
  assert.ok(!JSON.stringify(a.partnerSettings).includes(keys.secret));
  assert.ok(!JSON.stringify(a.partnerSettings).includes(keys.portalKey));
  refused(() => hubA.add({ id: 'newco', name: 'x' }), 'duplicate');
  refused(() => hubA.add({ id: '__proto__', name: 'x' }), 'bad_id');
  refused(() => hubA.add({ id: 'constructor', name: 'x' }), 'duplicate');
  const b = new Platform();
  b.partnerSettings = structuredClone(a.partnerSettings);
  new PartnerHub(b, 'seal').restore();
  assert.equal(b.partners.newco.secret, keys.secret);
  assert.equal(b.partners.newco.testing, true);
});

test('messages may only go to HTTPS or a program on this computer', () => {
  assert.equal(checkWebhook('http://127.0.0.1:4200/hooks'), 'http://127.0.0.1:4200/hooks');
  for (const bad of ['http://example.com/x', 'http://169.254.169.254/', 'file:///etc/passwd', 'https://user:pw@example.com', 'nonsense']) {
    refused(() => checkWebhook(bad), 'bad_url');
  }
});

test('two-way trip over the signed API, with signed messages, portal and statements', async () => {
  const received = [];
  const listener = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { received.push({ headers: req.headers, body }); res.end('ok'); });
  });
  await new Promise((done) => listener.listen(0, '127.0.0.1', done));

  const platform = new Platform();
  const hub = new PartnerHub(platform, 'seal');
  const server = createApp({ platform, hub, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const bearer = (token) => ({ authorization: `Bearer ${token}` });

  try {
    const admin = bearer((await call('POST', '/v1/admin/session', { key: 'k' })).data.token);
    const keys = (await call('POST', '/v1/admin/partners', { id: 'ride2', name: 'Ride Two', supplyBps: 500, demandBps: 500, reason: 'signed' }, admin)).data;
    const api = (method, path, body) => {
      const raw = body ? JSON.stringify(body) : '';
      const ts = Math.floor(Date.now() / 1000);
      return call(method, path, body, { 'x-partner-id': 'ride2', 'x-timestamp': String(ts), 'x-signature': sign(keys.secret, ts, method, path.split('?')[0], raw) });
    };
    await call('POST', '/v1/admin/partners/ride2/connection', { webhookUrl: `http://127.0.0.1:${listener.address().port}/hooks`, reason: 'x' }, admin);

    // Testing: their driver is accepted without review but hidden from real riders.
    const driver = { ref: 'd1', name: 'Kola', plate: 'R2-1', vehicleClass: 'economy' };
    assert.equal((await api('POST', '/v1/partner/drivers', driver)).data.verified, true);
    await api('POST', '/v1/partner/drivers/d1/presence', { online: true, location: at.airport });
    const rider = bearer((await call('POST', '/v1/sessions', { role: 'rider' })).data.token);
    assert.equal((await call('GET', '/v1/cars', null, rider)).data.length, 0);

    // Going live sends the driver to review.
    await call('POST', '/v1/admin/partners/ride2/connection', { testing: false, reason: 'passed' }, admin);
    assert.equal((await api('POST', '/v1/partner/drivers/d1/presence', { online: true, location: at.airport })).status, 403);
    const [waiting] = (await call('GET', '/v1/admin/overview', null, admin)).data.drivers;
    await call('POST', '/v1/admin/review', { kind: 'driver', id: waiting.id, approve: true }, admin);
    await api('POST', '/v1/partner/drivers/d1/presence', { online: true, location: at.airport });

    // A Junction rider, served by the partner's driver.
    const quote = (await call('POST', '/v1/quotes', { pickup: at.airport, dropoff: at.wuse2 }, rider)).data;
    const order = (await call('POST', '/v1/orders', { quoteId: quote.id, optionId: 'economy:any' }, { ...rider, 'idempotency-key': 'a' })).data;
    const offer = (await api('GET', '/v1/partner/events?after=0')).data.find((e) => e.type === 'offer');
    assert.equal(offer.driverRef, 'd1');
    assert.ok(!('pin' in offer));
    assert.equal((await api('POST', `/v1/partner/orders/${order.id}/respond`, { driverRef: 'd1', accept: true })).status, 200);
    assert.equal((await api('POST', '/v1/partner/drivers/d1/presence', { online: false })).status, 409);
    await api('POST', `/v1/partner/orders/${order.id}/arrived`, { driverRef: 'd1' });
    assert.equal((await api('POST', `/v1/partner/orders/${order.id}/start`, { driverRef: 'd1', pin: 'no' })).status, 400);
    const { pin } = (await call('GET', `/v1/orders/${order.id}`, null, rider)).data;
    await api('POST', `/v1/partner/orders/${order.id}/start`, { driverRef: 'd1', pin });
    assert.equal((await api('POST', `/v1/partner/orders/${order.id}/complete`, { driverRef: 'd1' })).data.state, 'COMPLETED');

    await hub.deliver();
    assert.ok(received.length >= 4);
    const [first] = received;
    assert.equal(first.headers['x-signature'], sign(keys.secret, first.headers['x-timestamp'], 'POST', '/hooks', first.body));
    assert.ok(hub.events.every((e) => e.delivered));

    // An order from the partner, served by a Junction driver. Only they get its PIN.
    await api('POST', '/v1/partner/drivers/d1/presence', { online: false });
    const own = platform.addDriver({ name: 'Own', plate: 'J-1', verified: true });
    platform.setPresence(own.id, { online: true, location: at.wuse2 });
    const sent = (await api('POST', '/v1/partner/orders', { partnerRef: 'p-1', pickup: at.wuse2, dropoff: at.maitama, vehicleClass: 'economy', fareKobo: platform.fare('economy', 4.6, 9) }));
    const pushed = sent.status === 200 ? sent.data : null;
    const fare = pushed ?? (await api('POST', '/v1/partner/orders', { partnerRef: 'p-2', pickup: at.wuse2, dropoff: at.maitama, vehicleClass: 'economy', fareKobo: 200000 })).data;
    platform.respond(own.id, fare.id, true);
    const seen = (await api('GET', `/v1/partner/orders/${fare.id}`)).data;
    assert.match(seen.pin, /^\d{4}$/);
    platform.arrived(own.id, fare.id);
    platform.start(own.id, fare.id, seen.pin);
    platform.complete(own.id, fare.id);

    // Portal: own sign-in, statement and new keys that end old sign-ins.
    assert.equal((await call('POST', '/v1/portal/session', { id: 'ride2', key: 'wrong' })).status, 401);
    const portal = bearer((await call('POST', '/v1/portal/session', { id: 'ride2', key: keys.portalKey })).data.token);
    assert.equal((await call('GET', '/v1/admin/overview', null, portal)).status, 403);
    const view = (await call('GET', '/v1/portal/overview', null, portal)).data;
    assert.equal(view.statement.rows.length, 2);
    const [brought, supplied] = view.statement.rows.sort((a) => (a.role === 'brought order' ? -1 : 1));
    assert.ok(brought.balanceKobo < 0); // they hold the fare
    assert.ok(supplied.balanceKobo < 0); // their driver took cash and owes the platform fee
    assert.ok(view.checklist.filter((x) => x.done).length >= 5);
    assert.match((await call('GET', '/v1/portal/statement.csv', null, portal)).data.csv, /^"date","order"/);
    assert.equal((await call('POST', '/v1/portal/keys', {}, portal)).status, 200);
    assert.equal((await call('GET', '/v1/portal/overview', null, portal)).status, 401);
    assert.equal((await api('GET', '/v1/partner/events')).status, 401);
  } finally {
    server.close();
    listener.close();
  }
});
