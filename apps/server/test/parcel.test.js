import test from 'node:test';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Documents } from '../src/documents.js';
import { Accounts } from '../src/accounts.js';
import { createApp } from '../src/server.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE, CBD] = PLACES;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(12)]);

test('package photo or video: real media only, seen only by the sender and the courier', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const documents = new Documents(platform);
  const server = createApp({ platform, documents, sessionSecret: 'test', adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = (role, id) => {
    const body = `${role}.${id}.${Date.now() + 60_000}`;
    return `${body}.${createHmac('sha256', 'test').update(body).digest('base64url')}`;
  };
  const call = async (path, who, body, headers = {}) => {
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${who}`, ...headers },
      body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
    });
    return { status: res.status, type: res.headers.get('content-type'), data: res.headers.get('content-type').startsWith('application/json') ? await res.json() : null };
  };
  try {
    const sender = token('rider', 'r1');
    assert.equal((await call('/v1/parcels/media', sender, Buffer.from('<script>'))).data.error.code, 'bad_file');
    const video = await call('/v1/parcels/media', sender, MP4);
    assert.equal(video.data.mime, 'video/mp4');

    const courier = platform.addDriver({ name: 'C', plate: 'AA-1', verified: true, deliveries: true });
    const stranger = platform.addDriver({ name: 'S', plate: 'AA-2', verified: true });
    platform.setPresence(courier.id, { online: true, location: WUSE });
    const quote = (await call('/v1/quotes', sender, { pickup: WUSE, dropoff: CBD, mode: 'delivery' })).data;
    const order = (mediaId) => call('/v1/orders', sender, {
      quoteId: quote.id, optionId: quote.options.find((o) => o.available).optionId,
      parcel: { description: 'Box of books', recipientName: 'Bala', recipientPhone: '08030000000', noProhibitedItems: true, mediaId },
    }, { 'idempotency-key': 'k1' });
    assert.equal((await order(undefined)).data.error.code, 'bad_parcel');
    const other = await call('/v1/parcels/media', token('rider', 'r2'), JPEG);
    assert.equal((await order(other.data.id)).data.error.code, 'bad_parcel');
    const placed = (await order(video.data.id)).data;
    assert.equal(placed.parcel.media, 'video/mp4');

    const path = `/v1/orders/${placed.id}/media`;
    assert.equal((await call(path, sender)).type, 'video/mp4');
    assert.equal((await call(path, token('driver', courier.id))).status, 200);
    assert.equal((await call(path, token('driver', stranger.id))).status, 404);
    assert.equal((await call(path, token('rider', 'r2'))).status, 404);
  } finally {
    server.close();
  }
});

test('car details and photo: the rider sees an approved photo only, and only for their own ride', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const documents = new Documents(platform);
  const server = createApp({ platform, documents, sessionSecret: 'test', adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (path, role, id) => {
    const body = `${role}.${id}.${Date.now() + 60_000}`;
    return fetch(base + path, { headers: { authorization: `Bearer ${body}.${createHmac('sha256', 'test').update(body).digest('base64url')}` } });
  };
  try {
    const d = platform.addDriver({ name: 'C', plate: 'AA-1', verified: true, make: 'Toyota', model: 'Corolla', color: 'Silver' });
    platform.setPresence(d.id, { online: true, location: WUSE });
    const q = platform.quote('r1', { pickup: WUSE, dropoff: CBD });
    const o = platform.createOrder('r1', { quoteId: q.id, optionId: 'economy:any' }, 'k');
    platform.respond(d.id, o.id, true);
    const photo = documents.upload('driver', d.id, { type: 'vehicle_photo' }, JPEG);
    const view = async () => (await (await get(`/v1/orders/${o.id}`, 'rider', 'r1')).json()).driver;
    assert.deepEqual([(await view()).color, (await view()).make, (await view()).photo], ['Silver', 'Toyota', undefined]);
    assert.equal((await get(`/v1/orders/${o.id}/car-photo`, 'rider', 'r1')).status, 404);
    documents.items.get(photo.id).status = 'APPROVED';
    assert.equal((await view()).photo, true);
    assert.equal((await get(`/v1/orders/${o.id}/car-photo`, 'rider', 'r1')).status, 200);
    assert.equal((await get(`/v1/orders/${o.id}/car-photo`, 'rider', 'r2')).status, 404);
    assert.throws(() => documents.upload('driver', d.id, { type: 'vehicle_photo' }, Buffer.from('%PDF-1.4')), (e) => e.code === 'bad_file');
  } finally {
    server.close();
  }
});

test('calls: only the two people on a running ride, and the number only during it', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const accounts = new Accounts(() => Date.now());
  const rider = accounts.verify('rider', '08030000001', accounts.start('rider', '08030000001'), 'Ada');
  const server = createApp({ platform, accounts, sessionSecret: 'test', adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, role, id, body) => {
    const token = `${role}.${id}.${Date.now() + 60_000}`;
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}.${createHmac('sha256', 'test').update(token).digest('base64url')}` },
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const d = platform.addDriver({ name: 'C', plate: 'AA-1', verified: true });
    platform.setPresence(d.id, { online: true, location: WUSE });
    const q = platform.quote(rider.id, { pickup: WUSE, dropoff: CBD });
    const o = platform.createOrder(rider.id, { quoteId: q.id, optionId: 'economy:any' }, 'k');
    const path = `/v1/orders/${o.id}/call`;
    assert.equal((await call(path, 'rider', rider.id)).data.error.code, 'no_call');
    platform.respond(d.id, o.id, true);
    assert.equal((await call(path, 'driver', d.id)).data.contact.phone, '+2348030000001');
    assert.equal((await call(path, 'rider', 'someone-else')).status, 403);
    const { id } = (await call(path, 'rider', rider.id, { offer: 'v=0 offer' })).data;
    assert.equal((await call(path, 'driver', d.id, { offer: 'v=0 offer' })).data.error.code, 'busy');
    assert.equal((await call(path, 'driver', d.id)).data.offer, 'v=0 offer');
    assert.equal((await call(`${path}/answer`, 'rider', rider.id, { callId: id, answer: 'v=0 own' })).status, 409);
    await call(`${path}/answer`, 'driver', d.id, { callId: id, answer: 'v=0 answer' });
    assert.equal((await call(path, 'rider', rider.id)).data.answer, 'v=0 answer');
    await call(`${path}/end`, 'driver', d.id, { callId: id });
    assert.equal((await call(path, 'rider', rider.id)).data.state, 'NONE');
    platform.riderCancel(rider.id, o.id);
    assert.equal((await call(path, 'driver', d.id)).status, 409);
  } finally {
    server.close();
  }
});

test('calls on a shared ride: each passenger with the driver, one at a time, no phone numbers', async () => {
  const platform = new Platform({ partners: demoPartners({}) });
  const accounts = new Accounts(() => Date.now());
  const server = createApp({ platform, accounts, sessionSecret: 'test', adminKey: 'k', requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, role, id, body) => {
    const token = `${role}.${id}.${Date.now() + 60_000}`;
    const res = await fetch(base + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { authorization: `Bearer ${token}.${createHmac('sha256', 'test').update(token).digest('base64url')}` },
    });
    return { status: res.status, data: await res.json() };
  };
  try {
    const d = platform.addDriver({ name: 'C', plate: 'AA-1', verified: true });
    platform.setPresence(d.id, { online: true, location: WUSE });
    // Two shared orders already accepted by the same driver.
    const orders = ['one', 'two'].map((rider) => {
      const q = platform.quote(rider, { pickup: WUSE, dropoff: CBD });
      const o = platform.createOrder(rider, { quoteId: q.id, optionId: 'economy:any' }, rider);
      Object.assign(platform.orders.get(o.id), { shared: true, state: 'ACCEPTED', driverId: d.id, offer: null });
      return o.id;
    });
    const [first, second] = orders.map((id) => `/v1/orders/${id}/call`);
    assert.equal((await call(first, 'driver', d.id)).data.contact.phone, null);
    assert.equal((await call(first, 'rider', 'two')).status, 403);
    const { id } = (await call(first, 'rider', 'one', { offer: 'v=0 offer' })).data;
    assert.equal((await call(second, 'rider', 'two', { offer: 'v=0 offer' })).data.error.code, 'busy');
    assert.equal((await call(second, 'driver', d.id, { offer: 'v=0 offer' })).data.error.code, 'busy');
    await call(`${first}/end`, 'driver', d.id, { callId: id });
    assert.equal((await call(second, 'rider', 'two', { offer: 'v=0 offer' })).status, 200);
  } finally {
    server.close();
  }
});
