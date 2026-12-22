// Becoming the owner of a car, and insurance and maintenance for the cars our team runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Managed } from '../src/managed.js';
import { Documents } from '../src/documents.js';
import { Accounts } from '../src/accounts.js';
import { Staff } from '../src/staff.js';
import { createMessaging } from '../src/messaging.js';
import { signUpSteps } from '../src/signup.js';
import { createStore } from '../src/store.js';
import { createApp } from '../src/server.js';

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const HERE = { lat: 9.0765, lng: 7.4986 };
const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
const onDay = (t) => new Date(t + 3_600_000).toISOString().slice(0, 10);

// One company whose cars we run, one that runs its own, an insurer and a workshop.
async function world(t, { costsBy = 'owner', requireDocuments = false } = {}) {
  const clock = { t: START };
  const platform = new Platform({ now: () => clock.t });
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const documents = new Documents(platform);
  const pushed = [];
  const accounts = new Accounts(() => clock.t);
  const staff = new Staff(platform);
  // Nothing leaves this computer: what would go to a phone is only written down.
  const messaging = createMessaging({ platform, fleet, accounts, staff, managed, env: {}, push: async (s, message) => { pushed.push([s.to, message]); return true; } });
  const server = createApp({ platform, fleet, managed, documents, accounts, staff, messaging, adminKey: 'k', requireDocuments });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = async (token, method, path, body) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: raw ? body : body && JSON.stringify(body) });
    const data = res.headers.get('content-type')?.startsWith('application/json') ? await res.json() : null;
    return { status: res.status, data, code: data?.error?.code ?? null };
  };
  const post = (token, path, body = {}) => call(token, 'POST', path, body);
  const admin = (await post(null, '/v1/admin/session', { key: 'k' })).data.token;
  // These tests move the clock by days, so the desk chooses to stay signed in for longer.
  await post(admin, '/v1/admin/settings/security', { values: { deskHours: 720 }, reason: 'Long test' });
  let n = 0;
  const company = async () => {
    const { data } = await post(null, '/v1/companies', { name: `Lot ${++n}`, type: 'dealer', regNo: `R${n}`, contactName: 'M', phone: `080${n}` });
    if (requireDocuments) fleet.blocker = () => null; // these tests are about the driver's papers
    if (requireDocuments) fleet.companies.get(data.company.id).status = 'VERIFIED';
    else fleet.review('company', data.company.id, true);
    return { id: data.company.id, token: data.token };
  };
  const driver = async (name = 'Ben Obi') => {
    const { data } = await post(null, '/v1/sessions', { role: 'driver', name, plate: `N-${++n}`, licenceNo: `L${n}`, ninLast4: '1234', needsVehicle: true });
    platform.driver(data.driverId).verified = true;
    return { id: data.driverId, token: data.token };
  };
  const car = (c, extra = {}) => fleet.addVehicle(c.id, { plate: `C-${++n}`, model: 'Corolla', vehicleClass: 'economy', ...extra });
  const hire = (c, d, v, extra = {}) => {
    const plan = fleet.addPlan(c.id, { type: 'rent_to_drive', title: 'Rent', description: 'd', periodKobo: 1_000_000, period: 'week', depositKobo: 500_000, ...extra });
    return fleet.decide(c.id, fleet.apply(d.id, plan.id, true).id, { approve: true, vehicleId: v.id });
  };
  const insurer = managed.addVendor({ kind: 'insurer', name: 'Cover Co', contactName: 'I', phone: '1' });
  const workshop = managed.addVendor({ kind: 'workshop', name: 'Fix Co', contactName: 'W', phone: '2' });
  const signIn = async (name, key) => (await post(null, '/v1/service/session', { name, key })).data.token;
  // A car with our team: handed over, insured unless told not to, with a workshop.
  const ours = async ({ cover = 'comprehensive', extra } = {}) => {
    const c = await company();
    const v = car(c, extra);
    const a = managed.request(c.id, { service: 'full' });
    managed.decide(a.id, { approve: true, feeBps: 1000, costsBy });
    managed.answer(c.id, { accept: true, offeredAt: a.offeredAt });
    managed.handover(v.id, { odometerKm: 1000, checks: ['papers', 'keys', 'condition', 'tools'], condition: 'ok' });
    managed.assign(v.id, { insurerId: insurer.id, workshopId: workshop.id });
    if (cover) {
      const policy = managed.requestCover(v.id, { cover, valueKobo: 500_000_000 });
      managed.answerCover(insurer.id, policy.id, { step: 'price', premiumKobo: 10_000_000, excessKobo: 2_000_000 });
      managed.decideCover(policy.id, { step: 'accept' });
      managed.payBill([...managed.bills.values()].find((b) => b.sourceId === policy.id).id, { ref: `PR${n}` });
      managed.answerCover(insurer.id, policy.id, { step: 'issue', policyNo: `P-${n}` });
    }
    return { c, v, a };
  };
  const inbox = async (who) => (await call(who.token ?? who, 'GET', '/v1/inbox')).data.messages.map((m) => m.text);
  return {
    pushed, clock, platform, fleet, managed, documents, call, post, admin, company, driver, car, hire, ours, inbox, insurer: insurer.id, workshop: workshop.id,
    cover: await signIn('Cover Co', insurer.portalKey), fix: await signIn('Fix Co', workshop.portalKey),
    pass: (days) => { clock.t += days * DAY; managed.tick(); fleet.tick(); },
  };
}
const price = (amountKobo, what = 'Parts') => [{ what, kind: 'part', amountKobo: amountKobo - 100 }, { what: 'Work', kind: 'labour', amountKobo: 100 }];

// ---- drive to own ----
test('a driver who has paid in full is given the papers, signs for them, and the sale is complete', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver();
  const v = x.car(c);
  const deal = x.hire(c, d, v, { type: 'drive_to_own', totalKobo: 5_500_000 });
  const path = `/v1/company/contracts/${deal.id}/transfer`;
  assert.equal((await x.post(c.token, path, { given: ['papers', 'change', 'keys'] })).code, 'bad_state', 'not before it is paid for');
  x.fleet.recordPayment(c.id, deal.id, { amountKobo: 1_000_000, ref: 'A1' });
  assert.ok((await x.inbox(c)).some((m) => /Get the papers/.test(m)));
  x.fleet.recordPayment(c.id, deal.id, { amountKobo: 4_000_000, ref: 'A2' });
  assert.equal(v.status, 'OWNED_BY_DRIVER');
  const mine = async () => (await x.call(d.token, 'GET', '/v1/drivers/me/work')).data.contracts[0];
  assert.equal((await mine()).transfer.state, 'preparing');
  assert.equal((await mine()).companyPhone, '0801', 'they still have to meet');
  assert.ok((await x.inbox(c)).some((m) => /has paid for .* in full/.test(m)));

  assert.equal((await x.post(d.token, `/v1/drivers/me/contracts/${deal.id}/transfer`, { agree: true, name: 'Ben Obi' })).code, 'bad_state');
  assert.equal((await x.post(c.token, path, { given: ['papers'] })).code, 'missing_papers');
  assert.equal((await x.post(c.token, path, { given: ['papers', 'change'] })).code, 'missing_field', 'no key needs a reason');
  assert.equal((await x.post((await x.company()).token, path, { given: ['papers', 'change', 'keys'] })).status, 404);
  assert.equal((await x.post(c.token, path, { given: ['papers', 'change', 'keys'] })).status, 200);
  assert.equal((await x.call(c.token, 'POST', `/v1/company/contracts/${deal.id}/photos?for=transfer`, JPEG)).status, 200);

  const answer = `/v1/drivers/me/contracts/${deal.id}/transfer`;
  assert.equal((await x.post(d.token, answer, { agree: false, note: 'No spare key' })).data.transfer.state, 'missing');
  await x.post(c.token, path, { given: ['papers', 'change', 'keys'] });
  const { handedAt } = (await mine()).transfer;
  assert.equal((await x.post(d.token, answer, { agree: true, name: 'Someone', handedAt })).code, 'bad_name');
  assert.equal((await x.post(d.token, answer, { agree: true, name: 'Ben Obi', handedAt: handedAt - 1 })).code, 'changed');
  assert.equal((await x.post(d.token, answer, { agree: true, name: 'ben obi', handedAt })).data.transfer.state, 'done');
  assert.equal((await mine()).companyPhone, null, 'they are strangers again');
  assert.ok((await x.inbox(d)).some((m) => /fully yours/.test(m)));
});

test('late papers: the company is reminded, and our team can order the handover', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver();
  const deal = x.hire(c, d, x.car(c), { type: 'drive_to_own', totalKobo: 1_500_000 });
  x.fleet.recordPayment(c.id, deal.id, { amountKobo: 1_000_000, ref: 'A1' });
  const ask = () => x.post(d.token, `/v1/drivers/me/contracts/${deal.id}/disagree`, { kind: 'papers', note: 'They do not pick up' });
  assert.equal((await ask()).code, 'too_soon');
  x.pass(12);
  assert.ok((await x.inbox(c)).some((m) => /must be with Ben Obi/.test(m)));
  x.pass(3);
  x.pass(1);
  assert.equal((await x.inbox(d)).filter((m) => /are late/.test(m)).length, 1);
  const { data: asked } = await ask();
  assert.equal(asked.status, 'OPEN');
  assert.equal((await ask()).code, 'duplicate');
  assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${asked.id}`, { uphold: true, reason: 'Paid in full' })).status, 200);
  assert.equal(x.fleet.statement(deal).transfer.dueAt, x.clock.t + 7 * DAY);
  assert.ok((await x.inbox(c)).some((m) => /7 more days/.test(m)));
  assert.equal((await ask()).code, 'too_soon', 'it may be asked again once the new date passes');
});

test('a paid-off car of ours keeps its cover while the papers change hands, then leaves our care', async (t) => {
  const x = await world(t, { requireDocuments: true });
  const { c, v } = await x.ours();
  const d = await x.driver();
  const deal = x.hire(c, d, v, { type: 'drive_to_own', totalKobo: 1_500_000 });
  const lacks = () => x.documents.missing('driver', d.id).filter((m) => /Vehicle|Insurance/.test(m));
  assert.deepEqual(lacks(), []);
  x.managed.driverPayment(deal.id, { amountKobo: 1_000_000, ref: 'A1' });
  assert.deepEqual(lacks(), [], 'paying the last instalment must not stop them working');
  assert.equal(code(() => x.managed.requestJob(v.id, { kind: 'service' })), 'not_ours');
  assert.equal(x.managed.board().waiting[0].kind, 'transfer');
  assert.equal((await x.post(c.token, `/v1/company/contracts/${deal.id}/transfer`, { given: ['papers', 'change', 'keys'] })).code, 'managed');

  // The insurer puts the policy in the new owner's name, which ticks that line by itself.
  const policy = x.managed.policyFor(v.id).live;
  assert.equal(policy.newHolder.name, 'Ben Obi');
  assert.ok((await x.inbox(x.cover)).some((m) => /in the name of Ben Obi/.test(m)));
  assert.equal((await x.post(x.cover, `/v1/service/policies/${policy.id}`, { step: 'change_name' })).status, 200);
  await x.post(x.admin, `/v1/admin/fleet/contracts/${deal.id}/transfer`, { given: ['papers', 'change', 'keys'] });
  assert.ok(deal.transfer.given.includes('insurance'));
  await x.post(d.token, `/v1/drivers/me/contracts/${deal.id}/transfer`, { agree: true, name: 'Ben Obi', handedAt: deal.transfer.handedAt });
  x.pass(1);
  assert.equal(v.managed, undefined);
  assert.equal(x.managed.board().cars.length, 0);
  assert.deepEqual(lacks(), [], 'two weeks to register it');
  x.pass(14);
  assert.deepEqual(lacks(), ['Vehicle papers', 'Insurance']);
});

// ---- insurance ----
test('an accident: reported once, claimed from the report, answered, offered, repaired and paid', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours();
  const d = await x.driver();
  const deal = x.hire(c, d, v);
  x.pass(2);
  const say = (body) => x.post(d.token, '/v1/drivers/me/car/report', { type: 'accident', note: 'Hit from behind', place: 'Berger', hurt: false, others: 'Blue Camry KJA-1', canDrive: false, ...body });
  assert.equal((await say({ hurt: undefined })).code, 'missing_field');
  assert.equal((await say({ place: '' })).code, 'missing_field');
  assert.equal((await say({ happenedAt: x.clock.t + DAY })).code, 'bad_date');
  const { data: report } = await say();
  const photo = (await x.call(d.token, 'POST', `/v1/drivers/me/reports/${report.id}/photos`, JPEG)).data;
  assert.equal((await x.post(d.token, '/v1/drivers/me/presence', { online: true, location: HERE })).status >= 400, true, 'an unsafe car stays parked');

  const { data: claim } = await x.post(x.admin, `/v1/admin/fleet/cars/${v.id}/claim`, { reportId: report.id });
  assert.deepEqual([claim.description, claim.place, claim.covers, claim.settleBy - x.clock.t], ['Hit from behind', 'Berger', 'own', 60 * DAY]);
  assert.equal((await x.post(x.admin, `/v1/admin/fleet/cars/${v.id}/claim`, { reportId: report.id })).code, 'duplicate');
  assert.equal(report.id && x.managed.reports.get(report.id).status, 'HANDLED');

  // The insurer sees the photo. The workshop and other drivers do not.
  const look = (token) => x.call(token, 'GET', `/v1/care-photos/${photo.id}`).then((r) => r.status);
  assert.deepEqual([await look(x.cover), await look(d.token), await look(x.admin), await look(x.fix), await look((await x.driver('Ada Eze')).token), await look(c.token)], [200, 200, 200, 404, 404, 404]);

  const insurer = (body) => x.post(x.cover, `/v1/service/claims/${claim.id}`, body);
  const desk = (body) => x.post(x.admin, `/v1/admin/fleet/claims/${claim.id}`, body);
  assert.equal((await x.post(x.fix, `/v1/service/claims/${claim.id}`, { step: 'assess' })).status, 403);
  await insurer({ step: 'assess', visitOn: onDay(x.clock.t + DAY) });
  await insurer({ step: 'ask', note: 'Send the licence' });
  assert.equal(x.managed.board().waiting[0].title, 'Insurer has a question');
  assert.equal((await insurer({ step: 'offer', approvedKobo: 1 })).status, 400);
  await desk({ step: 'answer', note: 'Sent by email' });
  assert.equal((await insurer({ step: 'offer', approvedKobo: 30_000_000 })).data.excessKobo, 2_000_000, 'the excess comes from the policy');
  await desk({ step: 'refuse', note: 'The boot was left out' });
  await insurer({ step: 'offer', approvedKobo: 40_000_000 });
  assert.equal((await desk({ step: 'accept', driverPays: true })).code, 'missing_field', 'a driver is told why');
  assert.equal((await desk({ step: 'accept' })).data.excessBy, 'owner');

  const { data: job } = await x.post(x.admin, `/v1/admin/fleet/cars/${v.id}/job`, { kind: 'repair', claimId: claim.id, description: 'Bumper and boot' });
  const shop = (body) => x.post(x.fix, `/v1/service/jobs/${job.id}`, body);
  await shop({ step: 'quote', lines: price(41_000_000) });
  await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}`, { step: 'approve' });
  await shop({ step: 'start' });
  await shop({ step: 'done', odometerKm: 1100, note: 'Fitted', guaranteeDays: 90 });
  await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}`, { step: 'confirm' });
  const done = x.managed.jobs.get(job.id);
  assert.deepEqual([done.insurerKobo, done.billedKobo], [38_000_000, 3_000_000]);
  assert.equal(v.managed.unsafe, undefined);
  Object.assign(x.managed.claims.get(claim.id), { excessBy: 'driver' });
  assert.equal((await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}/charge`, { amountKobo: 1_000_001, reason: 'x' })).code, 'bad_amount', 'the excess is not charged twice');
  await insurer({ step: 'settle', note: 'INS-9' });
  assert.equal(x.managed.claims.get(claim.id).settled.amountKobo, 38_000_000);
  assert.equal((await x.post(d.token, '/v1/drivers/me/presence', { online: true, location: HERE })).status, 200);
  assert.equal(deal.pauses.at(-1).to, x.clock.t);
  assert.ok((await x.inbox(d)).some((m) => /ready to collect/.test(m)));
});

test('no premium, no cover; third party cover does not pay for our own car; a claim turned down is looked at once more', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours({ cover: null });
  const d = await x.driver();
  x.hire(c, d, v);
  assert.equal(code(() => x.managed.requestCover(v.id, { cover: 'comprehensive' })), 'bad_amount');
  const policy = x.managed.requestCover(v.id, { cover: 'third_party' });
  const answer = (body) => code(() => x.managed.answerCover(x.insurer, policy.id, body));
  assert.equal(answer({ step: 'issue', policyNo: 'P' }), 'bad_state');
  answer({ step: 'price', premiumKobo: 1_500_000 });
  x.managed.decideCover(policy.id, { step: 'accept' });
  assert.equal(answer({ step: 'issue', policyNo: 'P' }), 'bad_state', 'accepted is not paid');
  assert.match(x.platform.blocker(x.platform.driver(d.id)), /no insurance/);
  x.managed.payBill([...x.managed.bills.values()][0].id, { ref: 'T1' });
  assert.equal(answer({ step: 'issue', policyNo: 'P' }), 'ok');
  assert.equal(x.platform.blocker(x.platform.driver(d.id)), null);

  x.pass(1);
  const incidentOn = new Date(x.clock.t).toISOString();
  assert.equal(code(() => x.managed.fileClaim(v.id, { description: 'Hit a wall', incidentOn })), 'third_party_only');
  const claim = x.managed.fileClaim(v.id, { description: 'Hit a parked car', incidentOn, others: 'Red Golf' });
  assert.equal(claim.covers, 'third_party');
  x.managed.stepClaim(x.insurer, claim.id, { step: 'assess' });
  assert.equal(code(() => x.managed.stepClaim(x.insurer, claim.id, { step: 'offer', approvedKobo: 100, totalLoss: true })), 'third_party_only');
  x.managed.stepClaim(x.insurer, claim.id, { step: 'reject', note: 'Late' });
  x.managed.decideClaim(claim.id, { step: 'again', note: 'We told you the same day' });
  x.managed.stepClaim(x.insurer, claim.id, { step: 'reject', note: 'Still late' });
  assert.equal(code(() => x.managed.decideClaim(claim.id, { step: 'again', note: 'Please' })), 'bad_state');
});

test('a car beyond repair: the insurer pays, the driver’s share is decided and explained, and the car leaves', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours();
  const d = await x.driver();
  const deal = x.hire(c, d, v, { type: 'drive_to_own', totalKobo: 300_000_000, depositKobo: 50_000_000 });
  x.pass(1);
  const report = x.managed.report(d.id, { type: 'accident', note: 'Rolled over', place: 'Kubwa road', hurt: true, canDrive: false });
  assert.equal(x.managed.board().waiting[0].urgent, true);
  report.happenedAt = deal.startedAt - 1; // the hour the driver typed can be a little off
  const claim = x.managed.fileClaim(v.id, { reportId: report.id });
  assert.equal(claim.contractId, deal.id);
  assert.ok((await x.inbox(d)).some((m) => /sent a claim to the insurer/.test(m)));
  x.managed.stepClaim(x.insurer, claim.id, { step: 'offer', approvedKobo: 400_000_000, totalLoss: true });
  assert.equal(code(() => x.managed.writeOff(claim.id, { driverKobo: 0, reason: 'x' })), 'bad_state');
  x.managed.decideClaim(claim.id, { step: 'accept' });
  assert.equal(code(() => x.managed.requestJob(v.id, { kind: 'repair', claimId: claim.id, description: 'x' })), 'bad_claim');
  x.managed.stepClaim(x.insurer, claim.id, { step: 'settle', note: 'INS-1' });
  const close = (body) => x.post(x.admin, `/v1/admin/fleet/claims/${claim.id}/write-off`, body);
  assert.equal((await close({ reason: 'x' })).code, 'bad_amount', 'nobody guesses the share');
  assert.equal((await close({ driverKobo: 10_000_000 })).code, 'missing_field');
  assert.equal((await close({ driverKobo: 10_000_000, reason: 'Part of what was paid in' })).status, 200);
  assert.deepEqual([v.status, deal.status, x.platform.driver(d.id).hasVehicle], ['WRITTEN_OFF', 'ENDED', false]);
  const shown = x.managed.board().cars.find((y) => y.id === v.id);
  assert.deepEqual([shown.flags, shown.insured], [['Written off'], false]);
  x.platform.driver(d.id).onboarding = { kind: 'find_car' };
  assert.equal(signUpSteps(x.platform.driver(d.id), x.fleet, null, false), null, 'they signed up long ago');
  const asked = (await x.post(d.token, `/v1/drivers/me/contracts/${deal.id}/disagree`, { kind: 'loss', note: 'I paid in more' })).data;
  assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${asked.id}`, { uphold: true, amountKobo: 48_000_000, reason: 'The whole deposit counts' })).status, 200);
  x.pass(1);
  assert.ok(v.managed, 'the share is still to be sent');
  assert.equal((await x.post(x.admin, `/v1/admin/fleet/contracts/${deal.id}/loss/paid`, { ref: 'BACK-1' })).data.loss.ref, 'BACK-1');
  x.pass(1);
  assert.equal(v.managed, undefined);
});

// ---- maintenance ----
test('a service is booked when it is nearly due, priced line by line, and only what was done starts again', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours();
  const d = await x.driver();
  const deal = x.hire(c, d, v);
  x.managed.setCarePlan(v.id, { item: 'brakes', everyKm: 6000, everyDays: 365 });
  assert.equal(code(() => x.managed.setCarePlan(v.id, { item: 'oil', everyKm: 1, everyDays: 90 })), 'bad_interval');
  x.managed.report(d.id, { type: 'odometer', odometerKm: 5600 });
  x.managed.tick();
  const job = x.managed.openJob(v.id);
  assert.deepEqual([job.auto, job.items], [true, ['oil']]);
  assert.ok((await x.inbox(x.fix)).some((m) => /Price wanted/.test(m)));
  const shop = (body) => x.post(x.fix, `/v1/service/jobs/${job.id}`, body);
  assert.equal((await shop({ step: 'quote', lines: [] })).code, 'bad_lines');
  assert.equal((await shop({ step: 'quote', lines: [{ what: 'Oil', amountKobo: 5 }] })).code, 'bad_lines');
  await shop({ step: 'quote', lines: price(3_000_000), visitOn: onDay(x.clock.t + 3 * DAY) });
  assert.equal(x.managed.jobs.get(job.id).status, 'QUOTED', 'with no limit set, a person looks at every price');
  await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}`, { step: 'approve' });
  assert.ok((await x.inbox(d)).some((m) => /^Take C-\d+ to Fix Co on/.test(m)));

  const due = x.fleet.statement(deal).nextDueAt;
  await shop({ step: 'start' });
  assert.equal(x.fleet.statement(deal).paused.why, 'workshop');
  x.pass(2);
  assert.equal(x.fleet.statement(deal).nextDueAt, due + 2 * DAY, 'the rent clock stands still');
  assert.equal((await shop({ step: 'extra', lines: price(1_000_000) })).code, 'missing_field');
  await shop({ step: 'extra', lines: price(1_000_000), note: 'Worn belt' });
  assert.equal((await shop({ step: 'done', odometerKm: 5700, note: 'ok' })).code, 'extra_waiting');
  await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}`, { step: 'extra_yes' });
  await shop({ step: 'done', odometerKm: 5700, note: 'Changed oil and belt', guaranteeDays: 30 });
  await x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}`, { step: 'confirm' });
  assert.equal(x.managed.jobs.get(job.id).billedKobo, 4_000_000);
  const items = Object.fromEntries(x.managed.serviceDue(v).items.map((i) => [i.key, i.dueKm]));
  assert.deepEqual([items.oil, items.brakes], [10_700, 7000]);
  assert.equal(x.fleet.statement(deal).paused, null);
  assert.equal(x.fleet.statement(deal).chargedKobo, 1_500_000);
  x.pass(7);
  assert.equal(x.fleet.statement(deal).chargedKobo, 2_500_000, 'nine days later, one more week and not two');
});

test('the price limit covers services only; a guarantee brings a repair back free; an electric car has no oil', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours({ extra: { fuel: 'ev', rangeKm: 300 } });
  assert.ok(!x.managed.serviceDue(v).items.some((i) => i.key === 'oil'));
  const finance = x.managed.setLimit({ serviceLimitKobo: 5_000_000 });
  assert.equal(finance.serviceLimitKobo, 5_000_000);
  const run = (kind, kobo, extra = {}) => {
    const job = x.managed.requestJob(v.id, { kind, description: 'Work', ...extra });
    if (!job.guaranteeOf) x.managed.stepJob(x.workshop, job.id, { step: 'quote', lines: price(kobo) });
    return job;
  };
  const finish = (job) => {
    x.managed.stepJob(x.workshop, job.id, { step: 'start' });
    x.managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 1000, note: 'ok', guaranteeDays: 30 });
    x.managed.decideJob(job.id, { step: 'confirm' });
  };
  const service = run('service', 5_000_000);
  assert.equal(service.status, 'APPROVED');
  finish(service);
  const repair = run('repair', 1_000_000);
  assert.equal(repair.status, 'QUOTED');
  x.managed.decideJob(repair.id, { step: 'approve' });
  finish(repair);
  const again = run('repair', 0, { guaranteeOf: repair.id });
  assert.equal(again.status, 'APPROVED');
  const bills = x.managed.bills.size;
  finish(again);
  assert.equal(x.managed.bills.size, bills);
  x.pass(31);
  assert.equal(code(() => x.managed.requestJob(v.id, { kind: 'repair', description: 'x', guaranteeOf: repair.id })), 'no_guarantee');
  assert.ok(c);
});

test('damage a driver caused is charged with a reason, never counts as rent, and can be taken to someone else', async (t) => {
  const x = await world(t);
  const { c, v, a } = await x.ours();
  const d = await x.driver();
  const deal = x.hire(c, d, v, { type: 'drive_to_own', totalKobo: 90_000_000 });
  const job = x.managed.requestJob(v.id, { kind: 'repair', description: 'Broken mirror' });
  x.managed.stepJob(x.workshop, job.id, { step: 'quote', lines: price(2_000_000) });
  x.managed.decideJob(job.id, { step: 'approve' });
  x.managed.stepJob(x.workshop, job.id, { step: 'start' });
  x.managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 1000, note: 'ok' });
  const charge = (body) => x.post(x.admin, `/v1/admin/fleet/jobs/${job.id}/charge`, body);
  assert.equal((await charge({ amountKobo: 1, reason: 'x' })).code, 'bad_state');
  x.managed.decideJob(job.id, { step: 'confirm' });
  assert.equal((await charge({ amountKobo: 3_000_000, reason: 'x' })).code, 'bad_amount');
  const one = (await charge({ amountKobo: 1_500_000, reason: 'Scraped a gate' })).data;
  assert.equal((await charge({ amountKobo: 600_000, reason: 'More' })).code, 'bad_amount', 'never more than the repair cost');
  const two = (await charge({ amountKobo: 500_000, reason: 'More' })).data;
  const s = x.fleet.statement(deal);
  assert.deepEqual([s.paidKobo, s.toOwnKobo, s.charges.length], [500_000, 89_500_000, 2]);
  const asked = (await x.post(d.token, `/v1/drivers/me/contracts/${deal.id}/disagree`, { kind: 'charge', ref: two.id, note: 'Not me' })).data;
  await x.post(x.admin, `/v1/admin/disagreements/${asked.id}`, { uphold: true, reason: 'No proof' });
  assert.ok(deal.charges[1].cancelledAt);
  const before = x.managed.statement(a).costsKobo;
  assert.equal((await x.post(x.admin, `/v1/admin/fleet/contracts/${deal.id}/charges/${one.id}/paid`, { ref: 'C1' })).status, 200);
  assert.equal(before - x.managed.statement(a).costsKobo, 1_500_000, 'the owner is not charged for what the driver paid');
});

test('renewals and odometer reminders happen by themselves, once', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours();
  const d = await x.driver();
  x.hire(c, d, v);
  x.pass(15);
  x.pass(1);
  assert.equal((await x.inbox(d)).filter((m) => /odometer/.test(m)).length, 1);
  x.pass(325);
  assert.equal(x.managed.policyFor(v.id).pending.status, 'REQUESTED');
  const { pending, live } = x.managed.policyFor(v.id);
  x.managed.answerCover(x.insurer, pending.id, { step: 'price', premiumKobo: 9_000_000 });
  x.managed.decideCover(pending.id, { step: 'accept' });
  x.managed.payBill([...x.managed.bills.values()].at(-1).id, { ref: 'NEXT' });
  x.managed.answerCover(x.insurer, pending.id, { step: 'issue', policyNo: 'P-NEXT' });
  assert.equal(pending.startsAt, live.endsAt, 'no day is paid for twice');
  x.pass(1);
  assert.equal([...x.managed.policies.values()].length, 2);
});

test('the driver hears about the car in the app and on the phone: the day before, when it is missed, and when cover ends', async (t) => {
  const x = await world(t);
  const { c, v } = await x.ours();
  const d = await x.driver();
  x.hire(c, d, v);
  const key = (n) => Buffer.alloc(n, 4).toString('base64url');
  assert.equal((await x.post(d.token, '/v1/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: key(65), auth: key(16) } })).status, 200);
  const job = x.managed.requestJob(v.id, { kind: 'service', visitOn: onDay(x.clock.t + 4 * DAY) });
  x.managed.stepJob(x.workshop, job.id, { step: 'quote', lines: price(1_000_000) });
  x.managed.decideJob(job.id, { step: 'approve' });
  const said = async (re) => (await x.inbox(d)).filter((m) => re.test(m)).length;
  x.pass(2);
  assert.equal(await said(/^Reminder/), 0);
  x.pass(1);
  x.pass(0.1);
  assert.equal(await said(/^Reminder. Take C-/), 1, 'once, the day before');
  const last = x.pushed.at(-1);
  assert.deepEqual([last[0], last[1].url], [d.id, '/driver#car']);
  x.pass(2);
  assert.equal(await said(/did not reach Fix Co/), 1);
  assert.equal(x.managed.waiting()[0].title, 'Car did not reach the workshop');
  x.managed.stepJob(x.workshop, job.id, { step: 'start' });
  assert.equal(await said(/has started the work/), 1);
  x.managed.stepJob(x.workshop, job.id, { step: 'done', odometerKm: 1000, note: 'ok' });
  x.managed.decideJob(job.id, { step: 'confirm' });
  x.pass(365);
  // The sign-in has run out by now, but the phone is still told.
  assert.equal(x.pushed.filter(([to, m]) => to === d.id && /no insurance in force/.test(m.body)).length, 1);
});

test('only people with the right to do it change prices, limits and claims, and the settings are kept', async (t) => {
  const x = await world(t);
  const { v } = await x.ours();
  const role = async (memberRole) => {
    const made = (await x.post(x.admin, '/v1/admin/staff', { name: memberRole, role: memberRole })).data;
    return (await x.post(null, '/v1/admin/session', { key: made.key })).data.token;
  };
  const [fleetManager, finance] = [await role('fleet'), await role('finance')];
  assert.equal((await x.post(fleetManager, '/v1/admin/fleet/settings', { serviceLimitKobo: 100 })).status, 403);
  assert.equal((await x.post(finance, '/v1/admin/fleet/settings', { serviceLimitKobo: 700 })).status, 200);
  assert.equal((await x.post(finance, `/v1/admin/fleet/cars/${v.id}/road`, { safe: false, reason: 'x' })).status, 403);
  assert.equal((await x.post(fleetManager, `/v1/admin/fleet/cars/${v.id}/road`, { safe: false, reason: 'x' })).status, 200);
  const file = join(mkdtempSync(join(tmpdir(), 'junction-')), 'data.db');
  const save = createStore(file, { platform: x.platform, fleet: x.fleet, managed: x.managed });
  save.save();
  save.close();
  const platform = new Platform();
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const load = createStore(file, { platform, fleet, managed });
  load.load();
  load.close();
  assert.equal(managed.settings.serviceLimitKobo, 700);
});
