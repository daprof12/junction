// Renting and drive to own: the accepted terms, the desk's view of every sign-up, and the driver's money.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Campaigns } from '../src/campaigns.js';
import { Trips } from '../src/trips.js';
import { Wallet } from '../src/wallet.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners, seedCompany, seedRentPlan } from '../src/demo.js';
import { checkAccepted, termsVersion, workTerms } from '../src/work-terms.js';

const DAY = 86_400_000;
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);
const planOf = (fleet, type) => [...fleet.plans.values()].find((x) => x.type === type);

function world(t = '2026-12-16T09:00:00+01:00') {
  const clock = { t: Date.parse(t) };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  seedCompany(fleet);
  seedRentPlan(fleet);
  const [company] = fleet.companies.values();
  const driver = (name) => platform.addDriver({ name, hasVehicle: false, verified: true });
  const give = (d, type) => {
    const a = fleet.apply(d.id, planOf(fleet, type).id, true);
    return fleet.decide(company.id, a.id, { approve: true, vehicleId: [...fleet.vehicles.values()].find((v) => v.status === 'AVAILABLE').id });
  };
  return { clock, platform, fleet, company, driver, give };
}

test('the terms accepted are the ones in force, and stay on the contract', () => {
  const { fleet, driver, give } = world();
  for (const t of Object.values(workTerms().types)) assert.ok(t.sections.length > 5 && t.sections.every((s) => s.points.length));
  refused(() => checkAccepted('rent_to_drive', { acceptTerms: false, termsVersion: termsVersion('rent_to_drive') }), 'terms');
  refused(() => checkAccepted('drive_to_own', { acceptTerms: true, termsVersion: '2020-01-01' }), 'terms_changed');
  refused(() => checkAccepted('drive_to_own', { acceptTerms: true }), 'terms_changed');
  checkAccepted('commission', { acceptTerms: true });
  const contract = give(driver('Musa'), 'rent_to_drive');
  assert.equal(fleet.statement(contract).agreed.version, workTerms().version);
});

test('rent and instalments: what falls due in a period, and when the next one is', () => {
  const { clock, fleet, company, driver, give } = world();
  const start = clock.t;
  const renter = driver('Renter');
  const rent = give(renter, 'rent_to_drive');
  const buyer = driver('Buyer');
  const own = give(buyer, 'drive_to_own');
  clock.t = start + 3 * DAY + 1000;
  // Due on the first day and on each day after: 4 so far. The deposit is not counted as rent.
  assert.equal(fleet.dueBetween(renter.id, start, clock.t), 4 * rent.terms.periodKobo);
  assert.equal(fleet.dueBetween(renter.id, start + 1, clock.t), 3 * rent.terms.periodKobo);
  assert.equal(fleet.dueBetween(renter.id, 0, start - 1), 0);
  assert.equal(fleet.statement(rent).nextDueAt, start + 4 * DAY);
  fleet.endContract(company.id, rent.id);
  assert.equal(fleet.dueBetween(renter.id, clock.t + 1, clock.t + 10 * DAY), 0);
  assert.equal(fleet.statement(rent).nextDueAt, null);
  // A car is never charged above its price.
  assert.equal(fleet.dueBetween(buyer.id, start, start + 900 * 7 * DAY), own.terms.totalKobo - own.terms.depositKobo);
});

test('the earnings report adds up, by day and by hour', () => {
  const { clock, platform, fleet } = world(); // a Wednesday
  const trips = new Trips(platform, fleet, new Campaigns(fleet));
  const d = platform.addDriver({ name: 'D', plate: 'AA-1', verified: true });
  const ride = (key) => {
    platform.setPresence(d.id, { online: true, location: PLACES[0] });
    const q = platform.quote('r1', { pickup: PLACES[0], dropoff: PLACES[1] });
    const o = platform.createOrder('r1', { quoteId: q.id, optionId: 'economy:any' }, key);
    platform.respond(d.id, o.id, true);
    platform.arrived(d.id, o.id);
    platform.start(d.id, o.id, o.pin);
    platform.complete(d.id, o.id);
  };
  ride('a');
  clock.t += DAY;
  ride('b');
  ride('c');
  const r = trips.report(d.id, 'week');
  assert.deepEqual(r.points.map((x) => x.trips), [0, 0, 1, 2, 0, 0, 0]);
  assert.deepEqual(r.points.map((x) => x.future), [false, false, false, false, true, true, true]);
  const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
  for (const list of [r.points, r.hours, r.weekdays]) assert.equal(sum(list, 'netKobo'), r.total.netKobo);
  const t = r.total;
  assert.equal(t.faresKobo, t.netKobo + t.junctionKobo + t.partnerKobo + t.levyKobo + t.companyKobo);
  assert.equal(r.hours[2].trips, 3); // 9 in the morning in Lagos
  assert.equal(t.days, 2);
  assert.equal(r.before.trips, 0);
  clock.t += 7 * DAY;
  assert.equal(trips.report(d.id, 'last_week').total.trips, 3);
  assert.equal(trips.report(d.id, 'week').before.trips, 3);
  assert.equal(trips.report(d.id, 'quarter').points.length, 13);
  assert.equal(sum(trips.report(d.id, 'quarter').points, 'trips'), 3);
  assert.equal(trips.report(d.id, 'month').points.length, 30);
  refused(() => trips.report(d.id, 'constructor'), 'bad_range');
});

test('wallet: the last 30 days leave out requests still waiting, and a new PIN needs the old one', () => {
  const { clock, platform, fleet } = world();
  const wallet = new Wallet(platform, fleet);
  wallet.payment('rider', 'r1', { amountKobo: 500_000, ref: 'A1' }, { id: 'a', name: 'Ada' });
  wallet.topUp('rider', 'r1', { amountKobo: 900_000, ref: 'A2' });
  assert.deepEqual(wallet.statement('rider', 'r1').month, { inKobo: 500_000, outKobo: 0, kinds: { 'payment:in': 500_000 } });
  clock.t += 31 * DAY;
  assert.equal(wallet.statement('rider', 'r1').month.inKobo, 0);

  wallet.createPin('rider', 'r1', '4826');
  refused(() => wallet.changePin('rider', 'r1', '1111', '5937'), 'wrong_pin');
  refused(() => wallet.changePin('rider', 'r1', '4826', '1234'), 'weak_pin');
  wallet.confirmPin('rider', 'r1', '4826'); // still in place after the refusal
  wallet.changePin('rider', 'r1', '4826', '5937');
  refused(() => wallet.confirmPin('rider', 'r1', '4826'), 'wrong_pin');
  wallet.confirmPin('rider', 'r1', '5937');
});

test('the desk sees each sign-up, whose move it is, and can free a driver from a silent company', async () => {
  const { platform, fleet, company, driver, give } = world();
  const server = createApp({ platform, fleet, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = async (method, path, body, token) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    const admin = (await call('POST', '/v1/admin/session', { key: 'k' })).data.token;
    const board = async () => Object.fromEntries((await call('GET', '/v1/admin/signups', null, admin)).data.drivers.map((x) => [x.name, x]));
    assert.equal((await call('GET', '/v1/admin/signups')).status, 401);

    const renter = driver('Renter');
    const waiting = driver('Waiting');
    const fresh = driver('New');
    fresh.verified = false;
    give(renter, 'rent_to_drive');
    fleet.apply(waiting.id, planOf(fleet, 'drive_to_own').id, true);
    let b = await board();
    assert.deepEqual([b.Renter.way, b.Renter.stage], ['rent_to_drive', 'behind']); // the first day's rent is due at once
    assert.deepEqual([b.Waiting.way, b.Waiting.stage, b.Waiting.by], ['drive_to_own', 'company', 'company']);
    assert.deepEqual([b.New.stage, b.New.by], ['identity', 'junction']);
    assert.equal(b.Waiting.agreed.version, workTerms().version);

    const { contracts } = fleet;
    fleet.recordPayment(company.id, [...contracts.keys()][0], { amountKobo: planOf(fleet, 'rent_to_drive').periodKobo, ref: 'P1' });
    assert.equal((await board()).Renter.stage, 'driving');

    assert.equal((await call('POST', `/v1/admin/signups/${waiting.id}/withdraw`, {}, admin)).status, 400);
    assert.equal((await call('POST', `/v1/admin/signups/${waiting.id}/withdraw`, { reason: 'No answer' }, admin)).status, 200);
    b = await board();
    assert.deepEqual([b.Waiting.stage, b.Waiting.by, b.Waiting.company, b.Waiting.terms], ['match', 'junction', null, null]);
    assert.equal((await call('POST', `/v1/admin/signups/${waiting.id}/withdraw`, { reason: 'Again' }, admin)).status, 409);

    // Verification and fleet staff can read it. Safety staff cannot, and only fleet staff can change it.
    const staff = async (role) => (await call('POST', '/v1/admin/session', { key: (await call('POST', '/v1/admin/staff', { name: role, role }, admin)).data.key })).data.token;
    const [verifier, safety] = [await staff('verifier'), await staff('safety')];
    assert.equal((await call('GET', '/v1/admin/signups', null, verifier)).status, 200);
    assert.equal((await call('GET', '/v1/admin/signups', null, safety)).status, 403);
    assert.equal((await call('POST', `/v1/admin/signups/${waiting.id}/withdraw`, { reason: 'x' }, verifier)).status, 403);
    assert.equal((await call('GET', '/v1/work-terms')).data.types.drive_to_own.title, 'Drive to own');
  } finally {
    server.close();
  }
});
