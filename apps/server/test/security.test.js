import test from 'node:test';
import assert from 'node:assert/strict';
import { connect, createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Accounts } from '../src/accounts.js';
import { Managed } from '../src/managed.js';
import { Staff } from '../src/staff.js';
import { createMessaging } from '../src/messaging.js';
import { addressOf } from '../src/limits.js';
import { createApp } from '../src/server.js';
import { PLACES } from '../src/demo.js';

const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));

async function setup(options = {}) {
  const platform = new Platform();
  const fleet = new Fleet(platform);
  const accounts = new Accounts();
  const managed = new Managed(platform, fleet);
  const staff = new Staff(platform);
  const messaging = createMessaging({ platform, fleet, accounts, staff, managed });
  const told = [];
  messaging.notify = (kind, to, title, body) => told.push([kind, to, title, body]);
  const server = createApp({ platform, fleet, accounts, managed, staff, messaging, adminKey: 'k', requireDocuments: false, ...options });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  let n = 0;
  const call = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'idempotency-key': `k${n++}`, ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  const post = (path, token, body = {}) => call('POST', path, token, body);
  const signIn = async (role, phone, name) => {
    const { demoCode: code } = (await post('/v1/auth/start', null, { role, phone })).data;
    return (await post('/v1/auth/verify', null, { role, phone, code, name })).data.token;
  };
  return { platform, fleet, accounts, port, call, post, signIn, told, close: () => server.close() };
}

test('a live start never shows a sign-in code or lets anyone in without one', async () => {
  const spare = createServer().listen(0, '127.0.0.1');
  await once(spare, 'listening');
  const { port } = spare.address();
  spare.close();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], { env: { ...process.env, DATA_FILE: '', PORT: String(port), ADMIN_KEY: 'live-test', HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    assert.match(String(await Promise.race([once(child.stdout, 'data'), once(child, 'exit')])), /Junction on/);
    const res = await fetch(`http://127.0.0.1:${port}/v1/auth/start`, { method: 'POST', body: JSON.stringify({ role: 'rider', phone: '08030000001' }) });
    assert.equal(res.status, 503);
  } finally {
    child.kill();
  }
  const x = await setup({ demoLogin: false });
  try {
    const start = await x.post('/v1/auth/start', null, { role: 'rider', phone: '08030000001' });
    assert.equal(start.status, 503);
    assert.doesNotMatch(JSON.stringify(start.data), /\d{6}/);
    assert.equal((await x.post('/v1/sessions', null, { role: 'rider' })).status, 404);
    assert.equal((await x.post('/v1/companies', null, { type: 'dealer', name: 'G', regNo: '1', contactName: 'c', phone: '1' })).status, 404);
    assert.equal(x.fleet.companies.size, 0);
  } finally {
    x.close();
  }
});

test('signing out ends the session on our side, here or on every device', async () => {
  const x = await setup();
  try {
    const one = await x.signIn('rider', '08030000001', 'Tolu Ade');
    const two = await x.signIn('rider', '08030000001');
    const other = await x.signIn('rider', '08030000002', 'Bola Eze');
    assert.equal((await x.post('/v1/session/end', one)).status, 200);
    assert.equal((await x.call('GET', '/v1/me', one)).status, 401);
    assert.equal((await x.call('GET', '/v1/me', two)).status, 200);
    await x.post('/v1/session/end', two, { everywhere: true });
    const again = await x.signIn('rider', '08030000001');
    assert.equal((await x.call('GET', '/v1/me', two)).status, 401);
    assert.equal((await x.call('GET', '/v1/me', again)).status, 200);
    assert.equal((await x.call('GET', '/v1/me', other)).status, 200);
    // A desk role that covers one kind of work may still sign out.
    const admin = (await x.post('/v1/admin/session', null, { key: 'k' })).data.token;
    const { key } = (await x.post('/v1/admin/staff', admin, { name: 'Vera', role: 'verifier' })).data;
    const vera = (await x.post('/v1/admin/session', null, { key })).data.token;
    assert.equal((await x.post('/v1/session/end', vera)).status, 200);
    assert.equal((await x.call('GET', '/v1/admin/me', vera)).status, 401);
  } finally {
    x.close();
  }
});

test('a suspended company cannot act by writing the address in another way, but can sign out', async () => {
  const x = await setup();
  try {
    const { token, company } = (await x.post('/v1/companies', null, { type: 'dealer', name: 'Lot', regNo: 'RC1', contactName: 'Ada', phone: '0800' })).data;
    x.fleet.review('company', company.id, true);
    const admin = (await x.post('/v1/admin/session', null, { key: 'k' })).data.token;
    await x.post(`/v1/admin/users/company/${company.id}`, admin, { suspend: true, reason: 'Test' });
    const body = JSON.stringify({ type: 'salary', title: 'T', description: 'D', periodKobo: 100, period: 'day' });
    // fetch() tidies the address first, so it is written by hand.
    const answer = await new Promise((done) => {
      const socket = connect(x.port, '127.0.0.1', () => socket.write(`POST /v1/tickets/../company/plans HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${token}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`));
      let text = '';
      socket.on('data', (d) => (text += d));
      socket.on('end', () => done(text));
    });
    assert.match(answer, /^HTTP\/1.1 403/);
    assert.equal(x.fleet.plans.size, 0);
    assert.equal((await x.post('/v1/session/end', token)).status, 200);
  } finally {
    x.close();
  }
});

test('guessing keys is slowed down, and so is asking for codes', async () => {
  const x = await setup();
  try {
    for (const [path, body] of [['/v1/service/session', { name: 'A', key: 'x' }], ['/v1/portal/session', { id: 'a', key: 'x' }], ['/v1/admin/session', { key: 'x' }]]) {
      for (let i = 0; i < 10; i++) assert.equal((await x.post(path, null, body)).status, 401);
      assert.equal((await x.post(path, null, body)).status, 429, path);
    }
    let sent = 0;
    for (let i = 0; i < 50; i++) if ((await x.post('/v1/auth/start', null, { role: 'rider', phone: `0701${1000000 + i}` })).status === 200) sent++;
    assert.equal(sent, 40);
  } finally {
    x.close();
  }
  // The header is believed only when we said there is a proxy, and only the part our proxy wrote.
  const req = { headers: { 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }, socket: { remoteAddress: '9.9.9.9' } };
  assert.equal(addressOf(req, false), '9.9.9.9');
  assert.equal(addressOf(req, true), '2.2.2.2');
});

test('names of built-in things are not vehicle classes or periods', async () => {
  const x = await setup();
  try {
    const { token, company } = (await x.post('/v1/companies', null, { type: 'dealer', name: 'Lot', regNo: 'RC1', contactName: 'Ada', phone: '0800' })).data;
    x.fleet.review('company', company.id, true);
    assert.equal((await x.post('/v1/company/vehicles', token, { plate: 'A1', model: 'M', vehicleClass: 'constructor' })).data.error.code, 'bad_class');
    assert.equal((await x.post('/v1/company/plans', token, { type: 'salary', title: 'T', description: 'D', periodKobo: 1, period: 'toString' })).data.error.code, 'bad_period');
    assert.throws(() => x.platform.addDriver({ name: 'A', plate: 'B', vehicleClass: 'constructor' }), { code: 'bad_class' });
  } finally {
    x.close();
  }
});

test('a phone in a pocket hears about messages, calls and cancelled rides', async () => {
  const x = await setup();
  try {
    const rider = await x.signIn('rider', '08030000001', 'Tolu Ade');
    await x.post('/v1/me/profile', rider, { name: 'Tolu Ade', emergencyName: 'Ada', emergencyPhone: '08030000009' });
    const made = (await x.post('/v1/sessions', null, { role: 'driver', name: 'Musa Bello', plate: 'ABC-1', vehicleClass: 'economy', licenceNo: 'L1', ninLast4: '1234' })).data;
    x.platform.driver(made.driverId).verified = true;
    await x.post('/v1/drivers/me/presence', made.token, { online: true, location: at.wuse2 });
    const book = async () => {
      const quote = (await x.post('/v1/quotes', rider, { pickup: at.wuse2, dropoff: at.cbd })).data;
      const order = (await x.post('/v1/orders', rider, { quoteId: quote.id, optionId: 'economy:any' })).data;
      await x.post(`/v1/drivers/me/offers/${order.id}`, made.token, { accept: true });
      return order;
    };
    let order = await book();
    await x.post(`/v1/orders/${order.id}/chat`, rider, { text: 'By the gate' });
    await x.post(`/v1/orders/${order.id}/chat`, made.token, { text: 'Coming' });
    await x.post(`/v1/orders/${order.id}/call`, rider, { offer: 'v=0' });
    await x.post(`/v1/orders/${order.id}/cancel`, rider);
    const said = x.told.map(([kind, , title, body]) => [kind, title, body]);
    assert.deepEqual(said.slice(0, 2), [['driver', 'Your passenger', 'By the gate'], ['rider', 'Your driver', 'Coming']]);
    assert.equal(said[2][1], 'Your passenger is calling');
    assert.equal(said[3][1], 'Ride cancelled');
    order = await book();
    await x.post(`/v1/orders/${order.id}/cancel`, made.token);
    assert.deepEqual(x.told.at(-1).slice(0, 3), ['rider', x.platform.order(order.id).riderId, 'Your driver cancelled']);
  } finally {
    x.close();
  }
});
