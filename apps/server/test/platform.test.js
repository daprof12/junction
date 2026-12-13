import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES, splitFare } from '../src/domain.js';
import { Platform } from '../src/platform.js';
import { createApp, sign } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE, CBD] = PLACES;
const partners = demoPartners({ VOLTFLEET_SECRET: 'test-volt', CITYCAB_SECRET: 'test-city' });

function world() {
  const clock = { t: 1_000_000 };
  const p = new Platform({ now: () => clock.t, partners });
  const online = (extra = {}) => {
    const d = p.addDriver({ name: 'D', plate: 'X-1', verified: true, ...extra });
    p.setPresence(d.id, { online: true, location: WUSE });
    return d;
  };
  const book = (rider = 'r1', key = 'k1', extra = {}) => {
    const q = p.quote(rider, { pickup: WUSE, dropoff: CBD });
    return p.createOrder(rider, { quoteId: q.id, optionId: 'economy:any', ...extra }, key);
  };
  return { p, clock, online, book };
}

const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

test('full ride: offer, accept, PIN, complete, balanced ledger', () => {
  const { p, online, book } = world();
  const d = online();
  const o = book();
  assert.equal(o.offer.driverId, d.id);
  p.respond(d.id, o.id, true);
  p.arrived(d.id, o.id);
  const wrong = o.pin === '0000' ? '1111' : '0000';
  refused(() => p.start(d.id, o.id, wrong), 'wrong_pin');
  p.start(d.id, o.id, o.pin);
  p.complete(d.id, o.id);
  const s = o.split;
  assert.equal(s.fare, s.driverNet + s.platform + s.supplyPartner + s.demandPartner + s.levy);
  assert.equal(d.lock, null);
  assert.equal(p.ledger.length, 1);
});

test('deductions never exceed the 10% cap', () => {
  for (const fare of [150000, 333333, 999999]) {
    const s = splitFare({ fare, supplyBps: 700, demandBps: 500, partnerInvolved: true });
    assert.ok(s.platform + s.supplyPartner + s.demandPartner <= fare / 10);
    assert.ok(Number.isInteger(s.driverNet));
  }
});

test('rider offer is bounded', () => {
  const { p, online } = world();
  online();
  const q = p.quote('r1', { pickup: WUSE, dropoff: CBD });
  const fare = q.options.find((o) => o.optionId === 'economy:any').fareKobo;
  const order = (offerKobo) => p.createOrder('r1', { quoteId: q.id, optionId: 'economy:any', offerKobo }, `k${offerKobo}`);
  refused(() => order(Math.floor(fare * 0.8)), 'offer_out_of_range');
  assert.equal(order(Math.round(fare * 0.9)).fareKobo, Math.round(fare * 0.9));
});

test('idempotent order, one live ride per rider', () => {
  const { online, book } = world();
  online();
  const a = book('r1', 'same');
  assert.equal(book('r1', 'same').id, a.id);
  refused(() => book('r1', 'other'), 'ride_in_progress');
});

test('a driver holds one offer at a time', () => {
  const { online, book } = world();
  const d = online();
  const first = book('r1', 'a');
  const second = book('r2', 'b');
  assert.equal(first.offer.driverId, d.id);
  assert.equal(second.offer, null);
});

test('expired offer moves to the next driver and cannot be accepted', () => {
  const { p, clock, online, book } = world();
  const a = online();
  const b = online();
  const o = book();
  const first = o.offer.driverId;
  const next = first === a.id ? b.id : a.id;
  clock.t += RULES.offerMs;
  p.tick();
  assert.equal(o.offer.driverId, next);
  refused(() => p.respond(first, o.id, true), 'offer_gone');
});

test('search gives up after the time limit', () => {
  const { p, clock, book } = world();
  const o = book();
  clock.t += RULES.searchMs;
  p.tick();
  assert.equal(o.state, 'NO_DRIVER');
});

test('EV without enough range is skipped; unverified driver cannot go online', () => {
  const { p, online, book } = world();
  online({ ev: true, rangeKm: 1 });
  assert.equal(book().offer, null);
  const u = p.addDriver({ name: 'U', plate: 'U-1' });
  refused(() => p.setPresence(u.id, { online: true, location: WUSE }), 'not_verified');
});

test('driver cancel re-dispatches at the same fare; PIN locks after 5 tries', () => {
  const { p, online, book } = world();
  const a = online();
  const o = book();
  const fare = o.fareKobo;
  p.respond(a.id, o.id, true);
  const b = online();
  p.driverCancel(a.id, o.id);
  assert.equal(o.offer.driverId, b.id);
  assert.equal(o.fareKobo, fare);
  p.respond(b.id, o.id, true);
  p.arrived(b.id, o.id);
  const wrong = o.pin === '0000' ? '1111' : '0000';
  for (let i = 0; i < RULES.pinAttempts; i++) refused(() => p.start(b.id, o.id, wrong), 'wrong_pin');
  refused(() => p.start(b.id, o.id, o.pin), 'pin_locked');
});

test('HTTP: partner signature, isolation, roles and hidden PIN', async (t) => {
  const p = new Platform({ partners });
  const server = createApp({ platform: p, requireDocuments: false });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, headers } = {}) => {
    const res = await fetch(base + path, { method, headers, body });
    return { status: res.status, data: await res.json() };
  };
  const asPartner = (id, secret, method, path, payload = '', ts = Math.floor(Date.now() / 1000)) =>
    call(method, path, {
      body: payload || undefined,
      headers: { 'x-partner-id': id, 'x-timestamp': String(ts), 'x-signature': sign(secret, ts, method, path, payload) },
    });

  const d = p.addDriver({ name: 'D', plate: 'D-1', verified: true });
  p.setPresence(d.id, { online: true, location: WUSE });
  const fare = p.quote('x', { pickup: WUSE, dropoff: CBD }).options[0].fareKobo;
  const order = JSON.stringify({ partnerRef: 'A-1', pickup: WUSE, dropoff: CBD, vehicleClass: 'keke', fareKobo: fare });
  const path = '/v1/partner/orders';

  assert.equal((await asPartner('voltfleet', 'nope', 'POST', path, order)).status, 401);
  assert.equal((await asPartner('voltfleet', 'test-volt', 'POST', path, order, 1000)).status, 401);
  const made = await asPartner('voltfleet', 'test-volt', 'POST', path, order);
  assert.equal(made.status, 200);
  assert.equal(made.data.pin, undefined);
  assert.equal((await asPartner('voltfleet', 'test-volt', 'POST', path, order)).data.id, made.data.id);
  assert.equal((await asPartner('citycab', 'test-city', 'GET', `${path}/${made.data.id}`)).status, 403);

  const rider = (await call('POST', '/v1/sessions', { body: '{"role":"rider"}' })).data.token;
  const auth = { authorization: `Bearer ${rider}` };
  assert.equal((await call('GET', '/v1/drivers/me/state', { headers: auth })).status, 403);
  assert.equal((await call('GET', `/v1/orders/${made.data.id}`, { headers: auth })).status, 403);
  assert.equal((await call('POST', '/v1/quotes', { body: '{}' })).status, 401);
  assert.equal((await call('GET', '/../server/src/server.js')).status, 404);
});

test('keke is not offered for long trips', () => {
  const { p } = world();
  const airport = PLACES.find((x) => x.id === 'airport');
  const q = p.quote('r1', { pickup: WUSE, dropoff: airport });
  assert.ok(!q.options.some((o) => o.vehicleClass === 'keke'));
});

test('rider sees search progress without identity, then the assigned driver position', () => {
  const p = new Platform({ now: () => 1_000_000 });
  const d = p.addDriver({ name: 'Secret Name', plate: 'ZZ-1', verified: true });
  p.setPresence(d.id, { online: true, location: PLACES[0] });
  const q = p.quote('r', { pickup: PLACES[0], dropoff: PLACES[1] });
  const o = p.createOrder('r', { quoteId: q.id, optionId: 'economy:any' }, 'k');
  const searching = p.view(o, 'rider');
  assert.equal(searching.search.asked, 1);
  assert.equal(searching.search.candidate.ref, d.mapRef);
  assert.equal(searching.driver, null);
  assert.ok(!JSON.stringify(searching).includes('Secret Name') && !JSON.stringify(searching).includes('ZZ-1'));
  p.respond(d.id, o.id, true);
  const accepted = p.view(o, 'rider');
  assert.equal(accepted.search, undefined);
  assert.equal(accepted.driver.lat, PLACES[0].lat);
  assert.equal(accepted.distanceKm, 0);
});
