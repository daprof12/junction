// The signed API that partner apps call, and the partner's own web screens.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

const REF = /^[\w-]{1,64}$/;

export async function partnerRoutes({ req, path, query, body, raw, platform, hub, session, tokenFor, verifySignature }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  // ---- the partner's screens ----
  if (route === 'POST /v1/portal/session') {
    const version = hub.portalLogin(String(body.id ?? ''), body.key);
    return { token: tokenFor('partner', `${body.id}~${version}`) };
  }
  if (path.startsWith('/v1/portal/')) {
    const [id, version] = session(req, 'partner').id.split('~');
    const p = hub.partner(id);
    // New keys end every earlier sign-in.
    if (String(p.keyVersion) !== version) throw new AppError(401, 'unauthorised', 'Sign in again with your new portal key');
    if (route === 'GET /v1/portal/overview') {
      return {
        id, name: p.name, testing: !!p.testing, suspended: !!p.suspended, supplyBps: p.supplyBps, demandBps: p.demandBps,
        webhookUrl: p.webhookUrl ?? '', checklist: hub.checklist(id), statement: hub.statement(id),
        drivers: [...platform.drivers.values()].filter((d) => d.partnerId === id)
          .map((d) => ({ ref: d.externalRef ?? '', name: d.name, plate: d.plate, verified: d.verified, online: d.online, busy: !!d.lock })),
        messages: hub.events.filter((e) => e.partnerId === id).slice(-30).reverse()
          .map((e) => ({ seq: e.seq, type: e.type, at: e.at, orderId: e.data.orderId, delivered: e.delivered, tries: e.tries })),
      };
    }
    if (route === 'GET /v1/portal/statement.csv') return { csv: hub.csv(id) };
    if (route === 'POST /v1/portal/keys') return hub.issueKeys(id);
    if ((m = match('POST', /^\/v1\/portal\/messages\/(\d+)\/resend$/))) {
      hub.resend(id, Number(m[1]));
      return { ok: true };
    }
    throw new AppError(404, 'not_found', 'Not found');
  }

  if (!path.startsWith('/v1/partner/')) return undefined;

  // ---- the signed API ----
  const pid = verifySignature(req, path, raw);
  const partner = platform.partners[pid];
  const driverByRef = (ref) => {
    const d = [...platform.drivers.values()].find((x) => x.partnerId === pid && x.externalRef === String(ref));
    if (!d) throw new AppError(404, 'no_driver', 'Unknown driver reference');
    return d;
  };
  const partnerView = (order) => {
    const brought = order.sourcePartner === pid;
    const live = ['ACCEPTED', 'ARRIVED'].includes(order.state);
    return {
      ...platform.view(order, 'partner'),
      ...(brought && live && { pin: order.pin }),
      ...(brought && order.mode === 'delivery' && { dropoffCode: order.dropoffCode }),
    };
  };

  if (route === 'GET /v1/partner/events') return hub.eventsFor(pid, Number(query.get('after')) || 0);
  if (route === 'POST /v1/partner/drivers') {
    const ref = body.ref === undefined ? undefined : String(body.ref);
    if (ref !== undefined && !REF.test(ref)) throw new AppError(400, 'bad_ref', 'ref may use letters, digits, dash and underscore');
    const known = ref && [...platform.drivers.values()].find((x) => x.partnerId === pid && x.externalRef === ref);
    if (known) return { driverId: known.id, ref, verified: known.verified };
    // Real drivers stay unverified until our review passes. While testing they can only serve their own company's orders.
    const d = platform.addDriver({
      name: body.name, plate: body.plate, vehicleClass: body.vehicleClass, ev: body.ev, rangeKm: body.rangeKm,
      features: body.features, deliveries: body.deliveries, licenceNo: body.licenceNo,
      make: body.make, model: body.model, color: body.color,
      partnerId: pid, verified: !!partner.testing, bot: false, rating: 4.8,
    });
    Object.assign(d, { viaPartnerApi: true, externalRef: ref ?? d.id, sandbox: !!partner.testing });
    return { driverId: d.id, ref: d.externalRef, verified: d.verified };
  }
  if ((m = match('POST', /^\/v1\/partner\/drivers\/([\w-]+)\/presence$/))) {
    const d = driverByRef(m[1]);
    // "busy" means the driver is on a job from somewhere else, so they get nothing from us.
    const online = body.online === true && body.busy !== true;
    if (!online && d.lock) throw new AppError(409, 'busy', 'This driver has a Junction job. Finish or cancel it first.');
    platform.setPresence(d.id, { online, location: body.location });
    return { online: d.online, verified: d.verified };
  }
  if (route === 'POST /v1/partner/orders') return partnerView(platform.partnerOrder(pid, body));

  if ((m = path.match(/^\/v1\/partner\/orders\/([\w-]+)(?:\/(respond|arrived|start|complete|cancel|sos))?$/))) {
    const [, orderId, action] = m;
    const order = platform.order(orderId);
    const brought = order.sourcePartner === pid;
    const mine = (id) => !!id && platform.drivers.get(id)?.partnerId === pid;
    const offeredToUs = mine(order.offer?.driverId);
    const supplying = mine(order.driverId);
    if (!brought && !offeredToUs && !supplying) throw new AppError(403, 'not_yours', 'Not your order');
    if (req.method === 'GET' && !action) return partnerView(order);
    if (req.method === 'POST' && action) {
      if (action === 'sos') {
        platform.sos(order, 'partner', body.location);
        return { ok: true };
      }
      if (action === 'cancel') {
        if (brought) return partnerView(platform.riderCancel(order.riderId, orderId));
        if (supplying) return partnerView(platform.driverCancel(order.driverId, orderId));
        throw new AppError(409, 'bad_state', 'Decline the offer instead');
      }
      const d = driverByRef(body.driverRef);
      if (action === 'respond') return partnerView(platform.respond(d.id, orderId, body.accept === true));
      if (action === 'arrived') return partnerView(platform.arrived(d.id, orderId));
      if (action === 'start') return partnerView(platform.start(d.id, orderId, body.pin));
      return partnerView(platform.complete(d.id, orderId, body.code));
    }
  }
  throw new AppError(404, 'not_found', 'Not found');
}
