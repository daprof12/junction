// Web Push with no outside library: VAPID (RFC 8292) and aes128gcm message encryption (RFC 8291).
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto';
import { AppError } from './domain.js';

// Only real browser push services. A subscription address comes from the client, so anything else
// could be used to make this server call machines it should not.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|web\.push\.apple\.com)$/;
const b64 = (buffer) => Buffer.from(buffer).toString('base64url');
const hkdf = (ikm, salt, info, length) => Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

export function checkSubscription({ endpoint, keys } = {}) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    throw new AppError(400, 'bad_subscription', 'This browser cannot receive notifications');
  }
  const p256dh = Buffer.from(String(keys?.p256dh ?? ''), 'base64url');
  const auth = Buffer.from(String(keys?.auth ?? ''), 'base64url');
  if (url.protocol !== 'https:' || url.port || !PUSH_HOSTS.test(url.hostname) || endpoint.length > 1000 || p256dh.length !== 65 || auth.length !== 16) {
    throw new AppError(400, 'bad_subscription', 'This browser cannot receive notifications');
  }
  return { endpoint: url.href, p256dh: b64(p256dh), auth: b64(auth) };
}

export function newVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64(ecdh.getPublicKey()), privateKey: b64(ecdh.getPrivateKey()) };
}

export function encrypt(subscription, text) {
  const device = Buffer.from(subscription.p256dh, 'base64url');
  const ecdh = createECDH('prime256v1');
  const server = ecdh.generateKeys();
  const salt = randomBytes(16);
  const ikm = hkdf(ecdh.computeSecret(device), Buffer.from(subscription.auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), device, server]), 32);
  const cipher = createCipheriv('aes-128-gcm', hkdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const sealed = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(5);
  header.writeUInt32BE(4096);
  header[4] = server.length;
  return Buffer.concat([salt, header, server, sealed]);
}

export function vapidHeader(endpoint, { publicKey, privateKey }, now) {
  const point = Buffer.from(publicKey, 'base64url');
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: privateKey, x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
  const part = (o) => b64(JSON.stringify(o));
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 43_200, sub: 'mailto:support@junction.example' })}`;
  return `vapid t=${body}.${b64(sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey}`;
}

// Returns false when the browser has dropped the subscription, so it can be forgotten.
// How long a message is worth delivering, in seconds. A ride request that arrives after its 15 seconds only misleads.
const WORTH = { ride: 15, call: 40, trip: 3600, message: 3600, sos: 3600 };

export async function sendPush(subscription, message, keys, now, send = fetch) {
  const res = await send(subscription.endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { authorization: vapidHeader(subscription.endpoint, keys, now), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(WORTH[message.type] ?? 86_400), urgency: WORTH[message.type] ? 'high' : 'normal' },
    body: encrypt(subscription, JSON.stringify(message)),
  });
  return res.status !== 404 && res.status !== 410;
}
