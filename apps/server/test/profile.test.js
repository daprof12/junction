import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from '../src/platform.js';
import { Documents, diskFiles } from '../src/documents.js';
import { Fleet } from '../src/fleet.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE] = PLACES;
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);
const PDF = Buffer.from('%PDF-1.4 test');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test('documents: real file types only, expiry blocks driving, private to the owner', () => {
  const clock = { t: Date.parse('2026-12-01T09:00:00+01:00') };
  const p = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const docs = new Documents(p);
  const d = p.addDriver({ name: 'D', plate: 'AA-1', verified: true });
  refused(() => docs.upload('driver', d.id, { type: 'selfie' }, Buffer.from('<script>alert(1)</script>')), 'bad_file');
  refused(() => docs.upload('driver', d.id, { type: 'licence', expiresOn: '2020-01-01' }, PDF), 'expired');
  refused(() => docs.upload('driver', d.id, { type: 'nope' }, PDF), 'bad_type');
  assert.equal(docs.missing('driver', d.id).length, 5);
  const licence = docs.upload('driver', d.id, { type: 'licence', expiresOn: '2026-12-20' }, PDF);
  assert.equal(licence.mime, 'application/pdf');
  refused(() => docs.review(licence.id, false), 'missing_field');
  docs.review(licence.id, true);
  refused(() => docs.open('driver', 'someone-else', licence.id), 'not_found');
  refused(() => docs.open('company', d.id, licence.id), 'not_found');
  assert.ok(docs.open('admin', 'ops', licence.id).bytes.equals(PDF));
  assert.equal(docs.status('driver', d.id).find((x) => x.type === 'licence').expiringSoon, true);
  p.setPresence(d.id, { online: true, location: WUSE });
  assert.equal(p.availableCars().length, 1);
  clock.t = Date.parse('2026-12-21T09:00:00+01:00');
  p.touch(d.id);
  assert.equal(p.availableCars().length, 0);
  refused(() => p.setPresence(d.id, { online: true, location: WUSE }), 'blocked');
});

test('documents on disk are unreadable without the key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'junction-docs-'));
  try {
    const files = diskFiles(dir, 'test-passphrase');
    files.put('a', JPG);
    assert.ok(!readFileSync(join(dir, readdirSync(dir)[0])).includes(JPG));
    assert.ok(files.get('a').equals(JPG));
    assert.throws(() => diskFiles(dir).get('a'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP: approval needs documents; staff roles; profile, vehicle and account deletion', async () => {
  const p = new Platform({ partners: demoPartners({}) });
  const server = createApp({ platform: p, adminKey: 'k' });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method, headers: token ? { authorization: `Bearer ${token}` } : {},
      body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body),
    });
    const type = res.headers.get('content-type');
    return { status: res.status, type, data: type.startsWith('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  const signIn = async (role, phone) => {
    const { demoCode } = (await call('POST', '/v1/auth/start', { role, phone })).data;
    return (await call('POST', '/v1/auth/verify', { role, phone, code: demoCode })).data.token;
  };
  try {
    const admin = (await call('POST', '/v1/admin/session', { key: 'k' })).data.token;

    // Company owner, documents, approval
    const signup = await signIn('company', '08030000010');
    const owner = (await call('POST', '/v1/auth/register-company', { name: 'Lot', type: 'dealer', regNo: 'R1', contactName: 'M' }, signup)).data.token;
    const companyId = (await call('GET', '/v1/company/dashboard', null, owner)).data.company.id;
    const approve = () => call('POST', '/v1/admin/review', { kind: 'company', id: companyId, approve: true }, admin);
    assert.equal((await approve()).status, 409);
    for (const type of ['cac_certificate', 'director_id']) assert.equal((await call('POST', `/v1/documents?type=${type}`, PDF, owner)).status, 200);
    const { documents } = (await call('GET', '/v1/admin/overview', null, admin)).data;
    assert.equal(documents.length, 2);
    const file = await call('GET', `/v1/documents/${documents[0].id}`, null, admin);
    assert.equal(file.type, 'application/pdf');
    assert.ok(file.data.equals(PDF));
    for (const doc of documents) await call('POST', `/v1/admin/documents/${doc.id}`, { approve: true }, admin);
    assert.equal((await approve()).status, 200);

    // Staff roles
    const invite = async (phone, staffRole) => {
      assert.equal((await call('POST', '/v1/company/staff', { phone, name: staffRole, staffRole }, owner)).status, 200);
      return signIn('company', phone);
    };
    const manager = await invite('08030000011', 'manager');
    const finance = await invite('08030000012', 'finance');
    const viewer = await invite('08030000013', 'viewer');
    const vehicle = { plate: 'V-1', model: 'm', vehicleClass: 'economy' };
    assert.equal((await call('POST', '/v1/company/vehicles', vehicle, viewer)).status, 403);
    assert.equal((await call('POST', '/v1/company/vehicles', vehicle, finance)).status, 403);
    const added = await call('POST', '/v1/company/vehicles', vehicle, manager);
    assert.equal(added.status, 200);
    assert.equal((await call('GET', '/v1/company/dashboard', null, viewer)).status, 200);
    assert.equal((await call('POST', '/v1/company/staff', { phone: '08030000014', name: 'x', staffRole: 'viewer' }, manager)).status, 403);
    assert.equal((await call('POST', '/v1/company/contracts/none/payments', {}, manager)).status, 403);
    assert.equal((await call('POST', '/v1/company/contracts/none/payments', {}, finance)).status, 404);
    assert.equal((await call('POST', `/v1/company/vehicles/${added.data.id}/retire`, {}, owner)).data.status, 'RETIRED');
    const team = (await call('GET', '/v1/company/team', null, owner)).data;
    assert.equal(team.members.length, 4);
    assert.ok(team.activity.some((a) => a.action === 'vehicles' && a.by === '+2348030000011'));
    await call('POST', `/v1/company/staff/${team.members.find((x) => x.staffRole === 'manager').id}/remove`, {}, owner);
    assert.equal((await call('GET', '/v1/company/dashboard', null, manager)).status, 401);

    // Driver: claiming a partner fleet does not skip the document check
    const dsign = await signIn('driver', '08030000020');
    const driver = (await call('POST', '/v1/auth/register-driver', { name: 'D', plate: 'D-1', partnerId: 'citycab', licenceNo: 'L', ninLast4: '1234' }, dsign)).data.token;
    const queued = (await call('GET', '/v1/admin/overview', null, admin)).data.drivers[0];
    assert.equal((await call('POST', '/v1/admin/review', { kind: 'driver', id: queued.id, approve: true }, admin)).status, 409);
    assert.equal((await call('POST', '/v1/me/vehicle', { plate: 'D-2', vehicleClass: 'comfort' }, driver)).status, 200);
    assert.equal((await call('GET', '/v1/drivers/me/state', null, driver)).data.driver.plate, 'D-2');

    // Rider profile and deletion
    const rider = await signIn('rider', '08030000030');
    assert.equal((await call('POST', '/v1/me/profile', { name: 'Ada', email: 'bad' }, rider)).status, 400);
    await call('POST', '/v1/me/profile', { name: 'Ada', home: WUSE.id, work: 'nowhere' }, rider);
    const me = (await call('GET', '/v1/me', null, rider)).data;
    assert.deepEqual([me.name, me.home, me.work], ['Ada', WUSE.id, '']);
    assert.equal((await call('POST', '/v1/me/delete', {}, rider)).status, 400);
    assert.equal((await call('POST', '/v1/me/delete', { confirm: true }, rider)).status, 200);
    assert.equal((await call('GET', '/v1/me', null, rider)).status, 401);
    await call('POST', '/v1/me/delete', { confirm: true }, driver);
    assert.equal([...p.drivers.values()][0].licenceNo, '');
  } finally {
    server.close();
  }
});

test('editing a vehicle and company details, closing a plan, renaming a driver', () => {
  const p = new Platform({ partners: demoPartners({}) });
  const fleet = new Fleet(p);
  const c = fleet.registerCompany({ name: 'Lot', type: 'dealer', regNo: 'R2', contactName: 'M', phone: '1' });
  fleet.review('company', c.id, true);
  const v = fleet.addVehicle(c.id, { plate: 'E-1', model: 'Old', vehicleClass: 'economy' });
  assert.equal(fleet.editVehicle(c.id, v.id, { model: 'New', features: ['ac', 'nope'] }).model, 'New');
  assert.deepEqual(v.features, ['ac']);
  refused(() => fleet.editVehicle('other', v.id, {}), 'not_found');
  const plan = fleet.addPlan(c.id, { type: 'commission', title: 'T', description: 'D', commissionBps: 2000 });
  fleet.closePlan(c.id, plan.id);
  assert.equal(fleet.openPlans().length, 0);
  assert.equal(fleet.updateCompany(c.id, { contactName: 'N', email: 'n@example.com' }).contactName, 'N');
  const d = p.addDriver({ name: 'D', plate: 'A-1', verified: true });
  p.renameDriver(d.id, 'D2');
  assert.deepEqual([d.name, d.verified], ['D2', false]);
});

test('documents already required: an approved driver without them cannot go online', () => {
  const p = new Platform({ partners: demoPartners({}) });
  createApp({ platform: p });
  const d = p.addDriver({ name: 'D', plate: 'A-1', verified: true });
  refused(() => p.setPresence(d.id, { online: true, location: WUSE }), 'blocked');
});

test('a profile photo can be added, replaced and removed, and goes with the account', () => {
  const documents = new Documents(new Platform({ partners: {} }));
  const png = (n) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n]);
  assert.equal(documents.avatar('rider', 'r1'), null);
  documents.setAvatar('rider', 'r1', png(1));
  documents.setAvatar('rider', 'r1', png(2));
  assert.equal(documents.avatar('rider', 'r1').bytes.at(-1), 2);
  assert.equal(documents.avatar('driver', 'r1'), null, 'kept apart by role');
  assert.throws(() => documents.setAvatar('rider', 'r1', Buffer.from('%PDF-1.4')), { code: 'bad_file' });
  documents.removeAll('rider', 'r1');
  assert.equal(documents.avatar('rider', 'r1'), null);
});
