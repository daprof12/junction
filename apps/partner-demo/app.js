// "TestRide": a stand-in for another company's app, so the two-way connection can be tried.
// It only talks to Junction through the signed API, exactly as a real partner would.
//   node apps/partner-demo/app.js      (then open http://localhost:4200)
import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const JUNCTION = process.env.JUNCTION_URL || 'http://127.0.0.1:4173';
const PARTNER = process.env.PARTNER_ID || 'testride';
const SECRET = process.env.TESTRIDE_SECRET || 'testride-local-demo-secret';
const PORT = Number(process.env.PARTNER_PORT) || 4200;
const DRIVER = { ref: 'kola-1', name: 'Kola (TestRide)', plate: 'TR-101-KL', vehicleClass: 'economy', licenceNo: 'TEST-ONLY' };

const PLACES = [
  { id: 'airport', label: 'Abuja Airport', lat: 9.0068, lng: 7.2632 }, { id: 'wuse2', label: 'Wuse 2', lat: 9.0766, lng: 7.4694 },
  { id: 'gwarinpa', label: 'Gwarinpa', lat: 9.1099, lng: 7.4042 }, { id: 'maitama', label: 'Maitama', lat: 9.0923, lng: 7.4964 },
];
const state = { online: false, at: 'airport', elsewhere: false, offers: {}, jobs: {}, sent: {}, log: [], seq: 0, hooks: 0, verified: false, linked: false, problem: '' };

const mac = (ts, method, path, body) => createHmac('sha256', SECRET).update(`${ts}.${method}.${path}.${body}`).digest('hex');
const place = (id) => PLACES.find((x) => x.id === id) ?? PLACES[0];

async function junction(method, path, body) {
  const raw = body ? JSON.stringify(body) : '';
  const ts = Math.floor(Date.now() / 1000);
  const res = await fetch(JUNCTION + path, {
    method, body: raw || undefined,
    headers: { 'x-partner-id': PARTNER, 'x-timestamp': String(ts), 'x-signature': mac(ts, method, path.split('?')[0], raw) },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  return data;
}

const note = (line) => { state.log = [`${new Date().toLocaleTimeString()} ${line}`, ...state.log].slice(0, 30); };

function apply(e) {
  note(`Junction: ${e.type.replaceAll('_', ' ')}${e.partnerRef ? ` (our order ${e.partnerRef})` : ''}`);
  if (e.type === 'offer') state.offers[e.orderId] = { ...e, until: e.at + e.answerWithinSeconds * 1000 };
  else delete state.offers[e.orderId];
  if (e.driverRef === DRIVER.ref && ['accepted', 'arrived', 'started'].includes(e.type)) state.jobs[e.orderId] = e;
  if (['completed', 'cancelled', 'searching_again', 'no_driver'].includes(e.type)) delete state.jobs[e.orderId];
  if (e.partnerRef) state.sent[e.orderId] = { ...state.sent[e.orderId], ...e, orderId: e.orderId };
}

const heartbeat = () => junction('POST', `/v1/partner/drivers/${DRIVER.ref}/presence`, { online: state.online, busy: state.elsewhere, location: place(state.at) });

let beat = 0;
async function sync() {
  try {
    if (!state.linked) {
      state.verified = (await junction('POST', '/v1/partner/drivers', DRIVER)).verified;
      state.linked = true;
      note('Connected to Junction and registered our driver');
    }
    for (const e of await junction('GET', `/v1/partner/events?after=${state.seq}`)) {
      state.seq = e.seq;
      apply(e);
    }
    // Junction forgets drivers it has not heard from for a minute.
    if (state.online && ++beat % 15 === 0) await heartbeat();
    if (!state.verified && beat % 3 === 0) state.verified = (await junction('POST', '/v1/partner/drivers', DRIVER)).verified;
    if (!state.verified) beat += 1;
    state.problem = '';
  } catch (e) {
    state.problem = e.message === 'fetch failed' ? `Cannot reach Junction at ${JUNCTION}` : e.message;
    state.linked = false;
    state.seq = 0;
  }
  setTimeout(sync, 1000);
}

async function action(b) {
  const job = (path, extra) => junction('POST', `/v1/partner/orders/${encodeURIComponent(b.orderId)}/${path}`, { driverRef: DRIVER.ref, ...extra });
  if (b.do === 'online') {
    state.online = !!b.value;
    state.at = place(b.at).id;
    return heartbeat();
  }
  if (b.do === 'elsewhere') {
    state.elsewhere = !!b.value;
    return heartbeat();
  }
  if (b.do === 'accept' || b.do === 'decline') {
    await job('respond', { accept: b.do === 'accept' });
    delete state.offers[b.orderId];
    return null;
  }
  if (b.do === 'arrived') return job('arrived');
  if (b.do === 'start') return job('start', { pin: b.pin });
  if (b.do === 'complete') return job('complete', { code: b.pin });
  if (b.do === 'cancel') return job('cancel');
  if (b.do === 'order') {
    const [from, to] = [place(b.from), place(b.to)];
    const ref = `TR-${Date.now()}`;
    const km = Math.hypot((to.lat - from.lat) * 111, (to.lng - from.lng) * 110) * 1.35;
    // Our own price; Junction accepts it only if it is close to its fare for the trip.
    const guess = Math.round((50_000 + km * 22_000 + (km / 32) * 60 * 3_000) / 5_000) * 5_000;
    const o = await junction('POST', '/v1/partner/orders', { partnerRef: ref, pickup: from, dropoff: to, vehicleClass: 'economy', fareKobo: Math.max(guess, 150_000) });
    state.sent[o.id] = { orderId: o.id, partnerRef: ref, order: o };
    note(`We sent Junction order ${ref}`);
    return null;
  }
  throw new Error('Unknown action');
}

createServer(async (req, res) => {
  const send = (status, type, data) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(data);
  };
  try {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 32_768) return send(413, 'text/plain', 'Too large');
    }
    // Junction's messages: trusted only when the signature is ours.
    if (req.method === 'POST' && req.url === '/hooks') {
      const given = Buffer.from(String(req.headers['x-signature'] || ''));
      const expected = Buffer.from(mac(req.headers['x-timestamp'], 'POST', '/hooks', raw));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return send(401, 'text/plain', 'Bad signature');
      state.hooks += 1;
      return send(200, 'text/plain', 'ok');
    }
    // Only this computer's own page may use these.
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return send(403, 'text/plain', 'Wrong host');
    if (req.method === 'GET' && req.url === '/') return send(200, 'text/html', await readFile(new URL('page.html', import.meta.url)));
    if (req.method === 'GET' && req.url === '/page.js') return send(200, 'text/javascript', await readFile(new URL('page.js', import.meta.url)));
    if (req.method === 'GET' && req.url === '/state') {
      // For orders we sent, ask Junction for the PIN our customer needs.
      for (const s of Object.values(state.sent)) {
        if (!['COMPLETED', 'CANCELLED', 'NO_DRIVER'].includes(s.order?.state)) s.order = await junction('GET', `/v1/partner/orders/${s.orderId}`).catch(() => s.order);
      }
      return send(200, 'application/json', JSON.stringify({ ...state, driver: DRIVER, places: PLACES, now: Date.now() }));
    }
    if (req.method === 'POST' && req.url === '/action') {
      if (req.headers['content-type'] !== 'application/json') return send(415, 'text/plain', 'JSON only');
      await action(JSON.parse(raw));
      return send(200, 'application/json', '{"ok":true}');
    }
    send(404, 'text/plain', 'Not found');
  } catch (e) {
    send(400, 'application/json', JSON.stringify({ error: e.message }));
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`TestRide partner app on http://localhost:${PORT}, connected to ${JUNCTION}`);
  sync();
});
