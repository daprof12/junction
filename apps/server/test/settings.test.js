import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Wallet } from '../src/wallet.js';
import { Accounts } from '../src/accounts.js';
import { Documents } from '../src/documents.js';
import { Staff } from '../src/staff.js';
import { Settings, SECTIONS } from '../src/settings.js';
import { createBackups } from '../src/backups.js';
import { createStore } from '../src/store.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';

const HOUR = 3_600_000;
const pickup = { lat: 9.079, lng: 7.47, label: 'Wuse 2' };
const dropoff = { lat: 9.0, lng: 7.27, label: 'Airport' };

function parts(clock) {
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  const wallet = new Wallet(platform, fleet);
  const accounts = new Accounts(() => clock.t);
  const documents = new Documents(platform);
  const staff = new Staff(platform);
  return { platform, fleet, wallet, accounts, documents, staff, settings: new Settings(platform, { wallet, documents, accounts, staff }) };
}

async function start(t) {
  const clock = { t: Date.UTC(2026, 0, 5, 9) };
  const all = parts(clock);
  const server = createApp({ ...all, adminKey: 'k', requireDocuments: false, about: { demo: true } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const call = async (token, method, path, body, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, body: body && JSON.stringify(body), headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) } });
    const data = await res.json();
    return { status: res.status, data, code: data.error?.code ?? null, message: data.error?.message ?? '' };
  };
  const post = (token, path, body = {}, headers) => call(token, 'POST', path, body, headers);
  const get = (token, path) => call(token, 'GET', path);
  const signIn = async (key) => (await post(null, '/v1/admin/session', { key })).data.token;
  const owner = await signIn('k');
  const member = async (name, role) => {
    const { key, member: m } = (await post(owner, '/v1/admin/staff', { name, role })).data;
    return { key, id: m.id, token: await signIn(key) };
  };
  const set = (section, values, token = owner) => post(token, `/v1/admin/settings/${section}`, { values, reason: 'Test' });
  const join = async (role, phone) => {
    const { demoCode: code } = (await post(null, '/v1/auth/start', { role, phone })).data;
    return post(null, '/v1/auth/verify', { role, phone, code, name: 'Ada' });
  };
  const rider = async () => {
    const { token } = (await join('rider', '08031110001')).data;
    await post(token, '/v1/me/profile', { name: 'Ada Obi', emergencyName: 'Bola', emergencyPhone: '08030001111' });
    return token;
  };
  const driver = (extra) => {
    const d = all.platform.addDriver({ name: 'Musa', plate: 'A-1', verified: true, ...extra });
    all.platform.setPresence(d.id, { online: true, location: { lat: 9.079, lng: 7.471 } });
    return d;
  };
  return { ...all, clock, call, post, get, owner, member, signIn, set, join, rider, driver };
}

test('each role changes only its own settings, and every change is logged as old and new', async (t) => {
  const { post, get, owner, member, set, fleet } = await start(t);
  const femi = await member('Femi', 'finance');
  const vera = await member('Vera', 'verifier');
  const sam = await member('Sam', 'safety');
  assert.deepEqual((await get(femi.token, '/v1/admin/settings')).data.sections.map((s) => s.id), ['payments']);
  assert.deepEqual((await get(sam.token, '/v1/admin/settings')).data.sections.map((s) => s.id), ['notice']);
  assert.equal((await get(vera.token, '/v1/admin/settings')).status, 403);
  assert.equal((await get(owner, '/v1/admin/settings')).data.sections.length, Object.keys(SECTIONS).length);
  assert.equal((await get(null, '/v1/admin/settings')).status, 401);
  assert.equal((await set('trips', { offerSec: 20 }, femi.token)).code, 'forbidden');
  assert.equal((await set('security', { deskHours: 700 }, sam.token)).code, 'forbidden');
  assert.equal((await post(femi.token, '/v1/admin/settings/backup')).code, 'forbidden');
  assert.equal((await post(sam.token, '/v1/admin/settings/paystack/test')).code, 'forbidden');

  assert.equal((await set('payments', { companyFeeBps: 700 }, femi.token)).status, 200);
  const entry = fleet.audit.at(-1);
  assert.equal(entry.by, 'Femi');
  assert.match(entry.detail, /Commission from companies and car owners: 5% → 7%/);
  const [section] = (await get(femi.token, '/v1/admin/settings')).data.sections;
  assert.deepEqual([section.fields.companyFeeBps.value, section.fields.companyFeeBps.standard, section.changed.by], [700, 500, 'Femi']);
});

test('a setting outside its limits changes nothing, not even the good ones beside it', async (t) => {
  const { owner, post, set, settings } = await start(t);
  assert.equal((await set('trips', { searchMin: 5, offerSec: 1 })).code, 'out_of_range');
  assert.equal(settings.get('searchMin'), 2);
  for (const [section, values, code] of [
    ['trips', { offerSec: '20' }, 'out_of_range'], ['trips', { bookingsOn: 'no' }, 'out_of_range'], ['trips', { classes: [] }, 'out_of_range'],
    ['trips', { rideOn: false, sharedOn: false, deliveryOn: false }, 'bad_setting'], ['trips', { deskHours: 5 }, 'bad_setting'], ['trips', { offerSec: 15 }, 'no_change'],
    ['payments', { cashOn: false, transferOn: false, walletOn: false }, 'bad_setting'], ['payments', { bankNumber: '123' }, 'out_of_range'],
    ['payments', { bankName: 'GTB' }, 'bad_setting'], ['payments', { withdrawMinKobo: 500_000, withdrawMaxKobo: 100_000 }, 'bad_setting'], ['payments', { limitKobo: -1 }, 'out_of_range'],
    ['safety', { emergency: '' }, 'out_of_range'], ['general', { supportEmail: 'nobody' }, 'out_of_range'], ['notice', { noticeOn: true }, 'bad_setting'],
    ['constructor', {}, 'not_found'], ['__proto__', {}, 'not_found'],
  ]) assert.equal((await set(section, values)).code, code, `${section} ${JSON.stringify(values)}`);
  assert.equal((await post(owner, '/v1/admin/settings/trips', { values: { offerSec: 20 } })).code, 'missing_field');
});

test('bookings, services, vehicle types and ways to pay can be switched off for new trips only', async (t) => {
  const { get, post, set, rider, driver, platform } = await start(t);
  const ada = await rider();
  driver();
  const quote = (mode = 'ride') => post(ada, '/v1/quotes', { pickup, dropoff, mode });
  const book = (q, payment) => post(ada, '/v1/orders', { quoteId: q.id, optionId: 'economy:any', payment }, { 'idempotency-key': `k${Math.random()}` });
  const early = (await quote()).data;

  await set('payments', { cashOn: false });
  assert.deepEqual((await get(null, '/v1/config')).data.pay, ['transfer', 'wallet']);
  assert.equal((await book(early, 'cash')).code, 'pay_off');
  const made = await book(early, 'transfer');
  assert.equal(made.status, 200);

  await set('trips', { classes: ['keke'], deliveryOn: false });
  assert.equal((await book(early, 'transfer')).code, 'not_available');
  assert.deepEqual([...new Set((await quote()).data.options.map((o) => o.vehicleClass))].filter((c) => c !== 'keke'), []);
  assert.equal((await quote('delivery')).code, 'not_available');
  await set('trips', { bookingsOn: false, pausedText: 'Back at noon.' });
  assert.equal((await quote()).message, 'Back at noon.');
  assert.equal((await post(ada, '/v1/shared/quote', { pickup, dropoff, seats: 1 })).message, 'Back at noon.');
  assert.equal((await get(null, '/v1/config')).data.paused, 'Back at noon.');
  assert.equal(platform.orders.get(made.data.id).state, 'SEARCHING', 'a trip already booked carries on');
});

test('matching follows the settings, and a trip keeps the free time it was booked with', async (t) => {
  const { clock, set, rider, driver, post, platform } = await start(t);
  await set('trips', { offerSec: 30, cancelFreeMin: 5, radiusKm: 12, offerMinPct: 60 });
  assert.deepEqual(platform.rules.radiiKm, [3, 6, 12]);
  const ada = await rider();
  const d = driver();
  const q = (await post(ada, '/v1/quotes', { pickup, dropoff })).data;
  const fare = q.options.find((o) => o.optionId === 'economy:any').fareKobo;
  const { id } = (await post(ada, '/v1/orders', { quoteId: q.id, optionId: 'economy:any', offerKobo: Math.ceil(fare * 0.7) }, { 'idempotency-key': 'a' })).data;
  const order = platform.order(id);
  assert.equal(order.offer.expiresAt, clock.t + 30_000);
  platform.respond(d.id, id, true);
  await set('trips', { cancelFreeMin: 0 });
  clock.t += 4 * 60_000;
  assert.equal(platform.cancelCost(order), 0, 'five minutes were promised');
  clock.t += 2 * 60_000;
  assert.ok(platform.cancelCost(order) > 0);
});

test('closed sign-ups stop new people, not those who already have an account', async (t) => {
  const { set, join } = await start(t);
  assert.equal((await join('rider', '08031110001')).status, 200);
  await set('signups', { riderOn: false });
  assert.equal((await join('rider', '08031110001')).status, 200);
  assert.equal((await join('rider', '08031110002')).code, 'closed');
  assert.equal((await join('driver', '08031110003')).status, 200);
});

test('an extra document can be made compulsory for drivers with their own car', async (t) => {
  const { set, documents, driver, platform } = await start(t);
  const own = driver({ hasVehicle: true });
  const before = documents.missing('driver', own.id).length;
  await set('signups', { roadworthiness: true });
  assert.equal(documents.missing('driver', own.id).length, before + 1);
  assert.ok(documents.status('driver', own.id).find((x) => x.type === 'roadworthiness').required);
  const carless = platform.addDriver({ name: 'Efe', hasVehicle: false });
  assert.ok(!documents.missing('driver', carless.id).some((x) => /road/i.test(x)));
});

test('withdrawals and top-ups keep to their limits, and can be paused', async (t) => {
  const { set, wallet } = await start(t);
  const who = { id: 'x', name: 'Femi' };
  wallet.payment('rider', 'r1', { amountKobo: 10_000_000, ref: 'IN-1' }, who);
  wallet.submitIdentity('rider', 'r1', { name: 'Ada Obi', nin: '12345678901' });
  wallet.decideIdentity('rider:r1', { approve: true }, 'Vera');
  wallet.createPin('rider', 'r1', '4826');
  wallet.saveBank('rider', 'r1', { accountName: 'Ada Obi', bankName: 'GTB', last4: '0001', payTo: 'Ada Obi · GTB 0000000001' });
  const out = (amountKobo) => () => wallet.withdraw('rider', 'r1', { amountKobo, pin: '4826' });
  await set('payments', { withdrawMinKobo: 100_000, withdrawMaxKobo: 2_000_000, withdrawDayKobo: 3_000_000, topUpMinKobo: 50_000 });
  assert.throws(out(50_000), /least you can withdraw is ₦1,000/);
  assert.throws(out(2_500_000), /most you can withdraw at a time is ₦20,000/);
  out(2_000_000)();
  assert.throws(out(1_500_000), /You have ₦10,000 left/);
  assert.throws(() => wallet.topUp('rider', 'r1', { amountKobo: 10_000, ref: 'T1' }), /least you can add is ₦500/);
  await set('payments', { withdrawOn: false, topUpOn: false });
  assert.throws(out(500_000), { code: 'not_available' });
  assert.throws(() => wallet.topUp('rider', 'r1', { amountKobo: 100_000, ref: 'T1' }), { code: 'not_available' });
  assert.throws(() => wallet.startCheckout('rider', 'r1', { amountKobo: 100_000, reference: 'c1' }), { code: 'not_available' });
});

test('a large amount needs two different people, and nothing moves on the first approval', async (t) => {
  const { set, wallet, member, post, get, owner } = await start(t);
  const femi = await member('Femi', 'finance');
  const tara = await member('Tara', 'finance');
  const balance = () => wallet.balance('rider', 'r1');
  await set('payments', { secondPersonKobo: 1_000_000 });

  assert.equal((await post(femi.token, '/v1/admin/wallets/rider/r1/payment', { amountKobo: 900_000, ref: 'A' })).data.waiting, false);
  assert.equal(balance(), 900_000);
  assert.equal((await post(femi.token, '/v1/admin/wallets/rider/r1/adjust', { amountKobo: 5_000_000, direction: 'add', note: 'Gift' })).data.waiting, true);
  assert.equal(balance(), 900_000);
  assert.ok(!wallet.statement('rider', 'r1').lines.some((l) => l.note === 'Gift'), 'the person sees it only once it counts');
  const gift = (await get(femi.token, '/v1/admin/wallets')).data.waiting[0];
  assert.equal((await post(femi.token, `/v1/admin/wallets/entries/${gift.id}`, { approve: true })).code, 'second_person');
  assert.equal(balance(), 900_000);
  assert.equal((await post(tara.token, `/v1/admin/wallets/entries/${gift.id}`, { approve: true })).status, 200);
  assert.equal(balance(), 5_900_000);

  wallet.topUp('rider', 'r1', { amountKobo: 3_000_000, ref: 'BIG' });
  const top = (await get(owner, '/v1/admin/wallets')).data.waiting[0];
  assert.equal((await post(femi.token, `/v1/admin/wallets/entries/${top.id}`, { approve: true })).data.waiting, true);
  assert.equal((await post(femi.token, `/v1/admin/wallets/entries/${top.id}`, { approve: true })).code, 'second_person');
  // Raising the limit afterwards does not let the first person finish alone.
  await set('payments', { secondPersonKobo: 0 }, femi.token);
  assert.equal((await post(femi.token, `/v1/admin/wallets/entries/${top.id}`, { approve: true })).code, 'second_person');
  assert.equal((await post(tara.token, `/v1/admin/wallets/entries/${top.id}`, { approve: true })).status, 200);
  assert.equal(balance(), 8_900_000);
  const { history } = (await get(owner, '/v1/admin/wallets')).data;
  assert.deepEqual(history.find((x) => x.ref === 'BIG').by, 'Tara');
  assert.deepEqual(history.find((x) => x.ref === 'BIG').first, 'Femi');
});

test('desk sign-ins and access keys run out when the settings say so', async (t) => {
  const { clock, get, member, set, signIn, post } = await start(t);
  const femi = await member('Femi', 'finance');
  clock.t += 25 * HOUR;
  assert.equal((await get(femi.token, '/v1/admin/me')).status, 401);
  const owner = await signIn('k');
  await set('security', { keyDays: 30, idleMin: 15 }, owner);
  const again = await signIn(femi.key);
  assert.equal((await get(again, '/v1/admin/me')).data.idleMin, 15);
  clock.t += 30 * 24 * HOUR;
  assert.equal((await post(null, '/v1/admin/session', { key: femi.key })).code, 'key_expired');
  const late = await signIn('k');
  const fresh = (await post(late, `/v1/admin/staff/${femi.id}`, { newKey: true })).data.key;
  assert.ok(await signIn(fresh));
});

test('what everyone may know holds no secrets, and a notice ends on its last day', async (t) => {
  const { clock, get, set } = await start(t);
  await set('notice', { noticeOn: true, noticeText: 'Closed on Friday', noticeFor: ['driver'], noticeUntil: '2026-01-06' });
  const seen = (await get(null, '/v1/config')).data;
  assert.deepEqual(seen.notice, { text: 'Closed on Friday', for: ['driver'] });
  assert.deepEqual(Object.keys(seen).sort(), ['cancelFreeMin', 'emergency', 'notice', 'offer', 'paused', 'pay', 'safetyPhone', 'services', 'support']);
  clock.t = Date.UTC(2026, 0, 6, 23, 30); // already the 7th in Nigeria
  assert.equal((await get(null, '/v1/config')).data.notice, null);
});

test('search and the setup list show only what a role may open', async (t) => {
  const { owner, get, member, rider, driver } = await start(t);
  await rider();
  driver();
  const find = async (token, q) => (await get(token, `/v1/admin/search?q=${encodeURIComponent(q)}`)).data;
  assert.equal((await find(owner, 'ada'))[0].page, 'Users');
  assert.equal((await find(owner, '08031110001'))[0].title, 'Ada Obi');
  assert.equal((await find(owner, 'A-1'))[0].title, 'Musa');
  assert.deepEqual(await find(owner, 'a'), []);
  const femi = await member('Femi', 'finance');
  assert.deepEqual(await find(femi.token, 'ada'), []);
  assert.equal((await find(femi.token, 'withdraw'))[0].page, 'Settings');
  assert.equal((await get(femi.token, '/v1/admin/settings')).data.setup, undefined);
  assert.ok((await get(owner, '/v1/admin/settings')).data.setup.some((x) => x.label === 'Sign-in codes by SMS' && !x.ok));
});

test('reports compare a period with the one before it', async (t) => {
  const { clock, get, member, rider, driver, post, platform } = await start(t);
  const ada = await rider();
  const d = driver();
  const ride = async (key) => {
    platform.setPresence(d.id, { online: true, location: pickup });
    const q = (await post(ada, '/v1/quotes', { pickup, dropoff })).data;
    const { id } = (await post(ada, '/v1/orders', { quoteId: q.id, optionId: 'economy:any' }, { 'idempotency-key': key })).data;
    const o = platform.order(id);
    platform.respond(d.id, id, true);
    platform.arrived(d.id, id);
    platform.start(d.id, id, o.pin);
    platform.complete(d.id, id);
    return o;
  };
  await ride('a');
  clock.t += 8 * 24 * HOUR;
  const b = await ride('b');
  const c = await ride('c');
  const kay = await member('Kay', 'finance').catch(() => null);
  const token = kay?.token ?? (await post(null, '/v1/admin/session', { key: 'k' })).data.token;
  const r = (await get(token, '/v1/admin/reports?days=7')).data;
  assert.equal(r.now.completed, 2);
  assert.equal(r.before.completed, 1);
  assert.equal(r.now.faresKobo, b.fareKobo + c.fareKobo);
  assert.equal(r.byDay.length, 7);
  assert.equal(r.byDay.at(-1).trips, 2);
  const owner = (await post(null, '/v1/admin/session', { key: 'k' })).data.token;
  const { key } = (await post(owner, '/v1/admin/staff', { name: 'Vic', role: 'verifier' })).data;
  const vic = (await post(null, '/v1/admin/session', { key })).data.token;
  assert.equal((await get(vic, '/v1/admin/reports')).status, 403);
});

test('settings survive a restart, and the daily copy opens as a database of its own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'junction-settings-'));
  const clock = { t: Date.UTC(2026, 0, 5, 9) };
  try {
    const first = parts(clock);
    const store = createStore(join(dir, 'a.db'), first);
    first.settings.save('trips', { values: { offerSec: 40 }, reason: 'Test' }, { name: 'Ada', areas: ['settings'] });
    const backups = createBackups(join(dir, 'copies'), store, () => clock.t);
    writeFileSync(join(dir, 'a-note.txt'), 'keep');
    backups.daily();
    backups.daily();
    assert.equal(backups.list().length, 1, 'one copy a day');
    for (let i = 0; i < 16; i++) { clock.t += 24 * HOUR; backups.daily(); }
    assert.equal(backups.list().length, 14);
    store.close();
    for (const file of [join(dir, 'a.db'), join(dir, 'copies', backups.list()[0].name)]) {
      const again = parts(clock);
      const other = createStore(file, again);
      other.load();
      assert.equal(again.settings.get('offerSec'), 40);
      assert.equal(again.platform.rules.offerMs, 40_000);
      other.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
