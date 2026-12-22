// How long an owner has to answer, how the car was when it changed hands, deposits, and payments
// the two sides see differently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Wallet } from '../src/wallet.js';
import { Managed } from '../src/managed.js';
import { Integrations } from '../src/integrations.js';
import { createStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);

async function world(t) {
  const clock = { t: START };
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  const managed = new Managed(platform, fleet);
  const wallet = new Wallet(platform, fleet, managed);
  const integrations = new Integrations(platform, fleet);
  const server = createApp({ platform, fleet, managed, wallet, integrations, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = (path) => `http://127.0.0.1:${server.address().port}${path}`;
  const call = async (who, method, path, body) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(url(path), { method, body: raw ? body : body && JSON.stringify(body), headers: who ? { authorization: `Bearer ${who.token ?? who}` } : {} });
    const data = res.headers.get('content-type')?.startsWith('application/json') ? await res.json() : null;
    return { status: res.status, data, code: data?.error?.code ?? null, type: res.headers.get('content-type') };
  };
  const post = (who, path, body = {}) => call(who, 'POST', path, body);
  let n = 0;
  const company = async () => {
    const made = (await post(null, '/v1/companies', { name: `Lot ${++n}`, type: 'dealer', regNo: `R${n}`, contactName: 'M', phone: `080${n}` })).data;
    fleet.review('company', made.company.id, true);
    return { id: made.company.id, token: made.token };
  };
  const driver = async (name, checked = true) => {
    const made = (await post(null, '/v1/sessions', { role: 'driver', name, plate: `N-${++n}`, licenceNo: `L${n}`, ninLast4: '1234', needsVehicle: true })).data;
    if (checked) fleet.review('driver', made.driverId, true);
    return { id: made.driverId, token: made.token };
  };
  const plan = (c, extra) => fleet.addPlan(c.id, { type: 'rent_to_drive', title: 'Rent', description: 'd', periodKobo: 1_000_000, period: 'week', depositKobo: 500_000, ...extra });
  const car = (c) => fleet.addVehicle(c.id, { plate: `C-${++n}`, model: 'Corolla', vehicleClass: 'economy' });
  const hire = (c, d, extra = {}, handover) => fleet.decide(c.id, fleet.apply(d.id, plan(c, extra).id, true).id, { approve: true, vehicleId: car(c).id, handover });
  const inbox = async (who) => (await call(who, 'GET', '/v1/inbox')).data.messages.map((m) => m.text);
  const admin = (await post(null, '/v1/admin/session', { key: 'k' })).data.token;
  // These tests move the clock by days, so the desk chooses to stay signed in for longer.
  await post(admin, '/v1/admin/settings/security', { values: { deskHours: 720 }, reason: 'Long test' });
  return { clock, platform, fleet, managed, wallet, integrations, call, post, company, driver, plan, car, hire, inbox, admin };
}

test('an application nobody answers is chased, then closed, and the driver is free to ask again', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('Ben Obi');
  const offer = x.plan(c);
  const sent = [];
  x.integrations.emit = (id, type) => sent.push(type);
  const a = x.fleet.apply(d.id, offer.id, true);
  assert.equal(a.answerBy, START + 3 * DAY);
  x.clock.t += 2 * DAY + 1;
  x.fleet.tick();
  x.fleet.tick();
  assert.equal((await x.inbox(c)).filter((m) => /still waiting for your answer/.test(m)).length, 1);
  x.clock.t += DAY;
  x.fleet.tick();
  assert.equal(a.status, 'EXPIRED');
  assert.ok((await x.inbox(d)).some((m) => /did not answer .* in time/.test(m)));
  assert.equal((await x.post(c, `/v1/company/applications/${a.id}`, { approve: true })).code, 'bad_state');
  assert.deepEqual(sent, ['application.received', 'application.expired']);
  const signups = (await x.call(x.admin, 'GET', '/v1/admin/signups')).data.drivers.find((y) => y.id === d.id);
  assert.match(signups.note, /did not answer in time/);
  assert.notEqual(x.fleet.apply(d.id, offer.id, true).id, a.id);
});

test('the company’s time starts only when our team has checked the driver', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('New Driver', false);
  const a = x.fleet.apply(d.id, x.plan(c).id, true);
  x.clock.t += 10 * DAY;
  x.fleet.tick();
  assert.equal(a.status, 'APPLIED');
  x.fleet.review('driver', d.id, true);
  x.fleet.tick();
  assert.equal(a.answerBy, x.clock.t + 3 * DAY);
});

test('handover: photos from both sides, a signature on exactly what was shown, and nobody else looks', async (t) => {
  const x = await world(t);
  const [c, other] = [await x.company(), await x.company()];
  const [d, stranger] = [await x.driver('Ben Obi'), await x.driver('Someone Else')];
  const k = x.hire(c, d, {}, { odometerKm: 40_000, condition: 'Good' });
  const mine = `/v1/drivers/me/contracts/${k.id}`;
  const theirs = `/v1/company/contracts/${k.id}`;
  const photo = await x.post(c, `${theirs}/photos?for=given`, JPEG);
  assert.equal(photo.status, 200);
  assert.equal((await x.post(c, `${theirs}/photos?for=given`, MP4)).code, 'bad_file');
  assert.equal((await x.post(c, `${theirs}/photos?for=returned`, JPEG)).code, 'no_record');

  const see = (who) => x.call(who, 'GET', `/v1/contracts/${k.id}/photos/${photo.data.id}`);
  for (const who of [c, d, x.admin]) assert.equal((await see(who)).type, 'image/jpeg');
  for (const who of [other, stranger]) assert.equal((await see(who)).status, 404);
  assert.equal((await x.call(null, 'GET', `/v1/contracts/${k.id}/photos/${photo.data.id}`)).status, 401);
  assert.equal((await x.post(other, `${theirs}/photos?for=given`, JPEG)).status, 404);
  assert.equal((await x.post(stranger, `${mine}/handover`, { when: 'given', agree: true, name: 'Someone Else', version: 2 })).status, 404);

  // The driver disagrees, the company corrects it, and the driver is asked again.
  assert.equal((await x.post(d, `${mine}/handover`, { when: 'given', agree: false })).code, 'missing_field');
  assert.equal((await x.post(d, `${mine}/handover`, { when: 'given', agree: false, note: 'The left door is dented' })).data.given.answer.agreed, false);
  assert.ok((await x.inbox(c)).some((m) => /left door is dented/.test(m)));
  const fixed = (await x.post(c, `${theirs}/handover`, { when: 'given', odometerKm: 40_000, condition: 'Left door dented' })).data.given;
  assert.equal(fixed.answer ?? null, null);
  assert.equal(fixed.photos.length, 1);

  const sign = (extra) => x.post(d, `${mine}/handover`, { when: 'given', agree: true, name: 'ben  OBI', version: fixed.version, ...extra });
  assert.equal((await sign({ name: 'B' })).code, 'bad_name');
  await x.post(c, `${theirs}/photos?for=given`, JPEG); // added after the driver opened the page
  assert.equal((await sign()).code, 'changed');
  assert.equal((await sign({ version: fixed.version + 1 })).data.given.answer.agreed, true);
  assert.equal((await x.post(c, `${theirs}/handover`, { when: 'given', odometerKm: 1, condition: 'x' })).code, 'agreed');
  assert.equal((await x.post(c, `${theirs}/photos?for=given`, JPEG)).code, 'agreed');

  assert.equal((await x.post(c, `${theirs}/end`, { returned: { odometerKm: 39_000, condition: 'Fine' } })).code, 'bad_odometer');
  await x.post(c, `${theirs}/end`, {});
  assert.equal((await x.post(c, `${theirs}/handover`, { when: 'returned', odometerKm: 41_000, condition: 'Fine' })).data.returned.odometerKm, 41_000);
});

test('a deposit is settled once: sent back, used for rent, or kept with a reason', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('Ben Obi');
  const k = x.hire(c, d);
  const path = `/v1/company/contracts/${k.id}/deposit`;
  assert.equal(x.fleet.statement(k).deposit.state, 'held');
  assert.equal((await x.post(c, path, { ref: 'D1' })).code, 'bad_state');
  x.fleet.recordPayment(c.id, k.id, { amountKobo: 800_000, ref: 'P1' }); // 200,000 short
  x.fleet.endContract(c.id, k.id);
  assert.equal(x.fleet.statement(k).deposit.state, 'due');
  assert.equal((await x.post(c, path, { rentKobo: 300_000, ref: 'D1' })).code, 'bad_amount');
  assert.equal((await x.post(c, path, { rentKobo: 200_000, otherKobo: 400_000, reason: 'r', ref: 'D1' })).code, 'bad_amount');
  assert.equal((await x.post(c, path, { otherKobo: 100_000, ref: 'D1' })).code, 'missing_field');
  assert.equal((await x.post(c, path, { otherKobo: 100_000, reason: 'Broken lamp' })).code, 'missing_field');
  x.clock.t += DAY;
  const s = (await x.post(c, path, { rentKobo: 200_000, otherKobo: 100_000, reason: 'Broken lamp', ref: 'D1' })).data;
  assert.equal(s.arrearsKobo, 0);
  assert.deepEqual([s.deposit.state, s.deposit.returnedKobo, s.deposit.keptKobo, s.deposit.rentKobo], ['settled', 200_000, 100_000, 200_000]);
  assert.equal((await x.post(c, path, { ref: 'D2' })).code, 'settled');
  const news = (await x.inbox(d)).filter((m) => /deposit/.test(m) && /D1/.test(m));
  assert.equal(news.length, 1);
  assert.match(news[0], /Broken lamp/);
  // What stays with the owner: 800,000 rent + 200,000 rent from the deposit + 100,000 for the lamp.
  const { total } = (await x.call(c, 'GET', '/v1/company/report?range=month')).data;
  assert.equal(total.receivedKobo - total.depositsKobo, 1_100_000);
  assert.equal(total.leftKobo, 1_100_000 - total.feesKobo);
});

test('drive to own has no deposit to return, and a salary is not credited with one', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const own = x.hire(c, await x.driver('Own Er'), { type: 'drive_to_own', totalKobo: 9_000_000 });
  assert.equal(x.fleet.statement(own).deposit, null);
  x.fleet.endContract(c.id, own.id);
  assert.equal((await x.post(c, `/v1/company/contracts/${own.id}/deposit`, { ref: 'D' })).code, 'no_deposit');
  const paid = x.hire(c, await x.driver('Sal Ary'), { type: 'salary' });
  assert.equal(x.fleet.statement(paid).paidKobo, 0);
});

test('a payment the company turned down can come to us, and our decision counts', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('Ben Obi');
  const k = x.hire(c, d);
  const ask = (body) => x.post(d, `/v1/drivers/me/contracts/${k.id}/disagree`, { kind: 'payment', note: 'I sent it on Monday', ...body });
  const pay = `/v1/company/contracts/${k.id}/payments`;
  await x.post(d, `/v1/drivers/me/contracts/${k.id}/paid`, { amountKobo: 1_000_000, ref: 'T1' });
  assert.equal((await ask({ ref: 'T1' })).code, 'too_soon');
  await x.post(c, pay, { refuse: true, ref: 'T1', reason: 'Not in our account' });
  const item = (await ask({ ref: 'T1' })).data;
  assert.equal(item.refused.reason, 'Not in our account');
  assert.equal((await ask({ ref: 'T1' })).code, 'duplicate');
  assert.equal((await x.post(d, `/v1/drivers/me/contracts/${k.id}/paid`, { amountKobo: 1_000_000, ref: 'T1' })).code, 'duplicate');
  assert.equal((await x.post(d, `/v1/drivers/me/contracts/${k.id}/photos?for=${item.id}`, JPEG)).status, 200);
  assert.equal((await x.post(await x.company(), `/v1/company/disagreements/${item.id}`, { note: 'x' })).status, 404);
  await x.post(c, `/v1/company/disagreements/${item.id}`, { note: 'We checked twice' });

  const queue = (await x.call(x.admin, 'GET', '/v1/admin/overview')).data.disagreements;
  assert.deepEqual([queue.length, queue[0].answer.text, queue[0].photos.length], [1, 'We checked twice', 1]);
  assert.ok((await x.call(x.admin, 'GET', '/v1/admin/notifications')).data.items.some((i) => i.title === 'Payment disagreement'));
  assert.equal((await x.post(d, `/v1/admin/disagreements/${item.id}`, { uphold: true, reason: 'x' })).status, 403);
  assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${item.id}`, { uphold: true })).code, 'missing_field');
  assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${item.id}`, { uphold: true, reason: 'The bank confirms it' })).data.status, 'UPHELD');
  assert.equal(x.fleet.statement(k).arrearsKobo, 0);
  assert.equal(k.payments.at(-1).method, 'junction');
  assert.ok((await x.inbox(c)).some((m) => /counted it as paid.*bank confirms/i.test(m)));
  assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${item.id}`, { uphold: false, reason: 'x' })).code, 'bad_state');
  assert.equal(x.fleet.audit.at(-1).action, 'sided with the driver on');
});

test('a company that finds the money closes the question itself', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('Ben Obi');
  const k = x.hire(c, d);
  x.fleet.sayPaid(d.id, k.id, { amountKobo: 1_000_000, ref: 'T1' });
  x.clock.t += 3 * DAY; // no answer at all is also a reason to ask us
  const item = (await x.post(d, `/v1/drivers/me/contracts/${k.id}/disagree`, { kind: 'payment', ref: 'T1', note: 'No answer' })).data;
  x.fleet.recordPayment(c.id, k.id, { amountKobo: 1_000_000, ref: 'T1' });
  assert.equal(x.fleet.disagreements.get(item.id).status, 'SETTLED');
  assert.equal((await x.call(x.admin, 'GET', '/v1/admin/overview')).data.disagreements.length, 0);
});

test('we can decide what goes back from a deposit, and the company records that it did', async (t) => {
  const x = await world(t);
  const c = await x.company();
  const d = await x.driver('Ben Obi');
  const k = x.hire(c, d);
  x.fleet.endContract(c.id, k.id);
  const ask = () => x.post(d, `/v1/drivers/me/contracts/${k.id}/disagree`, { kind: 'deposit', note: 'Nothing came back' });
  assert.equal((await ask()).code, 'too_soon');
  x.clock.t += 3 * DAY;
  const item = (await ask()).data;
  const decide = (body) => x.post(x.admin, `/v1/admin/disagreements/${item.id}`, { uphold: true, reason: 'No damage shown', ...body });
  assert.equal((await decide({ amountKobo: 600_000 })).code, 'bad_amount');
  await decide({ amountKobo: 400_000 });
  assert.deepEqual([x.fleet.statement(k).deposit.state, x.fleet.statement(k).deposit.toReturnKobo, x.fleet.statement(k).deposit.keptKobo], ['owed', 400_000, 100_000]);
  const s = (await x.post(c, `/v1/company/contracts/${k.id}/deposit`, { ref: 'BACK' })).data;
  assert.deepEqual([s.deposit.state, s.deposit.returnedKobo, s.deposit.returns[0].ref], ['settled', 400_000, 'BACK']);
});

test('money already sent back from a deposit is not asked for twice', async (t) => {
  const x = await world(t);
  const settledBy = async (amountKobo) => {
    const c = await x.company();
    const d = await x.driver('Ben Obi');
    const k = x.hire(c, d);
    x.fleet.recordPayment(c.id, k.id, { amountKobo: x.fleet.statement(k).arrearsKobo, ref: 'ALL' });
    x.fleet.endContract(c.id, k.id);
    await x.post(c, `/v1/company/contracts/${k.id}/deposit`, { otherKobo: 300_000, reason: 'Broken lamp', ref: 'FIRST' });
    const item = (await x.post(d, `/v1/drivers/me/contracts/${k.id}/disagree`, { kind: 'deposit', note: 'The lamp was fine' })).data;
    assert.equal((await x.post(x.admin, `/v1/admin/disagreements/${item.id}`, { uphold: true, reason: 'No photo of the lamp', amountKobo })).data.status, 'UPHELD');
    const { returnedKobo, toReturnKobo, keptKobo } = x.fleet.statement(k).deposit;
    return [returnedKobo, toReturnKobo, keptKobo];
  };
  // 200,000 of the 500,000 went back at first. The rest is added to it.
  assert.deepEqual(await settledBy(300_000), [200_000, 300_000, 0]);
  // Asking for all of it means the first transfer never arrived, so its record goes.
  assert.deepEqual(await settledBy(500_000), [0, 500_000, 0]);
});

test('company roles and desk roles reach only their part', async (t) => {
  const { areaFor } = await import('../src/staff.js');
  const { staffMay } = await import('../src/profile-routes.js');
  assert.equal(areaFor('POST', '/v1/admin/disagreements/x'), 'safety');
  assert.equal(areaFor('POST', '/v1/admin/fleet/contracts/x/deposit'), 'money');
  assert.equal(areaFor('POST', '/v1/admin/fleet/contracts/x/handover'), 'fleet');
  assert.equal(staffMay('manager', '/v1/company/contracts/x/deposit'), false);
  assert.equal(staffMay('finance', '/v1/company/contracts/x/deposit'), true);
  assert.equal(staffMay('finance', '/v1/company/contracts/x/handover'), false);
  assert.equal(staffMay('support', '/v1/company/contracts/x/photos'), false);
});

test('disagreements, photos and deposits survive a restart', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'settling-')), 'data.db');
  const build = () => {
    const platform = new Platform({ now: () => START, partners: {} });
    const fleet = new Fleet(platform);
    return { fleet, store: createStore(path, { platform, fleet }) };
  };
  const one = build();
  one.store.load();
  one.fleet.disagreements.set('d1', { id: 'd1', status: 'OPEN', photos: [{ id: 'p' }] });
  one.store.save();
  one.store.close();
  const two = build();
  two.store.load();
  assert.equal(two.fleet.disagreements.get('d1').photos[0].id, 'p');
  two.store.close();
});
