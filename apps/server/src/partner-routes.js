// The signed API that partner apps call, and the partner's own web screens.
// Returns undefined when the path is not one of these.
import { brandChoice, partnerBrand } from './brands.js';
import { AppError } from './domain.js';

const REF = /^[\w-]{1,64}$/;

export async function partnerRoutes({ req, path, query, body, raw, platform, hub, session, tokenFor, verifySignature, trips, guarded }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  // ---- the partner's screens ----
  if (route === 'POST /v1/portal/session') {
    const version = guarded(req, 'partner', () => hub.portalLogin(String(body.id ?? ''), body.key));
    return { token: tokenFor('partner', `${body.id}~${version}`) };
  }
  if (path.startsWith('/v1/portal/')) {
    const id = hub.signedIn(session(req, 'partner').id);
    const p = hub.partner(id);
    if (route === 'GET /v1/portal/overview') {
      // Their drivers' trips and the orders they brought. No passenger details.
      const own = (o) => o.sourcePartner === id || platform.drivers.get(o.driverId)?.partnerId === id;
      const orders = [...platform.orders.values()].filter(own).sort((a, b) => b.createdAt - a.createdAt);
      const ids = new Set(orders.map((o) => o.id));
      const line = (o) => {
        const d = platform.drivers.get(o.driverId);
        return {
          ref: o.id.slice(0, 8).toUpperCase(), at: o.createdAt, state: o.state, mode: o.mode, from: o.pickup.label ?? 'Pickup', to: o.dropoff.label ?? 'Drop-off',
          fareKobo: o.fareKobo, driver: d?.partnerId === id ? d.name : 'Another company’s driver', plate: d?.partnerId === id ? d.plate : '',
        };
      };
      const live = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];
      return {
        live: orders.filter((o) => live.includes(o.state)).map(line),
        completed: orders.filter((o) => !live.includes(o.state)).slice(0, 50).map(line),
        reports: [
          ...platform.incidents.filter((i) => ids.has(i.orderId)).map((i) => ({ kind: 'SOS', ref: i.orderId.slice(0, 8).toUpperCase(), at: i.at, status: i.status })),
          ...[...trips.disputes.values()].filter((x) => ids.has(x.orderId)).map((x) => ({ kind: x.reason, ref: x.orderId.slice(0, 8).toUpperCase(), at: x.at, status: x.status })),
        ].sort((a, b) => b.at - a.at),
        id, name: p.name, brand: { ...partnerBrand(id, p), livery: p.brand?.livery ?? 'full' }, testing: !!p.testing, suspended: !!p.suspended, supplyBps: p.supplyBps, demandBps: p.demandBps,
        webhookUrl: p.webhookUrl ?? '', lastApiCall: p.lastSeen ?? null, checklist: hub.checklist(id), statement: hub.statement(id),
        drivers: [...platform.drivers.values()].filter((d) => d.partnerId === id)
          .map((d) => ({
            ref: d.externalRef ?? '', name: d.name, plate: d.plate, verified: d.verified, online: d.online, busy: !!d.lock, trips: d.completed,
            vehicleClass: d.vehicleClass, car: [d.color, d.make, d.model].filter(Boolean).join(' '), fuel: d.fuel ?? (d.ev ? 'ev' : 'fuel'), hasVehicle: d.hasVehicle,
          })),
        messages: hub.events.filter((e) => e.partnerId === id).slice(-30).reverse()
          .map((e) => ({ seq: e.seq, type: e.type, at: e.at, orderId: e.data.orderId, delivered: e.delivered, tries: e.tries })),
      };
    }
    if (route === 'GET /v1/portal/statement.csv') return { csv: hub.csv(id) };
    if (route === 'POST /v1/portal/brand') return hub.setBrand(id, brandChoice(body));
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
      name: body.name, plate: body.plate, vehicleClass: body.vehicleClass, ev: body.ev, fuel: body.fuel, rangeKm: body.rangeKm,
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
