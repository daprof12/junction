// Notifications: each says what kind it is, a ride request is urgent and short-lived, and the
// person's own sound choices are followed when the app is closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createMessaging } from '../src/messaging.js';
import { newVapidKeys, sendPush } from '../src/push.js';

const device = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
};

test('a ride request is sent at once and is dropped when it is too late to answer', async () => {
  const seen = {};
  for (const type of ['ride', 'call', 'message', 'news']) {
    await sendPush(device(), { title: 'x', body: 'y', type }, newVapidKeys(), Date.now(), async (url, { headers }) => { seen[type] = [headers.ttl, headers.urgency]; return { status: 201 }; });
  }
  assert.deepEqual(seen, { ride: ['15', 'high'], call: ['40', 'high'], message: ['3600', 'high'], news: ['86400', 'normal'] });
});

test('ride events carry their kind', async () => {
  const sent = [];
  const orders = new Map([['o', { id: 'o', riderId: 'r', state: 'SEARCHING', pickup: { label: 'Wuse 2' }, offer: { driverId: 'd' } }]]);
  const messaging = createMessaging({
    platform: { drivers: new Map(), partners: {}, orders, incidents: [], now: () => 1 }, fleet: { companies: new Map(), audit: [] },
    accounts: { accounts: new Map() }, staff: { members: new Map() }, managed: { vendors: new Map() }, env: {},
    push: async (s, m) => { sent.push([s.to, m.type]); return true; },
  });
  const { p256dh, auth } = device();
  const sub = (n) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh, auth } });
  messaging.subscribe('driver', 'd', sub(1));
  messaging.subscribe('rider', 'r', sub(2));
  const once = new Set();
  messaging.watch(once);
  Object.assign(orders.get('o'), { offer: null, state: 'ACCEPTED', driverId: 'd' });
  messaging.watch(once);
  await messaging.notify('rider', 'r', 'Junction', 'Hello');
  assert.deepEqual(sent, [['d', 'ride'], ['r', 'trip'], ['r', 'news']]);
});

async function shown(message, { choices, open = [] } = {}) {
  const heard = {};
  let result;
  const self = {
    location: { origin: 'https://junction.test' }, addEventListener: (name, run) => { heard[name] = run; },
    clients: { matchAll: async () => open.map((path) => ({ url: `https://junction.test${path}`, visibilityState: 'visible' })) },
    registration: { showNotification: async (title, options) => { result = options; } },
  };
  const caches = { open: async () => ({ match: async (path) => (choices?.[path] ? { json: async () => choices[path] } : undefined) }) };
  new Function('self', 'caches', readFileSync(new URL('../../web/sw.js', import.meta.url), 'utf8'))(self, caches);
  let done;
  heard.push({ data: { json: () => message }, waitUntil: (p) => { done = p; } });
  await done;
  return result;
}

test('a closed app follows the choices, and an open one does not sound twice', async () => {
  const choices = { '/alerts/driver': { ride: { silent: false, vibrate: [500] }, message: { silent: true, vibrate: [100] } } };
  const ride = await shown({ type: 'ride', url: '/driver' }, { choices, open: ['/driver'] });
  assert.deepEqual([ride.silent, ride.vibrate, ride.tag, ride.renotify], [undefined, [500], 'ride', true], 'a ride request always makes itself heard');
  const message = await shown({ type: 'message', url: '/driver' }, { choices });
  assert.deepEqual([message.silent, message.vibrate], [true, undefined], 'switched off stays silent, and asks for no vibration with it');
  assert.equal((await shown({ type: 'trip', url: '/rider' }, { open: ['/rider'] })).silent, true);
  assert.equal((await shown({ type: 'trip', url: '/rider' }, { open: ['/driver'] })).silent, undefined);
  assert.equal((await shown({ type: 'sos', url: '/admin' }, { open: ['/admin'] })).silent, undefined, 'the desk is never quietened');
});
