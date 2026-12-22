import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';
import { demoPartners } from '../src/demo.js';

async function start(t) {
  const platform = new Platform({ partners: demoPartners() });
  const server = createApp({ platform, adminKey: 'k', requireDocuments: false });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = (method, path, body, token, headers = {}) => fetch(base + path, { method, body, headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) } });
  const call = async (method, path, body, token) => {
    const res = await raw(method, path, body && JSON.stringify(body), token);
    return { status: res.status, data: await res.json() };
  };
  const desk = async (key) => (await call('POST', '/v1/admin/session', { key })).data.token;
  const person = async (role, phone) => {
    const code = (await call('POST', '/v1/auth/start', { role, phone })).data.demoCode;
    return (await call('POST', '/v1/auth/verify', { role, phone, code, name: 'Ada' })).data.token;
  };
  const owner = await desk('k');
  const member = async (name, role) => {
    const made = (await call('POST', '/v1/admin/staff', { name, role }, owner)).data;
    return { ...made, token: await desk(made.key) };
  };
  return { raw, call, desk, person, owner, member };
}
const news = async (call, token) => (await call('GET', '/v1/admin/notifications', null, token)).data;

test('the bell tells each role about its own work, and only an SOS stays unread', async (t) => {
  const { call, person, owner, member } = await start(t);
  const safety = await member('Sade', 'safety');
  const money = await member('Femi', 'finance');
  const rider = await person('rider', '08030000001');
  assert.equal((await news(call, safety.token)).unread, 0);
  await call('POST', '/v1/tickets', { subject: 'Lost bag', message: 'I left my bag in the car' }, rider);
  await call('POST', '/v1/sos', { location: null }, rider);

  const seen = await news(call, safety.token);
  assert.equal(seen.unread, 2);
  assert.equal(seen.items[0].urgent, true, 'the SOS comes first');
  assert.deepEqual(seen.pages, { Dashboard: 1, Messages: 1 });
  assert.equal((await news(call, money.token)).total, 0, 'finance is not told about safety work');

  await new Promise((r) => setTimeout(r, 5));
  await call('POST', '/v1/admin/notifications/read', {}, safety.token);
  const after = await news(call, safety.token);
  assert.equal(after.total, 2);
  assert.equal(after.unread, 1, 'reading does not answer an SOS');
  assert.equal((await news(call, owner)).unread, 2, 'one person reading does not mark it read for another');
  assert.equal((await call('GET', '/v1/admin/notifications', null, rider)).status, 403);
  assert.equal((await call('GET', '/v1/admin/notifications')).status, 401);
});

test('a team member keeps their own contact details and sees only their own record', async (t) => {
  const { call, owner, member } = await start(t);
  const vera = await member('Vera', 'verifier');
  assert.equal((await call('POST', '/v1/admin/me/profile', { phone: '08030000009', email: 'not an email' }, vera.token)).status, 400);
  assert.equal((await call('POST', '/v1/admin/me/profile', { phone: '08030000009', email: 'vera@example.com', name: 'Someone', role: 'admin' }, vera.token)).status, 200);
  const me = (await call('GET', '/v1/admin/me/profile', null, vera.token)).data;
  assert.deepEqual([me.name, me.phone, me.email], ['Vera', '+2348030000009', 'vera@example.com']);
  assert.equal((await call('GET', '/v1/admin/me', null, vera.token)).data.role, 'admin', 'the token kind');
  assert.equal((await call('GET', '/v1/admin/staff', null, vera.token)).status, 403, 'sending a role changes nothing');
  assert.equal((await call('GET', '/v1/admin/staff', null, owner)).data.members[0].email, 'vera@example.com');
});

test('replacing your own key needs the current one and ends every other sign-in', async (t) => {
  const { call, desk, owner, member } = await start(t);
  const vera = await member('Vera', 'verifier');
  const other = await desk(vera.key);
  assert.equal((await call('POST', '/v1/admin/me/key', { key: 'wrong' }, vera.token)).status, 403);
  const made = (await call('POST', '/v1/admin/me/key', { key: vera.key }, vera.token)).data;
  assert.equal((await call('GET', '/v1/admin/me', null, made.token)).status, 200);
  assert.equal((await call('GET', '/v1/admin/me', null, other)).status, 401);
  assert.equal((await call('POST', '/v1/admin/session', { key: vera.key })).status, 401);
  assert.ok(await desk(made.key));
  assert.equal((await call('POST', '/v1/admin/me/key', { key: 'k' }, owner)).status, 409, 'the owner key is set on the server');
  const log = (await call('GET', '/v1/admin/audit', null, owner)).data;
  assert.equal(log[0].by, 'Vera');
  assert.ok(!JSON.stringify(log).includes(made.key));
});

test('staff photos are kept apart', async (t) => {
  const { raw, member } = await start(t);
  const [a, b] = [await member('Ayo', 'verifier'), await member('Bola', 'finance')];
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
  assert.equal((await raw('POST', '/v1/me/avatar', jpeg, a.token, { 'content-type': 'image/jpeg' })).status, 200);
  assert.deepEqual(Buffer.from(await (await raw('GET', '/v1/me/avatar', null, a.token)).arrayBuffer()), jpeg);
  assert.equal((await raw('GET', '/v1/me/avatar', null, b.token)).status, 204);
  assert.equal((await raw('POST', '/v1/me/avatar/remove', '{}', a.token)).status, 200);
  assert.equal((await raw('GET', '/v1/me/avatar', null, a.token)).status, 204);
});

test('accounts come a page at a time', async (t) => {
  const { call, person, owner } = await start(t);
  for (let i = 10; i < 37; i++) await person('rider', `080300001${i}`);
  const page = async (n) => (await call('GET', `/v1/admin/users?kind=rider&page=${n}`, null, owner)).data;
  const [one, two, past] = [await page(0), await page(1), await page(99)];
  assert.deepEqual([one.total, one.users.length, two.users.length], [27, 25, 2]);
  assert.equal(new Set([...one.users, ...two.users].map((u) => u.id)).size, 27);
  assert.equal(past.page, 1, 'past the end shows the last page');
});
