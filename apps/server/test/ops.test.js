import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Campaigns } from '../src/campaigns.js';
import { Accounts } from '../src/accounts.js';
import { Trips } from '../src/trips.js';
import { Documents } from '../src/documents.js';
import { Pool } from '../src/pool.js';
import { Ops } from '../src/ops.js';
import { PartnerHub } from '../src/partners.js';
import { createReports } from '../src/reports.js';
import { createStore } from '../src/store.js';
import { createApp, sign } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

function world() {
  const clock = { t: Date.parse('2026-12-01T09:00:00+01:00') };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  const documents = new Documents(platform);
  const ops = new Ops(platform, fleet, documents, () => '+2348000000000');
  const driver = (more = {}) => {
    const d = platform.addDriver({ name: 'Musa', plate: 'OP-1', verified: true, ...more });
    platform.setPresence(d.id, { online: true, location: at.wuse2 });
    return d;
  };
  const book = (rider = 'r') => {
    const quote = platform.quote(rider, { pickup: at.wuse2, dropoff: at.airport });
    return platform.createOrder(rider, { quoteId: quote.id, optionId: 'economy:any' }, `k-${rider}-${clock.t}`);
  };
  return { clock, platform, fleet, documents, ops, driver, book };
}

test('new prices apply to new bookings only, within limits and with a reason', () => {
  const w = world();
  const d = w.driver();
  const first = w.book();
  refused(() => w.ops.setPricing({ ownFeeBps: 1100, reason: 'x' }), 'out_of_range');
  refused(() => w.ops.setPricing({ ownFeeBps: 500 }), 'missing_field');
  refused(() => w.ops.setPricing({ classes: { economy: { perKm: 30000, min: -1 } }, reason: 'x' }), 'out_of_range');
  assert.equal(w.platform.tariff.classes.economy.perKm, 22000); // nothing changed by a refused request
  w.ops.setPricing({ classes: { economy: { perKm: 30000 } }, ownFeeBps: 500, reason: 'fuel price' });
  w.platform.respond(d.id, first.id, true);
  w.platform.arrived(d.id, first.id);
  w.platform.start(d.id, first.id, first.pin);
  w.platform.complete(d.id, first.id);
  assert.equal(first.split.platform, Math.floor(first.fareKobo * 0.08)); // the fee agreed at booking
  const later = w.book('r2');
  assert.ok(later.fareKobo > first.fareKobo);
  assert.equal(later.rates.own, 500);
  assert.match(w.ops.audit()[0].detail, /Economy car, per km: ₦220 → ₦300/);
});

test('live view flags a stuck trip, and operations can cancel it before it starts', () => {
  const w = world();
  const d = w.driver();
  const order = w.book();
  w.platform.respond(d.id, order.id, true);
  w.clock.t += 25 * 60_000;
  w.platform.touch(d.id);
  const [trip] = w.ops.live().trips;
  assert.equal(trip.flag, 'Pickup is taking too long');
  assert.equal(trip.riderPhone, '+2348000000000');
  refused(() => w.ops.cancelTrip(order.id, {}), 'missing_field');
  w.ops.cancelTrip(order.id, { reason: 'driver unreachable' });
  assert.equal(order.state, 'CANCELLED');
  assert.equal(order.cancelFeeKobo, 0);
  assert.equal(d.lock, null);
});

test('a suspended partner gets no offers, and the change survives a restart', () => {
  const w = world();
  w.driver({ partnerId: 'citycab' });
  assert.equal(w.platform.availableCars().length, 1);
  w.ops.setPartner('citycab', { suspended: true, reason: 'safety complaints' });
  assert.equal(w.platform.availableCars().length, 0);
  assert.equal(w.book().offer, null);
  refused(() => w.ops.setPartner('citycab', { supplyBps: 5000, reason: 'x' }), 'out_of_range');
  const dir = mkdtempSync(join(tmpdir(), 'junction-ops-'));
  try {
    const parts = (x) => ({ platform: x.platform, fleet: x.fleet, campaigns: new Campaigns(x.fleet), accounts: new Accounts(), trips: { disputes: new Map() }, documents: x.documents, pool: new Pool(x.platform, () => null), hub: new PartnerHub(x.platform) });
    const before = createStore(join(dir, 'd.db'), parts(w));
    before.save();
    before.close();
    const next = world();
    const after = createStore(join(dir, 'd.db'), parts(next));
    after.load();
    after.close();
    new PartnerHub(next.platform).restore();
    assert.equal(next.platform.suspended('citycab'), true);
    assert.ok(next.platform.partners.citycab.secret);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP: operations screens need the admin key; a suspended partner API is refused', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    const rider = (await call('POST', '/v1/sessions', { role: 'rider' })).data.token;
    for (const path of ['live', 'audit', 'pricing', 'partners']) {
      assert.equal((await call('GET', `/v1/admin/${path}`, null, { authorization: `Bearer ${rider}` })).status, 403);
    }
    assert.equal((await call('POST', '/v1/admin/session', { key: 'bad' })).status, 401);
    const auth = { authorization: `Bearer ${(await call('POST', '/v1/admin/session', { key: 'k' })).data.token}` };
    assert.equal((await call('POST', '/v1/admin/partners/citycab', { suspended: true, reason: 'x' }, auth)).status, 200);
    const ts = Math.floor(Date.now() / 1000);
    const signed = await call('GET', '/v1/partner/orders/none', null, {
      'x-partner-id': 'citycab', 'x-timestamp': String(ts), 'x-signature': sign(platform.partners.citycab.secret, ts, 'GET', '/v1/partner/orders/none', ''),
    });
    assert.equal(signed.status, 403);
    const log = (await call('GET', '/v1/admin/audit', null, auth)).data;
    assert.deepEqual(log.filter((x) => x.kind === 'operations desk').map((x) => x.action).sort(), ['failed sign-in to', 'signed in to']);
  } finally {
    server.close();
  }
});

test('live trips and the dashboard know a ride, a shared seat and a delivery apart', () => {
  const w = world();
  const pool = new Pool(w.platform, () => ({ name: 'Chi' }));
  const reports = createReports({ platform: w.platform, accounts: new Accounts(), fleet: w.fleet });
  const d = w.driver();
  const ride = w.book('r1');
  w.platform.respond(d.id, ride.id, true);
  const quote = w.platform.quote('r2', { pickup: at.wuse2, dropoff: at.jabi, mode: 'delivery', weightKg: 2 });
  const option = quote.options.find((x) => x.vehicleClass === 'economy') ?? quote.options[0];
  const parcel = w.platform.createOrder('r2', { quoteId: quote.id, optionId: option.optionId, parcel: { description: 'Shoes', recipientName: 'Ada', recipientPhone: '08031234567', noProhibitedItems: true } }, 'p');
  const sharer = w.driver({ plate: 'OP-2' });
  w.platform.setPresence(sharer.id, { online: true, location: at.wuse2, shared: true });
  const seat = pool.request('r3', { pickup: at.wuse2, dropoff: at.airport, vehicleClass: 'economy' }, 's');
  const live = w.ops.live();
  const kinds = Object.fromEntries(live.trips.map((t) => [t.id, [t.type, t.vehicleClass]]));
  assert.deepEqual(kinds[ride.id], ['ride', 'economy']);
  assert.deepEqual(kinds[parcel.id], ['delivery', option.vehicleClass]); // known before any driver has it
  assert.equal(kinds[seat.id][0], 'shared');
  assert.deepEqual(live.drivers.map((x) => x.takes.includes('shared')).sort(), [false, true]);
  const today = reports.today();
  assert.deepEqual(today.kinds.ride, { waiting: 0, underway: 1, completed: 0 });
  assert.deepEqual(today.kinds.delivery, { waiting: 1, underway: 0, completed: 0 });
  assert.deepEqual(today.kinds.shared, { waiting: 1, underway: 0, completed: 0 });
});

test('today is set beside yesterday up to the same minute, on Nigerian days', () => {
  const w = world();
  const reports = createReports({ platform: w.platform, accounts: new Accounts(), fleet: w.fleet });
  const d = w.driver();
  const finish = (rider) => {
    w.platform.setPresence(d.id, { online: true, location: at.wuse2 });
    const o = w.book(rider);
    w.platform.respond(d.id, o.id, true);
    w.platform.arrived(d.id, o.id);
    w.platform.start(d.id, o.id, o.pin);
    w.platform.complete(d.id, o.id);
    return o;
  };
  const day = (hhmm, date = '01') => { w.clock.t = Date.parse(`2026-12-${date}T${hhmm}:00+01:00`); };
  day('08:15');
  finish('r1');
  day('18:00'); // later in the day than "now" tomorrow
  finish('r2');
  day('00:30', '02'); // still 1 December in UTC
  const early = finish('r3');
  day('09:00', '02');
  const { now, before, hours, hoursBefore, hour } = reports.today();
  assert.deepEqual([now.booked, now.completed, now.faresKobo], [1, 1, early.fareKobo]);
  assert.ok(now.feesKobo > 0);
  assert.deepEqual([before.booked, before.completed], [1, 1]);
  assert.deepEqual([hours[0], hoursBefore[8], hoursBefore[18], hour], [1, 1, 1, 9]);
});
