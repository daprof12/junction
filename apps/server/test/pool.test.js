import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Campaigns } from '../src/campaigns.js';
import { Pool } from '../src/pool.js';
import { roadKm } from '../src/domain.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners, runBots, seedBots } from '../src/demo.js';

const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

function world({ verified = [] } = {}) {
  const clock = { t: Date.parse('2026-12-01T09:00:00+01:00') };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const names = { r1: 'Ada Obi', r2: 'Bala', r3: 'Chi', r4: 'Dayo', r5: 'Efe' };
  const pool = new Pool(platform, (id) => names[id] && { name: names[id], verified: verified.includes(id) });
  const driver = platform.addDriver({ name: 'Musa Ali', plate: 'SH-1', verified: true });
  platform.setPresence(driver.id, { online: true, location: at.wuse2, shared: true });
  let n = 0;
  const book = (rider, from, to, more = {}) => pool.request(rider, { pickup: at[from], dropoff: at[to], vehicleClass: 'economy', ...more }, `k${n++}`);
  const accept = (order) => { platform.respond(driver.id, order.id, true); pool.tick(); };
  const ride = (order) => { platform.arrived(driver.id, order.id); platform.start(driver.id, order.id, order.pin); };
  const finish = (order) => { platform.complete(driver.id, order.id); pool.tick(); };
  return { clock, platform, pool, driver, book, accept, ride, finish };
}

test('passengers share one car, each with a seat, price and PIN', () => {
  const w = world();
  const a = w.book('r1', 'wuse2', 'airport');
  const solo = w.platform.quote('x', { pickup: at.wuse2, dropoff: at.airport }).options.find((o) => o.vehicleClass === 'economy').fareKobo;
  assert.ok(a.fareKobo < solo * 0.6);
  w.accept(a);
  const b = w.book('r2', 'jabi', 'airport');
  assert.equal(b.offer.driverId, w.driver.id);
  w.accept(b);
  assert.notEqual(a.pin, b.pin);
  const view = w.pool.driverView(w.driver.id);
  assert.deepEqual(view.stops.map((s) => `${s.name}:${s.type}`).slice(0, 2), ['Ada:pickup', 'Bala:pickup']);
  assert.equal(view.seatsFree, 2);
  // What a passenger learns about the others: no surname, place or price.
  const [other] = w.pool.riderView(a).others;
  assert.deepEqual(Object.keys(other).sort(), ['idVerified', 'inCar', 'name', 'orderId', 'rating', 'seats']);
  w.ride(a);
  refused(() => w.platform.start(w.driver.id, b.id, a.pin), 'bad_state');
  w.ride(b);
  w.finish(a);
  assert.equal(w.driver.lock, b.groupId); // still carrying a passenger
  w.finish(b);
  assert.equal(w.driver.lock, null);
  assert.equal(a.countsForBonus, true);
  assert.equal(b.countsForBonus, false);
});

test('free seats are shown before booking, while a driver is asked, and on the ride', () => {
  const w = world();
  const look = (rider, seats = 1) => w.pool.quote(rider, { pickup: at.jabi, dropoff: at.airport, seats }).options.find((o) => o.vehicleClass === 'economy');
  assert.deepEqual([look('r2').carsGoingYourWay, look('r2').seatsFree, look('r2').seatsTotal], [0, 4, 4], 'a new car is empty');
  const a = w.book('r1', 'wuse2', 'airport');
  assert.equal(w.pool.riderView(a).seatsFree, 3, 'the seat is held while the driver answers');
  w.accept(a);
  assert.deepEqual([look('r2').carsGoingYourWay, look('r2').seatsFree], [1, 3]);
  w.accept(w.book('r2', 'jabi', 'airport', { seats: 2 }));
  assert.equal(look('r3').seatsFree, 1);
  assert.equal(look('r3', 2).available, false, 'two people do not fit in one seat');
  assert.equal(w.pool.riderView(a).seatsFree, 1);
});

test('a car is not shared when seats run out, the route differs or the driver opted out', () => {
  const w = world();
  w.accept(w.book('r1', 'wuse2', 'airport', { seats: 2 }));
  w.accept(w.book('r2', 'jabi', 'airport', { seats: 2 }));
  const full = w.book('r3', 'jabi', 'airport');
  assert.equal(full.offer, null);
  const w2 = world();
  w2.accept(w2.book('r1', 'wuse2', 'airport'));
  assert.equal(w2.book('r2', 'wuse2', 'maitama').offer, null); // the other direction
  const w3 = world();
  w3.platform.setPresence(w3.driver.id, { online: true, shared: false });
  assert.equal(w3.book('r1', 'wuse2', 'airport').offer, null);
});

test('declines, cancellations, timeouts and blocks', () => {
  const w = world({ verified: ['r1'] });
  const a = w.book('r1', 'wuse2', 'airport');
  w.accept(a);
  const b = w.book('r2', 'jabi', 'airport');
  w.platform.respond(w.driver.id, b.id, false);
  w.pool.tick();
  assert.equal(b.groupId, null);
  assert.equal(w.driver.lock, a.groupId);
  w.platform.riderCancel('r2', b.id);
  const c = w.book('r3', 'jabi', 'airport');
  w.accept(c);
  w.platform.riderCancel('r3', c.id);
  w.pool.tick();
  assert.equal(w.driver.lock, a.groupId);
  const d = w.book('r4', 'jabi', 'airport');
  w.accept(d);
  w.pool.block('r1', a, d.id);
  w.platform.riderCancel('r4', d.id);
  w.pool.tick();
  assert.equal(w.book('r4', 'jabi', 'airport').offer, null);
  w.platform.riderCancel('r1', a.id);
  w.pool.tick();
  assert.equal(w.driver.lock !== a.groupId, true);
  const e = w.book('r5', 'maitama', 'garki');
  for (let i = 0; i < 14; i++) { w.clock.t += 16_000; w.platform.touch(w.driver.id); w.platform.tick(); w.pool.tick(); }
  assert.equal(e.state, 'NO_DRIVER');
});

test('ID-checked only, and it works both ways', () => {
  const w = world({ verified: ['r1', 'r3'] });
  refused(() => w.book('r2', 'wuse2', 'airport', { verifiedOnly: true }), 'not_verified');
  w.accept(w.book('r1', 'wuse2', 'airport', { verifiedOnly: true }));
  assert.equal(w.book('r2', 'jabi', 'airport').offer, null);
  assert.equal(w.book('r3', 'jabi', 'airport').offer.driverId, w.driver.id);
});

test('a demo bot can carry a shared ride to the end', () => {
  const clock = { t: 1_000_000 };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  new Campaigns(fleet);
  const pool = new Pool(platform, () => ({ name: 'T', verified: false }));
  seedBots(platform);
  const order = pool.request('r', { pickup: at.wuse2, dropoff: at.airport, vehicleClass: 'economy' }, 'k');
  for (let i = 0; i < 90 && order.state !== 'COMPLETED'; i++) { clock.t += 1000; platform.tick(); pool.tick(); runBots(platform, pool); }
  assert.equal(order.state, 'COMPLETED');
});

test('HTTP: sign-in required, chat, stranger alert and the follow link', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, {
      method, headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  const signIn = async (phone) => {
    const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'rider', phone })).data;
    return (await call('POST', '/v1/auth/verify', { role: 'rider', phone, code: demoCode, name: 'Ada' })).data.token;
  };
  try {
    const d = platform.addDriver({ name: 'Musa Ali', plate: 'SH-1', verified: true });
    platform.setPresence(d.id, { online: true, location: at.wuse2, shared: true });
    const trip = { pickup: at.wuse2, dropoff: at.airport, vehicleClass: 'economy' };
    const anon = (await call('POST', '/v1/sessions', { role: 'rider' })).data.token;
    assert.equal((await call('POST', '/v1/shared/request', trip, anon, { 'idempotency-key': 'a' })).status, 403);
    const rider = await signIn('08030000040');
    const stranger = await signIn('08030000041');
    // As with a ride alone, we first need someone to call in an emergency.
    assert.equal((await call('POST', '/v1/shared/request', trip, rider, { 'idempotency-key': 'b' })).data.error.code, 'profile_needed');
    await call('POST', '/v1/me/profile', { name: 'Ada', emergencyName: 'Bola', emergencyPhone: '08030000078' }, rider);
    const order = (await call('POST', '/v1/shared/request', trip, rider, { 'idempotency-key': 'b' })).data;
    assert.equal((await call('GET', `/v1/orders/${order.id}/chat`, null, rider)).status, 409);
    platform.respond(d.id, order.id, true);
    assert.equal((await call('POST', `/v1/orders/${order.id}/chat`, { text: 'I am at the gate' }, rider)).data.at(-1).mine, true);
    assert.equal((await call('GET', `/v1/orders/${order.id}/chat`, null, stranger)).status, 403);
    const { code } = (await call('POST', `/v1/orders/${order.id}/share`, {}, rider)).data;
    const seen = await call('GET', '/v1/track', null, null, { 'x-track-code': code });
    assert.equal(seen.data.driver.plate, 'SH-1');
    assert.equal(seen.data.driver.name, 'Musa');
    assert.equal((await call('GET', '/v1/track', null, null, { 'x-track-code': `${order.id}.wrong` })).status, 404);
    await call('POST', `/v1/orders/${order.id}/stranger`, {}, rider);
    assert.match(platform.incidents.at(-1).reason, /not on the passenger list/);
  } finally {
    server.close();
  }
});

test('a passenger and driver can message on a ride of their own, and not after it', () => {
  const platform = new Platform();
  const pool = new Pool(platform, () => ({ name: 'Ada Obi' }));
  const d = platform.addDriver({ name: 'Musa Ali', plate: 'SOLO-1', verified: true });
  const order = { id: 'o1', state: 'ACCEPTED', shared: false, driverId: d.id, riderId: 'r1', acceptedAt: 1 };
  assert.equal(pool.say('driver', order, 'I am outside').at(-1).name, 'Musa (driver)');
  assert.equal(pool.say('rider', order, 'Coming').length, 2);
  order.state = 'COMPLETED';
  assert.throws(() => pool.chat('rider', order), { code: 'no_chat' });
  order.state = 'ACCEPTED';
  order.sourcePartner = 'voltfleet';
  assert.throws(() => pool.chat('driver', order), { code: 'no_chat' });
});

test('people share a car only on one route, though their junctions may differ', () => {
  const along = (a, b, t) => ({ lat: at[a].lat + (at[b].lat - at[a].lat) * t, lng: at[a].lng + (at[b].lng - at[a].lng) * t, label: `${a} to ${b}, ${t}` });
  const joins = (first, second) => {
    const w = world();
    const ask = (rider, [pickup, dropoff]) => w.pool.request(rider, { pickup, dropoff, vehicleClass: 'economy' }, rider);
    w.accept(ask('r1', first));
    return ask('r2', second).offer !== null;
  };
  const main = [at.wuse2, at.airport];
  assert.ok(joins(main, [at.jabi, at.airport]), 'gets in at a later junction');
  assert.ok(joins(main, [at.wuse2, along('wuse2', 'airport', 0.5)]), 'gets out at an earlier junction');
  assert.ok(joins(main, [along('wuse2', 'airport', 0.1), along('wuse2', 'airport', 0.6)]), 'gets in and out along the way');
  assert.ok(joins([at.wuse2, along('wuse2', 'airport', 0.5)], [along('wuse2', 'airport', 0.1), at.airport]), 'goes further on the same route');
  assert.ok(!joins(main, [at.jabi, at.wuse2]), 'comes back the other way');
  assert.ok(!joins(main, [at.wuse2, at.gwarinpa]), 'turns off to another part of town');
  assert.ok(!joins(main, [at.wuse2, at.garki]), 'same junction, another route');
  assert.ok(!joins([at.wuse2, at.cbd], [at.cbd, at.garki]), 'gets in where the first gets out: they never share the car');
  assert.ok(!joins(main, [along('wuse2', 'airport', 0.35), at.airport]), 'on the route, but the pickup is over 8 km away');
  assert.ok(!joins([at.jabi, at.airport], [at.maitama, at.airport]), 'to the same place, but the car would have to go back for them');
});

test('a full car: small delays do not add up, and nobody already passed is picked up', () => {
  let seed = 5;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const near = (t) => ({ lat: at.wuse2.lat + (at.airport.lat - at.wuse2.lat) * t + (rnd() - 0.5) * 0.05, lng: at.wuse2.lng + (at.airport.lng - at.wuse2.lng) * t + (rnd() - 0.5) * 0.05 });
  let three = 0;
  for (let i = 0; i < 300; i++) {
    const w = world();
    const orders = [w.book('r1', 'wuse2', 'airport')];
    w.accept(orders[0]);
    for (const rider of ['r2', 'r3', 'r4']) {
      const t = rnd() * 0.3;
      const o = w.pool.request(rider, { pickup: near(t), dropoff: near(t + 0.3 + rnd() * 0.4), vehicleClass: 'economy' }, rider);
      if (o.offer) { w.accept(o); orders.push(o); } else w.platform.riderCancel(rider, o.id);
    }
    if (orders.length > 2) three += 1;
    const stops = w.pool.driverView(w.driver.id).stops;
    const reach = new Map();
    let km = 0;
    let from = at.wuse2;
    for (const s of stops) { km += roadKm(from, s); from = s; reach.set(`${s.orderId}:${s.type}`, km); }
    for (const o of orders) assert.ok(reach.get(`${o.id}:dropoff`) - reach.get(`${o.id}:pickup`) <= o.km + 5.01, 'nobody rides more than 5 km extra, however many join');
    assert.ok(reach.get(`${orders[0].id}:pickup`) <= 2.01, 'the first passenger still waiting is not left waiting');
  }
  assert.ok(three > 20, `cars with three or more: ${three}`);
  // The car has moved on with its passenger, so a pickup behind it is refused.
  const w = world();
  const a = w.book('r1', 'wuse2', 'airport');
  w.accept(a);
  w.ride(a);
  w.platform.setPresence(w.driver.id, { online: true, shared: true, location: { lat: 9.06, lng: 7.4 } });
  assert.equal(w.book('r2', 'wuse2', 'airport').offer, null);
});

test('a passenger sees how far the car is before booking a seat', () => {
  const w = world();
  const look = () => w.pool.quote('r2', { pickup: at.jabi, dropoff: at.airport }).options.find((o) => o.vehicleClass === 'economy');
  w.accept(w.book('r1', 'wuse2', 'airport'));
  assert.deepEqual([look().carsGoingYourWay, look().pickupKm, look().pickupMinutes], [1, 6.5, 12]);
});
