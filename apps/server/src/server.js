// HTTP API, partner signature check and static files. No third-party packages.
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { AppError } from './domain.js';
import { Platform } from './platform.js';
import { Fleet } from './fleet.js';
import { Campaigns } from './campaigns.js';
import { Accounts } from './accounts.js';
import { Trips } from './trips.js';
import { Documents, MAX_BYTES, diskFiles } from './documents.js';
import { profileRoutes } from './profile-routes.js';
import { createStore } from './store.js';
import { Pool } from './pool.js';
import { poolRoutes } from './pool-routes.js';
import { Ops } from './ops.js';
import { Managed } from './managed.js';
import { managedRoutes } from './managed-routes.js';
import { describe, search } from './geo.js';
import { PartnerHub, sign } from './partners.js';
import { partnerRoutes } from './partner-routes.js';
import { accountRoutes } from './account-routes.js';
import { fleetRoutes } from './fleet-routes.js';
import { createAssistant } from './assistant.js';
import { PLACES, demoPartners, runBots, seedBots, seedCompany } from './demo.js';

const WEB = new URL('../../web/', import.meta.url);
const STATIC = {
  '/': ['index.html', 'text/html'], '/rider': ['rider.html', 'text/html'], '/driver': ['driver.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'], '/common.js': ['common.js', 'text/javascript'],
  '/rider.js': ['rider.js', 'text/javascript'], '/driver.js': ['driver.js', 'text/javascript'],
  '/company': ['company.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/company.js': ['company.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'],
  '/widgets.js': ['widgets.js', 'text/javascript'],
  '/map.js': ['map.js', 'text/javascript'],
  '/account.js': ['account.js', 'text/javascript'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/shared.js': ['shared.js', 'text/javascript'],
  '/ops.js': ['ops.js', 'text/javascript'],
  '/ops-fleet.js': ['ops-fleet.js', 'text/javascript'],
  '/service': ['service.html', 'text/html'], '/service.js': ['service.js', 'text/javascript'],
  '/address.js': ['address.js', 'text/javascript'],
  '/partner': ['partner.html', 'text/html'], '/partner.js': ['partner.js', 'text/javascript'],
  '/track': ['track.html', 'text/html'], '/track.js': ['track.js', 'text/javascript'],
};
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export { sign };

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 32_768) throw new AppError(413, 'too_large', 'Request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Without DOCUMENT_KEY a key is made once and kept beside the data. That protects a copied
// uploads folder, not a copied data folder.
function localKey(path) {
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, randomBytes(32).toString('base64url'), { mode: 0o600 });
  }
  return readFileSync(path, 'utf8').trim();
}

export function createPool(platform, accounts, documents) {
  return new Pool(platform, (riderId) => {
    const account = accounts.forSubject('rider', riderId);
    return account && { name: account.name, verified: documents.missing('rider', riderId).length === 0 };
  });
}

export function createApp({
  platform, fleet = new Fleet(platform), campaigns = new Campaigns(fleet), assistant = createAssistant(), adminKey = null,
  accounts = new Accounts(() => platform.now()), trips = new Trips(platform, fleet, campaigns), save = () => {},
  documents = new Documents(platform), requireDocuments = true,
  sessionSecret = randomBytes(32), demoLogin = true, pool = createPool(platform, accounts, documents),
  hub = new PartnerHub(platform), managed = new Managed(platform, fleet),
}) {
  documents.fleetHolds = (driverId) => managed.isManagedDriver(driverId);
  managed.phoneOf = (driverId) => accounts.forSubject('driver', driverId)?.phone ?? null;
  if (requireDocuments) {
    // Also covers anyone approved before documents were required. Partners vouch for their own.
    const expired = platform.blocker;
    platform.blocker = (d) => expired?.(d) ?? (!d.bot && !d.viaPartnerApi && documents.missing('driver', d.id).length
      ? 'Upload your documents and wait for approval before going online' : null);
    fleet.blocker = (companyId) => (documents.missing('company', companyId).length
      ? 'Upload your company documents and wait for approval (Settings)' : null);
  }
  const ops = new Ops(platform, fleet, documents, (role, id) => accounts.forSubject(role, id)?.phone ?? null, hub);
  hub.restore();
  const signInLog = (action) => fleet.audit.push({ action, kind: 'operations desk', id: null, reason: '', at: platform.now() });
  let adminFailures = [];
  function checkAdminKey(key) {
    adminFailures = adminFailures.filter((t) => platform.now() - t < 600_000);
    if (adminFailures.length >= 10) throw new AppError(429, 'too_many', 'Too many attempts, try again later');
    if (!adminKey || !safeEqual(key ?? '', adminKey)) {
      adminFailures.push(platform.now());
      signInLog('failed sign-in to');
      throw new AppError(401, 'unauthorised', 'Wrong admin key');
    }
    signInLog('signed in to');
  }

  const mac = (s) => createHmac('sha256', sessionSecret).update(s).digest('base64url');
  const SESSION_MS = 30 * 86_400_000;
  const tokenFor = (role, id) => {
    const body = `${role}.${id}.${platform.now() + SESSION_MS}`;
    return `${body}.${mac(body)}`;
  };

  function session(req, ...roles) {
    const [role, id, expires, tag] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
    if (!tag || !safeEqual(tag, mac(`${role}.${id}.${expires}`)) || Number(expires) < platform.now()) {
      throw new AppError(401, 'unauthorised', 'Sign in again');
    }
    if (role === 'staff') {
      // Looked up every time, so a removed staff member loses access immediately.
      const account = accounts.byId(id);
      if (!account?.subjectId) throw new AppError(401, 'unauthorised', 'Sign in again');
      if (!roles.includes('company')) throw new AppError(403, 'forbidden', 'Wrong account type');
      return { role: 'company', id: account.subjectId, staffRole: account.staffRole ?? 'owner', actor: account.phone };
    }
    if (accounts.deleted.has(id)) throw new AppError(401, 'unauthorised', 'This account was deleted');
    if (!roles.includes(role)) throw new AppError(403, 'forbidden', 'Wrong account type');
    return { role, id, staffRole: role === 'company' ? 'owner' : undefined, actor: role === 'company' ? 'owner' : undefined };
  }

  function verifySignature(req, path, raw) {
    const id = req.headers['x-partner-id'];
    const ts = Number(req.headers['x-timestamp']);
    const p = Object.hasOwn(platform.partners, id) ? platform.partners[id] : null;
    const fresh = Math.abs(platform.now() / 1000 - ts) <= 300;
    if (!p?.secret || !fresh || !safeEqual(req.headers['x-signature'] || '', sign(p.secret, ts, req.method, path, raw))) {
      throw new AppError(401, 'bad_signature', 'Partner authentication failed');
    }
    if (p.suspended) throw new AppError(403, 'suspended', 'This partner is suspended');
    p.lastSeen = platform.now();
    return id;
  }

  // Adds who else is in the car to a shared ride.
  const rideView = (order, role) => {
    const view = platform.view(order, role);
    if (order.shared && role === 'rider') view.pool = pool.riderView(order);
    return view;
  };

  // Shows the driver what their company plan takes from this fare, before they accept.
  function withPlan(driverId) {
    pool.tick();
    const state = platform.driverState(driverId);
    state.shared = pool.driverView(driverId);
    if (state.shared.request) state.shared.request.net = platform.preview(platform.order(state.shared.request.orderId), platform.driver(driverId)).driverNet - fleet.commissionFor(driverId, state.shared.request.fareKobo);
    if (state.offer) state.offer.planCommissionKobo = fleet.commissionFor(driverId, state.offer.fareKobo);
    state.unrated = trips.pendingRating(driverId);
    const d = platform.driver(driverId);
    Object.assign(state.driver, { features: d.features, deliveries: d.deliveries, companyVehicle: !!fleet.activeContract(driverId) });
    return state;
  }

  // New drivers wait for review. Company membership only comes through an approved contract.
  function createDriver(body) {
    const d = platform.addDriver({
      name: body.name, plate: body.plate, vehicleClass: body.vehicleClass, ev: body.ev, rangeKm: body.rangeKm,
      hasVehicle: body.needsVehicle !== true, features: body.features, deliveries: body.deliveries,
      licenceNo: body.licenceNo, ninLast4: body.ninLast4, verified: false,
      partnerId: platform.partners[body.partnerId]?.secret && !platform.testing(body.partnerId) ? body.partnerId : null,
    });
    if (!d.licenceNo || d.ninLast4.length !== 4) {
      platform.drivers.delete(d.id);
      throw new AppError(400, 'missing_field', 'Licence number and last 4 digits of NIN are required');
    }
    return d;
  }

  // Records which staff member changed what.
  function logStaff(req, path) {
    if (req.method !== 'POST' || !path.startsWith('/v1/company/')) return;
    const who = session(req, 'company');
    fleet.activity.push({ companyId: who.id, by: who.actor, action: path.replace('/v1/company/', '').replace(/\/[\w-]{36}/g, ''), at: platform.now() });
  }

  async function readFileBody(req) {
    const tooLarge = () => new AppError(413, 'too_large', 'The file must be 5 MB or smaller');
    if (Number(req.headers['content-length']) > MAX_BYTES) throw tooLarge();
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BYTES) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function api(req, path, query) {
    if (req.method === 'POST' && path === '/v1/documents') {
      const who = session(req, 'rider', 'driver', 'company');
      if (who.role === 'rider' && !accounts.forSubject('rider', who.id)) throw new AppError(403, 'sign_in', 'Sign in with your phone number first');
      if (who.role === 'company' && !['owner', 'manager'].includes(who.staffRole)) throw new AppError(403, 'forbidden', 'Your role cannot upload documents');
      const doc = documents.upload(who.role, who.id, { type: query.get('type'), expiresOn: query.get('expires') }, await readFileBody(req));
      return { id: doc.id, status: doc.status };
    }
    const raw = req.method === 'POST' ? await readBody(req) : '';
    let body = {};
    if (raw) {
      try { body = JSON.parse(raw); } catch { throw new AppError(400, 'bad_json', 'Body is not valid JSON'); }
      if (!body || typeof body !== 'object') throw new AppError(400, 'bad_json', 'Body must be an object');
    }
    const route = `${req.method} ${path}`;
    let m;

    if (route === 'GET /v1/places') return PLACES;
    if (route === 'GET /v1/places/search') return search(query.get('q'));
    if (route === 'GET /v1/places/at') return describe(Number(query.get('lat') ?? NaN), Number(query.get('lng') ?? NaN));

    // DEMO ONLY: no identity check. Production uses phone OTP and document review.
    if (route === 'POST /v1/sessions') {
      if (!demoLogin) throw new AppError(404, 'not_found', 'Not found');
      if (body.role === 'rider') return { token: tokenFor('rider', randomUUID()) };
      if (body.role === 'driver') {
        const d = createDriver(body);
        return { token: tokenFor('driver', d.id), driverId: d.id };
      }
      throw new AppError(400, 'bad_role', 'role must be rider or driver');
    }

    platform.tick();
    pool.tick();

    const trackCode = req.headers['x-track-code'];
    const together = await poolRoutes({ req, path, body, platform, pool, session, mac, safeEqual, trackCode });
    if (together !== undefined) {
      pool.tick();
      return together;
    }

    // Comes first: it stops a car owner changing what our team is managing.
    const team = await managedRoutes({ req, path, body, managed, session, tokenFor });
    if (team !== undefined) return team;

    const person = await profileRoutes({ req, path, body, platform, fleet, accounts, documents, session, places: PLACES });
    if (person !== undefined) {
      logStaff(req, path);
      return person;
    }

    const outside = await partnerRoutes({ req, path, query, body, raw, platform, hub, session, tokenFor, verifySignature });
    if (outside !== undefined) return outside;

    const own = await accountRoutes({ req, path, body, platform, fleet, accounts, trips, session, tokenFor, createDriver, demoLogin });
    if (own !== undefined) return own;

    const extra = await fleetRoutes({ req, path, body, platform, fleet, campaigns, trips, documents, requireDocuments, accounts, ops, assistant, session, tokenFor, checkAdminKey });
    if (extra !== undefined) {
      logStaff(req, path);
      return extra;
    }

    if (route === 'POST /v1/quotes') return platform.quote(session(req, 'rider').id, body);
    if (route === 'POST /v1/orders') {
      const { id } = session(req, 'rider');
      return platform.view(platform.createOrder(id, body, req.headers['idempotency-key']), 'rider');
    }
    if ((m = path.match(/^\/v1\/orders\/([\w-]+)(?:\/(\w+))?$/))) {
      const [, orderId, action] = m;
      const who = session(req, 'rider', 'driver');
      const order = platform.order(orderId);
      const mine = who.role === 'rider' ? order.riderId === who.id : order.driverId === who.id;
      if (!mine) throw new AppError(403, 'not_yours', 'Not your ride');
      if (req.method === 'GET' && !action) return rideView(order, who.role);
      if (req.method === 'POST') {
        if (action === 'sos') return platform.sos(order, who.role, body.location);
        if (action === 'price' && who.role === 'rider') return platform.view(platform.raisePrice(who.id, orderId, body.offerKobo), 'rider');
        if (action === 'cancel') {
          const result = who.role === 'rider' ? platform.riderCancel(who.id, orderId) : platform.driverCancel(who.id, orderId);
          pool.tick();
          return rideView(result, who.role);
        }
        if (who.role === 'driver') {
          if (action === 'arrived') return platform.view(platform.arrived(who.id, orderId), 'driver');
          if (action === 'start') return platform.view(platform.start(who.id, orderId, body.pin), 'driver');
          if (action === 'complete') return platform.view(platform.complete(who.id, orderId, body.code), 'driver');
        }
      }
    }
    if ((m = path.match(/^\/v1\/drivers\/me\/(state|presence)$/))) {
      const { id } = session(req, 'driver');
      if (route === 'POST /v1/drivers/me/presence') platform.setPresence(id, body);
      else if (route === 'GET /v1/drivers/me/state') platform.touch(id);
      else throw new AppError(404, 'not_found', 'Not found');
      return withPlan(id);
    }
    if ((m = path.match(/^\/v1\/drivers\/me\/offers\/([\w-]+)$/)) && req.method === 'POST') {
      const { id } = session(req, 'driver');
      platform.respond(id, m[1], body.accept === true);
      return withPlan(id);
    }

    throw new AppError(404, 'not_found', 'Not found');
  }

  return createServer(async (req, res) => {
    const send = (status, type, data) => {
      res.writeHead(status, { ...HEADERS, 'content-type': `${type}; charset=utf-8` });
      res.end(data);
    };
    try {
      const url = new URL(req.url, 'http://local');
      const path = url.pathname;
      if (path === '/healthz') return send(200, 'application/json', '{"ok":true}');
      if (req.method === 'GET' && Object.hasOwn(STATIC, path)) {
        const [file, type] = STATIC[path];
        return send(200, type, await readFile(fileURLToPath(new URL(file, WEB))));
      }
      let m;
      if (req.method === 'GET' && (m = path.match(/^\/v1\/documents\/([\w-]+)$/))) {
        const who = session(req, 'rider', 'driver', 'company', 'admin');
        const file = documents.open(who.role, who.id, m[1]);
        res.writeHead(200, { ...HEADERS, 'content-type': file.mime, 'content-disposition': 'attachment' });
        return res.end(file.bytes);
      }
      const result = JSON.stringify(await api(req, path, url.searchParams));
      if (req.method === 'POST') save();
      send(200, 'application/json', result);
    } catch (err) {
      const known = err instanceof AppError;
      if (!known) console.error(err);
      send(known ? err.status : 500, 'application/json', JSON.stringify({
        error: { code: known ? err.code : 'internal', message: known ? err.message : 'Something went wrong' },
      }));
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const demo = process.argv.includes('--demo');
  const host = process.env.HOST || '127.0.0.1';
  const partners = demoPartners();
  // The test partner app (apps/partner-demo) uses a known key, so it exists only for a local demo.
  if (demo && host === '127.0.0.1') {
    partners.testride = { name: 'TestRide (test partner)', secret: process.env.TESTRIDE_SECRET || 'testride-local-demo-secret', supplyBps: 500, demandBps: 500, webhookUrl: 'http://127.0.0.1:4200/hooks', fixedSecret: true };
  }
  const platform = new Platform({ partners });
  const fleet = new Fleet(platform);
  const campaigns = new Campaigns(fleet);
  const accounts = new Accounts(() => platform.now());
  const trips = new Trips(platform, fleet, campaigns);
  // DATA_FILE='' keeps everything in memory.
  const file = process.env.DATA_FILE ?? fileURLToPath(new URL('../../../data/junction.json', import.meta.url));
  const documents = new Documents(platform, file ? diskFiles(join(dirname(file), 'uploads'), process.env.DOCUMENT_KEY || localKey(join(dirname(file), 'document.key'))) : undefined);
  const pool = createPool(platform, accounts, documents);
  const hub = new PartnerHub(platform, file ? process.env.DOCUMENT_KEY || localKey(join(dirname(file), 'document.key')) : undefined);
  const managed = new Managed(platform, fleet);
  const store = file ? createStore(file, { platform, fleet, campaigns, accounts, trips, documents, pool, hub, managed }) : null;
  const restored = store?.load() ?? false;
  if (demo && !restored) {
    seedBots(platform);
    seedCompany(fleet);
  }
  if (demo) managed.seedDemo();
  // Demo bots saved before shared rides existed would otherwise never take one.
  for (const d of platform.drivers.values()) if (demo && d.bot) d.shared ??= ['economy', 'comfort', 'keke'].includes(d.vehicleClass);
  const save = () => store?.save();
  setInterval(save, 5000).unref();
  process.on('SIGINT', () => { save(); process.exit(0); });
  const adminKey = process.env.ADMIN_KEY || randomBytes(9).toString('base64url');
  setInterval(() => {
    platform.tick();
    pool.tick();
    if (demo) runBots(platform, pool);
    hub.deliver().catch((e) => console.error(e));
  }, 1000).unref();
  const port = Number(process.env.PORT) || 4173;
  // Local only by default: the demo login must not be reachable from a network.
  createApp({ platform, fleet, campaigns, accounts, trips, documents, pool, hub, managed, save, adminKey, sessionSecret: process.env.SESSION_SECRET || randomBytes(32) }).listen(port, host, () => {
    console.log(`Junction on http://localhost:${port}${demo ? ' (demo drivers on)' : ''}`);
    if (!process.env.ADMIN_KEY) console.log(`Admin key for this run: ${adminKey}`);
  });
}
