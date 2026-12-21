import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';
import { sign } from '../src/partners.js';
import { companyWebhook, Integrations } from '../src/integrations.js';

async function company2(call, fleet) {
  const made = (await call('POST', '/v1/companies', { name: 'Other Cars', type: 'fleet', regNo: 'RC10', contactName: 'Obi', phone: '+2348030000011' })).data;
  fleet.review('company', made.company.id, true);
  return made.company.id;
}

async function start(t) {
  const platform = new Platform({ partners: demoPartners() });
  const fleet = new Fleet(platform);
  const integrations = new Integrations(platform, fleet, { allowLocal: true });
  const server = createApp({ platform, fleet, integrations, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: { ...(token && { authorization: `Bearer ${token}` }) } });
    return { status: res.status, data: await res.json() };
  };
  call.raw = async (path, bytes, token) => {
    const res = await fetch(base + path, { method: 'POST', body: bytes, headers: { authorization: `Bearer ${token}` } });
    return { status: res.status, data: await res.json() };
  };
  const desk = async (key) => (await call('POST', '/v1/admin/session', { key })).data.token;
  const company = async () => {
    const made = (await call('POST', '/v1/companies', { name: 'Zuma Cars', type: 'fleet', regNo: 'RC9', contactName: 'Zee', phone: '+2348030000010' })).data;
    fleet.review('company', made.company.id, true);
    return { id: made.company.id, token: made.token };
  };
  return { platform, fleet, integrations, call, desk, company };
}

test('a fleet company connects its system, adds a car by API and receives signed messages', async (t) => {
  const { integrations, call, company } = await start(t);
  const { token } = await company();
  const got = [];
  const hook = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { got.push({ headers: req.headers, path: req.url, body }); res.end('ok'); });
  });
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  t.after(() => hook.close());

  const keys = (await call('POST', '/v1/company/integration/keys', {}, token)).data;
  await call('POST', '/v1/company/integration', { webhookUrl: `http://127.0.0.1:${hook.address().port}/hooks` }, token);
  assert.equal((await call('GET', '/v1/fleet-api/me', null, `${keys.apiKey}x`)).status, 401);
  const added = await call('POST', '/v1/fleet-api/vehicles', { plate: 'API-1', model: 'Corolla', vehicleClass: 'economy' }, keys.apiKey);
  assert.equal(added.status, 200);
  assert.equal((await call('GET', '/v1/fleet-api/vehicles', null, keys.apiKey)).data[0].plate, 'API-1');
  await integrations.deliver();
  const [message] = got;
  assert.equal(JSON.parse(message.body).type, 'vehicle.added');
  assert.equal(message.headers['x-signature'], sign(keys.signingSecret, Number(message.headers['x-timestamp']), 'POST', message.path, message.body));

  await call('POST', '/v1/company/integration/revoke', {}, token);
  assert.equal((await call('GET', '/v1/fleet-api/me', null, keys.apiKey)).status, 401);
});

test('fleet software edits a car, uploads its photos and decides applications', async (t) => {
  const { platform, fleet, call, company } = await start(t);
  const { id, token } = await company();
  const other = await company2(call, fleet);
  const { apiKey } = (await call('POST', '/v1/company/integration/keys', {}, token)).data;
  const car = fleet.addVehicle(id, { plate: 'API-2', model: 'Corolla', vehicleClass: 'economy' });
  const theirs = fleet.addVehicle(other, { plate: 'OTH-1', model: 'Rio', vehicleClass: 'economy' });

  assert.equal((await call('POST', `/v1/fleet-api/vehicles/${car.id}`, { fuel: 'hybrid', color: 'Blue' }, apiKey)).status, 200);
  assert.equal(car.fuel, 'hybrid');
  assert.equal((await call('POST', `/v1/fleet-api/vehicles/${theirs.id}`, { color: 'Red' }, apiKey)).status, 403);

  // The test helper sends JSON; a photo is raw bytes, so only the header matters here.
  const upload = (vehicleId, key) => call.raw(`/v1/fleet-api/vehicles/${vehicleId}/media?view=front`, Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]), key);
  const first = await upload(car.id, apiKey);
  assert.equal(first.status, 200);
  assert.equal(first.data.view, 'front');
  assert.equal((await upload(theirs.id, apiKey)).status, 403);
  assert.equal((await upload(car.id, 'jf_nobody.x')).status, 401);
  assert.equal((await call('GET', '/v1/fleet-api/vehicles', null, apiKey)).data[0].media.length, 1);
  assert.equal((await call('POST', `/v1/fleet-api/vehicles/${car.id}/media/remove`, { mediaId: first.data.mediaId }, apiKey)).status, 200);

  const plan = fleet.addPlan(id, { type: 'rent_to_drive', title: 'Daily rent', description: 'd', periodKobo: 500000, period: 'day' });
  const driver = platform.addDriver({ name: 'Bola', hasVehicle: false, verified: true });
  const asked = fleet.apply(driver.id, plan.id, true);
  const path = `/v1/fleet-api/applications/${asked.id}`;
  assert.equal((await call('POST', path, { vehicleId: car.id }, apiKey)).status, 400);
  assert.equal(asked.status, 'APPLIED');
  const approved = await call('POST', path, { approve: true, vehicleId: car.id }, apiKey);
  assert.equal(approved.status, 200);
  assert.equal(driver.plate, 'API-2');
});

test('a company cannot aim messages at a private network, and the desk can switch a connection off', async (t) => {
  for (const url of ['http://example.com/h', 'https://127.0.0.1/h', 'https://10.0.0.5/h', 'https://localhost/h', 'https://server.internal/h', 'https://[::1]/h']) {
    assert.throws(() => companyWebhook(url), { code: 'bad_url' }, url);
  }
  assert.equal(companyWebhook('https://fleet.example.com/h'), 'https://fleet.example.com/h');
  const { call, desk, company } = await start(t);
  const { id, token } = await company();
  const { apiKey } = (await call('POST', '/v1/company/integration/keys', {}, token)).data;
  const owner = await desk('k');
  await call('POST', `/v1/admin/integrations/${id}`, { enabled: false, reason: 'Leaked key' }, owner);
  assert.equal((await call('GET', '/v1/fleet-api/me', null, apiKey)).status, 403);
});

test('custom roles limit the desk, and nobody can hand out more than they hold', async (t) => {
  const { call, desk } = await start(t);
  const owner = await desk('k');
  const role = async (label, areas, token = owner) => call('POST', '/v1/admin/roles', { label, areas }, token);
  const lead = (await role('Team lead', ['staff', 'users'])).data;
  const lara = (await call('POST', '/v1/admin/staff', { name: 'Lara', role: lead.id }, owner)).data;
  const l = await desk(lara.key);
  assert.equal((await role('Money person', ['money'], l)).status, 403);
  assert.equal((await call('POST', '/v1/admin/staff', { name: 'Max', role: 'admin' }, l)).status, 403);
  const helper = (await role('Helper', ['users'], l)).data;
  assert.equal((await call('POST', '/v1/admin/staff', { name: 'Hal', role: helper.id }, l)).status, 200);
  assert.equal((await call('POST', '/v1/admin/staff', { name: 'hal', role: helper.id }, l)).status, 409);
  assert.equal((await call('POST', `/v1/admin/roles/${helper.id}/remove`, {}, owner)).status, 409, 'still in use');
  await call('POST', '/v1/admin/roles', { id: lead.id, label: 'Team lead', areas: ['users'] }, owner);
  assert.equal((await call('GET', '/v1/admin/staff', null, l)).status, 403);
});

test('a user record shows only what the viewer’s role covers, and viewing it is logged', async (t) => {
  const { call, desk, company } = await start(t);
  const { id, token } = await company();
  const owner = await desk('k');
  const full = (await call('GET', `/v1/admin/users/company/${id}`, null, owner)).data;
  assert.equal(full.name, 'Zuma Cars');
  assert.ok(full.wallet && full.documents && full.activity);
  const support = (await call('POST', '/v1/admin/staff', { name: 'Sade', role: 'safety' }, owner)).data;
  const s = await desk(support.key);
  const limited = (await call('GET', `/v1/admin/users/company/${id}`, null, s)).data;
  assert.ok(!limited.wallet && !limited.documents && !limited.activity && limited.tickets);
  assert.equal((await call('GET', `/v1/admin/users/staff/${support.member.id}`, null, s)).status, 403);
  const log = (await call('GET', '/v1/admin/audit', null, owner)).data;
  assert.ok(log.some((e) => e.action === 'viewed records of' && e.by === 'Sade'));
  await call('POST', `/v1/admin/users/company/${id}`, { suspend: true, reason: 'Fraud check' }, owner);
  assert.equal((await call('POST', '/v1/company/vehicles', { plate: 'X-1', model: 'Vitz', vehicleClass: 'economy' }, token)).status, 403);
  assert.equal((await call('GET', '/v1/company/dashboard', null, token)).status, 200);
});

test('the desk filters trips and accounts by state, area and date, and opens a trip record', async (t) => {
  const { platform, call, desk, company } = await start(t);
  await company();
  const admin = await desk('k');
  const rider = (await call('POST', '/v1/sessions', { role: 'rider' })).data.token;
  platform.setPresence(platform.addDriver({ name: 'Bola', plate: 'T-1', verified: true }).id, { online: true, location: { lat: 9.0766, lng: 7.4694 } });
  const quote = (await call('POST', '/v1/quotes', { pickup: { lat: 9.0766, lng: 7.4694, label: 'Wuse 2' }, dropoff: { lat: 9.0068, lng: 7.2632, label: 'Abuja Airport' } }, rider)).data;
  const order = platform.createOrder([...platform.quotes.values()][0].riderId, { quoteId: quote.id, optionId: quote.options[0].optionId }, 'trip-filter-1');

  const trips = async (query) => (await call('GET', `/v1/admin/trips?${query}`, null, admin)).data;
  assert.equal((await trips('state=FCT+Abuja&area=wuse')).total, 1);
  assert.equal((await trips('state=Lagos')).total, 0);
  assert.equal((await trips('to=2000-01-01')).total, 0);
  const record = (await call('GET', `/v1/admin/trips/${order.id}`, null, admin)).data;
  assert.equal(record.region, 'FCT Abuja');
  assert.equal(record.timeline[0].type, 'created');
  assert.equal(record.pin, undefined);

  const users = (await call('GET', '/v1/admin/users?kind=driver&state=FCT+Abuja&area=wuse', null, admin)).data;
  assert.deepEqual(users.users.map((u) => u.name), ['Bola']);
});
