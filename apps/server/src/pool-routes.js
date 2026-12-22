// Shared rides, the in-car chat, and the link that lets someone you trust follow your trip.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

const LIVE = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];

export async function poolRoutes({ req, path, body, platform, pool, session, mac, safeEqual, trackCode }) {
  const route = `${req.method} ${path}`;
  let m;

  if (route === 'POST /v1/shared/quote') return pool.quote(session(req, 'rider').id, body);
  if (route === 'POST /v1/shared/request') {
    const { id } = session(req, 'rider');
    const order = pool.request(id, body, req.headers['idempotency-key']);
    return { ...platform.view(order, 'rider'), pool: pool.riderView(order) };
  }
  if ((m = path.match(/^\/v1\/orders\/([\w-]+)\/(chat|share|stranger|block)$/))) {
    const who = session(req, 'rider', 'driver');
    const order = platform.order(m[1]);
    if ((who.role === 'rider' ? order.riderId : order.driverId) !== who.id) throw new AppError(403, 'not_yours', 'Not your ride');
    const action = m[2];
    if (action === 'chat') return req.method === 'POST' ? pool.say(who.role, order, body.text) : pool.chat(who.role, order);
    if (req.method !== 'POST' || who.role !== 'rider') throw new AppError(404, 'not_found', 'Not found');
    if (action === 'block') return pool.block(who.id, order, body.other);
    if (!LIVE.includes(order.state)) throw new AppError(409, 'bad_state', 'This trip has ended');
    if (action === 'share') return { code: `${order.id}.${mac(`track.${order.id}`)}` };
    const incident = platform.sos(order, 'rider', body.location);
    incident.reason = 'Someone in the car is not on the passenger list';
    return { ok: true };
  }
  if (route === 'GET /v1/track') {
    const [id, tag] = String(trackCode ?? '').split('.');
    if (!tag || !safeEqual(tag, mac(`track.${id}`))) throw new AppError(404, 'not_found', 'This link is not valid');
    const order = platform.order(id);
    const d = order.driverId ? platform.drivers.get(order.driverId) : null;
    const live = LIVE.includes(order.state);
    const seen = live ? platform.view(order, 'rider') : null;
    const point = ({ lat, lng }) => ({ lat, lng });
    // Enough to raise the alarm; no phone numbers, and no position once the trip ends.
    return {
      state: order.state, from: order.pickup.label, to: order.dropoff.label, etaMin: seen?.etaMin, distanceKm: seen?.distanceKm,
      ...(live && { pickup: point(order.pickup), dropoff: point(order.dropoff) }), endedAt: live || order.state === 'SEARCHING' ? null : order.events.at(-1).at,
      driver: d && live ? { name: d.name.split(' ')[0], plate: d.plate, vehicleClass: d.vehicleClass, make: d.make, model: d.model, color: d.color, brand: seen.driver?.brand ?? null } : null,
      position: d && live && order.state !== 'SEARCHING' ? { lat: d.location.lat, lng: d.location.lng } : null,
    };
  }
  return undefined;
}
