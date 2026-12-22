// Cancelling with a reason and a known cost, ending a trip, the trip link, and how partner cars look.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PLACES } from '../src/demo.js';
import { RULES } from '../src/domain.js';
import { brandChoice, partnerBrand } from '../src/brands.js';
import { PartnerHub } from '../src/partners.js';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';

const at = Object.fromEntries(PLACES.map((x) => [x.id, x]));
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function ride() {
  const clock = { t: 1_800_000_000_000 };
  const platform = new Platform({ now: () => clock.t });
  const driver = platform.addDriver({ name: 'Musa Bello', plate: 'AB-1', verified: true, bot: true });
  platform.setPresence(driver.id, { online: true, location: at.wuse2 });
  const book = (key) => {
    const quote = platform.quote('r1', { pickup: at.wuse2, dropoff: at.jabi });
    return platform.createOrder('r1', { quoteId: quote.id, optionId: 'economy:any' }, key);
  };
  return { clock, platform, driver, book };
}

test('a passenger sees what cancelling costs before they do it, and pays just that', () => {
  const { clock, platform, driver, book } = ride();
  const order = book('a');
  assert.equal(platform.view(order, 'rider').cancelCostKobo, 0, 'nobody has accepted');
  platform.respond(driver.id, order.id, true);
  const seen = platform.view(order, 'rider');
  assert.equal(seen.cancelCostKobo, 0);
  assert.equal(seen.freeCancelUntil, clock.t + RULES.cancelFreeMs);
  clock.t += RULES.cancelFreeMs + 1;
  const { cancelCostKobo } = platform.view(order, 'rider');
  assert.ok(cancelCostKobo > 0);
  platform.riderCancel('r1', order.id, '  The driver is   too far away ');
  assert.equal(order.cancelFeeKobo, cancelCostKobo);
  assert.deepEqual(order.cancelReasons, [{ by: 'passenger', reason: 'The driver is too far away', at: clock.t }]);
});

test('a reason is kept for the desk only, is cut to size, and may be missing', () => {
  const { platform, driver, book } = ride();
  const order = book('a');
  platform.respond(driver.id, order.id, true);
  platform.driverCancel(driver.id, order.id, 'x'.repeat(5000));
  assert.equal(order.cancelReasons[0].reason.length, 200);
  assert.equal(order.cancelReasons[0].by, 'driver');
  assert.ok(!JSON.stringify(platform.view(order, 'rider')).includes('xxxx'), 'the passenger is not shown it');
  platform.riderCancel('r1', order.id);
  assert.equal(order.cancelReasons.length, 1);
});

test('the desk can see how far from the drop-off a trip was ended', () => {
  const { platform, driver, book } = ride();
  const order = book('a');
  platform.respond(driver.id, order.id, true);
  platform.arrived(driver.id, order.id);
  platform.start(driver.id, order.id, order.pin);
  platform.complete(driver.id, order.id);
  assert.ok(order.endedAwayKm > 1, 'the car never left the pickup');
});

test('a company chooses its colour and style, and nothing else gets through', () => {
  assert.deepEqual(brandChoice({ color: '#112233', livery: 'two', name: 'Junction', logo: 'x' }), { color: '#112233', livery: 'two' });
  refused(() => brandChoice({ color: 'red;background:url(x)' }), 'bad_colour');
  refused(() => brandChoice({ livery: 'gold' }), 'bad_livery');
});

test('a partner paints its cars in its portal; a trip link shows the car and when it arrives, then goes quiet', async () => {
  const platform = new Platform();
  const hub = new PartnerHub(platform, 'seal');
  const server = createApp({ platform, hub, adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = async (method, path, body, token, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { ...headers, ...(raw && { 'content-type': 'image/png' }), ...(token && { authorization: `Bearer ${token}` }) }, body: raw ? body : body && JSON.stringify(body) });
    return { status: res.status, type: res.headers.get('content-type'), data: await res.json().catch(() => null) };
  };
  try {
    const { portalKey } = hub.add({ id: 'newco', name: 'New Co' });
    const portal = (await call('POST', '/v1/portal/session', { id: 'newco', key: portalKey })).data.token;
    assert.equal((await call('POST', '/v1/portal/brand', { color: '#123456' })).status, 401, 'only when signed in');
    assert.equal((await call('POST', '/v1/portal/brand', { livery: 'gold' }, portal)).status, 400);
    assert.equal((await call('POST', '/v1/portal/brand', { color: '#123456', livery: 'full' }, portal)).status, 200);
    assert.equal((await call('POST', '/v1/portal/brand/logo', PNG)).status, 401);
    assert.equal((await call('POST', '/v1/portal/brand/logo', PNG, portal)).status, 200);
    const look = partnerBrand('newco', platform.partners.newco);
    assert.equal(look.color, '#123456');
    assert.equal(look.livery, 'full');
    const logo = await call('GET', look.logo);
    assert.equal(logo.status, 200);
    assert.match(logo.type, /^image\//);

    const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'rider', phone: '08030000077' })).data;
    const rider = (await call('POST', '/v1/auth/verify', { role: 'rider', phone: '08030000077', code: demoCode, name: 'Ada' })).data.token;
    await call('POST', '/v1/me/profile', { name: 'Ada', emergencyName: 'Bola', emergencyPhone: '08030000078' }, rider);
    const driver = platform.addDriver({ name: 'Musa Bello', plate: 'AB-1', verified: true, bot: true });
    platform.setPresence(driver.id, { online: true, location: at.wuse2 });
    const quote = (await call('POST', '/v1/quotes', { pickup: at.wuse2, dropoff: at.jabi }, rider)).data;
    const order = (await call('POST', '/v1/orders', { quoteId: quote.id, optionId: 'economy:any' }, rider, { 'idempotency-key': 'o1' })).data;
    platform.respond(driver.id, order.id, true);
    platform.arrived(driver.id, order.id);
    platform.start(driver.id, order.id, platform.order(order.id).pin);
    const { code } = (await call('POST', `/v1/orders/${order.id}/share`, {}, rider)).data;
    const watch = async () => (await call('GET', '/v1/track', null, null, { 'x-track-code': code })).data;
    const live = await watch();
    assert.ok(live.etaMin >= 1 && live.distanceKm > 0 && live.position && live.dropoff.lat);
    for (const secret of ['pin', 'phone', 'fareKobo', order.id]) assert.ok(!JSON.stringify(live).includes(secret), `the link does not give away ${secret}`);
    platform.complete(driver.id, order.id);
    const after = await watch();
    assert.ok(after.endedAt && !after.position && !after.pickup && !after.driver, 'nothing to follow once it has ended');
  } finally {
    server.close();
  }
});

test('every script a page asks for is served, and no app uses the browser’s own yes-or-no box', () => {
  const web = new URL('../../web/', import.meta.url);
  const served = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
  for (const file of readdirSync(web).filter((f) => /\.(js|html)$/.test(f))) {
    const text = readFileSync(new URL(file, web), 'utf8');
    for (const [, path] of text.matchAll(/(?:from |import\(|src=)['"](\/[\w-]+\.js)['"]/g)) assert.ok(served.includes(`'${path}'`), `${file} asks for ${path}`);
    assert.ok(!/\b(window\.)?(confirm|alert|prompt)\(['"`]/.test(text.replace(/if \(!\(await confirm\(/g, '')), `${file} uses a browser box`);
  }
});
