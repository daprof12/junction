import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';

const FROM = { lat: 9.0765, lng: 7.4694, label: 'Wuse 2' };
const TO = { lat: 9.0563, lng: 7.4985, label: 'Central Business District' };

// A passenger on a trip with a real driver, and a desk with one person in each role.
async function trip(t) {
  let clock = Date.parse('2026-12-22T09:00:00Z');
  const platform = new Platform({ partners: demoPartners(), now: () => clock });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: { 'idempotency-key': 'one-request', ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const desk = async (key) => (await call('POST', '/v1/admin/session', { key })).data.token;
  const owner = await desk('k');
  const member = async (name, role) => desk((await call('POST', '/v1/admin/staff', { name, role }, owner)).data.key);
  const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'rider', phone: '08030000222' })).data;
  const rider = (await call('POST', '/v1/auth/verify', { role: 'rider', phone: '08030000222', code: demoCode, name: 'Bola' })).data.token;
  await call('POST', '/v1/me/profile', { name: 'Bola Eze', emergencyName: 'Ada Eze', emergencyPhone: '08030009999' }, rider);
  const d = platform.addDriver({ name: 'Musa Bello', plate: 'ABC-123', make: 'Toyota', model: 'Corolla', color: 'Silver', licenceNo: 'LIC-7', verified: true });
  platform.setPresence(d.id, { online: true, location: FROM });
  const q = (await call('POST', '/v1/quotes', { pickup: FROM, dropoff: TO }, rider)).data;
  const order = (await call('POST', '/v1/orders', { quoteId: q.id, optionId: q.options.find((o) => o.available).optionId, payment: 'cash' }, rider)).data;
  platform.respond(d.id, order.id, true);
  return { platform, call, owner, member, rider, d, order, later: (ms) => { clock += ms; } };
}

test('an SOS carries the trip, both people, the time and the places', async (t) => {
  const { platform, call, owner, rider, d, order, later } = await trip(t);
  const sent = await call('POST', `/v1/orders/${order.id}/sos`, { location: null }, rider);
  assert.deepEqual(sent.data, { ok: true }, 'the phone is told nothing about the record');
  await call('POST', `/v1/orders/${order.id}/sos`, { location: { lat: 9.07, lng: 7.47 } }, rider);
  const [one, ...rest] = (await call('GET', '/v1/admin/incidents', null, owner)).data;
  assert.equal(rest.length, 0, 'the location that follows joins the same alert');
  later(1000);
  platform.setPresence(d.id, { online: true, location: { lat: 9.06, lng: 7.48 } });

  const x = (await call('GET', `/v1/admin/incidents/${one.id}`, null, owner)).data;
  assert.equal(x.raisedBy, 'passenger');
  assert.equal(x.passenger.name, 'Bola Eze');
  assert.equal(x.passenger.phone, '+2348030000222');
  assert.equal(x.passenger.emergencyPhone, '+2348030009999');
  assert.deepEqual([x.driver.name, x.driver.plate, x.driver.vehicle, x.driver.licenceNo], ['Musa Bello', 'ABC-123', 'Silver Toyota Corolla', 'LIC-7']);
  assert.deepEqual([x.trip.pickup.label, x.trip.dropoff.label, x.moment.stage], ['Wuse 2', 'Central Business District', 'Driver on the way to pickup']);
  assert.deepEqual([x.location.lat, x.moment.car.lat, x.carNow.lat], [9.07, FROM.lat, 9.06], 'where it was pressed, the car then, the car now');
  for (const part of ['Bola Eze', '+2348030000222', 'Ada Eze', 'Musa Bello', 'ABC-123', 'Wuse 2', '9.07000, 7.47000']) assert.ok(x.report.includes(part), `the report has ${part}`);

  later(60_000);
  await call('POST', `/v1/admin/incidents/${one.id}`, { status: 'ACKNOWLEDGED' }, owner);
  await call('POST', `/v1/orders/${order.id}/sos`, {}, rider);
  const again = (await call('GET', `/v1/admin/incidents/${one.id}`, null, owner)).data;
  assert.deepEqual([again.presses, again.status], [2, 'OPEN'], 'pressing again puts it back in front of the desk');
  assert.equal(again.location.lat, 9.07, 'a press without a location keeps the last one');
});

test('the other person on the trip is never shown that an SOS was raised', async (t) => {
  const { platform, call, rider, d, order, owner } = await trip(t);
  await call('POST', `/v1/orders/${order.id}/sos`, {}, rider);
  const { Trips } = await import('../src/trips.js');
  const types = (role, id) => new Trips(platform, { }, { }).detail(role, id, order.id).timeline.map((e) => e.type);
  assert.ok(!types('driver', d.id).includes('sos'));
  assert.ok(types('rider', platform.order(order.id).riderId).includes('sos'));
  assert.equal(platform.incidents.length, 1);
  assert.equal((await call('GET', '/v1/admin/incidents', null, rider)).status, 403);
  assert.equal((await call('GET', '/v1/admin/incidents', null, owner)).status, 200);
});

test('an SOS away from a trip still says who pressed it, and holds their account', async (t) => {
  const { platform, call, owner, rider, order } = await trip(t);
  platform.riderCancel(platform.order(order.id).riderId, order.id);
  await call('POST', '/v1/sos', {}, rider);
  const [x] = (await call('GET', '/v1/admin/incidents', null, owner)).data;
  assert.deepEqual([x.passengerName, x.from], ['Bola Eze', null]);
  const refused = await call('POST', '/v1/me/delete', { confirm: true }, rider);
  assert.equal(refused.status, 409);
  assert.ok(!/sos/i.test(refused.data.error.message), 'it does not say why');
});

test('the desk logs calls, hands over to police and closes with an outcome', async (t) => {
  const { platform, call, owner, member, rider, order } = await trip(t);
  await call('POST', `/v1/orders/${order.id}/sos`, {}, rider);
  const id = platform.incidents[0].id;
  const at = `/v1/admin/incidents/${id}`;
  const [safety, finance] = [await member('Sade', 'safety'), await member('Femi', 'finance')];
  for (const [method, path] of [['GET', at], ['GET', `${at}/photo/driver`], ['POST', `${at}/police`], ['POST', `${at}/log`]]) assert.equal((await call(method, path, method === 'POST' ? {} : null, finance)).status, 403, path);
  assert.equal((await call('GET', `${at}/photo/driver`, null, safety)).status, 404, 'no face photo on file');

  assert.equal((await call('POST', at, { status: 'ACKNOWLEDGED' }, safety)).data.handler, 'Sade');
  assert.equal((await call('POST', at, { status: 'ACKNOWLEDGED' }, owner)).status, 409, 'someone is already on it');
  await call('POST', `${at}/log`, { kind: 'call', person: 'passenger' }, safety);
  assert.equal((await call('POST', `${at}/log`, { kind: 'call', person: 'constructor' }, safety)).status, 400);
  assert.equal((await call('POST', `${at}/police`, { officer: 'Insp. Ali' }, safety)).status, 400, 'a station is needed');
  const told = (await call('POST', `${at}/police`, { station: 'Wuse Division', officer: 'Insp. Ali', caseNo: 'W/12' }, safety)).data;
  assert.deepEqual([told.police[0].station, told.police[0].by], ['Wuse Division', 'Sade']);
  assert.ok(platform.incidents[0].police[0].report.includes('Musa Bello'), 'what was handed over is kept');

  assert.equal((await call('POST', at, { status: 'RESOLVED', outcome: 'Everyone is safe' }, safety)).status, 400, 'a note is needed');
  assert.equal((await call('POST', at, { status: 'RESOLVED', note: 'Spoke to her' }, safety)).status, 400, 'an outcome is needed');
  const closed = (await call('POST', at, { status: 'RESOLVED', outcome: 'Handed to the police', note: 'Officer is with her' }, safety)).data;
  assert.equal(closed.carNow, null, 'the car is no longer followed');
  assert.deepEqual(closed.history.map((h) => h.action), ['Closed: Handed to the police', 'Reported to the police', 'Started a call to the passenger', 'Took charge']);
  const audit = (await call('GET', '/v1/admin/audit', null, owner)).data;
  assert.ok(JSON.stringify(audit).includes('reported to the police'));
});
