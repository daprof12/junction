import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Managed } from '../src/managed.js';
import { createStore } from '../src/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Documents } from '../src/documents.js';
import { createApp } from '../src/server.js';
import { PLACES } from '../src/demo.js';
import { createSettling } from '../src/settling.js';

const DAY = 86_400_000;
const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);
const checks = ['papers', 'keys', 'condition', 'tools'];

function setup({ costsBy = 'owner', service = 'full' } = {}) {
  let t = Date.UTC(2026, 0, 5, 9);
  const platform = new Platform({ now: () => t });
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const company = fleet.registerCompany({ name: 'Lot', type: 'dealer', regNo: 'RC1', contactName: 'Ada', phone: '0800' });
  refused(() => managed.request(company.id, { service: 'full' }), 'not_verified');
  fleet.review('company', company.id, true);
  const car = fleet.addVehicle(company.id, { plate: 'abc-1', model: 'Corolla', vehicleClass: 'economy' });
  const agreement = managed.request(company.id, { service });
  // The owner is never sent terms with a fee nobody chose.
  if (service === 'full') refused(() => managed.decide(agreement.id, { approve: true, costsBy }), 'bad_fee');
  else refused(() => managed.decide(agreement.id, { approve: true, costsBy }), 'bad_amount');
  managed.decide(agreement.id, { approve: true, feeBps: 2000, placementFeeKobo: 500000, costsBy });
  refused(() => managed.handover(car.id, { odometerKm: 1, checks, condition: 'ok' }), 'no_agreement'); // not before the owner accepts
  managed.answer(company.id, { accept: true, offeredAt: agreement.offeredAt });
  const insurer = managed.addVendor({ kind: 'insurer', name: 'Cover Co', contactName: 'I', phone: '1' });
  const workshop = managed.addVendor({ kind: 'workshop', name: 'Fix Co', contactName: 'W', phone: '2' });
  const driver = platform.addDriver({ name: 'Ben Obi', plate: 'NONE', verified: true });
  return { platform, fleet, managed, company, car, agreement, insurer: insurer.id, workshop: workshop.id, keys: { insurer, workshop }, driver, pass: (days) => (t += days * DAY), now: () => t };
}

const contract = (x) => {
  const plan = x.managed.addPlan(x.company.id, { type: 'rent_to_drive', title: 'Rent', description: 'Weekly', periodKobo: 4_000_000, period: 'week', depositKobo: 1_000_000 });
  const application = x.fleet.apply(x.driver.id, plan.id, true);
  x.managed.application(application.id, { approve: true, vehicleId: x.car.id });
  return x.fleet.activeContract(x.driver.id);
};

test('a managed car cannot work until it is insured, and not while in the workshop', () => {
  const x = setup();
  const { managed, platform, car, driver } = x;
  refused(() => managed.requestCover(car.id, { cover: 'comprehensive' }), 'not_managed');
  refused(() => managed.handover(car.id, { odometerKm: 1000, checks: ['papers'], condition: 'ok' }), 'checks');
  managed.handover(car.id, { odometerKm: 1000, checks, condition: 'small scratch' });
  refused(() => managed.requestCover(car.id, { cover: 'comprehensive' }), 'no_insurer');
  refused(() => managed.assign(car.id, { insurerId: x.workshop }), 'bad_vendor');
  managed.assign(car.id, { insurerId: x.insurer, workshopId: x.workshop });
  contract(x);
  const online = () => platform.setPresence(driver.id, { online: true, location: at.wuse2 });
  assert.throws(online, /no insurance/);
  const policy = managed.requestCover(car.id, { cover: 'comprehensive' });
  refused(() => managed.answerCover(x.workshop, policy.id, { accept: true }), 'not_yours');
  managed.answerCover(x.insurer, policy.id, { accept: true, policyNo: 'P-1', premiumKobo: 9_000_000 });
  online();
  refused(() => managed.requestCover(car.id, { cover: 'comprehensive' }), 'covered');

  const job = managed.requestJob(car.id, { kind: 'service', description: 'Oil' });
  managed.stepJob(x.workshop, job.id, { step: 'quote', amountKobo: 2_000_000, note: 'oil and filter' });
  refused(() => managed.stepJob(x.workshop, job.id, { step: 'start' }), 'bad_state');
  managed.decideJob(job.id, { step: 'approve' });
  managed.stepJob(x.workshop, job.id, { step: 'start' });
  platform.setPresence(driver.id, { online: false, location: at.wuse2 });
  assert.throws(online, /workshop/);
  refused(() => managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 10, note: 'x' }), 'bad_odometer');
  managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 1200, note: 'done' });
  managed.decideJob(job.id, { step: 'confirm' });
  online();
  assert.equal(car.managed.servicedKm, 1200);
  assert.equal(managed.board().bills.length, 2);
  // Cover runs out and the car stops again.
  platform.setPresence(driver.id, { online: false, location: at.wuse2 });
  x.pass(400);
  assert.throws(online, /no insurance/);
});

test('claims, what we owe partners, and what we owe the car owner', () => {
  const x = setup();
  const { managed, car } = x;
  managed.handover(car.id, { odometerKm: 5000, checks, condition: 'ok' });
  managed.assign(car.id, { insurerId: x.insurer, workshopId: x.workshop });
  const work = contract(x);
  const policy = managed.requestCover(car.id, { cover: 'comprehensive' });
  managed.answerCover(x.insurer, policy.id, { accept: true, policyNo: 'P-2', premiumKobo: 3_000_000 });
  x.pass(10);
  const claim = managed.fileClaim(car.id, { description: 'Rear hit', incidentOn: new Date(x.now() - DAY).toISOString() });
  refused(() => managed.requestJob(car.id, { kind: 'repair', description: 'bumper', claimId: claim.id }), 'bad_claim');
  managed.stepClaim(x.insurer, claim.id, { step: 'assess' });
  managed.stepClaim(x.insurer, claim.id, { step: 'approve', approvedKobo: 8_000_000, excessKobo: 1_000_000 });
  const job = managed.requestJob(car.id, { kind: 'repair', description: 'bumper', claimId: claim.id });
  managed.stepJob(x.workshop, job.id, { step: 'quote', amountKobo: 8_000_000, note: 'bumper' });
  managed.decideJob(job.id, { step: 'approve' });
  managed.stepJob(x.workshop, job.id, { step: 'start' });
  managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 5100, note: 'replaced' });
  managed.decideJob(job.id, { step: 'confirm' });
  // We owe the workshop only the excess; the insurer pays the rest.
  const bills = managed.board().bills;
  assert.deepEqual(bills.map((b) => [b.kind, b.amountKobo]).sort(), [['premium', 3_000_000], ['repair', 1_000_000]]);
  managed.payBill(bills[0].id, { ref: 'TRF-1' });
  refused(() => managed.payBill(bills[0].id, { ref: 'TRF-2' }), 'paid');
  // The two bills are owed to different partners, so each keeps its own references.
  assert.equal(managed.payBill(bills[1].id, { ref: 'TRF-1' }).ref, 'TRF-1');
});

test('the owner statement: collections less our fee and their costs', () => {
  const x = setup();
  const { managed, car } = x;
  managed.handover(car.id, { odometerKm: 0, checks, condition: 'new' });
  managed.assign(car.id, { insurerId: x.insurer });
  const work = contract(x);
  const policy = managed.requestCover(car.id, { cover: 'third_party' });
  managed.answerCover(x.insurer, policy.id, { accept: true, policyNo: 'P-3', premiumKobo: 500_000 });
  managed.driverPayment(work.id, { amountKobo: 4_000_000, ref: 'D1' });
  const s = managed.statement(x.agreement);
  assert.deepEqual([s.collectedKobo, s.feeKobo, s.costsKobo, s.owedToOwnerKobo], [5_000_000, 1_000_000, 500_000, 3_500_000]);
  refused(() => managed.payOwner(x.agreement.id, { amountKobo: 3_500_001, ref: 'O1' }), 'overpaid');
  managed.payOwner(x.agreement.id, { amountKobo: 3_000_000, ref: 'O1' });
  assert.equal(managed.payOwner(x.agreement.id, { amountKobo: 3_000_000, ref: 'O1' }).owedToOwnerKobo, 500_000);
  // When we bear the costs, the owner is not charged for them.
  x.agreement.costsBy = 'junction';
  assert.equal(managed.statement(x.agreement).costsKobo, 0);
});

test('money the owner pays us clears what they owe, even after the agreement ends', () => {
  const x = setup();
  const { managed, car } = x;
  managed.handover(car.id, { odometerKm: 0, checks, condition: 'new' });
  managed.assign(car.id, { insurerId: x.insurer });
  const policy = managed.requestCover(car.id, { cover: 'third_party' });
  managed.answerCover(x.insurer, policy.id, { accept: true, policyNo: 'P-4', premiumKobo: 500_000 });
  assert.equal(managed.statement(x.agreement).owedToOwnerKobo, -500_000);
  refused(() => managed.receiveFromOwner(x.agreement.id, { amountKobo: 500_001, ref: 'R1' }), 'overpaid');
  managed.receiveFromOwner(x.agreement.id, { amountKobo: 200_000, ref: 'R1' });
  assert.equal(managed.receiveFromOwner(x.agreement.id, { amountKobo: 200_000, ref: 'R1' }).owedToOwnerKobo, -300_000);
  managed.end(x.agreement.id, { reason: 'Done' });
  assert.equal(managed.board().agreements.length, 1);
  managed.receiveFromOwner(x.agreement.id, { amountKobo: 300_000, ref: 'R2' });
  assert.equal(managed.statement(x.agreement).owedToOwnerKobo, 0);
  assert.equal(managed.board().agreements.length, 0);
});

test('fleet records survive a restart', () => {
  const x = setup();
  x.managed.handover(x.car.id, { odometerKm: 0, checks, condition: 'ok' });
  x.managed.assign(x.car.id, { insurerId: x.insurer });
  x.managed.requestCover(x.car.id, { cover: 'third_party' });
  const dir = mkdtempSync(join(tmpdir(), 'junction-'));
  const parts = (platform, fleet, managed) => ({ platform, fleet, managed });
  const before = createStore(join(dir, 'data.db'), parts(x.platform, x.fleet, x.managed));
  before.save();
  before.close();
  const platform = new Platform();
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const after = createStore(join(dir, 'data.db'), parts(platform, fleet, managed));
  after.load();
  after.close();
  assert.equal(managed.agreements.get(x.agreement.id).status, 'ACTIVE');
  assert.equal(managed.vendors.size, 2);
  assert.equal(managed.policies.size, 1);
  rmSync(dir, { recursive: true });
});

test('recruitment only: we screen and charge per driver placed; the company decides', () => {
  const x = setup({ service: 'recruitment' });
  const { managed, fleet, company, driver, car } = x;
  refused(() => managed.handover(car.id, { odometerKm: 0, checks, condition: 'x' }), 'no_agreement');
  const plan = fleet.addPlan(company.id, { type: 'commission', title: 'C', description: 'C', commissionBps: 2000 });
  const application = fleet.apply(driver.id, plan.id, true);
  managed.application(application.id, { screen: 'recommended', note: 'Good record' });
  assert.equal(application.status, 'APPLIED');
  managed.assertOwnerMay(company.id, `/v1/company/applications/${application.id}`, {});
  fleet.decide(company.id, application.id, { approve: true, vehicleId: car.id });
  assert.equal(managed.statement(x.agreement).owedToJunctionKobo, 500000);
  assert.equal(managed.receiveFromOwner(x.agreement.id, { amountKobo: 500000, ref: 'F1' }).owedToJunctionKobo, 0);
});

test('a driver on a managed car is not asked for that car’s papers', () => {
  const x = setup();
  const documents = new Documents(x.platform);
  documents.fleetHolds = (id) => x.managed.isManagedDriver(id);
  x.managed.handover(x.car.id, { odometerKm: 0, checks, condition: 'ok' });
  contract(x);
  assert.deepEqual(documents.missing('driver', x.driver.id).filter((d) => /Vehicle|Insurance/.test(d)), []);
});

test('over HTTP: the owner can watch but not change, and partners see only their own work', async () => {
  const platform = new Platform();
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const server = createApp({ platform, fleet, managed, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token, body) => {
    const res = await fetch(base + path, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  try {
    const admin = (await call('POST', '/v1/admin/session', null, { key: 'k' })).data.token;
    const owner = (await call('POST', '/v1/companies', null, { name: 'Lot', type: 'dealer', regNo: 'RC9', contactName: 'Ada', phone: '0800' })).data;
    fleet.review('company', owner.company.id, true);
    const car = (await call('POST', '/v1/company/vehicles', owner.token, { plate: 'z1', model: 'M', vehicleClass: 'economy' })).data;
    await call('POST', '/v1/company/managed', owner.token, { service: 'full' });
    const id = managed.agreementFor(owner.company.id).id;
    assert.equal((await call('POST', `/v1/admin/fleet/agreements/${id}`, owner.token, { approve: true })).status, 403);
    await call('POST', `/v1/admin/fleet/agreements/${id}`, admin, { approve: true, feeBps: 1500, costsBy: 'junction' });
    const { offeredAt } = (await call('GET', '/v1/company/managed', owner.token)).data.agreement;
    assert.equal((await call('POST', '/v1/company/managed', owner.token, { accept: true, offeredAt: offeredAt - 1 })).data.error.code, 'terms_changed');
    assert.equal((await call('POST', '/v1/company/managed', owner.token, { accept: true, offeredAt })).data.status, 'ACTIVE');
    await call('POST', `/v1/admin/fleet/cars/${car.id}/handover`, admin, { odometerKm: 10, checks, condition: 'ok' });
    assert.equal((await call('POST', `/v1/company/vehicles/${car.id}/retire`, owner.token, {})).data.error.code, 'managed');
    assert.equal((await call('POST', '/v1/company/plans', owner.token, {})).status, 409);
    const view = (await call('GET', '/v1/company/managed', owner.token)).data;
    assert.equal(view.cars.length, 1);

    const a = (await call('POST', '/v1/admin/vendors', admin, { kind: 'insurer', name: 'One', contactName: 'c', phone: '1' })).data;
    const b = (await call('POST', '/v1/admin/vendors', admin, { kind: 'insurer', name: 'Two', contactName: 'c', phone: '1' })).data;
    // A partner added from the desk gets no cars until approved.
    assert.equal((await call('POST', `/v1/admin/fleet/cars/${car.id}/assign`, admin, { insurerId: a.id })).data.error.code, 'not_approved');
    assert.equal((await call('POST', `/v1/admin/vendors/${a.id}/status`, admin, { action: 'approve' })).data.error.code, 'incomplete');
    const signedIn = (await call('POST', '/v1/service/session', null, { name: 'One', key: a.portalKey })).data.token;
    await call('POST', '/v1/service/profile', signedIn, { regNo: 'RC1', licenceNo: 'NAICOM/1', address: '1 Road', state: 'FCT', email: 'a@one.ng', services: ['comprehensive'], bankName: 'Access', accountNumber: '0123456789', accountName: 'One Ltd' });
    await call('POST', `/v1/admin/vendors/${a.id}`, admin, { feeBps: 1000 });
    assert.equal((await call('POST', `/v1/admin/vendors/${a.id}/status`, admin, { action: 'approve' })).status, 200);
    await call('POST', `/v1/admin/fleet/cars/${car.id}/assign`, admin, { insurerId: a.id });
    const policy = (await call('POST', `/v1/admin/fleet/cars/${car.id}/cover`, admin, { cover: 'comprehensive' })).data;
    assert.equal((await call('POST', '/v1/service/session', null, { name: 'One', key: b.portalKey })).status, 401);
    const one = (await call('POST', '/v1/service/session', null, { name: 'one', key: a.portalKey })).data.token;
    const two = (await call('POST', '/v1/service/session', null, { name: 'Two', key: b.portalKey })).data.token;
    assert.equal((await call('GET', '/v1/service/overview', two)).data.policies.length, 0);
    assert.equal((await call('POST', `/v1/service/policies/${policy.id}`, two, { accept: true, policyNo: 'x', premiumKobo: 1 })).status, 403);
    assert.equal((await call('GET', '/v1/admin/fleet', one)).status, 403);
    assert.equal((await call('POST', `/v1/service/policies/${policy.id}`, one, { accept: true, policyNo: 'N1', premiumKobo: 100 })).status, 200);
    // Our fee comes out of what we pay; the partner sees both figures and only their own cars.
    const own = (await call('GET', '/v1/service/overview', one)).data;
    assert.equal(own.bills[0].payableKobo, 90);
    assert.equal(own.money.feeKobo, 10);
    assert.equal(own.vehicles[0].plate, 'Z1');
    const record = (await call('GET', `/v1/admin/vendors/${a.id}`, admin)).data;
    assert.equal(record.vehicles.length, 1);
    assert.equal((await call('GET', `/v1/admin/vendors/${a.id}`, one)).status, 403);
    await call('POST', `/v1/admin/vendors/${a.id}/key`, admin, {});
    assert.equal((await call('GET', '/v1/service/overview', one)).status, 401);
  } finally {
    server.close();
  }
});

test('registration takes the cars and the way the owner wants to use us', () => {
  const platform = new Platform({ partners: {} });
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const car = { plate: 'new-1', make: 'Toyota', model: 'Camry', color: 'Black', year: 2019, vehicleClass: 'comfort' };
  const owner = { type: 'private_owner', name: 'Ada Obi', phone: '+2348030000111', usage: 'managed', area: 'Wuse' };
  assert.throws(() => fleet.registerCompany({ ...owner, cars: [car, { ...car, plate: 'NEW-1' }] }), { code: 'duplicate' });
  assert.equal(fleet.companies.size + fleet.vehicles.size, 0, 'nothing is left of a refused registration');

  const c = fleet.registerCompany({ ...owner, cars: [car] });
  assert.equal(managed.agreementFor(c.id), null);
  assert.deepEqual(fleet.reviewQueue().companies[0].cars, ['NEW-1 Black Toyota Camry 2019']);
  fleet.review('company', c.id, true);
  assert.equal(managed.agreementFor(c.id).service, 'full');
  assert.equal(managed.agreementFor(c.id).status, 'REQUESTED', 'terms are still agreed by our team');
});


test('a deposit our team sends back leaves the money we owe the owner, and waits on the desk until it is', () => {
  const x = setup();
  const { managed, car, fleet, platform } = x;
  const settling = createSettling({ platform, fleet, phoneOf: () => null });
  managed.handover(car.id, { odometerKm: 0, checks, condition: 'new' });
  const work = contract(x);
  managed.driverPayment(work.id, { amountKobo: 4_000_000, ref: 'D1' });
  managed.endContract(work.id, { returned: { odometerKm: 900, condition: 'Good' } });
  assert.deepEqual(managed.board().closing.map((c) => [c.driverName, c.returned.odometerKm]), [['Ben Obi', 900]]);
  settling.settleDeposit(x.company.id, work.id, { ref: 'BACK' });
  assert.equal(managed.statement(x.agreement).collectedKobo, 4_000_000);
  assert.equal(managed.board().closing.length, 0);
  // The owner watches: what our team answers for is not theirs to answer.
  assert.throws(() => managed.assertOwnerMay(x.company.id, `/v1/company/contracts/${work.id}/deposit`, {}), (e) => e.code === 'managed');
});
