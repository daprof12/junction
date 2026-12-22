// Orders, dispatch and settlement. In memory: a production build moves this to
// PostgreSQL (orders, ledger) and Redis (presence, locks). See docs/07-TDD.md.
import { randomInt, randomUUID } from 'node:crypto';
import {
  AppError, CLASSES, RULES, assertPoint, defaultTariff, checkOffer, cleanList, evCanCover, fareFor,
  minutesFor, roadKm, scoreDriver, splitFare, straightKm, fuelOf } from './domain.js';

const ACTIVE = new Set(['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS']);
const OWN = 'Junction';
const blur = (n) => Math.round(n * 1000) / 1000;
const kerbs = new WeakMap(); // driver -> their blurred spot, moved onto the road beside it
const tenth = (km) => Math.round(km * 10) / 10;

// Brand, model and colour as typed: short, and only ever shown as text.
const look = (value) => String(value ?? '').trim().slice(0, 30);

export class Platform {
  constructor({ now = Date.now, partners = {}, levyKobo = 0, roads = null } = {}) {
    this.now = now;
    this.roads = roads; // the street network; without one, distances are straight lines x 1.35
    this.partners = partners; // id -> { name, secret, supplyBps, demandBps }
    this.levyKobo = levyKobo;
    this.tariff = defaultTariff();
    this.rules = { ...RULES }; // the ones operations can change are set by settings.js
    this.mayBook = () => true; // throws when a service is switched off; false for a vehicle type that is off
    this.mayPayBy = () => true;
    this.partnerSettings = {}; // suspensions and fee shares changed by operations
    this.drivers = new Map();
    this.orders = new Map();
    this.quotes = new Map();
    this.idem = new Map();
    this.ledger = [];
    this.incidents = [];
    this.onComplete = [];
    this.onIncident = []; // told about each new SOS
  }

  operatorName(partnerId) {
    return partnerId ? this.partners[partnerId].name : OWN;
  }

  // How far and how long by road.
  way(from, to) {
    if (this.roads) return this.roads.route(from, to);
    const km = roadKm(from, to);
    return { km, minutes: minutesFor(km) };
  }

  fare(vehicleClass, km, minutes) {
    return fareFor(vehicleClass, km, minutes, 1, this.tariff.classes[vehicleClass]);
  }

  suspended(partnerId) {
    return !!this.partners[partnerId]?.suspended;
  }

  testing(partnerId) {
    return !!this.partners[partnerId]?.testing;
  }

  // A company that has no app of its own (managed) is billed like our own rides.
  #feeInputs(order, d) {
    const connected = (id) => (id && !this.partners[id].managed ? this.partners[id] : null);
    const supply = connected(d.partnerId);
    const demand = connected(order.sourcePartner);
    const agreed = (id, key) => order.rates?.shares[id]?.[key];
    return {
      ownBps: order.rates?.own, networkBps: order.rates?.network,
      supplyBps: supply ? agreed(d.partnerId, 'supplyBps') ?? supply.supplyBps : 0,
      demandBps: demand ? agreed(order.sourcePartner, 'demandBps') ?? demand.demandBps : 0,
      partnerInvolved: !!(supply || demand), levy: this.levyKobo,
    };
  }

  // ---- drivers ----
  addDriver({ name, vehicleClass = 'economy', plate, ev = false, fuel, rangeKm = 0, partnerId = null, verified = false, rating = 4.8, bot = false, hasVehicle = true, licenceNo = '', ninLast4 = '', features = [], deliveries = true, make, model, color }) {
    if (!Object.hasOwn(CLASSES, vehicleClass)) throw new AppError(400, 'bad_class', 'Unknown vehicle class');
    const driver = {
      id: randomUUID(), mapRef: randomUUID(), name: String(name || '').trim().slice(0, 40), vehicleClass,
      plate: String(plate || '').trim().toUpperCase().slice(0, 12), fuel: fuelOf(fuel, ev), ev: fuelOf(fuel, ev) === 'ev', rangeKm: Math.max(0, Number(rangeKm) || 0),
      partnerId, verified, rating, bot, online: false, location: null, lastSeen: 0, idleSince: this.now(),
      offered: 0, accepted: 0, completed: 0, lock: null, earningsKobo: 0,
      features: cleanList(features).filter((x) => x !== 'ev'),
      make: look(make), model: look(model), color: look(color),
      deliveries: CLASSES[vehicleClass].modes.includes('delivery') && (deliveries !== false || !CLASSES[vehicleClass].modes.includes('ride')),
      hasVehicle, licenceNo: String(licenceNo).trim().slice(0, 30), ninLast4: String(ninLast4).trim().slice(-4), rejection: '',
    };
    if (!driver.name || (hasVehicle && !driver.plate)) throw new AppError(400, 'bad_driver', 'Name and plate are required');
    this.drivers.set(driver.id, driver);
    return driver;
  }

  driver(id) {
    const d = this.drivers.get(id);
    if (!d) throw new AppError(404, 'no_driver', 'Driver not found');
    return d;
  }

  setPresence(driverId, { online, location, rangeKm, shared }) {
    const d = this.driver(driverId);
    if (typeof shared === 'boolean') d.shared = shared;
    if (online && !d.verified) throw new AppError(403, 'not_verified', 'Documents are not verified yet');
    if (online && !d.hasVehicle) throw new AppError(403, 'no_vehicle', 'You need a vehicle first. See Work plans.');
    const blocked = online && this.blocker?.(d);
    if (blocked) throw new AppError(403, 'blocked', blocked);
    if (!online && d.lock) throw new AppError(409, 'busy', 'Finish or decline the current trip first');
    if (location) d.location = assertPoint(location, 'location');
    if (online && !d.location) throw new AppError(400, 'bad_location', 'Location is required to go online');
    if (Number.isFinite(rangeKm)) d.rangeKm = Math.max(0, rangeKm);
    if (online && !d.online) d.idleSince = this.now();
    d.online = !!online;
    d.lastSeen = this.now();
    this.tick();
    return d;
  }

  // Stops new work at once. A trip already accepted is finished.
  takeOffline(driverId) {
    const d = this.driver(driverId);
    d.online = false;
    for (const o of this.orders.values()) {
      if (o.offer?.driverId !== driverId || o.shared) continue;
      this.#release(driverId);
      o.offer = null;
      o.excluded.add(driverId);
      this.#dispatch(o);
    }
  }

  // ---- dispatch by hand ----
  // Drivers operations may send a request to: the same rules as automatic dispatch.
  assignable(orderId) {
    const order = this.order(orderId);
    if (order.shared) throw new AppError(409, 'shared', 'Shared rides are matched automatically');
    if (!['SEARCHING', 'ACCEPTED', 'ARRIVED'].includes(order.state)) throw new AppError(409, 'bad_state', `Order is ${order.state}`);
    return this.candidates({ ...order, operator: undefined, excluded: new Set() }, this.rules.radiiKm.at(-1))
      .filter((c) => c.driver.id !== order.driverId && c.driver.id !== order.offer?.driverId);
  }

  // The driver still has to accept. Taking a trip from one driver gives it to nobody until then.
  assign(orderId, driverId) {
    const found = this.assignable(orderId).find((c) => c.driver.id === driverId);
    if (!found) throw new AppError(409, 'not_available', 'That driver cannot take this trip now');
    const order = this.order(orderId);
    const previous = order.offer?.driverId ?? order.driverId;
    if (previous) {
      this.#release(previous);
      order.excluded.add(previous);
    }
    order.offer = null;
    if (order.state !== 'SEARCHING') {
      this.#move(order, ['ACCEPTED', 'ARRIVED'], 'SEARCHING');
      order.driverId = null;
      order.acceptedAt = null;
      delete order.messages; // the new driver must not read what was said to the last one
    }
    order.searchSince = this.now();
    order.excluded.delete(driverId);
    this.#offer(order, found, this.rules.radiiKm.at(-1));
    return order;
  }

  // A new name is a new identity claim, so it is reviewed again.
  renameDriver(driverId, name) {
    const d = this.driver(driverId);
    const next = String(name ?? '').trim().slice(0, 40);
    if (!next) throw new AppError(400, 'missing_field', 'Name is required');
    if (next === d.name) return;
    if (d.lock) throw new AppError(409, 'busy', 'Finish the current trip first');
    Object.assign(d, { name: next, verified: false, online: false, rejection: '' });
  }

  // Returns true when the vehicle itself changed and must be reviewed again.
  updateVehicle(driverId, { plate, vehicleClass, features, deliveries, rangeKm, make, model, color, fuel }) {
    const d = this.driver(driverId);
    if (d.lock) throw new AppError(409, 'busy', 'Finish the current trip first');
    const cls = vehicleClass ?? d.vehicleClass;
    if (!Object.hasOwn(CLASSES, cls)) throw new AppError(400, 'bad_class', 'Unknown vehicle class');
    const number = String(plate ?? d.plate).trim().toUpperCase().slice(0, 12);
    if (!number) throw new AppError(400, 'missing_field', 'Plate number is required');
    const next = { make: look(make ?? d.make), model: look(model ?? d.model), color: look(color ?? d.color) };
    // Filling in a blank is fine; changing what riders were told to look for is reviewed again.
    const changed = number !== d.plate || cls !== d.vehicleClass || Object.keys(next).some((k) => d[k] && d[k] !== next[k]);
    // Adding your own car ends the wait for a company's car.
    if (d.onboarding) d.onboarding = { kind: 'own' };
    if (fuel !== undefined) Object.assign(d, { fuel: fuelOf(fuel), ev: fuelOf(fuel) === 'ev' });
    Object.assign(d, next);
    Object.assign(d, {
      plate: number, vehicleClass: cls, hasVehicle: true,
      features: features ? cleanList(features).filter((x) => x !== 'ev') : d.features,
      deliveries: CLASSES[cls].modes.includes('delivery') && (deliveries !== false || !CLASSES[cls].modes.includes('ride')),
      rangeKm: Number.isFinite(rangeKm) ? Math.max(0, rangeKm) : d.rangeKm,
    });
    if (changed) Object.assign(d, { verified: false, online: false, rejection: '' });
    return changed;
  }

  // Account deletion: personal details go, the money records stay without them.
  erasePerson(role, id) {
    const mine = (o) => (role === 'rider' ? o.riderId === id : o.driverId === id);
    for (const o of this.orders.values()) {
      if (mine(o) && ACTIVE.has(o.state)) throw new AppError(409, 'ride_in_progress', 'Finish or cancel your current trip first');
    }
    for (const o of this.orders.values()) if (mine(o)) delete o.messages;
    if (role === 'driver') {
      const d = this.driver(id);
      if (d.lock) throw new AppError(409, 'busy', 'Finish the current trip first');
      Object.assign(d, { name: 'Deleted driver', plate: '', licenceNo: '', ninLast4: '', online: false, verified: false, rejection: 'Account deleted', location: null });
      delete d.onboarding;
      return;
    }
    for (const o of this.orders.values()) {
      if (mine(o) && o.parcel) Object.assign(o.parcel, { recipientName: '', recipientPhone: '', description: '' });
    }
  }

  touch(driverId) {
    this.driver(driverId).lastSeen = this.now();
  }

  // ---- quotes ----
  candidates(order, radiusKm) {
    const now = this.now();
    const found = [];
    for (const d of this.drivers.values()) {
      if (!d.online || !d.verified || d.lock || d.vehicleClass !== order.vehicleClass) continue;
      if (!d.bot && now - d.lastSeen > RULES.staleMs) continue;
      if (order.operator !== undefined && d.partnerId !== order.operator) continue;
      if (order.excluded?.has(d.id) || this.blocker?.(d) || this.suspended(d.partnerId)) continue;
      if ((this.testing(d.partnerId) || this.testing(order.sourcePartner)) && d.partnerId !== order.sourcePartner) continue;
      if (order.mode === 'delivery' && !d.deliveries) continue;
      if (order.requirements?.some((r) => (r === 'ev' ? !d.ev : !d.features.includes(r)))) continue;
      const pickupKm = straightKm(d.location, order.pickup);
      if (pickupKm > radiusKm || !evCanCover(d, pickupKm, order.km)) continue;
      found.push({ driver: d, pickupKm, score: scoreDriver(d, pickupKm, radiusKm, now) });
    }
    return found.sort((a, b) => b.score - a.score);
  }

  quote(riderId, { pickup, dropoff, mode = 'ride', requirements, weightKg = 1 }) {
    if (!['ride', 'delivery'].includes(mode)) throw new AppError(400, 'bad_mode', 'Choose a ride or a delivery');
    if (mode === 'delivery' && !(Number.isFinite(weightKg) && weightKg > 0 && weightKg <= CLASSES.truck.maxKg)) {
      throw new AppError(400, 'bad_weight', `Package weight must be above 0 and at most ${CLASSES.truck.maxKg} kg`);
    }
    this.mayBook(mode);
    const needs = cleanList(requirements);
    const from = assertPoint(pickup, 'pickup');
    const to = assertPoint(dropoff, 'dropoff');
    const { km, minutes } = this.way(from, to);
    if (km < 0.3 || km > this.rules.maxTripKm) throw new AppError(400, 'bad_trip', `Trip must be between 0.3 and ${this.rules.maxTripKm} km`);
    const widest = this.rules.radiiKm.at(-1);
    const options = [];
    // The kind of car that would come first, so the list can show it.
    const looks = (d, brand) => ({ model: d?.model ?? '', color: d?.color ?? '', brand });
    for (const vehicleClass of Object.keys(CLASSES)) {
      const spec = CLASSES[vehicleClass];
      if (km > (spec.maxKm ?? Infinity) || !spec.modes.includes(mode) || !this.mayBook(mode, vehicleClass)) continue;
      if (mode === 'delivery' && weightKg > spec.maxKg) continue;
      const fareKobo = this.fare(vehicleClass, km, minutes);
      const near = this.candidates({ vehicleClass, pickup: from, km, mode, requirements: needs }, widest);
      const byOperator = new Map();
      for (const c of near) {
        const best = byOperator.get(c.driver.partnerId);
        if (!best || c.pickupKm < best.pickupKm) byOperator.set(c.driver.partnerId, c);
      }
      const eta = (c) => (this.roads ? this.way(c.driver.location, from).minutes : minutesFor(c.pickupKm * 1.35));
      const base = { vehicleClass, label: CLASSES[vehicleClass].label, fareKobo };
      options.push({
        ...base, optionId: `${vehicleClass}:any`, operatorName: 'Fastest available',
        etaMin: near.length ? Math.min(...[...byOperator.values()].map(eta)) : null, ev: false, available: near.length > 0,
        ...looks(near[0]?.driver, null),
      });
      for (const [partnerId, c] of byOperator) {
        options.push({
          ...base, optionId: `${vehicleClass}:${partnerId ?? 'own'}`, operator: partnerId,
          operatorName: this.operatorName(partnerId), etaMin: eta(c), ev: c.driver.ev, available: true,
          ...looks(c.driver, this.brandOf?.(c.driver) ?? null),
        });
      }
    }
    const quote = { id: randomUUID(), riderId, pickup: from, dropoff: to, km, minutes, mode, requirements: needs, weightKg: mode === 'delivery' ? weightKg : null, options, expiresAt: this.now() + RULES.quoteMs };
    this.quotes.set(quote.id, quote);
    return quote;
  }

  // ---- orders ----
  // A wallet ride is only booked when the wallet can cover it.
  payMethod(riderId, payment, fareKobo, orderId) {
    const way = ['wallet', 'transfer'].includes(payment) ? payment : 'cash';
    if (!this.mayPayBy(way)) throw new AppError(409, 'pay_off', 'That way to pay is not available. Choose another.');
    if (way !== 'wallet') return way;
    if (!this.canPay) throw new AppError(400, 'no_wallet', 'Wallet payment is not available');
    this.canPay(riderId, fareKobo, orderId);
    return 'wallet';
  }

  createOrder(riderId, { quoteId, optionId, offerKobo, payment = 'cash', parcel, carRef }, idemKey) {
    if (!idemKey) throw new AppError(400, 'idempotency_required', 'Idempotency-Key header is required');
    const key = `${riderId}|${idemKey}`;
    if (this.idem.has(key)) return this.orders.get(this.idem.get(key));
    const quote = this.quotes.get(quoteId);
    if (!quote || quote.riderId !== riderId) throw new AppError(404, 'no_quote', 'Quote not found');
    if (quote.expiresAt < this.now()) throw new AppError(409, 'quote_expired', 'Price expired, please refresh');
    const option = quote.options.find((o) => o.optionId === optionId);
    if (!option) throw new AppError(400, 'bad_option', 'Unknown ride option');
    if (!this.mayBook(quote.mode, option.vehicleClass)) throw new AppError(409, 'not_available', 'That vehicle type is not available. Choose another.');
    for (const o of this.orders.values()) {
      if (o.riderId === riderId && ACTIVE.has(o.state)) throw new AppError(409, 'ride_in_progress', 'You already have a ride in progress');
    }
    const fareKobo = offerKobo == null ? option.fareKobo : checkOffer(option.fareKobo, offerKobo, this.rules);
    // A car tapped on the map is asked first, if it can still take this trip.
    let preferred = null;
    if (carRef) {
      const probe = { vehicleClass: option.vehicleClass, pickup: quote.pickup, km: quote.km, operator: option.operator, mode: quote.mode, requirements: quote.requirements };
      preferred = this.candidates(probe, this.rules.radiiKm.at(-1)).find((c) => c.driver.mapRef === carRef)?.driver;
      if (!preferred) throw new AppError(409, 'car_gone', 'That car cannot take this trip any more. Choose another.');
    }
    const order = this.#newOrder({
      riderId, sourcePartner: null, pickup: quote.pickup, dropoff: quote.dropoff, km: quote.km,
      vehicleClass: option.vehicleClass, fareKobo, payment: this.payMethod(riderId, payment, fareKobo),
      operator: option.operator, mode: quote.mode, requirements: quote.requirements, estimateKobo: option.fareKobo,
      ...(preferred && { preferred: preferred.id }),
      parcel: quote.mode === 'delivery' ? this.#parcel(parcel, quote.weightKg) : null,
    });
    this.idem.set(key, order.id);
    this.#dispatch(order);
    return order;
  }

  partnerOrder(partnerId, { partnerRef, pickup, dropoff, vehicleClass, fareKobo }) {
    if (!partnerRef) throw new AppError(400, 'ref_required', 'partnerRef is required');
    const key = `partner:${partnerId}|${partnerRef}`;
    if (this.idem.has(key)) return this.orders.get(this.idem.get(key));
    const from = assertPoint(pickup, 'pickup');
    const to = assertPoint(dropoff, 'dropoff');
    const { km, minutes } = this.way(from, to);
    if (km < 0.3 || km > this.rules.maxTripKm) throw new AppError(400, 'bad_trip', `Trip must be between 0.3 and ${this.rules.maxTripKm} km`);
    if (!Object.hasOwn(CLASSES, vehicleClass) || !CLASSES[vehicleClass].modes.includes('ride')) throw new AppError(400, 'bad_class', 'Partner orders are rides only for now');
    if (!this.mayBook('ride', vehicleClass)) throw new AppError(409, 'not_available', 'That vehicle type is not available');
    if (km > (CLASSES[vehicleClass]?.maxKm ?? Infinity)) throw new AppError(400, 'bad_trip', 'Trip too long for this vehicle');
    const fare = checkOffer(this.fare(vehicleClass, km, minutes), fareKobo, this.rules);
    const order = this.#newOrder({
      riderId: null, sourcePartner: partnerId, partnerRef: String(partnerRef).slice(0, 64),
      pickup: from, dropoff: to, km, vehicleClass, fareKobo: fare, payment: 'partner', operator: undefined,
      mode: 'ride', requirements: [], estimateKobo: fare, parcel: null,
    });
    this.idem.set(key, order.id);
    this.#dispatch(order);
    return order;
  }

  #parcel(input, weightKg) {
    const text = (value, max) => String(value ?? '').trim().slice(0, max);
    const parcel = {
      description: text(input?.description, 120), recipientName: text(input?.recipientName, 40),
      recipientPhone: text(input?.recipientPhone, 20), payer: input?.payer === 'recipient' ? 'recipient' : 'sender', weightKg,
    };
    if (!parcel.description || !parcel.recipientName || !/^\+?[\d ]{7,20}$/.test(parcel.recipientPhone)) {
      throw new AppError(400, 'bad_parcel', 'Describe the package and give the recipient’s name and phone');
    }
    if (input.noProhibitedItems !== true) throw new AppError(400, 'bad_parcel', 'Confirm the package holds nothing illegal or dangerous');
    return parcel;
  }

  // The rider may raise the price while we are still looking for a driver.
  raisePrice(riderId, orderId, offerKobo) {
    const order = this.order(orderId);
    if (order.riderId !== riderId) throw new AppError(403, 'not_yours', 'Not your ride');
    if (order.state !== 'SEARCHING') throw new AppError(409, 'bad_state', `Order is ${order.state}`);
    const fare = checkOffer(order.estimateKobo, offerKobo, this.rules);
    if (fare <= order.fareKobo) throw new AppError(400, 'not_higher', 'Offer more than the current price');
    if (order.payment === 'wallet') this.canPay(riderId, fare, order.id);
    if (order.offer) this.#release(order.offer.driverId);
    order.offer = null;
    order.fareKobo = fare;
    order.excluded = new Set(order.cancelledBy); // those who declined may want the new price
    order.searchSince = this.now();
    this.#log(order, 'price_raised');
    this.#dispatch(order);
    return order;
  }

  #newOrder(fields) {
    const order = {
      id: randomUUID(), ...fields, test: this.testing(fields.sourcePartner), state: 'SEARCHING', driverId: null, offer: null, excluded: new Set(), cancelledBy: new Set(),
      dropoffCode: String(randomInt(0, 10000)).padStart(4, '0'), codeTries: 0,
      pin: String(randomInt(0, 10000)).padStart(4, '0'), pinTries: 0, createdAt: this.now(),
      searchSince: this.now(), acceptedAt: null, cancelFeeKobo: 0, split: null, events: [],
      rates: {
        cancelFreeMs: this.rules.cancelFreeMs,
        own: this.tariff.ownFeeBps, network: this.tariff.networkFeeBps, cancelFeeKobo: this.tariff.cancelFeeKobo,
        shares: Object.fromEntries(Object.entries(this.partners).map(([id, x]) => [id, { supplyBps: x.supplyBps, demandBps: x.demandBps }])),
      },
    };
    this.orders.set(order.id, order);
    this.#log(order, 'created');
    return order;
  }

  order(id) {
    const o = this.orders.get(id);
    if (!o) throw new AppError(404, 'no_order', 'Order not found');
    return o;
  }

  #log(order, type) {
    order.events.push({ type, at: this.now() });
    this.onLog?.(order, type);
  }

  #move(order, from, to) {
    if (!from.includes(order.state)) throw new AppError(409, 'bad_state', `Order is ${order.state}`);
    order.state = to;
    this.#log(order, to);
  }

  preview(order, driver) {
    return splitFare({ fare: order.fareKobo, ...this.#feeInputs(order, driver) });
  }

  open(fields) {
    return this.#newOrder(fields);
  }

  note(order, type) {
    this.#log(order, type);
  }

  giveUp(order) {
    this.#move(order, ['SEARCHING'], 'NO_DRIVER');
  }

  // ---- dispatch ----
  #dispatch(order) {
    if (order.shared || order.state !== 'SEARCHING' || order.offer) return; // shared rides are matched by Pool
    const asked = order.preferred && this.candidates(order, this.rules.radiiKm.at(-1)).find((c) => c.driver.id === order.preferred);
    for (const radius of asked ? [this.rules.radiiKm.at(-1)] : this.rules.radiiKm) {
      const best = asked || this.#closest(order, radius);
      if (!best) continue;
      this.#offer(order, best, radius);
      return;
    }
  }

  // The best few, ranked again by how far they really have to drive.
  #closest(order, radius) {
    const found = this.candidates(order, radius);
    if (!this.roads || found.length < 2) return found[0];
    const now = this.now();
    return found.slice(0, 6).map((c) => ({ ...c, score: scoreDriver(c.driver, Math.min(radius, this.way(c.driver.location, order.pickup).km / 1.35), radius, now) }))
      .sort((a, b) => b.score - a.score)[0];
  }

  #offer(order, { driver: d, pickupKm }, radiusKm) {
    d.lock = order.id;
    d.offered += 1;
    order.offer = { driverId: d.id, pickupKm, radiusKm, expiresAt: this.now() + this.rules.offerMs };
    this.#log(order, 'offered');
  }

  #release(driverId) {
    const d = this.drivers.get(driverId);
    if (d) {
      d.lock = this.holds?.(driverId) ?? null;
      d.idleSince = this.now();
    }
  }

  // Expire offers, retry searches. Safe to call at any time.
  tick() {
    const now = this.now();
    for (const order of this.orders.values()) {
      if (order.shared || order.state !== 'SEARCHING') continue;
      if (order.offer && order.offer.expiresAt <= now) {
        order.excluded.add(order.offer.driverId);
        this.#release(order.offer.driverId);
        order.offer = null;
        this.#log(order, 'offer_expired');
      }
      if (!order.offer && now - order.searchSince >= this.rules.searchMs) this.#move(order, ['SEARCHING'], 'NO_DRIVER');
      else this.#dispatch(order);
    }
  }

  respond(driverId, orderId, accept) {
    this.tick();
    const order = this.order(orderId);
    if (order.state !== 'SEARCHING' || order.offer?.driverId !== driverId) {
      throw new AppError(409, 'offer_gone', 'This offer is no longer available');
    }
    const d = this.driver(driverId);
    if (accept) {
      order.offer = null;
      order.driverId = driverId;
      order.acceptedAt = this.now();
      d.accepted += 1;
      this.#move(order, ['SEARCHING'], 'ACCEPTED');
    } else {
      order.offer = null;
      order.excluded.add(driverId);
      this.#release(driverId);
      this.#log(order, 'declined');
      this.#dispatch(order);
    }
    return order;
  }

  #assigned(driverId, orderId) {
    const order = this.order(orderId);
    if (order.driverId !== driverId) throw new AppError(403, 'not_yours', 'Not your trip');
    return order;
  }

  arrived(driverId, orderId) {
    const order = this.#assigned(driverId, orderId);
    this.#move(order, ['ACCEPTED'], 'ARRIVED');
    return order;
  }

  start(driverId, orderId, pin) {
    const order = this.#assigned(driverId, orderId);
    if (order.state !== 'ARRIVED') throw new AppError(409, 'bad_state', `Order is ${order.state}`);
    if (order.pinTries >= RULES.pinAttempts) throw new AppError(429, 'pin_locked', 'Too many wrong PINs, contact support');
    if (String(pin) !== order.pin) {
      order.pinTries += 1;
      throw new AppError(400, 'wrong_pin', 'Wrong PIN');
    }
    this.#move(order, ['ARRIVED'], 'IN_PROGRESS');
    return order;
  }

  complete(driverId, orderId, code) {
    const order = this.#assigned(driverId, orderId);
    // A delivery ends only with the code the sender gave the recipient.
    if (order.mode === 'delivery' && order.state === 'IN_PROGRESS') {
      if (order.codeTries >= RULES.pinAttempts) throw new AppError(429, 'pin_locked', 'Too many wrong codes, contact support');
      if (String(code) !== order.dropoffCode) {
        order.codeTries += 1;
        throw new AppError(400, 'wrong_pin', 'Wrong delivery code');
      }
    }
    this.#move(order, ['IN_PROGRESS'], 'COMPLETED');
    const d = this.driver(driverId);
    // For the desk, when someone says the trip ended in the wrong place.
    if (d.location) order.endedAwayKm = tenth(straightKm(d.location, order.dropoff));
    order.split = splitFare({
      fare: order.fareKobo,
      ...this.#feeInputs(order, d),
    });
    this.ledger.push({ orderId: order.id, supplyPartnerId: d.partnerId, demandPartnerId: order.sourcePartner, at: this.now(), ...order.split });
    d.completed += 1;
    d.earningsKobo += order.split.driverNet;
    if (d.ev) d.rangeKm = Math.max(0, d.rangeKm - order.km);
    d.location = order.dropoff;
    for (const hook of this.onComplete) hook(order, d);
    this.#release(driverId);
    this.tick();
    return order;
  }

  // Trips keep the free time that was promised when they were booked.
  #freeMs(order) {
    return order.rates?.cancelFreeMs ?? this.rules.cancelFreeMs;
  }

  // What cancelling costs the passenger at this moment.
  cancelCost(order) {
    const late = order.acceptedAt && this.now() - order.acceptedAt > this.#freeMs(order);
    return late ? order.rates?.cancelFeeKobo ?? RULES.cancelFeeKobo : 0;
  }

  // Why a trip was cancelled, for the desk. It is not shown to the other person.
  #why(order, by, reason) {
    const text = String(reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text) (order.cancelReasons ??= []).push({ by, reason: text, at: this.now() });
  }

  riderCancel(riderId, orderId, reason) {
    const order = this.order(orderId);
    if (order.riderId !== riderId) throw new AppError(403, 'not_yours', 'Not your ride');
    const cost = this.cancelCost(order);
    this.#move(order, ['SEARCHING', 'ACCEPTED', 'ARRIVED'], 'CANCELLED');
    this.#why(order, 'passenger', reason);
    if (cost) order.cancelFeeKobo = cost;
    this.#release(order.offer?.driverId ?? order.driverId);
    order.offer = null;
    this.tick();
    return order;
  }

  driverCancel(driverId, orderId, reason) {
    const order = this.#assigned(driverId, orderId);
    this.#move(order, ['ACCEPTED', 'ARRIVED'], 'SEARCHING');
    this.#why(order, 'driver', reason);
    order.excluded.add(driverId);
    order.cancelledBy.add(driverId);
    order.driverId = null;
    order.acceptedAt = null;
    order.pinTries = 0;
    order.searchSince = this.now();
    this.#release(driverId);
    this.#dispatch(order);
    return order;
  }

  // Operations may end a trip that has not started. The rider pays nothing.
  adminCancel(orderId) {
    const order = this.order(orderId);
    this.#move(order, ['SEARCHING', 'ACCEPTED', 'ARRIVED'], 'CANCELLED');
    const driverId = order.offer?.driverId ?? order.driverId;
    order.offer = null;
    this.#release(driverId);
    this.tick();
    return order;
  }

  sos(order, role, location) {
    this.#log(order, 'sos');
    return this.#incident(role, { rider: order.riderId, driver: order.driverId }[role] ?? null, order, order.driverId, location);
  }

  // SOS raised outside a trip screen. A trip still running is attached to it.
  alert(role, userId, location) {
    const order = [...this.orders.values()].findLast((o) => ACTIVE.has(o.state) && (role === 'driver' ? o.driverId : o.riderId) === userId);
    return order ? this.sos(order, role, location) : this.#incident(role, userId, null, role === 'driver' ? userId : null, location);
  }

  #incident(role, userId, order, driverId, location) {
    const point = location && Number.isFinite(location.lat) && Number.isFinite(location.lng)
      ? { lat: location.lat, lng: location.lng } : null;
    const now = this.now();
    const orderId = order?.id ?? null;
    const car = this.drivers.get(driverId);
    // Pressing again adds to the alert already there, and puts it back in front of the desk.
    const held = this.incidents.find((i) => i.status !== 'RESOLVED' && i.raisedBy === role && i.orderId === orderId && i.driverId === driverId && (i.userId ?? null) === userId);
    if (held && (userId || orderId)) {
      held.location = point ?? held.location;
      if (now - (held.lastAt ?? held.at) > 30_000) {
        Object.assign(held, { status: 'OPEN', lastAt: now, presses: (held.presses ?? 1) + 1 });
        (held.history ??= []).push({ at: now, by: 'Junction', action: 'SOS pressed again', detail: '' });
      }
      return held;
    }
    const incident = {
      id: randomUUID(), orderId, driverId, userId, reason: '', raisedBy: role, location: point, status: 'OPEN', at: now, lastAt: now, presses: 1, history: [], police: [],
      // How things stood at that moment. The trip and the car move on afterwards.
      moment: { state: order?.state ?? null, car: car?.location ? { lat: car.location.lat, lng: car.location.lng, at: car.lastSeen } : null },
    };
    this.incidents.push(incident);
    for (const then of this.onIncident) then(incident);
    return incident;
  }

  availableCars() {
    return [...this.drivers.values()]
      .filter((d) => d.online && d.verified && !d.lock && !this.blocker?.(d) && !this.suspended(d.partnerId) && !this.testing(d.partnerId) && (d.bot || this.now() - d.lastSeen <= RULES.staleMs))
      .map((d) => this.#mapCar(d));
  }

  // What a rider may see of a vehicle that is not theirs: no identity, rounded position.
  // The same description of a vehicle for the passenger's map and the desk's.
  mapCar(d) {
    return this.#mapCar(d);
  }

  // Rounded first, then put on the nearest road, so the true spot cannot be worked out from it.
  #spot(d) {
    const [lat, lng] = [blur(d.location.lat), blur(d.location.lng)];
    if (!this.roads) return { lat, lng };
    const had = kerbs.get(d);
    if (had?.lat === lat && had.lng === lng) return had.at;
    const { lat: y, lng: x } = this.roads.onRoad({ lat, lng });
    const at = { lat: Math.round(y * 1e5) / 1e5, lng: Math.round(x * 1e5) / 1e5 };
    kerbs.set(d, { lat, lng, at });
    return at;
  }

  #mapCar(d) {
    return {
      ref: d.mapRef, ...this.#spot(d), vehicleClass: d.vehicleClass, ev: d.ev,
      features: d.features, deliveries: d.deliveries, operatorName: this.operatorName(d.partnerId),
      make: d.make, model: d.model, color: d.color, brand: this.brandOf?.(d) ?? null,
    };
  }

  // Progress of a search, so the rider knows what is happening.
  #search(order) {
    const offered = order.offer && this.drivers.get(order.offer.driverId);
    const radiusKm = order.offer?.radiusKm ?? this.rules.radiiKm.at(-1);
    const count = (type) => order.events.filter((e) => e.type === type).length;
    const way = offered && this.way(offered.location, order.pickup);
    return {
      radiusKm, nearby: this.candidates(order, radiusKm).length + (offered ? 1 : 0),
      asked: count('offered'), declined: count('declined') + count('offer_expired'),
      candidate: offered ? {
        ...this.#mapCar(offered), distanceKm: tenth(way.km), etaMin: way.minutes,
        secondsLeft: Math.max(0, Math.ceil((order.offer.expiresAt - this.now()) / 1000)),
      } : null,
    };
  }

  // ---- views: each audience sees only what it needs ----
  view(order, audience) {
    const d = order.driverId ? this.drivers.get(order.driverId) : null;
    const base = {
      id: order.id, state: order.state, vehicleClass: order.vehicleClass, fareKobo: order.fareKobo,
      payment: order.payment, pickup: order.pickup, dropoff: order.dropoff, km: Math.round(order.km * 10) / 10,
      source: order.sourcePartner ? this.operatorName(order.sourcePartner) : OWN,
      mode: order.mode, requirements: order.requirements, shared: !!order.shared,
      parcel: order.parcel && { description: order.parcel.description, payer: order.parcel.payer, media: order.parcel.media?.mime },
    };
    const live = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(order.state);
    const parcel = order.parcel && { ...order.parcel, media: order.parcel.media?.mime };
    const call = live && !!d && !d.viaPartnerApi && !order.sourcePartner;
    const chat = call && !order.shared; // a shared car has one group chat instead
    if (audience === 'rider') {
      const goal = order.state === 'ACCEPTED' ? order.pickup : order.state === 'IN_PROGRESS' ? order.dropoff : null;
      const way = d && goal ? this.way(d.location, goal) : null;
      return {
        ...base, chat, call, cancelFeeKobo: order.cancelFeeKobo, cancelCostKobo: this.cancelCost(order), freeCancelUntil: order.acceptedAt ? order.acceptedAt + this.#freeMs(order) : null, estimateKobo: order.estimateKobo, parcel,
        dropoffCode: order.mode === 'delivery' && live ? order.dropoffCode : undefined,
        pin: ['ACCEPTED', 'ARRIVED'].includes(order.state) ? order.pin : undefined,
        // The assigned driver's live position is shared only while the job is running.
        driver: d && {
          name: d.name, plate: d.plate, rating: d.rating, ev: d.ev, operatorName: this.operatorName(d.partnerId), brand: this.brandOf?.(d) ?? null,
          vehicleClass: d.vehicleClass, make: d.make, model: d.model, color: d.color,
          ...(live && { ref: d.mapRef, lat: d.location.lat, lng: d.location.lng }),
        },
        etaMin: way?.minutes, distanceKm: way ? tenth(way.km) : undefined,
        search: order.state === 'SEARCHING' ? this.#search(order) : undefined,
      };
    }
    // Recipient contact is shown only to the driver carrying the package.
    if (audience === 'driver') return { ...base, chat, split: order.split, parcel: live ? parcel : base.parcel };
    return { ...base, partnerRef: order.partnerRef, driver: d && { name: d.name, plate: d.plate } };
  }

  #toPickup(d, order) {
    if (!this.roads) return { pickupKm: tenth(order.offer.pickupKm) };
    const way = this.way(d.location, order.pickup);
    return { pickupKm: tenth(way.km), pickupMinutes: way.minutes };
  }

  driverState(driverId) {
    this.tick();
    const d = this.driver(driverId);
    const order = d.lock ? this.orders.get(d.lock) : null;
    let offer = null;
    let trip = null;
    if (order?.state === 'SEARCHING') {
      const preview = splitFare({ fare: order.fareKobo, ...this.#feeInputs(order, d) });
      offer = {
        ...this.view(order, 'driver'), split: preview, ...this.#toPickup(d, order),
        secondsLeft: Math.max(0, Math.ceil((order.offer.expiresAt - this.now()) / 1000)),
      };
    } else if (order) {
      trip = this.view(order, 'driver');
    }
    return {
      driver: { ref: d.mapRef, lat: d.location?.lat, lng: d.location?.lng, vehicleClass: d.vehicleClass, make: d.make, model: d.model, color: d.color, brand: this.brandOf?.(d) ?? null, name: d.name, plate: d.plate, verified: d.verified, rejection: d.rejection, hasVehicle: d.hasVehicle, online: d.online, ev: d.ev, rangeKm: Math.round(d.rangeKm), operatorName: this.operatorName(d.partnerId) },
      earningsKobo: d.earningsKobo, trips: d.completed, offer, trip,
    };
  }
}
