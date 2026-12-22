// The car owner's side: what they are told, what they may see and when, and their figures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Wallet } from '../src/wallet.js';
import { Managed } from '../src/managed.js';
import { Trips } from '../src/trips.js';
import { Campaigns } from '../src/campaigns.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9); // a Monday
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

async function world(t) {
  const clock = { t: START };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const campaigns = new Campaigns(fleet);
  const trips = new Trips(platform, fleet, campaigns);
  const wallet = new Wallet(platform, fleet, managed);
  const server = createApp({ platform, fleet, managed, campaigns, trips, wallet, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, body: body && JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: res.status, data: await res.json(), code: null };
  };
  let n = 0;
  const company = async () => {
    const made = (await call('POST', '/v1/companies', null, { name: `Lot ${++n}`, type: 'dealer', regNo: `R${n}`, contactName: 'M', phone: `080${n}` })).data;
    fleet.review('company', made.company.id, true);
    return { id: made.company.id, token: made.token };
  };
  const driver = async (name) => {
    const made = (await call('POST', '/v1/sessions', null, { role: 'driver', name, plate: `N-${++n}`, licenceNo: `L${n}`, ninLast4: '1234' })).data;
    fleet.review('driver', made.driverId, true);
    return { id: made.driverId, token: made.token };
  };
  const plan = (c, extra) => fleet.addPlan(c.id, { type: 'rent_to_drive', title: 'Rent', description: 'd', periodKobo: 1_000_000, period: 'week', depositKobo: 500_000, ...extra });
  const car = (c, plate) => fleet.addVehicle(c.id, { plate, model: 'Corolla', vehicleClass: 'economy' });
  const hire = (c, d, offer, v) => fleet.decide(c.id, fleet.apply(d.id, offer.id, true).id, { approve: true, vehicleId: v.id });
  const trip = (d, fareKobo = 1_000_000, payment = 'cash') => {
    const order = { id: `trip-${++n}`, riderId: 'r', driverId: d.id, fareKobo, payment, state: 'COMPLETED', mode: 'ride', km: 5, createdAt: clock.t, completedAt: clock.t, pickup: PLACES[0], dropoff: PLACES[1], events: [], split: { platform: 0, supplyPartner: 0, demandPartner: 0, levy: 0, driverNet: fareKobo } };
    platform.orders.set(order.id, order);
    for (const then of platform.onComplete) then(order, platform.driver(d.id));
    return order;
  };
  const inbox = async (who) => (await call('GET', '/v1/inbox', who.token)).data.messages.map((m) => m.text);
  return { clock, platform, fleet, managed, trips, wallet, campaigns, call, company, driver, plan, car, hire, trip, inbox };
}

test('each side is told when the other acts, and a driver who takes one car leaves the other queues', async (t) => {
  const x = await world(t);
  const [a, b] = [await x.company(), await x.company()];
  const d = await x.driver('Ben Obi');
  const [planA, planB] = [x.plan(a), x.plan(b)];
  x.fleet.apply(d.id, planB.id, true);
  x.fleet.apply(d.id, planB.id, true); // asking twice is told once
  assert.equal((await x.inbox(b)).filter((m) => /wants to drive for you/.test(m)).length, 1);
  const contract = x.hire(a, d, planA, x.car(a, 'A-1'));
  assert.ok((await x.inbox(d)).some((m) => /approved you\. Your car is A-1/.test(m)));
  assert.ok((await x.inbox(b)).some((m) => /took another car/.test(m)));
  assert.equal(x.fleet.dashboard(b.id).applications.length, 0);

  const pay = `/v1/company/contracts/${contract.id}/payments`;
  await x.call('POST', pay, a.token, { amountKobo: 1_000_000, ref: 'P1' });
  await x.call('POST', pay, a.token, { amountKobo: 1_000_000, ref: 'P1' });
  assert.equal((await x.inbox(d)).filter((m) => /received your ₦10,000/.test(m)).length, 1);

  const desk = (await x.call('POST', '/v1/admin/session', null, { key: 'k' })).data.token;
  assert.equal((await x.call('GET', '/v1/admin/messages', desk)).data.threads.length, 0, 'automatic news is not a conversation');
  await x.call('POST', '/v1/admin/users/driver/' + d.id, desk, { suspend: true, reason: 'Fraud check' });
  const told = (await x.inbox(a)).find((m) => /cannot take trips for now/.test(m));
  assert.ok(told && !told.includes('Fraud'), 'the company is not told why');
});

test('a driver says they paid, and only their own company can confirm or refuse it', async (t) => {
  const x = await world(t);
  const [a, b] = [await x.company(), await x.company()];
  const [d, other] = [await x.driver('Ben Obi'), await x.driver('Ola Ade')];
  const c = x.hire(a, d, x.plan(a), x.car(a, 'A-1'));
  const say = `/v1/drivers/me/contracts/${c.id}/paid`;
  assert.equal((await x.call('POST', say, other.token, { amountKobo: 100, ref: 'T1' })).status, 403);
  assert.equal((await x.call('POST', say, d.token, { amountKobo: -5, ref: 'T1' })).status, 400);
  const said = (await x.call('POST', say, d.token, { amountKobo: 1_000_000, ref: 'T1' })).data;
  assert.equal(said.paidKobo, 500_000, 'a claim is not money');
  const pay = `/v1/company/contracts/${c.id}/payments`;
  assert.equal((await x.call('POST', pay, b.token, { refuse: true, ref: 'T1', reason: 'No' })).status, 403);
  await x.call('POST', pay, a.token, { refuse: true, ref: 'T1', reason: 'Not in our account' });
  assert.ok((await x.inbox(d)).some((m) => /could not find your payment T1/.test(m)));
  await x.call('POST', say, d.token, { amountKobo: 1_000_000, ref: 'T2' });
  const done = (await x.call('POST', pay, a.token, { amountKobo: 1_000_000, ref: 'T2' })).data;
  assert.deepEqual([done.paidKobo, done.said.length], [1_500_000, 0]);
  assert.equal((await x.call('POST', say, d.token, { amountKobo: 1_000_000, ref: 'T2' })).data.error.code, 'duplicate');
});

test('a company sees a driver only for the time they held its car', async (t) => {
  const x = await world(t);
  const [a, b] = [await x.company(), await x.company()];
  const d = await x.driver('Ben Obi');
  x.platform.alert('driver', d.id, null); // before any contract
  x.platform.incidents[0].status = 'RESOLVED';
  x.clock.t += DAY;
  const first = x.hire(a, d, x.plan(a), x.car(a, 'A-1'));
  x.trip(d);
  x.platform.alert('driver', d.id, null);
  x.platform.incidents[1].status = 'RESOLVED';
  assert.ok((await x.inbox(a)).some((m) => /^SOS: Ben Obi/.test(m)));
  x.clock.t += DAY;
  x.fleet.endContract(a.id, first.id);
  x.clock.t += DAY;
  x.hire(b, d, x.plan(b), x.car(b, 'B-1'));
  x.trip(d);
  x.trip(d);
  x.platform.setPresence(d.id, { online: true, location: PLACES[0] });
  const [seenByA, seenByB] = [x.fleet.dashboard(a.id), x.fleet.dashboard(b.id)];
  assert.deepEqual([seenByA.incidents.length, seenByB.incidents.length], [1, 0]);
  assert.deepEqual([seenByA.drivers[0].trips, seenByB.drivers[0].trips], [1, 2]);
  assert.deepEqual([seenByA.drivers[0].online, seenByA.drivers[0].area, seenByA.drivers[0].phone], [false, '', null], 'nothing live once the contract is over');
  assert.equal(seenByB.drivers[0].online, true);
  assert.ok(!('location' in seenByB.drivers[0]), 'an area, never a position');
  refused(() => x.fleet.messageDriver(a.id, d.id, { message: 'Hi' }), 'not_yours');
});

test('a car that is paid off leaves the company behind', async (t) => {
  const x = await world(t);
  const a = await x.company();
  const d = await x.driver('Ben Obi');
  const c = x.hire(a, d, x.plan(a, { type: 'drive_to_own', totalKobo: 2_000_000 }), x.car(a, 'A-1'));
  x.fleet.recordPayment(a.id, c.id, { amountKobo: 1_500_000, ref: 'P1' });
  assert.equal(x.platform.driver(d.id).partnerId, null);
  assert.ok((await x.inbox(d)).some((m) => /A-1 is paid for in full/.test(m)));
  assert.equal(x.fleet.openTicket('driver', d.id, { subject: 'Help', message: 'Hi' }).companyId, null);
});

test('faults, papers and taking a car off the road', async (t) => {
  const x = await world(t);
  const [a, b] = [await x.company(), await x.company()];
  const d = await x.driver('Ben Obi');
  const v = x.car(a, 'A-1');
  x.hire(a, d, x.plan(a), v);
  await x.call('POST', '/v1/drivers/me/car/report', d.token, { type: 'fault', note: 'Brakes squeal' });
  const [fault] = (await x.call('GET', '/v1/company/dashboard', a.token)).data.faults;
  assert.equal(fault.note, 'Brakes squeal');
  assert.equal((await x.call('POST', `/v1/company/faults/${fault.id}`, b.token, { answer: 'x' })).status, 403);

  const care = `/v1/company/vehicles/${v.id}/care`;
  assert.equal((await x.call('POST', care, b.token, { insurance: '2026-06-01' })).status, 403);
  assert.equal((await x.call('POST', care, a.token, { insurance: '2026-13-45' })).status, 400);
  await x.call('POST', care, a.token, { insurance: '2026-01-20', roadworthiness: '2025-12-01', service: '2026-09-01' });
  const state = Object.fromEntries(x.fleet.careOf(v).map((c) => [c.key, c.state]));
  assert.deepEqual(state, { insurance: 'soon', roadworthiness: 'late', licence: 'unknown', service: 'ok' });

  const road = `/v1/company/vehicles/${v.id}/off-road`;
  const go = () => x.call('POST', '/v1/drivers/me/presence', d.token, { online: true, location: PLACES[0] });
  assert.equal((await go()).status, 200);
  assert.equal((await x.call('POST', road, a.token, { off: true, reason: 'New brakes' })).status, 200);
  assert.equal(x.platform.driver(d.id).online, false);
  assert.notEqual((await go()).status, 200);
  assert.equal(x.fleet.dashboard(a.id).drivers[0].blocked, true);
  await x.call('POST', road, a.token, { off: false });
  assert.equal((await go()).status, 200);
  await x.call('POST', `/v1/company/faults/${fault.id}`, a.token, { answer: 'New pads fitted' });
  assert.ok((await x.inbox(d)).some((m) => /New pads fitted/.test(m)));
});

test('a driver asks to stop; the company records the car coming back', async (t) => {
  const x = await world(t);
  const a = await x.company();
  const d = await x.driver('Ben Obi');
  const v = x.car(a, 'A-1');
  const application = x.fleet.apply(d.id, x.plan(a).id, true);
  refused(() => x.fleet.decide(a.id, application.id, { approve: true, vehicleId: v.id, handover: { odometerKm: -1, condition: 'ok' } }), 'bad_odometer');
  const c = x.fleet.decide(a.id, application.id, { approve: true, vehicleId: v.id, handover: { odometerKm: 100, condition: 'Good' } });
  await x.call('POST', '/v1/drivers/me/notice', d.token, { reason: 'Moving to Kano' });
  assert.equal(x.fleet.dashboard(a.id).drivers[0].contract.notice.reason, 'Moving to Kano');
  assert.equal(c.status, 'ACTIVE', 'the driver cannot end it alone');
  const ended = (await x.call('POST', `/v1/company/contracts/${c.id}/end`, a.token, { returned: { odometerKm: 900, condition: 'Scratch on the left door' } })).data;
  assert.deepEqual([ended.status, ended.given.odometerKm, ended.returned.odometerKm], ['ENDED', 100, 900]);
});

test('our commission on a share of fares is taken once, however the driver hands it over', async (t) => {
  const x = await world(t);
  const a = await x.company();
  const d = await x.driver('Ben Obi');
  const c = x.hire(a, d, x.plan(a, { type: 'commission', commissionBps: 2000, periodKobo: undefined, period: undefined, depositKobo: 0 }), x.car(a, 'A-1'));
  x.trip(d);
  assert.equal(x.wallet.balance('company', a.id), -10_000);
  x.fleet.recordPayment(a.id, c.id, { amountKobo: 150_000, ref: 'C1' });
  x.fleet.recordPayment(a.id, c.id, { amountKobo: 50_000, ref: 'C2' });
  assert.equal(x.wallet.balance('company', a.id), -10_000);
  x.fleet.recordPayment(a.id, c.id, { amountKobo: 100_000, ref: 'C3' }); // more than the share owed
  assert.equal(x.wallet.balance('company', a.id), -15_000);
});

test('the report adds up by day, by car and by driver, and belongs to one company', async (t) => {
  const x = await world(t);
  const [a, b] = [await x.company(), await x.company()];
  const [d1, d2] = [await x.driver('Ben Obi'), await x.driver('Ola Ade')];
  const [v1, , v3] = [x.car(a, 'A-1'), x.car(a, 'A-2'), x.car(a, 'A-3')];
  const rent = x.hire(a, d1, x.plan(a), v1); // deposit 5,000 on Monday
  const paid = x.hire(a, d2, x.plan(a, { type: 'salary', periodKobo: 2_000_000, depositKobo: 0 }), v3);
  x.clock.t += 2 * DAY;
  x.trip(d1);
  x.fleet.recordPayment(a.id, rent.id, { amountKobo: 1_000_000, ref: 'P1' });
  x.fleet.recordPayment(a.id, paid.id, { amountKobo: 300_000, ref: 'S1' });
  const r = (await x.call('GET', '/v1/company/report?range=week', a.token)).data;
  assert.equal(r.total.receivedKobo, 1_500_000);
  assert.equal(r.total.dueKobo, 1_500_000);
  assert.equal(r.total.feesKobo, 50_000);
  assert.equal(r.total.salariesKobo, 300_000);
  assert.equal(r.total.leftKobo, 1_150_000);
  assert.deepEqual(r.points.map((p) => p.receivedKobo), [500_000, 0, 1_000_000, 0, 0, 0, 0]);
  assert.equal(r.points[3].future, true);
  assert.equal(r.cars.reduce((n, c) => n + c.receivedKobo, 0), r.total.receivedKobo);
  assert.deepEqual(r.cars.find((c) => c.plate === 'A-2').heldDays, 0);
  assert.equal(r.drivers.find((c) => c.name === 'Ben Obi').trips, 1);
  assert.equal((await x.call('GET', '/v1/company/report?range=week', b.token)).data.total.receivedKobo, 0);
  assert.equal((await x.call('GET', '/v1/company/report?range=year', a.token)).status, 400);
  assert.equal((await x.call('GET', '/v1/company/report', d1.token)).status, 403);
  x.clock.t += 7 * DAY;
  assert.equal((await x.call('GET', '/v1/company/report?range=last_week', a.token)).data.total.receivedKobo, 1_500_000);
  assert.equal((await x.call('GET', '/v1/company/report?range=week', a.token)).data.before.receivedKobo, 1_500_000);
});

test('an owner can turn terms down, ask to end, and see each cost they bear', async (t) => {
  const x = await world(t);
  const a = await x.company();
  const desk = (await x.call('POST', '/v1/admin/session', null, { key: 'k' })).data.token;
  const ask = (body) => x.call('POST', '/v1/company/managed', a.token, body);
  const news = async () => (await x.call('GET', '/v1/admin/notifications', desk)).data.items.map((i) => i.title);
  await ask({ service: 'full' });
  assert.ok((await news()).includes('Car owner asks for our service'));
  assert.equal((await ask({ accept: true, offeredAt: 1 })).status, 409, 'nothing to accept yet');
  assert.equal((await ask({ accept: false })).data.status, 'WITHDRAWN');
  const { data: again } = await ask({ service: 'full' });
  x.managed.decide(again.id, { approve: true, feeBps: 1000, costsBy: 'owner' });
  assert.ok((await x.inbox(a)).some((m) => /terms for looking after your cars are ready/.test(m)));
  assert.equal(x.managed.agreementFor(a.id).startedAt, null, 'nothing runs before the owner accepts');
  await ask({ accept: true, offeredAt: x.managed.agreementFor(a.id).offeredAt });
  await ask({ end: true, reason: 'Selling the car' });
  assert.ok((await news()).includes('Car owner asks to end the agreement'));
  assert.deepEqual((await x.call('GET', '/v1/company/managed', a.token)).data.costs, []);
});
