// Shared rides. Each passenger books a seat and gets their own order, price and boarding PIN.
// A "group" is one driver's car: its passengers, the order of stops and the in-car chat.
import { randomUUID } from 'node:crypto';
import { AppError, assertPoint, minutesFor } from './domain.js';

export const SEATS = { economy: 4, comfort: 4, keke: 3 };
const RIDING = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];
// People share a car only when they are on one route: they may get in and out at different junctions,
// but all go the same way. With the street network, "their own way" is the road they would really take.
const JOIN_KM = 8; // from the car to a passenger who joins, through any earlier stops: about 15 minutes
const WAIT_KM = 2; // how much longer someone still waiting may wait, for everyone added before them
const SAME_WAY = Math.cos((45 * Math.PI) / 180); // the most two trips may differ in heading
const BACK_KM = 0.5; // how far a stop may be behind the car, so that a nearby U-turn is not refused
const offRoute = (km) => Math.min(2, Math.max(0.7, km * 0.25)); // how far a stop may be from someone's own line
const extra = (km) => Math.min(5, Math.max(1.5, km * 0.2)); // how much longer anyone's own trip may get, in all
const MATCH_MS = 180_000;

const first = (name) => String(name ?? '').trim().split(/\s+/)[0] || 'Passenger';

// Where a point lies on someone's own trip: how far along it, and how far to the side.
const flat = (a, b) => [(b.lng - a.lng) * 111.2 * Math.cos((a.lat * Math.PI) / 180), (b.lat - a.lat) * 111.2];
function onTrip(trip, point, roads) {
  if (roads) return onRoute(roads.route(trip.pickup, trip.dropoff), point);
  const [x, y] = flat(trip.pickup, trip.dropoff);
  const [px, py] = flat(trip.pickup, point);
  const km = Math.hypot(x, y);
  return { along: (px * x + py * y) / km, side: Math.abs(x * py - y * px) / km, km };
}
// The same, along the real road: the spot on the way nearest to the point.
function onRoute(way, point) {
  let best = null;
  let done = 0;
  for (let i = 0; i < way.points.length - 1; i++) {
    const [x, y] = flat(way.points[i], way.points[i + 1]);
    const [px, py] = flat(way.points[i], point);
    const long = Math.hypot(x, y);
    const t = long ? Math.min(1, Math.max(0, (px * x + py * y) / (long * long))) : 0;
    const side = Math.hypot(px - x * t, py - y * t);
    if (!best || side < best.side) best = { side, along: done + long * t };
    done += long;
  }
  return { along: best?.along ?? 0, side: best?.side ?? 0, km: done };
}
function sameWay(a, b) {
  const [ax, ay] = flat(a.pickup, a.dropoff);
  const [bx, by] = flat(b.pickup, b.dropoff);
  return ax * bx + ay * by >= SAME_WAY * Math.hypot(ax, ay) * Math.hypot(bx, by);
}
const tenth = (km) => Math.round(km * 10) / 10;

export class Pool {
  // identity(riderId) -> { name, verified } for a phone-verified rider, otherwise null.
  constructor(platform, identity) {
    this.platform = platform;
    this.identity = identity;
    this.groups = new Map();
    this.avoid = new Map(); // riderId -> Set of riderIds they will not ride with again
    platform.holds = (driverId) => this.#groupOf(driverId)?.id ?? null;
    // Runs before bonus counting: a shared car journey counts once, not once per passenger.
    platform.onComplete.unshift((order) => {
      if (!order.shared) return;
      order.countsForBonus = !this.#orders(this.groups.get(order.groupId)).some((o) => o !== order && o.state === 'COMPLETED');
    });
  }

  // ---- reading a group ----
  #orders(group) {
    return (group?.orderIds ?? []).map((id) => this.platform.orders.get(id)).filter(Boolean);
  }

  // Passengers holding a seat: offered to the driver, waiting, or in the car.
  #members(group) {
    return this.#orders(group).filter((o) => o.groupId === group.id &&
      (RIDING.includes(o.state) || (o.state === 'SEARCHING' && o.offer?.driverId === group.driverId)));
  }

  #groupOf(driverId) {
    for (const g of this.groups.values()) if (g.driverId === driverId && !g.closedAt && this.#members(g).length) return g;
    return null;
  }

  #seatsFree(group, vehicleClass) {
    return SEATS[vehicleClass] - this.#members(group).reduce((n, o) => n + o.seats, 0);
  }

  // Stops still to be made, in order.
  #stops(group) {
    const riding = new Map(this.#members(group).filter((o) => RIDING.includes(o.state)).map((o) => [o.id, o]));
    return group.stops.flatMap((s) => {
      const o = riding.get(s.orderId);
      if (!o || (s.type === 'pickup' && o.state === 'IN_PROGRESS')) return [];
      return [{ ...s, point: s.type === 'pickup' ? o.pickup : o.dropoff, order: o }];
    });
  }

  riderRating(riderId) {
    const stars = [...this.platform.orders.values()].filter((o) => o.riderId === riderId && o.ratings?.driver).map((o) => o.ratings.driver.stars);
    return Math.round(((4.8 * 5 + stars.reduce((a, b) => a + b, 0)) / (5 + stars.length)) * 10) / 10;
  }

  // What a driver sees of the passenger asking for a ride: first name, and a rating once a driver has given one.
  passenger(riderId) {
    const who = riderId && this.identity(riderId);
    if (!who?.name) return null;
    const rated = [...this.platform.orders.values()].some((o) => o.riderId === riderId && o.ratings?.driver);
    return { name: first(who.name), rating: rated ? this.riderRating(riderId) : null };
  }

  // ---- booking ----
  #price(vehicleClass, { km, minutes, seats }) {
    const solo = this.platform.fare(vehicleClass, km, minutes);
    const round = (n) => Math.round(n / 5000) * 5000;
    // Two seats must still cost less than hiring the whole car.
    return { solo, fare: Math.min(round((solo * this.platform.tariff.sharePct) / 100) * seats, round(solo * 0.9)) };
  }

  #trip({ pickup, dropoff, seats = 1 }) {
    this.platform.mayBook('shared');
    const from = assertPoint(pickup, 'pickup');
    const to = assertPoint(dropoff, 'dropoff');
    const { km, minutes } = this.platform.way(from, to);
    const { maxTripKm } = this.platform.rules;
    if (km < 0.3 || km > maxTripKm) throw new AppError(400, 'bad_trip', `Trip must be between 0.3 and ${maxTripKm} km`);
    if (seats !== 1 && seats !== 2) throw new AppError(400, 'bad_seats', 'Book 1 or 2 seats');
    return { from, to, km, minutes, seats };
  }

  #account(riderId) {
    const who = this.identity(riderId);
    if (!who) throw new AppError(403, 'sign_in', 'Sign in with your phone number to share a ride');
    return who;
  }

  quote(riderId, body) {
    const who = this.#account(riderId);
    const trip = this.#trip(body);
    const { from, to, km, seats } = trip;
    return {
      km: tenth(km), idVerified: who.verified,
      options: Object.keys(SEATS).filter((c) => km <= (c === 'keke' ? 10 : 100)).map((vehicleClass) => {
        const { solo, fare } = this.#price(vehicleClass, trip);
        const probe = { riderId, vehicleClass, seats, pickup: from, dropoff: to, km, excluded: new Set(), verifiedOnly: body.verifiedOnly === true };
        const joining = [...this.groups.values()].map((group) => ({ group, route: this.#fit(group, probe) })).filter((x) => x.route).sort((a, b) => a.route.cost - b.route.cost);
        const free = this.#freeCars(probe, this.platform.rules.radiiKm.at(-1));
        // How far the car that would come is, by road.
        const pickupKm = joining[0]?.route.toPickup ?? (free[0] ? this.platform.way(free[0].driver.location, from).km : null);
        return { vehicleClass, fareKobo: fare, soloKobo: solo, carsGoingYourWay: joining.length, available: joining.length + free.length > 0,
          pickupKm: pickupKm && tenth(pickupKm), pickupMinutes: pickupKm && minutesFor(pickupKm),
          // Seats open right now in the car they would join, or in a new one.
          seatsTotal: SEATS[vehicleClass], seatsFree: joining.length ? this.#seatsFree(joining[0].group, vehicleClass) : SEATS[vehicleClass] };
      }),
    };
  }

  request(riderId, body, idemKey) {
    if (!idemKey) throw new AppError(400, 'idempotency_required', 'Idempotency-Key header is required');
    const key = `${riderId}|${idemKey}`;
    const p = this.platform;
    if (p.idem.has(key)) return p.orders.get(p.idem.get(key));
    const who = this.#account(riderId);
    const trip = this.#trip(body);
    const { from, to, km, seats } = trip;
    const { vehicleClass } = body;
    if (!Object.hasOwn(SEATS, vehicleClass)) throw new AppError(400, 'bad_class', 'This vehicle cannot be shared');
    if (!p.mayBook('shared', vehicleClass)) throw new AppError(409, 'not_available', 'That vehicle type is not available. Choose another.');
    if (body.verifiedOnly === true && !who.verified) throw new AppError(403, 'not_verified', 'Verify your ID before asking for ID-verified passengers only');
    for (const o of p.orders.values()) {
      if (o.riderId === riderId && ['SEARCHING', ...RIDING].includes(o.state)) throw new AppError(409, 'ride_in_progress', 'You already have a ride in progress');
    }
    const { solo, fare } = this.#price(vehicleClass, trip);
    const order = p.open({
      riderId, sourcePartner: null, pickup: from, dropoff: to, km, vehicleClass, fareKobo: fare, estimateKobo: solo,
      payment: p.payMethod(riderId, body.payment, fare), mode: 'ride', requirements: [], parcel: null, operator: undefined,
      shared: true, seats, groupId: null, verifiedOnly: body.verifiedOnly === true,
    });
    p.idem.set(key, order.id);
    this.#place(order);
    return order;
  }

  // ---- matching ----
  // Whether this passenger may sit with those already in the car: a seat, the same route, and a near pickup.
  #fit(group, order) {
    const d = this.platform.drivers.get(group.driverId);
    const members = this.#members(group);
    if (!d || group.closedAt || !members.length || members.some((o) => o.state === 'SEARCHING')) return null;
    if (!d.online || !d.verified || !d.shared || this.platform.blocker?.(d) || this.platform.suspended(d.partnerId)) return null;
    if (d.vehicleClass !== order.vehicleClass || order.excluded.has(d.id) || this.#seatsFree(group, d.vehicleClass) < order.seats) return null;
    const mine = this.#account(order.riderId);
    for (const o of members) {
      const theirs = this.identity(o.riderId);
      if (this.avoid.get(order.riderId)?.has(o.riderId) || this.avoid.get(o.riderId)?.has(order.riderId)) return null;
      if ((order.verifiedOnly && !theirs?.verified) || (o.verifiedOnly && !mine.verified)) return null;
    }
    if (!members.every((o) => sameWay(o, order))) return null;
    // Everyone who ever joined counts, so a passenger is not delayed a little by each new one without end.
    const spent = new Map();
    for (const o of this.#orders(group)) {
      for (const [id, x] of Object.entries(o.delays ?? {})) {
        const sum = spent.get(id) ?? { late: 0, wait: 0 };
        spent.set(id, { late: sum.late + x.late, wait: sum.wait + x.wait });
      }
    }
    return this.#route(d.location, this.#stops(group), order, spent);
  }

  // Whether every stop made while this person is in the car lies on their own way, and none is behind them.
  #onTheWay(list, trip, id, start) {
    const got = list.findIndex((s) => s.orderId === id && s.type === 'pickup');
    const out = list.findIndex((s) => s.orderId === id && s.type === 'dropoff');
    let along = got < 0 ? onTrip(trip, start, this.platform.roads).along : 0; // already in the car: from where the car is now
    for (const s of list.slice(got + 1, out)) {
      const at = onTrip(trip, s.point, this.platform.roads);
      if (at.side > offRoute(at.km) || at.along < along - BACK_KM || at.along > at.km + BACK_KM) return false;
      along = Math.max(along, at.along);
    }
    return true;
  }

  // Tries every place for the new pickup and drop-off among the existing stops.
  #route(start, stops, order, spent = new Map()) {
    const walk = (list) => {
      let at = start;
      let km = 0;
      const reach = new Map();
      for (const s of list) {
        km += this.platform.way(at, s.point).km;
        at = s.point;
        reach.set(`${s.orderId}:${s.type}`, km);
      }
      return { km, reach };
    };
    const before = walk(stops);
    const id = order.id ?? 'new';
    const pick = { orderId: id, type: 'pickup', point: order.pickup };
    const drop = { orderId: id, type: 'dropoff', point: order.dropoff };
    const aboard = [...new Map(stops.map((s) => [s.orderId, s.order])).values()];
    let best = null;
    for (let i = 0; i <= stops.length; i++) {
      for (let j = i; j <= stops.length; j++) {
        const list = [...stops.slice(0, i), pick, ...stops.slice(i, j), drop, ...stops.slice(j)];
        const after = walk(list);
        const toPickup = after.reach.get(`${id}:pickup`);
        if (aboard.length) {
          if (toPickup > JOIN_KM || after.reach.get(`${id}:dropoff`) - toPickup > order.km + extra(order.km)) continue;
          // Sharing means being in the car together, not one after the other.
          const together = (o) => Math.min(after.reach.get(`${o.id}:dropoff`), after.reach.get(`${id}:dropoff`)) - Math.max(after.reach.get(`${o.id}:pickup`) ?? 0, toPickup);
          if (!aboard.some((o) => together(o) >= Math.min(1, o.km / 2, order.km / 2))) continue;
          if (!this.#onTheWay(list, order, id, start) || !aboard.every((o) => this.#onTheWay(list, o, o.id, start))) continue;
        }
        const later = (o, type) => (before.reach.has(`${o.id}:${type}`) ? after.reach.get(`${o.id}:${type}`) - before.reach.get(`${o.id}:${type}`) : 0);
        const delays = Object.fromEntries(aboard.map((o) => [o.id, { late: later(o, 'dropoff'), wait: later(o, 'pickup') }]));
        const tooMuch = aboard.some((o) => delays[o.id].late + (spent.get(o.id)?.late ?? 0) > extra(o.km) || delays[o.id].wait + (spent.get(o.id)?.wait ?? 0) > WAIT_KM);
        if (tooMuch) continue;
        // A near pickup counts as much as a short detour.
        const addedKm = after.km - before.km;
        const cost = addedKm + toPickup;
        if (!best || cost < best.cost) best = { cost, addedKm, toPickup, list, delays };
      }
    }
    return best;
  }

  #freeCars(order, radius) {
    return this.platform.candidates({ ...order, mode: 'ride', requirements: [] }, radius).filter((c) => c.driver.shared);
  }

  // A car already going that way comes first, then the best free car.
  #place(order) {
    if (order.state !== 'SEARCHING' || order.offer) return;
    let choice = null;
    for (const group of this.groups.values()) {
      const route = this.#fit(group, order);
      if (route && (!choice || route.cost < choice.route.cost)) choice = { group, route };
    }
    if (choice) return this.#offer(order, choice.group, choice.route, JOIN_KM);
    for (const radius of this.platform.rules.radiiKm) {
      const [best] = this.#freeCars(order, radius);
      if (!best) continue;
      const group = { id: randomUUID(), driverId: best.driver.id, orderIds: [], stops: [], messages: [], createdAt: this.platform.now(), closedAt: null };
      this.groups.set(group.id, group);
      return this.#offer(order, group, this.#route(best.driver.location, [], order) ?? { toPickup: best.pickupKm, addedKm: order.km, list: null }, radius);
    }
  }

  #offer(order, group, route, radiusKm) {
    const d = this.platform.driver(group.driverId);
    order.groupId = group.id;
    group.orderIds = [...group.orderIds.filter((id) => id !== order.id), order.id];
    order.offer = { driverId: d.id, pickupKm: route.toPickup, addedKm: route.addedKm, radiusKm, expiresAt: this.platform.now() + this.platform.rules.offerMs };
    order.delays = route.delays ?? {};
    order.route = (route.list ?? [{ orderId: order.id, type: 'pickup' }, { orderId: order.id, type: 'dropoff' }]).map(({ orderId, type }) => ({ orderId, type }));
    d.lock = group.id;
    d.offered += 1;
    this.platform.note(order, 'offered');
  }

  // Applies what happened to orders: expired or declined offers, accepted stops, empty cars.
  tick() {
    const now = this.platform.now();
    for (const order of this.platform.orders.values()) {
      if (!order.shared) continue;
      const group = this.groups.get(order.groupId);
      if (order.state === 'SEARCHING') {
        if (order.offer && order.offer.expiresAt <= now) {
          order.excluded.add(order.offer.driverId);
          order.offer = null;
          this.platform.note(order, 'offer_expired');
        }
        if (!order.offer) {
          if (group) this.#leave(group, order);
          if (now - order.searchSince >= MATCH_MS) this.platform.giveUp(order);
          else this.#place(order);
        }
      } else if (group && RIDING.includes(order.state) && order.route) {
        // Accepted: take the stop order worked out when it was offered.
        const kept = new Set(order.route.map((s) => `${s.orderId}:${s.type}`));
        group.stops = [...order.route, ...group.stops.filter((s) => !kept.has(`${s.orderId}:${s.type}`))];
        order.route = null;
      } else if (group && ['CANCELLED', 'NO_DRIVER'].includes(order.state)) {
        this.#leave(group, order);
      }
    }
    for (const group of this.groups.values()) {
      if (group.closedAt || this.#members(group).length) continue;
      group.closedAt = now;
      const d = this.platform.drivers.get(group.driverId);
      if (d?.lock === group.id) {
        d.lock = null;
        d.idleSince = now;
      }
    }
  }

  #leave(group, order) {
    order.groupId = null;
    order.route = null;
    group.stops = group.stops.filter((s) => s.orderId !== order.id);
    group.orderIds = group.orderIds.filter((id) => id !== order.id);
    const d = this.platform.drivers.get(group.driverId);
    if (d && !this.#members(group).length && d.lock === group.id) d.lock = null;
  }

  // ---- what each person sees ----
  #person(o) {
    const who = this.identity(o.riderId);
    return { name: first(who?.name), rating: this.riderRating(o.riderId), idVerified: !!who?.verified, seats: o.seats };
  }

  // A passenger sees who shares the car, never where the others live or are going.
  riderView(order) {
    const group = this.groups.get(order.groupId);
    const riding = RIDING.includes(order.state);
    const d = group && this.platform.drivers.get(group.driverId);
    const before = riding ? this.#stops(group).findIndex((s) => s.orderId === order.id) : -1;
    return {
      seats: order.seats, soloKobo: order.estimateKobo, verifiedOnly: order.verifiedOnly,
      // Counted from the moment a driver is asked, because the seat is held from then.
      seatsTotal: SEATS[order.vehicleClass], seatsFree: d && (riding || order.offer) ? this.#seatsFree(group, d.vehicleClass) : null,
      stopsBeforeYou: before < 0 ? null : before,
      others: riding && group ? this.#members(group).filter((o) => o.id !== order.id && RIDING.includes(o.state))
        .map((o) => ({ orderId: o.id, ...this.#person(o), inCar: o.state === 'IN_PROGRESS' })) : [],
    };
  }

  driverView(driverId) {
    const d = this.platform.driver(driverId);
    const group = d.lock ? this.groups.get(d.lock) : null;
    if (!group) return { accepts: !!d.shared, riders: [], stops: [], request: null };
    const members = this.#members(group);
    const pending = members.find((o) => o.state === 'SEARCHING');
    const detail = (o) => ({
      orderId: o.id, ...this.#person(o), state: o.state, fareKobo: o.fareKobo, payment: o.payment,
      pickup: o.pickup, dropoff: o.dropoff,
    });
    return {
      accepts: !!d.shared, seatsFree: this.#seatsFree(group, d.vehicleClass), seatsTotal: SEATS[d.vehicleClass],
      riders: members.filter((o) => RIDING.includes(o.state)).map(detail),
      stops: this.#stops(group).map((s) => ({ orderId: s.orderId, type: s.type, name: this.#person(s.order).name, label: s.point.label, lat: s.point.lat, lng: s.point.lng })),
      request: pending ? {
        ...detail(pending), pickupKm: tenth(pending.offer.pickupKm), addedKm: tenth(pending.offer.addedKm),
        secondsLeft: Math.max(0, Math.ceil((pending.offer.expiresAt - this.platform.now()) / 1000)),
      } : null,
    };
  }

  // ---- in the car ----
  #chatGroup(role, order) {
    if (order.shared && RIDING.includes(order.state)) return this.groups.get(order.groupId);
    // A ride of your own: a line to your driver, unless one side is in another company's app and could not read it.
    const outside = order.shared || order.sourcePartner || this.platform.drivers.get(order.driverId)?.viaPartnerApi;
    if (outside || !RIDING.includes(order.state)) throw new AppError(409, 'no_chat', 'Messages are open only while a driver is on your ride');
    order.messages ??= [];
    return { messages: order.messages, driverId: order.driverId };
  }

  // A passenger reads messages sent since they joined, not earlier ones.
  chat(role, order) {
    const group = this.#chatGroup(role, order);
    const me = role === 'driver' ? 'driver' : order.riderId;
    // After a change of driver, neither side sees what was said to the one before.
    const since = role === 'driver' && order.shared ? 0 : order.acceptedAt;
    return group.messages.filter((m) => m.at >= since).slice(-30).map((m) => ({ name: m.name, text: m.text, at: m.at, mine: m.from === me }));
  }

  // Every order in the same car now.
  inCar(order) {
    return this.#members(this.groups.get(order.groupId));
  }

  say(role, order, text) {
    const group = this.#chatGroup(role, order);
    const clean = String(text ?? '').trim().slice(0, 200);
    if (!clean) throw new AppError(400, 'missing_field', 'Write a message');
    const from = role === 'driver' ? 'driver' : order.riderId;
    const now = this.platform.now();
    if (group.messages.filter((m) => m.from === from && now - m.at < 60_000).length >= 10) throw new AppError(429, 'too_many', 'Slow down a little');
    const name = role === 'driver' ? `${first(this.platform.driver(group.driverId).name)} (driver)` : first(this.identity(order.riderId)?.name);
    group.messages.push({ from, name, text: clean, at: now });
    if (group.messages.length > 200) group.messages.shift();
    return this.chat(role, order);
  }

  block(riderId, order, otherOrderId) {
    const group = this.groups.get(order.groupId);
    const other = this.#orders(group).find((o) => o.id === otherOrderId && o.riderId !== riderId);
    if (!other) throw new AppError(404, 'not_found', 'That passenger is not in your car');
    this.avoid.set(riderId, (this.avoid.get(riderId) ?? new Set()).add(other.riderId));
    return { ok: true };
  }
}
