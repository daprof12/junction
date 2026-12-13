import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';
import { Fleet } from '../src/fleet.js';
import { Documents } from '../src/documents.js';
import { companyBrand, HOUSE } from '../src/brands.js';

async function start(t) {
  const platform = new Platform({ partners: demoPartners() });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, data: await res.json() };
  };
  const desk = async (key) => (await call('POST', '/v1/admin/session', { key })).data.token;
  const person = async (role, phone) => {
    const code = (await call('POST', '/v1/auth/start', { role, phone })).data.demoCode;
    return (await call('POST', '/v1/auth/verify', { role, phone, code, name: 'Ada' })).data.token;
  };
  return { platform, call, desk, person };
}

test('each staff role reaches only its own part of the desk, and changes end old sign-ins', async (t) => {
  const { call, desk } = await start(t);
  const owner = await desk('k');
  const added = async (name, role) => (await call('POST', '/v1/admin/staff', { name, role }, owner)).data;
  const vera = await added('Vera', 'verifier');
  const femi = await added('Femi', 'finance');
  const v = await desk(vera.key);
  const f = await desk(femi.key);
  assert.equal((await call('GET', '/v1/admin/overview', null, v)).status, 200);
  assert.equal((await call('GET', '/v1/admin/users', null, v)).status, 200);
  for (const path of ['/v1/admin/staff', '/v1/admin/audit', '/v1/admin/partners', '/v1/admin/fleet']) {
    assert.equal((await call('GET', path, null, v)).status, 403, path);
  }
  assert.equal((await call('POST', '/v1/admin/pricing', {}, v)).status, 403);
  assert.equal((await call('GET', '/v1/admin/fleet', null, f)).status, 200);
  assert.equal((await call('POST', '/v1/admin/vendors', { kind: 'insurer' }, f)).status, 403);
  assert.equal((await call('GET', '/v1/admin/users', null, f)).status, 403);
  assert.equal((await call('POST', `/v1/admin/staff/${femi.member.id}`, { role: 'admin' }, f)).status, 403);

  await call('POST', `/v1/admin/staff/${vera.member.id}`, { active: false }, owner);
  assert.equal((await call('GET', '/v1/admin/overview', null, v)).status, 401);
  assert.equal((await call('POST', '/v1/admin/session', { key: vera.key })).status, 401);
  const fresh = (await call('POST', `/v1/admin/staff/${femi.member.id}`, { newKey: true }, owner)).data.key;
  assert.equal((await call('GET', '/v1/admin/fleet', null, f)).status, 401);
  assert.equal((await call('POST', '/v1/admin/session', { key: femi.key })).status, 401);
  assert.ok(await desk(fresh));
});

test('the audit log says who did it', async (t) => {
  const { call, desk } = await start(t);
  const owner = await desk('k');
  const amina = (await call('POST', '/v1/admin/staff', { name: 'Amina', role: 'admin' }, owner)).data;
  const a = await desk(amina.key);
  await call('POST', '/v1/admin/staff', { name: 'Bola', role: 'safety' }, a);
  const log = (await call('GET', '/v1/admin/audit', null, owner)).data;
  assert.equal(log.find((e) => e.detail?.startsWith('Bola')).by, 'Amina');
  assert.equal((await call('POST', `/v1/admin/staff/${amina.member.id}`, { active: false }, a)).data.error.code, 'self');
});

test('a suspended rider cannot book, even after signing in again, and can be restored', async (t) => {
  const { call, desk, person } = await start(t);
  const owner = await desk('k');
  const rider = await person('rider', '08030000001');
  const [user] = (await call('GET', '/v1/admin/users?q=08030000001', null, owner)).data.users;
  const trip = { pickup: { lat: 9.079, lng: 7.47 }, dropoff: { lat: 9.0, lng: 7.27 } };
  assert.equal((await call('POST', '/v1/quotes', trip, rider)).status, 200);
  assert.equal((await call('POST', `/v1/admin/users/rider/${user.id}`, { suspend: true }, owner)).status, 400, 'a reason is needed');
  await call('POST', `/v1/admin/users/rider/${user.id}`, { suspend: true, reason: 'Abuse of drivers' }, owner);
  const refused = await call('POST', '/v1/quotes', trip, await person('rider', '08030000001'));
  assert.equal(refused.status, 403);
  assert.match(refused.data.error.message, /Abuse of drivers/);
  assert.equal((await call('GET', '/v1/tickets', null, rider)).status, 200, 'support stays open');
  await call('POST', `/v1/admin/users/rider/${user.id}`, { suspend: false }, owner);
  assert.equal((await call('POST', '/v1/quotes', trip, rider)).status, 200);
});

test('a suspended driver goes offline and gets no offers', async (t) => {
  const { platform, call, desk } = await start(t);
  const owner = await desk('k');
  const d = platform.addDriver({ name: 'Uche', plate: 'SUS-1', verified: true });
  platform.setPresence(d.id, { online: true, location: { lat: 9.079, lng: 7.47 } });
  assert.equal(platform.availableCars().length, 1);
  await call('POST', `/v1/admin/users/driver/${d.id}`, { suspend: true, reason: 'Unsafe driving' }, owner);
  assert.equal(platform.drivers.get(d.id).online, false);
  assert.throws(() => platform.setPresence(d.id, { online: true }), { code: 'blocked' });
  assert.equal(platform.availableCars().length, 0);
});

test('a private owner joins without business papers, under our brand and without showing their name', async (t) => {
  const platform = new Platform({ partners: demoPartners() });
  const fleet = new Fleet(platform);
  const documents = new Documents(platform);
  documents.companyType = (id) => fleet.companies.get(id)?.type;
  const owner = fleet.registerCompany({ type: 'private_owner', name: 'Chioma Eze', phone: '+2348030000009' });
  assert.match(owner.name, /^Private owner /);
  assert.equal(owner.contactName, 'Chioma Eze');
  assert.deepEqual(documents.missing('company', owner.id), ['Your ID (NIN slip or card)', 'Photo of your face', 'Proof you own the car']);
  assert.throws(() => documents.upload('company', owner.id, { type: 'cac_certificate' }, Buffer.from('%PDF-1')), { code: 'bad_type' });
  assert.equal(companyBrand(owner), HOUSE);
  fleet.review('company', owner.id, true);
  const add = (n) => fleet.addVehicle(owner.id, { plate: `OWN-${n}`, model: 'Corolla', make: 'Toyota', color: 'Silver', vehicleClass: 'economy' });
  for (let n = 1; n <= 5; n++) add(n);
  assert.throws(() => add(6), { code: 'car_limit' });
  const business = fleet.registerCompany({ type: 'fleet', name: 'Zuma', regNo: 'RC1', contactName: 'Z', phone: '+2348030000010' });
  assert.deepEqual(documents.missing('company', business.id), ['CAC certificate', 'Director’s ID']);
});
