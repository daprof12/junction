// HTTP API, partner signature check and static files. No third-party packages.
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createBackups } from './backups.js';
import { createReports } from './reports.js';
import { Settings } from './settings.js';
import { settingsRoutes } from './settings-routes.js';
import { AppError, assertPoint, defaultTariff } from './domain.js';
import { Platform } from './platform.js';
import { Fleet } from './fleet.js';
import { Campaigns } from './campaigns.js';
import { Accounts } from './accounts.js';
import { Trips } from './trips.js';
import { Documents, MAX_BYTES, MAX_VIDEO_BYTES, diskFiles } from './documents.js';
import { createCalls } from './calls.js';
import { profileRoutes, staffMay } from './profile-routes.js';
import { createStore } from './store.js';
import { signUpSteps } from './signup.js';
import { brandOf } from './brands.js';
import { areaFor, OWNER, Staff } from './staff.js';
import { createUsers } from './users.js';
import { Wallet } from './wallet.js';
import { paystackWebhook, walletRoutes } from './wallet-routes.js';
import { createPaystack } from './paystack.js';
import { Pool } from './pool.js';
import { poolRoutes } from './pool-routes.js';
import { Ops } from './ops.js';
import { Managed } from './managed.js';
import { managedRoutes } from './managed-routes.js';
import { describe, search } from './geo.js';
import { Roads } from './roads.js';
import { mapFiles, packWay } from './map-files.js';
import { PartnerHub, sign } from './partners.js';
import { Integrations } from './integrations.js';
import { createMatching } from './matching.js';
import { createNews } from './news.js';
import { addressOf, createLimiter } from './limits.js';
import { createOwnerReport } from './owner-report.js';
import { areaOfPoint } from './regions.js';
import { createMessaging } from './messaging.js';
import { createSafety } from './safety.js';
import { createSettling } from './settling.js';
import { createSignUps } from './signups.js';
import { inboxRoutes } from './inbox-routes.js';
import { deskRoutes } from './desk-routes.js';
import { createVendorDesk } from './vendors.js';
import { apiCompany, integrationRoutes } from './integration-routes.js';
import { partnerRoutes } from './partner-routes.js';
import { accountRoutes } from './account-routes.js';
import { fleetRoutes } from './fleet-routes.js';
import { createAssistant } from './assistant.js';
import { PLACES, demoPartners, runBots, seedBots, seedCompany, seedRentPlan, DEMO_LOOKS } from './demo.js';

const WEB = new URL('../../web/', import.meta.url);
const STATIC = {
  '/signup.js': ['signup.js', 'text/javascript'],
  '/config.js': ['config.js', 'text/javascript'], '/ops-settings.js': ['ops-settings.js', 'text/javascript'], '/ops-reports.js': ['ops-reports.js', 'text/javascript'], '/ops-search.js': ['ops-search.js', 'text/javascript'],
  '/terms': ['terms.html', 'text/html'], '/terms.js': ['terms.js', 'text/javascript'],
  '/charts.js': ['charts.js', 'text/javascript'], '/plans.js': ['plans.js', 'text/javascript'],
  '/trips.js': ['trips.js', 'text/javascript'], '/earnings.js': ['earnings.js', 'text/javascript'], '/ops-signups.js': ['ops-signups.js', 'text/javascript'],
  '/ops-ui.js': ['ops-ui.js', 'text/javascript'], '/ops-safety.js': ['ops-safety.js', 'text/javascript'],
  '/connect.js': ['connect.js', 'text/javascript'],
  '/car3d.js': ['car3d.js', 'text/javascript'], '/cargl.js': ['cargl.js', 'text/javascript'], '/livery.js': ['livery.js', 'text/javascript'], '/confirm.js': ['confirm.js', 'text/javascript'], '/gps.js': ['gps.js', 'text/javascript'],
  '/ops-team.js': ['ops-team.js', 'text/javascript'],
  '/wallet.js': ['wallet.js', 'text/javascript'],
  '/company-signup.js': ['company-signup.js', 'text/javascript'], '/company-core.js': ['company-core.js', 'text/javascript'],
  '/company-cars.js': ['company-cars.js', 'text/javascript'], '/company-drivers.js': ['company-drivers.js', 'text/javascript'],
  '/company-offers.js': ['company-offers.js', 'text/javascript'], '/company-money.js': ['company-money.js', 'text/javascript'],
  '/': ['index.html', 'text/html'], '/rider': ['rider.html', 'text/html'], '/driver': ['driver.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'], '/common.js': ['common.js', 'text/javascript'],
  '/rider.js': ['rider.js', 'text/javascript'], '/driver.js': ['driver.js', 'text/javascript'],
  '/company': ['company.html', 'text/html'], '/admin': ['admin.html', 'text/html'],
  '/company.js': ['company.js', 'text/javascript'], '/admin.js': ['admin.js', 'text/javascript'],
  '/widgets.js': ['widgets.js', 'text/javascript'], '/care.js': ['care.js', 'text/javascript'], '/ops-care.js': ['ops-care.js', 'text/javascript'], '/handover.js': ['handover.js', 'text/javascript'],
  '/map.js': ['map.js', 'text/javascript'], '/streets.js': ['streets.js', 'text/javascript'],
  '/car.js': ['car.js', 'text/javascript'],
  '/icons.js': ['icons.js', 'text/javascript'],
  '/design': ['design.html', 'text/html'],
  '/install.js': ['install.js', 'text/javascript'], '/offline': ['offline.html', 'text/html'], '/offline.js': ['offline.js', 'text/javascript'],
  '/icons/badge.png': ['icons/badge.png', 'image/png'],
  ...Object.fromEntries(['rider', 'driver', 'company', 'admin'].flatMap((app) => [
    [`/${app}.webmanifest`, [`${app}.webmanifest`, 'application/manifest+json']],
    ...['192', '512', 'mask', 'apple'].map((size) => [`/icons/${app}-${size}.png`, [`icons/${app}-${size}.png`, 'image/png']]),
  ])),
  '/launch.js': ['launch.js', 'text/javascript'], '/welcome.js': ['welcome.js', 'text/javascript'],
  '/alert.js': ['alert.js', 'text/javascript'],
  '/sounds.js': ['sounds.js', 'text/javascript'],
  '/call.js': ['call.js', 'text/javascript'],
  '/account.js': ['account.js', 'text/javascript'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/shared.js': ['shared.js', 'text/javascript'],
  '/ops.js': ['ops.js', 'text/javascript'],
  '/ops-fleet.js': ['ops-fleet.js', 'text/javascript'],
  '/ops-vendors.js': ['ops-vendors.js', 'text/javascript'],
  '/ops-messages.js': ['ops-messages.js', 'text/javascript'],
  '/ops-shell.js': ['ops-shell.js', 'text/javascript'],
  '/ops-dashboard.js': ['ops-dashboard.js', 'text/javascript'],
  '/ops-profile.js': ['ops-profile.js', 'text/javascript'],
  '/messaging.js': ['messaging.js', 'text/javascript'],
  '/complete.js': ['complete.js', 'text/javascript'],
  '/sw.js': ['sw.js', 'text/javascript'],
  '/service': ['service.html', 'text/html'], '/service.js': ['service.js', 'text/javascript'],
  '/address.js': ['address.js', 'text/javascript'],
  '/partner': ['partner.html', 'text/html'], '/partner.js': ['partner.js', 'text/javascript'],
  '/track': ['track.html', 'text/html'], '/track.js': ['track.js', 'text/javascript'],
};
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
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
  hub = new PartnerHub(platform), managed = new Managed(platform, fleet), staff = new Staff(platform), wallet = new Wallet(platform, fleet, managed), paystack = null, publicUrl = '', messaging,
  integrations = new Integrations(platform, fleet), saveNow = save, settings = new Settings(platform, { wallet, documents, accounts, staff }),
  about = {}, backups = null,
}) {
  staff.phoneOf = (role, id) => (role === 'rider' ? accounts.byId(id) : accounts.forSubject(role, id))?.phone ?? fleet.companies.get(id)?.phone ?? null;
  const matching = createMatching({ platform, fleet });
  const safety = createSafety({ platform, fleet, accounts, documents, phoneOf: staff.phoneOf });
  messaging ??= createMessaging({ platform, fleet, accounts, staff, managed });
  const signUps = createSignUps({ platform, fleet, documents, requireDocuments, accounts, managed, matching, messaging });
  const settling = createSettling({ platform, fleet, phoneOf: staff.phoneOf });
  const calls = createCalls(platform, accounts);
  createNews({ platform, fleet, managed, staff, messaging, settling, pool, calls });
  const owner = createOwnerReport({ platform, fleet, campaigns, managed });
  const vendorDesk = createVendorDesk(managed, fleet, platform);
  const users = createUsers({ platform, accounts, staff, documents, fleet, trips, wallet });
  const unblocked = platform.blocker;
  platform.blocker = (d) => {
    const s = staff.suspension('driver', d.id);
    return s ? `Your account is suspended: ${s.reason}. Contact support.` : unblocked?.(d);
  };
  documents.fleetHolds = (driverId) => !!managed.papersFrom(driverId);
  documents.companyType = (id) => fleet.companies.get(id)?.type;
  platform.brandOf = (driver) => brandOf(driver, { platform, fleet, managed });
  managed.phoneOf = (driverId) => accounts.forSubject('driver', driverId)?.phone ?? null;
  fleet.phoneOf = managed.phoneOf;
  fleet.areaOf = areaOfPoint;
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
  const reports = createReports({ platform, accounts, fleet });
  const signInLog = (action) => fleet.audit.push({ action, kind: 'operations desk', id: null, reason: '', at: platform.now() });
  const now = () => platform.now();
  // Counted for each address, so a stranger guessing keys cannot lock our own team out.
  const guesses = createLimiter({ max: 10, windowMs: 600_000, now });
  const codes = createLimiter({ max: 40, windowMs: 600_000, now, message: 'Too many codes requested. Wait 10 minutes.' });
  // A sign-in with a key: wrong ones are counted.
  const ways = createLimiter({ max: 900, windowMs: 60_000, now, message: 'Too many routes asked for. Wait a minute.' });
  const guarded = (req, desk, signIn) => {
    const key = `${desk}:${addressOf(req)}`;
    guesses.check(key);
    try {
      return signIn();
    } catch (e) {
      if (e.status === 401) guesses.add(key);
      throw e;
    }
  };
  function checkAdminKey(key) {
    const member = adminKey && safeEqual(key ?? '', adminKey) ? OWNER : staff.signIn(key);
    if (!member) {
      signInLog('failed sign-in to');
      throw new AppError(401, 'unauthorised', 'Wrong access key');
    }
    signInLog('signed in to');
    fleet.audit.at(-1).by = member.name;
    return member;
  }

  const mac = (s) => createHmac('sha256', sessionSecret).update(s).digest('base64url');
  const SESSION_MS = 30 * 86_400_000;
  const tokenFor = (role, id) => {
    const body = `${role}.${id}.${platform.now() + SESSION_MS}`;
    return `${body}.${mac(body)}`;
  };

  const signInStaff = (key) => {
    const member = checkAdminKey(key);
    return tokenFor('admin', member === OWNER ? OWNER.id : `${member.id}~${member.version}`);
  };

  // A suspended company may still ask for help and sign out.
  function companyMay(req, id) {
    const s = req.method === 'POST' && !/^\/v1\/(tickets|session\/end)/.test(req.url) && staff.suspension('company', id);
    if (s) throw new AppError(403, 'suspended', `Your company is suspended: ${s.reason}. Contact support.`);
  }

  function session(req, ...roles) {
    const [role, id, expires, tag] = (req.headers.authorization || '').replace(/^Bearer /, '').split('.');
    if (!tag || !safeEqual(tag, mac(`${role}.${id}.${expires}`)) || Number(expires) < platform.now()) {
      throw new AppError(401, 'unauthorised', 'Sign in again');
    }
    if (accounts.signedOut(`${role}.${id}`, tag, Number(expires) - SESSION_MS)) throw new AppError(401, 'unauthorised', 'Sign in again');
    if (role === 'staff') {
      // Looked up every time, so a removed staff member loses access immediately.
      const account = accounts.byId(id);
      if (!account?.subjectId) throw new AppError(401, 'unauthorised', 'Sign in again');
      if (!roles.includes('company')) throw new AppError(403, 'forbidden', 'Wrong account type');
      companyMay(req, account.subjectId);
      return { role: 'company', id: account.subjectId, staffRole: account.staffRole ?? 'owner', actor: account.phone };
    }
    if (accounts.deleted.has(id)) throw new AppError(401, 'unauthorised', 'This account was deleted');
    if (!roles.includes(role)) throw new AppError(403, 'forbidden', 'Wrong account type');
    if (role === 'admin') {
      const member = staff.session(...id.split('~'));
      if (!member || platform.now() - (Number(expires) - SESSION_MS) > settings.get('deskHours') * 3_600_000) throw new AppError(401, 'unauthorised', 'Sign in again');
      // A role that limits areas is read on every request, so edits apply at once.
      const areas = staff.areasOf(member);
      const area = areaFor(req.method, new URL(req.url, 'http://local').pathname);
      if (area && !areas.includes(area)) throw new AppError(403, 'forbidden', 'Your role cannot do this');
      req.actor = member.name;
      return { role, id: member.id, name: member.name, areas, memberRole: member.role };
    }
    // A suspended rider keeps their history, support and SOS, but cannot book.
    if (role === 'rider' && req.method === 'POST' && /^\/v1\/(orders$|quotes|shared\/|parcels\/)/.test(new URL(req.url, 'http://local').pathname)) {
      const s = staff.suspension('rider', id);
      if (s) throw new AppError(403, 'suspended', `Your account is suspended: ${s.reason}. Contact support.`);
    }
    if (role === 'driver' && /\/respond$/.test(req.url) && staff.suspension('driver', id)) throw new AppError(403, 'suspended', 'Your account is suspended. Contact support.');
    if (role === 'company') companyMay(req, id);
    return { role, id, staffRole: role === 'company' ? 'owner' : undefined, actor: role === 'company' ? 'owner' : undefined };
  }

  // Ends this sign-in, or every one this person has, so a lost phone or a copied token is no use.
  function endSession(req, everywhere) {
    session(req, 'rider', 'driver', 'company', 'signup', 'partner', 'vendor', 'admin');
    const [role, id, expires, tag] = req.headers.authorization.replace(/^Bearer /, '').split('.');
    accounts.signOut(`${role}.${id}`, tag, Number(expires), everywhere);
    return { ok: true };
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
    if (role === 'rider' && view.driver && documents.carPhoto(order.driverId)) view.driver.photo = true;
    return view;
  };

  // Shows the driver what their company plan takes from this fare, before they accept.
  function withPlan(driverId) {
    pool.tick();
    const state = platform.driverState(driverId);
    state.shared = pool.driverView(driverId);
    if (state.shared.request) state.shared.request.net = platform.preview(platform.order(state.shared.request.orderId), platform.driver(driverId)).driverNet - fleet.commissionFor(driverId, state.shared.request.fareKobo);
    if (state.offer) state.offer.planCommissionKobo = fleet.commissionFor(driverId, state.offer.fareKobo);
    // A passenger booking in another company's app is not ours to describe.
    for (const job of [state.offer, state.trip]) if (job) job.passenger = pool.passenger(platform.order(job.id).riderId);
    state.unrated = trips.pendingRating(driverId);
    state.money = trips.earnings(driverId);
    const contract = fleet.activeContract(driverId);
    state.plan = contract && fleet.statement(contract);
    const account = accounts.forSubject('driver', driverId);
    state.needsContact = !!account && !account.emergencyPhone;
    state.signUp = signUpSteps(platform.driver(driverId), fleet, documents, requireDocuments);
    const d = platform.driver(driverId);
    Object.assign(state.driver, { fuel: d.fuel ?? (d.ev ? 'ev' : 'fuel'), make: d.make, model: d.model, color: d.color, features: d.features, deliveries: d.deliveries, companyVehicle: !!contract, rating: d.rating, offered: d.offered, accepted: d.accepted });
    return state;
  }

  // New drivers wait for review. Company membership only comes through an approved contract.
  function createDriver(body) {
    const d = platform.addDriver({
      name: body.name, plate: body.plate, vehicleClass: body.vehicleClass, ev: body.ev, fuel: body.fuel, rangeKm: body.rangeKm,
      hasVehicle: body.needsVehicle !== true, features: body.features, deliveries: body.deliveries,
      make: body.make, model: body.model, color: body.color,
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

  async function readFileBody(req, limit = MAX_BYTES) {
    const tooLarge = () => new AppError(413, 'too_large', `The file must be ${limit / 1024 / 1024} MB or smaller`);
    if (Number(req.headers['content-length']) > limit) throw tooLarge();
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async function api(req, path, query) {
    if (req.method === 'POST' && path === '/v1/parcels/media') {
      const who = session(req, 'rider');
      const item = documents.addMedia(who.id, await readFileBody(req, MAX_VIDEO_BYTES));
      return { id: item.id, mime: item.mime };
    }
    const route0 = `${req.method} ${path}`;
    if (req.method === 'POST' && path === '/v1/company/brand/logo') {
      const who = session(req, 'company');
      if (who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the owner can change the brand');
      const bytes = await readFileBody(req, 1024 * 1024);
      const item = documents.saveCarMedia(who.id, bytes);
      if (!item.mime.startsWith('image/')) throw new AppError(400, 'bad_file', 'Upload a PNG or JPEG logo');
      fleet.setBrand(who.id, { logo: item });
      logStaff(req, path);
      return { ok: true };
    }
    if (route0 === 'POST /v1/company/brand') {
      const who = session(req, 'company');
      if (who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the owner can change the brand');
      const { color, livery } = JSON.parse((await readBody(req)) || '{}');
      fleet.setBrand(who.id, { color, livery });
      logStaff(req, path);
      return { ok: true };
    }
    if (route0 === 'POST /v1/portal/brand/logo') {
      const id = hub.signedIn(session(req, 'partner').id);
      const item = documents.saveCarMedia(id, await readFileBody(req, 1024 * 1024), { photosOnly: true });
      hub.setBrand(id, { logo: item });
      return { ok: true };
    }
    let upload;
    if (req.method === 'POST' && (upload = path.match(/^\/v1\/company\/vehicles\/([\w-]+)\/media$/))) {
      const who = session(req, 'company');
      if (!staffMay(who.staffRole, path)) throw new AppError(403, 'forbidden', 'Your role cannot upload photos');
      const bytes = await readFileBody(req, MAX_VIDEO_BYTES);
      const item = fleet.addVehicleMedia(who.id, upload[1], () => documents.saveCarMedia(who.id, bytes), query.get('view') ?? '');
      logStaff(req, path);
      return item;
    }
    if (req.method === 'POST' && (upload = path.match(/^\/v1\/fleet-api\/vehicles\/([\w-]+)\/media$/))) {
      const companyId = apiCompany(req, { integrations, staff });
      const bytes = await readFileBody(req, MAX_VIDEO_BYTES);
      const item = fleet.addVehicleMedia(companyId, upload[1], () => documents.saveCarMedia(companyId, bytes), query.get('view') ?? '');
      fleet.activity.push({ companyId, by: 'API', action: 'api car photo', at: platform.now() });
      return { mediaId: item.id, mime: item.mime, view: item.view ?? '' };
    }
    // Photos of a car when it changes hands, or of a receipt, from either side or from our fleet team.
    if (req.method === 'POST' && (upload = path.match(/^\/v1\/(company|drivers\/me|admin\/fleet)\/contracts\/([\w-]+)\/photos$/))) {
      const role = { company: 'company', 'drivers/me': 'driver', 'admin/fleet': 'admin' }[upload[1]];
      const who = session(req, role);
      if (role === 'company') {
        if (!staffMay(who.staffRole, path)) throw new AppError(403, 'forbidden', 'Your role cannot upload photos');
        managed.assertOwnerMay(who.id, path, {});
      }
      const contract = role === 'admin' ? managed.contract(upload[2]) : role === 'driver' ? settling.forDriver(who.id, upload[2]) : settling.forCompany(who.id, upload[2]);
      const bytes = await readFileBody(req);
      const photo = settling.addPhoto(role === 'driver' ? 'driver' : 'company', contract, query.get('for') ?? '', () => documents.saveCarMedia(`${role}:${who.id}`, bytes, { photosOnly: true }));
      logStaff(req, path);
      return photo;
    }
    // Photos of an accident, a fault or finished work, on a car our team runs.
    if (req.method === 'POST' && (upload = path.match(/^\/v1\/(drivers\/me|admin\/fleet|service)\/(report|claim|job)s\/([\w-]+)\/photos$/))) {
      const role = { 'drivers/me': 'driver', 'admin/fleet': 'admin', service: 'vendor' }[upload[1]];
      const who = session(req, role);
      const id = role === 'vendor' ? managed.signedIn(who.id).id : who.id;
      const bytes = await readFileBody(req);
      return managed.addPhoto(role, id, upload[2], upload[3], () => documents.saveCarMedia(`${role}:${id}`, bytes, { photosOnly: true }));
    }
    if (path === '/v1/me/avatar') {
      const who = session(req, 'rider', 'driver', 'admin');
      if (req.method === 'POST') {
        documents.setAvatar(who.role, who.id, await readFileBody(req));
        return { ok: true };
      }
    }
    if (req.method === 'POST' && path === '/v1/me/avatar/remove') {
      const who = session(req, 'rider', 'driver', 'admin');
      documents.removeAvatar(who.role, who.id);
      return { ok: true };
    }
    if (req.method === 'POST' && path === '/v1/documents') {
      const who = session(req, 'rider', 'driver', 'company');
      if (who.role === 'rider' && !accounts.forSubject('rider', who.id)) throw new AppError(403, 'sign_in', 'Sign in with your phone number first');
      if (who.role === 'company' && !['owner', 'manager'].includes(who.staffRole)) throw new AppError(403, 'forbidden', 'Your role cannot upload documents');
      const doc = documents.upload(who.role, who.id, { type: query.get('type'), expiresOn: query.get('expires') }, await readFileBody(req, query.get('type') === 'vehicle_video' ? MAX_VIDEO_BYTES : MAX_BYTES));
      return { id: doc.id, status: doc.status };
    }
    const raw = req.method === 'POST' ? await readBody(req) : '';
    // Signed over the exact bytes, so it is handled before the body is read as JSON.
    if (req.method === 'POST' && path === '/v1/webhooks/paystack') {
      return paystackWebhook({ raw, signature: req.headers['x-paystack-signature'], wallet, paystack, save: saveNow });
    }
    let body = {};
    if (raw) {
      try { body = JSON.parse(raw); } catch { throw new AppError(400, 'bad_json', 'Body is not valid JSON'); }
      if (!body || typeof body !== 'object') throw new AppError(400, 'bad_json', 'Body must be an object');
    }
    const route = `${req.method} ${path}`;
    let m;

    if (route === 'GET /v1/places') return PLACES;
    if (route === 'GET /v1/places/search') return search(query.get('q'), 7, platform.roads);
    if (route === 'GET /v1/places/at') return describe(Number(query.get('lat') ?? NaN), Number(query.get('lng') ?? NaN), platform.roads);
    // The way between two points by road, for drawing and for turn-by-turn directions. Nothing is kept.
    if (route === 'POST /v1/route') {
      ways.check(addressOf(req));
      ways.add(addressOf(req));
      return packWay(platform.way(assertPoint(body.from, 'from'), assertPoint(body.to, 'to')), body.from, body.to);
    }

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

    if (route === 'POST /v1/session/end') return endSession(req, body.everywhere === true);
    // No company account without a checked phone number, except in the demo.
    if (route === 'POST /v1/companies' && !demoLogin) throw new AppError(404, 'not_found', 'Not found');
    if (route === 'POST /v1/auth/start') {
      codes.check(addressOf(req));
      codes.add(addressOf(req));
    }

    platform.tick();
    pool.tick();
    fleet.tick();
    managed.tick();

    const trackCode = req.headers['x-track-code'];
    // Checked before anything can book, alone or shared.
    if (route === 'POST /v1/orders' || route === 'POST /v1/shared/request') {
      if (accounts.incomplete(session(req, 'rider').id)) throw new AppError(409, 'profile_needed', 'Add your name and an emergency contact first');
    }
    const together = await poolRoutes({ req, path, body, platform, pool, session, mac, safeEqual, trackCode });
    if (together !== undefined) {
      pool.tick();
      return together;
    }

    // Comes first: it stops a car owner changing what our team is managing.
    // Audit entries made while handling a desk request carry the person's name. Both calls do
    // their work before returning, so no other request's entries can fall in between.
    const signed = (from, result) => {
      if (req.actor) for (const entry of fleet.audit.slice(from)) entry.by ??= req.actor;
      return result;
    };
    const money = await walletRoutes({ req, path, body, wallet, paystack, platform, fleet, accounts, session, save: saveNow, documents, baseUrl: publicUrl || `http://${req.headers.host}` });
    if (money !== undefined) return money;
    const set = await settingsRoutes({ req, path, query, body, session, settings, staff, paystack, platform, fleet, users, ops, reports, about, backups, save: saveNow, baseUrl: publicUrl || `http://${req.headers.host}` });
    if (set !== undefined) return set;
    let mark = fleet.audit.length;
    const desk = await signed(mark, deskRoutes({ req, path, query, body, platform, fleet, accounts, trips, documents, wallet, messaging, staff, session, tokenFor, safety, managed, settling, settings }));
    if (desk !== undefined) return desk;
    const team = await signed(mark, managedRoutes({ req, path, body, managed, vendors: vendorDesk, settling, session, tokenFor, guarded }));
    if (team !== undefined) return team;

    const person = await profileRoutes({ req, path, body, platform, fleet, accounts, documents, session, places: PLACES, messaging, safety });
    if (person !== undefined) {
      logStaff(req, path);
      return person;
    }

    const linked = await integrationRoutes({ req, path, query, body, platform, fleet, integrations, session, staff });
    if (linked !== undefined) return linked;

    const inbox = await inboxRoutes({ req, path, body, messaging, managed, hub, session });
    if (inbox !== undefined) return inbox;

    if (path === '/v1/me/proposal' && req.method === 'POST') return matching.answer(session(req, 'driver').id, body);

    const outside = await partnerRoutes({ req, path, query, body, raw, platform, hub, session, tokenFor, verifySignature, trips, guarded });
    if (outside !== undefined) return outside;

    const own = await accountRoutes({ req, path, query, body, platform, fleet, accounts, trips, session, tokenFor, createDriver, demoLogin });
    if (own !== undefined) return own;

    mark = fleet.audit.length;
    const extra = await signed(mark, fleetRoutes({ req, path, query, body, platform, fleet, campaigns, trips, documents, requireDocuments, accounts, ops, assistant, session, tokenFor, signInStaff, guarded, staff, users, integrations, matching, messaging, safety, signUps, owner, managed, settling, reports }));
    if (extra !== undefined) {
      logStaff(req, path);
      return extra;
    }

    if (route === 'POST /v1/quotes') return platform.quote(session(req, 'rider').id, body);
    if (route === 'POST /v1/orders') {
      const { id } = session(req, 'rider');
      const media = documents.ownMedia(id, body.parcel?.mediaId);
      if (platform.quotes.get(body.quoteId)?.mode === 'delivery' && !media) {
        throw new AppError(400, 'bad_parcel', 'Add a photo or video of the package');
      }
      const order = platform.createOrder(id, body, req.headers['idempotency-key']);
      if (media && order.parcel && !order.parcel.media) {
        order.parcel.media = { id: media.id, mime: media.mime };
        media.orderId = order.id;
      }
      return platform.view(order, 'rider');
    }
    if ((m = path.match(/^\/v1\/orders\/([\w-]+)\/call(?:\/(answer|end))?$/))) {
      const who = session(req, 'rider', 'driver');
      const order = platform.order(m[1]);
      if ((who.role === 'rider' ? order.riderId : order.driverId) !== who.id) throw new AppError(403, 'not_yours', 'Not your ride');
      if (req.method === 'GET' && !m[2]) return calls.state(order, who.role);
      if (req.method === 'POST' && !m[2]) return calls.start(order, who.role, body.offer);
      if (req.method === 'POST' && m[2] === 'answer') return calls.answer(order, who.role, body.callId, body.answer);
      if (req.method === 'POST') return calls.end(order, body.callId);
    }
    if ((m = path.match(/^\/v1\/orders\/([\w-]+)(?:\/(\w+))?$/))) {
      const [, orderId, action] = m;
      const who = session(req, 'rider', 'driver');
      const order = platform.order(orderId);
      const mine = who.role === 'rider' ? order.riderId === who.id : order.driverId === who.id;
      if (!mine) throw new AppError(403, 'not_yours', 'Not your ride');
      if (req.method === 'GET' && !action) return rideView(order, who.role);
      if (req.method === 'POST') {
        if (action === 'sos') {
          platform.sos(order, who.role, body.location);
          return { ok: true };
        }
        if (action === 'price' && who.role === 'rider') return platform.view(platform.raisePrice(who.id, orderId, body.offerKobo), 'rider');
        if (action === 'cancel') {
          const result = who.role === 'rider' ? platform.riderCancel(who.id, orderId, body.reason) : platform.driverCancel(who.id, orderId, body.reason);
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
      res.writeHead(status, { ...HEADERS, 'content-type': type.startsWith('image/') ? type : `${type}; charset=utf-8` });
      res.end(data);
    };
    try {
      const url = new URL(req.url, 'http://local');
      const path = url.pathname;
      // Later checks read req.url, so it must be the address we act on: "/v1/tickets/../company/plans" is not a ticket.
      req.url = path + url.search;
      if (path === '/healthz') return send(200, 'application/json', '{"ok":true}');
      if (req.method === 'GET' && Object.hasOwn(STATIC, path)) {
        const [file, type] = STATIC[path];
        return send(200, type, await readFile(fileURLToPath(new URL(file, WEB))));
      }
      if (req.method === 'GET' && path.startsWith('/map/')) {
        const file = platform.roads && mapFiles(platform.roads).get(path);
        if (!file) throw new AppError(404, 'not_found', 'File not found');
        // The streets are the same for everyone and rarely change, so phones keep them.
        const head = { ...HEADERS, 'cache-control': 'public, max-age=604800', etag: file.etag, 'content-type': 'application/json; charset=utf-8', vary: 'accept-encoding' };
        if (req.headers['if-none-match'] === file.etag) { res.writeHead(304, head); return res.end(); }
        const small = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
        res.writeHead(200, { ...head, ...(small && { 'content-encoding': 'gzip' }) });
        return res.end(small ? file.gzip : file.text);
      }
      let m;
      if (req.method === 'GET' && path === '/v1/me/avatar') {
        const who = session(req, 'rider', 'driver', 'admin');
        const photo = documents.avatar(who.role, who.id);
        res.writeHead(photo ? 200 : 204, { ...HEADERS, ...(photo && { 'content-type': photo.mime }), 'cache-control': 'private, no-store' });
        return res.end(photo?.bytes);
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/admin\/incidents\/([\w-]+)\/photo\/(driver|passenger)$/))) {
        session(req, 'admin');
        const file = safety.photo(m[1], m[2]);
        res.writeHead(200, { ...HEADERS, 'content-type': file.mime, 'content-disposition': 'attachment' });
        return res.end(file.bytes);
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/documents\/([\w-]+)$/))) {
        const who = session(req, 'rider', 'driver', 'company', 'admin');
        const file = documents.open(who.role, who.id, m[1]);
        res.writeHead(200, { ...HEADERS, 'content-type': file.mime, 'content-disposition': 'attachment' });
        return res.end(file.bytes);
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/contracts\/([\w-]+)\/photos\/([\w-]+)$/))) {
        const who = session(req, 'driver', 'company', 'admin');
        if (who.role === 'admin' && !who.areas.includes('fleet_view') && !who.areas.includes('safety')) throw new AppError(403, 'forbidden', 'Your role cannot do this');
        const photo = settling.photo(who.role, who.id, m[1], m[2]);
        res.writeHead(200, { ...HEADERS, 'content-type': photo.mime, 'content-disposition': 'attachment' });
        return res.end(documents.files.get(photo.id));
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/care-photos\/([\w-]+)$/))) {
        const who = session(req, 'driver', 'company', 'vendor', 'admin');
        const photo = managed.photo(who.role, who.role === 'vendor' ? managed.signedIn(who.id).id : who.id, m[1]);
        res.writeHead(200, { ...HEADERS, 'content-type': photo.mime, 'content-disposition': 'attachment' });
        return res.end(documents.files.get(photo.id));
      }
      // A company's logo is public: it is painted on its cars on every rider's map.
      if (req.method === 'GET' && (m = path.match(/^\/v1\/brands\/([\w-]+)\/logo$/))) {
        const company = fleet.companies.get(m[1]);
        const partner = Object.hasOwn(platform.partners, m[1]) && !platform.partners[m[1]].suspended ? platform.partners[m[1]] : null;
        const logo = (company?.status === 'VERIFIED' ? company : partner)?.brand?.logo;
        if (!logo) throw new AppError(404, 'not_found', 'File not found');
        res.writeHead(200, { ...HEADERS, 'content-type': logo.mime, 'content-disposition': 'attachment' });
        return res.end(documents.files.get(logo.id));
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/vehicles\/([\w-]+)\/media\/([\w-]+)$/))) {
        const who = session(req, 'signup', 'driver', 'company');
        const vehicle = fleet.vehicles.get(m[1]);
        const item = vehicle?.media?.find((x) => x.id === m[2]);
        // A company sees its own cars; drivers see cars that are on offer.
        if (!item || (who.role === 'company' ? vehicle.companyId !== who.id : !fleet.freeCars().some((c) => c.id === vehicle.id))) throw new AppError(404, 'not_found', 'File not found');
        res.writeHead(200, { ...HEADERS, 'content-type': item.mime, 'content-disposition': 'attachment' });
        return res.end(documents.files.get(item.id));
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/orders\/([\w-]+)\/media$/))) {
        const who = session(req, 'rider', 'driver');
        const order = platform.order(m[1]);
        // The sender, the courier being asked, and the courier carrying it. Nobody else.
        const allowed = who.role === 'rider' ? order.riderId === who.id
          : (order.state === 'SEARCHING' && order.offer?.driverId === who.id) || (order.driverId === who.id && ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(order.state));
        if (!allowed || !order.parcel?.media) throw new AppError(404, 'not_found', 'File not found');
        const file = documents.openMedia(order.parcel.media.id);
        res.writeHead(200, { ...HEADERS, 'content-type': file.mime, 'content-disposition': 'attachment' });
        return res.end(file.bytes);
      }
      if (req.method === 'GET' && (m = path.match(/^\/v1\/orders\/([\w-]+)\/car-photo$/))) {
        const who = session(req, 'rider');
        const order = platform.order(m[1]);
        const photo = order.riderId === who.id && ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(order.state) && documents.carPhoto(order.driverId);
        if (!photo) throw new AppError(404, 'not_found', 'File not found');
        const file = documents.open('admin', null, photo.id);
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
  // Keys live in a .env file that git ignores.
  try { process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const demo = process.argv.includes('--demo');
  const host = process.env.HOST || '127.0.0.1';
  const partners = demoPartners();
  // The test partner app (apps/partner-demo) uses a known key, so it exists only for a local demo.
  if (demo && host === '127.0.0.1') {
    partners.testride = { name: 'TestRide (test partner)', secret: process.env.TESTRIDE_SECRET || 'testride-local-demo-secret', supplyBps: 500, demandBps: 500, webhookUrl: 'http://127.0.0.1:4200/hooks', fixedSecret: true };
  }
  const platform = new Platform({ partners, roads: Roads.load() });
  const fleet = new Fleet(platform);
  const campaigns = new Campaigns(fleet);
  const accounts = new Accounts(() => platform.now());
  const trips = new Trips(platform, fleet, campaigns);
  // DATA_FILE='' keeps everything in memory.
  const file = process.env.DATA_FILE ?? fileURLToPath(new URL('../../../data/junction.db', import.meta.url));
  const documents = new Documents(platform, file ? diskFiles(join(dirname(file), 'uploads'), process.env.DOCUMENT_KEY || localKey(join(dirname(file), 'document.key'))) : undefined);
  const pool = createPool(platform, accounts, documents);
  const hub = new PartnerHub(platform, file ? process.env.DOCUMENT_KEY || localKey(join(dirname(file), 'document.key')) : undefined);
  const managed = new Managed(platform, fleet);
  const staff = new Staff(platform);
  // Local webhook addresses are for trying things out on this computer only.
  const integrations = new Integrations(platform, fleet, { key: file ? process.env.DOCUMENT_KEY || localKey(join(dirname(file), 'document.key')) : undefined, allowLocal: demo && host === '127.0.0.1' });
  const wallet = new Wallet(platform, fleet, managed);
  // The demo shows sign-in codes on screen, so it must never hold a key that moves real money.
  const secretKey = process.env.PAYSTACK_SECRET_KEY;
  if (demo && secretKey && !secretKey.startsWith('sk_test_')) console.warn('Paystack is off: the demo only accepts a test key (sk_test_...).');
  const paystack = createPaystack({ secretKey: demo && !secretKey?.startsWith('sk_test_') ? '' : secretKey });
  const messaging = createMessaging({ platform, fleet, accounts, staff, managed });
  const settings = new Settings(platform, { wallet, documents, accounts, staff });
  const store = file ? createStore(file, { settings, messaging, platform, fleet, campaigns, accounts, trips, documents, pool, hub, managed, staff, wallet, integrations }) : null;
  const restored = store?.load() ?? false;
  // Prices saved before a vehicle type existed still need that type.
  platform.tariff.classes = { ...defaultTariff().classes, ...platform.tariff.classes };
  if (demo) seedBots(platform);
  if (demo && !restored) {
    seedCompany(fleet);
  }
  if (demo) seedRentPlan(fleet);
  if (demo) managed.seedDemo();
  // Demo bots saved before shared rides existed would otherwise never take one.
  for (const d of platform.drivers.values()) if (demo && d.bot) d.shared ??= ['economy', 'comfort', 'keke'].includes(d.vehicleClass);
  for (const d of platform.drivers.values()) if (demo && d.bot && !d.make) Object.assign(d, DEMO_LOOKS[d.plate]);
  // Two demo cars stand in for cars under our management.
  for (const d of platform.drivers.values()) if (demo && d.bot && ['ABJ-505-EV', 'ABJ-303-JN'].includes(d.plate)) d.care = true;
  // Saving takes longer as the records grow. It gets at most a tenth of our time, so changes are
  // written together when it is slow. Money that is about to leave is always written first.
  let saving = null;
  let savedAt = 0;
  let took = 0;
  const saveNow = () => {
    clearTimeout(saving);
    saving = null;
    const from = performance.now();
    store?.save();
    savedAt = performance.now();
    took = savedAt - from;
  };
  const save = () => {
    const wait = savedAt + took * 9 - performance.now();
    if (wait <= 0) saveNow();
    else saving ??= setTimeout(saveNow, wait);
  };
  setInterval(save, 5000).unref();
  const backups = store && createBackups(join(dirname(file), 'backups'), store);
  const copyDaily = () => { try { backups?.daily(); } catch (e) { console.error('The daily copy of the database failed:', e.message); } };
  copyDaily();
  setInterval(copyDaily, 3_600_000).unref();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { saveNow(); store?.close(); process.exit(0); });
  const adminKey = process.env.ADMIN_KEY || randomBytes(9).toString('base64url');
  const notified = new Set();
  setInterval(() => {
    messaging.watch(notified);
    platform.tick();
    pool.tick();
    fleet.tick();
    managed.tick();
    if (demo) runBots(platform, pool);
    hub.deliver().catch((e) => console.error(e));
    integrations.deliver().catch((e) => console.error(e));
  }, 1000).unref();
  const port = Number(process.env.PORT) || 4173;
  // Local only by default: the demo login must not be reachable from a network.
  createApp({ platform, fleet, campaigns, accounts, trips, documents, pool, hub, managed, staff, wallet, integrations, messaging, settings, backups, paystack, publicUrl: process.env.PUBLIC_URL, save, saveNow, adminKey, demoLogin: demo, about: {
    demo, sms: false, relay: !!process.env.ICE_SERVERS, assistant: !!process.env.ANTHROPIC_API_KEY, secure: /^https:/.test(process.env.PUBLIC_URL ?? ''),
    sessionSecret: !!process.env.SESSION_SECRET, documentKey: !!process.env.DOCUMENT_KEY, adminKey: !!process.env.ADMIN_KEY, database: !!store,
  }, sessionSecret: process.env.SESSION_SECRET || randomBytes(32) }).listen(port, host, () => {
    console.log(`Junction on http://localhost:${port}${demo ? ' (demo drivers on)' : ''}`);
    console.log(paystack ? `Paystack is on (${paystack.test ? 'test' : 'LIVE'} key)` : 'Paystack is off: no PAYSTACK_SECRET_KEY');
    if (!demo) console.log('Sign-in codes are not sent yet: no SMS provider is connected, so nobody can sign in with a phone number.');
    if (!demo && !process.env.SESSION_SECRET) console.warn('SESSION_SECRET is not set: everyone is signed out each time the server restarts.');
    if (!process.env.ADMIN_KEY) console.log(`Admin key for this run: ${adminKey}`);
  });
}
