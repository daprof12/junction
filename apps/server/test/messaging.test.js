import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { test } from 'node:test';
import { createMessaging } from '../src/messaging.js';
import { checkSubscription, encrypt, newVapidKeys, vapidHeader } from '../src/push.js';

const b64 = (x) => Buffer.from(x).toString('base64url');
const device = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) } } };
};

test('only the receiving browser can read a notification', () => {
  const { ecdh, auth, sub } = device();
  const body = encrypt(checkSubscription(sub), 'Your driver is here');
  const salt = body.subarray(0, 16);
  const server = body.subarray(21, 86);
  const hkdf = (ikm, s, info, n) => Buffer.from(hkdfSync('sha256', ikm, s, info, n));
  const ikm = hkdf(ecdh.computeSecret(server), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), server]), 32);
  const open = createDecipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  open.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([open.update(body.subarray(86, -16)), open.final()]);
  assert.equal(plain.subarray(0, -1).toString(), 'Your driver is here');
});

test('the sender is signed, and only real push services are called', () => {
  const keys = newVapidKeys();
  const [, token] = vapidHeader('https://fcm.googleapis.com/x', keys, 0).match(/^vapid t=([^,]+)/);
  const [head, claims, signature] = token.split('.');
  const point = Buffer.from(keys.publicKey, 'base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
  const { sub } = device();
  for (const endpoint of ['https://127.0.0.1/x', 'https://evil.example/fcm.googleapis.com', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x']) {
    assert.throws(() => checkSubscription({ ...sub, endpoint }), { code: 'bad_subscription' }, endpoint);
  }
});

test('one conversation per user, with replies, broadcasts and notifications', async () => {
  const sent = [];
  const platform = { drivers: new Map([['d1', { id: 'd1', name: 'Musa' }], ['d2', { id: 'd2', name: 'Ife' }]]), partners: {}, orders: new Map(), incidents: [], now: () => 1 };
  const fleet = { companies: new Map(), audit: [] };
  const messaging = createMessaging({
    platform, fleet, accounts: { accounts: new Map() }, staff: { members: new Map() }, managed: { vendors: new Map() }, env: {},
    push: async (s, message) => { sent.push([s.to, message.body]); return true; },
  });
  messaging.subscribe('driver', 'd1', device().sub);
  messaging.send('driver', 'd1', 'Please upload your licence');
  assert.throws(() => messaging.send('driver', 'nobody', 'Hi'), { code: 'not_found' });
  assert.equal(messaging.mine('driver', 'd1').unread, 1);
  assert.equal(messaging.mine('driver', 'd2').messages.length, 0, 'nobody sees another conversation');
  messaging.read('driver', 'd1');
  assert.equal(messaging.mine('driver', 'd1').unread, 0);

  messaging.reply('driver', 'd1', 'Done');
  assert.equal(messaging.threads().threads[0].unread, 1);
  assert.equal(messaging.conversation('driver', 'd1').messages.length, 2);
  assert.equal(messaging.threads().threads[0].unread, 0);

  assert.deepEqual(messaging.broadcast({ kind: 'driver', text: 'Fuel update' }), { sent: 2 });
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(sent, [['d1', 'Please upload your licence'], ['d1', 'Fuel update']]);

  // The same device signing in as someone else takes the notifications with it.
  messaging.subscribe('driver', 'd2', { ...device().sub });
  assert.equal(messaging.subs.size, 1);
  messaging.erase('driver', 'd2');
  assert.equal(messaging.subs.size, 0);
});
