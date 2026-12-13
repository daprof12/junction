import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Campaigns } from '../src/campaigns.js';
import { Accounts, normalisePhone } from '../src/accounts.js';
import { Trips } from '../src/trips.js';
import { createStore } from '../src/store.js';
import { Pool } from '../src/pool.js';
import { PartnerHub } from '../src/partners.js';
import { Documents } from '../src/documents.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE, CBD] = PLACES;
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);

function world(clock = { t: Date.parse('2026-12-16T09:00:00+01:00') }) {
  const platform = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const fleet = new Fleet(platform);
  const campaigns = new Campaigns(fleet);
  const accounts = new Accounts(() => clock.t);
  const trips = new Trips(platform, fleet, campaigns);
  return { clock, platform, fleet, campaigns, accounts, trips };
}

function ride(p, riderId = 'r1') {
  const d = p.addDriver({ name: 'D', plate: 'AA-1', verified: true });
  p.setPresence(d.id, { online: true, location: WUSE });
  const q = p.quote(riderId, { pickup: WUSE, dropoff: CBD });
  const o = p.createOrder(riderId, { quoteId: q.id, optionId: 'economy:any' }, 'k');
  p.respond(d.id, o.id, true);
  p.arrived(d.id, o.id);
  p.start(d.id, o.id, o.pin);
  p.complete(d.id, o.id);
  return { d, o };
}

test('phone codes: local format, single use, limited tries and sends', () => {
  const { accounts, clock } = world();
  assert.equal(normalisePhone('0803 000 0000'), '+2348030000000');
  refused(() => normalisePhone('12345'), 'bad_phone');
  const code = accounts.start('rider', '08030000000');
  refused(() => accounts.verify('rider', '08030000000', code === '000000' ? '111111' : '000000'), 'wrong_code');
  const first = accounts.verify('rider', '08030000000', code, 'Ada');
  refused(() => accounts.verify('rider', '08030000000', code), 'code_expired');
  const again = accounts.verify('rider', '+2348030000000', accounts.start('rider', '+2348030000000'));
  assert.equal(again.id, first.id);
  accounts.start('rider', '08030000000');
  refused(() => accounts.start('rider', '08030000000'), 'too_many');
  clock.t += 11 * 60_000;
  const late = accounts.start('rider', '08030000000');
  clock.t += 6 * 60_000;
  refused(() => accounts.verify('rider', '08030000000', late), 'code_expired');
});

test('history, one rating per side, dispute and decision, earnings', () => {
  const { platform, trips, clock } = world();
  const { d, o } = ride(platform);
  assert.equal(trips.history('rider', 'r1')[0].id, o.id);
  assert.equal(trips.history('rider', 'other').length, 0);
  refused(() => trips.detail('rider', 'other', o.id), 'not_yours');
  assert.equal(trips.pendingRating(d.id).id, o.id);
  trips.rate('rider', 'r1', o.id, { stars: 1 });
  assert.equal(d.rating, 4.17);
  refused(() => trips.rate('rider', 'r1', o.id, { stars: 5 }), 'cannot_rate');
  trips.rate('driver', d.id, o.id, { stars: 5 });
  assert.equal(trips.pendingRating(d.id), null);
  trips.openDispute('rider', 'r1', o.id, { reason: 'overcharged', details: 'Too high' });
  refused(() => trips.openDispute('rider', 'r1', o.id, { reason: 'other', details: 'x' }), 'cannot_dispute');
  const [open] = trips.disputeQueue();
  refused(() => trips.resolveDispute(open.id, { outcome: 'UPHELD' }), 'missing_field');
  trips.resolveDispute(open.id, { outcome: 'REJECTED', note: 'Fare matched the agreed price' });
  assert.equal(trips.detail('rider', 'r1', o.id).dispute.status, 'REJECTED');
  const e = trips.earnings(d.id);
  assert.equal(e.today.trips, 1);
  assert.equal(e.today.netKobo, o.split.driverNet);
  assert.equal(e.today.faresKobo - e.today.feesKobo, e.today.netKobo);
  clock.t += 86_400_000;
  assert.equal(trips.earnings(d.id).today.trips, 0);
  assert.equal(trips.earnings(d.id).week.trips, 1);
});

test('records survive a restart, without partner secrets; a damaged file is not overwritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'junction-'));
  const file = join(dir, 'data.json');
  try {
    const a = world();
    const company = a.fleet.registerCompany({ name: 'Lot', type: 'dealer', regNo: 'R1', contactName: 'M', phone: '1' });
    a.fleet.review('company', company.id, true);
    const { d, o } = ride(a.platform);
    a.documents = new Documents(a.platform);
    a.pool = new Pool(a.platform, () => null);
    a.hub = new PartnerHub(a.platform);
    const first = createStore(file, a);
    first.save();
    first.close();
    const b = world(a.clock);
    b.documents = new Documents(b.platform);
    b.pool = new Pool(b.platform, () => null);
    b.hub = new PartnerHub(b.platform);
    const second = createStore(file, b);
    assert.equal(second.load(), true);
    second.close();
    assert.equal(b.platform.order(o.id).state, 'COMPLETED');
    assert.ok(b.platform.order(o.id).excluded instanceof Set);
    assert.equal(b.platform.driver(d.id).completed, 1);
    assert.equal(b.platform.partners[company.id].managed, true);
    assert.equal(b.trips.history('rider', 'r1').length, 1);
    const saved = readFileSync(join(dir, 'data.db'));
    for (const partner of Object.values(a.platform.partners)) if (partner.secret) assert.ok(!saved.includes(partner.secret));
    writeFileSync(join(dir, 'data.db'), 'broken'.repeat(100));
    assert.throws(() => createStore(file, b));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP: sign up as a driver, sign in again, and keep roles apart', async () => {
  const w = world({ t: Date.now() });
  const server = createApp(w);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = async (method, path, body, token) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const signIn = async () => {
      const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'driver', phone: '08030000001' })).data;
      return (await call('POST', '/v1/auth/verify', { role: 'driver', phone: '08030000001', code: demoCode })).data;
    };
    const first = await signIn();
    assert.equal(first.registered, false);
    assert.equal((await call('GET', '/v1/drivers/me/state', null, first.token)).status, 403);
    const made = await call('POST', '/v1/auth/register-driver', { name: 'Musa', plate: 'MU-1', licenceNo: 'L1', ninLast4: '1234' }, first.token);
    assert.equal(made.status, 200, JSON.stringify(made.data));
    assert.equal((await call('POST', '/v1/auth/register-driver', { name: 'M2', plate: 'MU-2', licenceNo: 'L2', ninLast4: '1234' }, first.token)).status, 409);
    const second = await signIn();
    assert.equal(second.registered, true);
    assert.equal((await call('GET', '/v1/me', null, second.token)).data.phone, '+2348030000001');
    assert.equal((await call('GET', '/v1/me/trips', null, second.token)).status, 200);
    w.clock.t += 31 * 86_400_000;
    assert.equal((await call('GET', '/v1/me', null, second.token)).status, 401);
  } finally {
    server.close();
  }
});
