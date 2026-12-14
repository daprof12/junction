import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { createApp } from '../src/server.js';
import { createAssistant } from '../src/assistant.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE, CBD] = PLACES;
const WEEK = 604_800_000;
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

function world() {
  const clock = { t: 1_000_000 };
  const p = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const f = new Fleet(p);
  const company = (regNo = 'RC1', verify = true) => {
    const c = f.registerCompany({ name: `Lot ${regNo}`, type: 'dealer', regNo, contactName: 'M', phone: '1' });
    if (verify) f.review('company', c.id, true);
    return c;
  };
  const car = (c, plate) => f.addVehicle(c.id, { plate, model: 'Sedan', vehicleClass: 'economy' });
  const applicant = () => p.addDriver({ name: 'Ola', hasVehicle: false, verified: false });
  const hire = (c, plan, plate = 'AAA-1') => {
    const d = applicant();
    f.review('driver', d.id, true);
    const a = f.apply(d.id, plan.id, true);
    const contract = f.decide(c.id, a.id, { approve: true, vehicleId: car(c, plate).id });
    return { d, contract };
  };
  return { p, f, clock, company, car, applicant, hire };
}

const own = (f, c, extra = {}) => f.addPlan(c.id, {
  type: 'drive_to_own', title: 'Own', description: 'd', totalKobo: 300_000, periodKobo: 100_000, period: 'week', ...extra,
});

test('an unverified company cannot hire; a refused one cannot add cars; unverified drivers cannot go online', () => {
  const { p, f, company, car, applicant } = world();
  const pending = company('RC0', false);
  car(pending, 'X-1'); // listed while waiting, shown to nobody
  assert.equal(f.freeCars().length, 0);
  f.review('company', pending.id, false, 'Papers unclear');
  refused(() => car(pending, 'X-3'), 'not_verified');
  const c = company();
  const d = applicant();
  const a = f.apply(d.id, own(f, c).id, true);
  refused(() => f.decide(c.id, a.id, { approve: true, vehicleId: car(c, 'X-2').id }), 'not_verified');
  f.review('driver', d.id, true);
  refused(() => p.setPresence(d.id, { online: true, location: WUSE }), 'no_vehicle');
});

test('drive to own: arrears accrue, duplicate payment ignored, ownership transfers', () => {
  const { f, clock, company, hire } = world();
  const c = company();
  const { contract } = hire(c, own(f, c));
  clock.t += WEEK;
  assert.equal(f.statement(contract).arrearsKobo, 200_000);
  f.recordPayment(c.id, contract.id, { amountKobo: 200_000, ref: 'T1' });
  assert.equal(f.recordPayment(c.id, contract.id, { amountKobo: 200_000, ref: 'T1' }).paidKobo, 200_000);
  refused(() => f.recordPayment(c.id, contract.id, { amountKobo: 200_000, ref: 'T2' }), 'overpaid');
  const done = f.recordPayment(c.id, contract.id, { amountKobo: 100_000, ref: 'T3' });
  assert.equal(done.status, 'COMPLETED');
  assert.equal(done.toOwnKobo, 0);
  assert.equal(f.vehicles.get(contract.vehicleId).status, 'OWNED_BY_DRIVER');
});

test('commission plan records the company share; platform fee stays within the cap', () => {
  const { p, f, company, hire } = world();
  const c = company();
  const plan = f.addPlan(c.id, { type: 'commission', title: 'C', description: 'd', commissionBps: 2500 });
  const { d, contract } = hire(c, plan);
  p.setPresence(d.id, { online: true, location: WUSE });
  const q = p.quote('r1', { pickup: WUSE, dropoff: CBD });
  assert.ok(q.options.some((o) => o.operatorName === c.name));
  const o = p.createOrder('r1', { quoteId: q.id, optionId: 'economy:any' }, 'k');
  p.respond(d.id, o.id, true);
  p.arrived(d.id, o.id);
  p.start(d.id, o.id, o.pin);
  p.complete(d.id, o.id);
  assert.equal(o.split.platform, Math.floor(o.fareKobo * 0.08));
  assert.equal(o.split.supplyPartner, 0);
  assert.equal(f.statement(contract).arrearsKobo, Math.floor(o.fareKobo / 4));
  refused(() => f.addPlan(c.id, { type: 'commission', title: 'C', description: 'd', commissionBps: 9000 }), 'bad_commission');
});

test('one company cannot touch another, and terms are frozen at application', () => {
  const { f, company, car, applicant, hire } = world();
  const a = company('RC1');
  const b = company('RC2');
  const plan = own(f, a);
  const d = applicant();
  const application = f.apply(d.id, plan.id, true);
  plan.periodKobo = 999_999;
  assert.equal(application.terms.periodKobo, 100_000);
  refused(() => f.decide(b.id, application.id, { approve: true, vehicleId: car(b, 'B-1').id }), 'not_yours');
  const { contract } = hire(a, own(f, a), 'A-9');
  refused(() => f.recordPayment(b.id, contract.id, { amountKobo: 1, ref: 'x' }), 'not_yours');
  refused(() => f.endContract(b.id, contract.id), 'not_yours');
  refused(() => f.addNote(b.id, d.id, 'hi'), 'not_yours');
  assert.equal(f.dashboard(b.id).drivers.length, 0);
});

test('assistant: emergencies bypass the model, fallback answers, rate limit', async () => {
  let calls = 0;
  const answer = createAssistant({ ask: async () => { calls++; return null; }, limit: 2 });
  assert.equal((await answer('u', 'help me, I am in danger', {})).source, 'safety');
  assert.equal(calls, 0);
  assert.equal((await answer('u', 'what is the PIN for?', {})).source, 'help');
  await answer('u', 'price?', {});
  await assert.rejects(answer('u', 'price?', {}), (e) => e.code === 'too_many');
});

test('HTTP: admin key, role separation, review flow, blurred live cars', async (t) => {
  const p = new Platform({ partners: demoPartners({}) });
  const server = createApp({ platform: p, adminKey: 'k-admin', requireDocuments: false, assistant: createAssistant({ ask: async () => null }) });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method, body: body && JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    return { status: res.status, data: await res.json() };
  };

  assert.equal((await call('POST', '/v1/admin/session', { key: 'nope' })).status, 401);
  const admin = (await call('POST', '/v1/admin/session', { key: 'k-admin' })).data.token;
  const reg = await call('POST', '/v1/companies', { name: 'Lot', type: 'dealer', regNo: 'R9', contactName: 'M', phone: '1' });
  assert.equal((await call('GET', '/v1/admin/overview', null, reg.data.token)).status, 403);
  assert.equal((await call('POST', '/v1/admin/review', { kind: 'company', id: reg.data.company.id, approve: true }, admin)).status, 200);
  assert.equal((await call('GET', '/v1/company/dashboard', null, reg.data.token)).data.company.status, 'VERIFIED');

  const driver = await call('POST', '/v1/sessions', { role: 'driver', name: 'N', plate: 'N-1', licenceNo: 'L1', ninLast4: '1234' });
  const online = { online: true, location: { lat: 9.076612, lng: 7.469377 } };
  assert.equal((await call('POST', '/v1/drivers/me/presence', online, driver.data.token)).status, 403);
  await call('POST', '/v1/admin/review', { kind: 'driver', id: driver.data.driverId, approve: true }, admin);
  assert.equal((await call('POST', '/v1/drivers/me/presence', online, driver.data.token)).status, 200);

  const rider = (await call('POST', '/v1/sessions', { role: 'rider' })).data.token;
  const cars = (await call('GET', '/v1/cars', null, rider)).data;
  assert.deepEqual(Object.keys(cars[0]).sort(), ['brand', 'color', 'deliveries', 'ev', 'features', 'lat', 'lng', 'make', 'model', 'operatorName', 'ref', 'vehicleClass']);
  assert.equal(cars[0].lat, 9.077);

  await call('POST', '/v1/sos', {}, driver.data.token);
  assert.equal((await call('GET', '/v1/admin/overview', null, admin)).data.incidents.length, 1);
  assert.equal((await call('GET', '/v1/company/dashboard', null, reg.data.token)).data.incidents.length, 0);
});

test('a company that loses verification disappears from work plans', () => {
  const { f, company, applicant } = world();
  const c = company();
  const plan = own(f, c);
  f.review('company', c.id, false, 'Papers expired');
  assert.equal(f.openPlans().length, 0);
  refused(() => f.apply(applicant().id, plan.id, true), 'closed');
});
