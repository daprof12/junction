// Operations: live view, audit log, prices and partners. Changes are logged with a reason.
import { AppError, CLASSES, RULES, minutesFor } from './domain.js';
import { kindOf } from './reports.js';
import { STATES, areaOfPoint, stateOfPoint } from './regions.js';

const ACTIVE = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];
const LAGOS_MS = 3_600_000;
const day = (t) => Math.floor((t + LAGOS_MS) / 86_400_000);
// Dates from the desk are Nigerian calendar days.
export const inDays = (t, from, to) => {
  const on = new Date(t + LAGOS_MS).toISOString().slice(0, 10);
  return (!from || on >= from) && (!to || on <= to);
};

const TRIP_PAGE = 25;
// Where a page starts. A page past the end shows the last one.
export const pageStart = (page, size, total) => Math.min(Math.max(0, Math.floor(Number(page) || 0)), Math.max(0, Math.ceil(total / size) - 1)) * size;

// Allowed range of each price setting, in kobo, percent or basis points (100 = 1%).
const LIMITS = {
  base: [0, 1_000_000], perKm: [0, 200_000], perMin: [0, 50_000], min: [5_000, 5_000_000],
  sharePct: [30, 80], cancelFeeKobo: [0, 200_000], ownFeeBps: [0, RULES.capBps], networkFeeBps: [0, RULES.capBps],
  supplyBps: [0, RULES.capBps], demandBps: [0, RULES.capBps],
};

// How each setting reads in messages and in the audit log.
const NAMES = {
  base: 'starting fare', perKm: 'per km', perMin: 'per minute', min: 'lowest fare', sharePct: 'shared seat share',
  cancelFeeKobo: 'late cancellation fee', ownFeeBps: 'platform fee on Junction rides', networkFeeBps: 'platform fee with a partner',
  supplyBps: 'share for supplying the driver', demandBps: 'share for bringing the order',
};
const show = (key, value) => (key.endsWith('Bps') ? `${value / 100}%` : key.endsWith('Pct') ? `${value}%` : `₦${(value / 100).toLocaleString('en-NG')}`);

function number(value, key, what = NAMES[key]) {
  const [low, high] = LIMITS[key];
  if (!Number.isInteger(value) || value < low || value > high) {
    throw new AppError(400, 'out_of_range', `${what} must be a whole number from ${low} to ${high}`);
  }
  return value;
}

function reasonOf(body) {
  const why = String(body.reason ?? '').trim().slice(0, 200);
  if (!why) throw new AppError(400, 'missing_field', 'Say why you are making this change');
  return why;
}

export class Ops {
  // phoneOf(role, id) finds a number to call about a live trip.
  constructor(platform, fleet, documents, phoneOf, hub) {
    Object.assign(this, { platform, fleet, documents, phoneOf, hub });
  }

  #log(action, kind, id, reason, detail = '') {
    this.fleet.audit.push({ action, kind, id, reason, detail, at: this.platform.now() });
  }

  // ---- live ----
  #flag(order, minutes) {
    if (order.state === 'SEARCHING') return minutes >= 1 ? 'No driver yet' : null;
    const d = this.platform.drivers.get(order.driverId);
    if (d && !d.bot && this.platform.now() - d.lastSeen > RULES.staleMs) return 'Driver app has gone silent';
    if (order.state === 'ACCEPTED' && minutes > 20) return 'Pickup is taking too long';
    if (order.state === 'ARRIVED' && minutes > 10) return 'Waiting long at pickup';
    if (order.state === 'IN_PROGRESS' && minutes > 2 * minutesFor(order.km) + 15) return 'Trip is taking too long';
    return null;
  }

  live() {
    const now = this.platform.now();
    const orders = [...this.platform.orders.values()];
    const ago = (t) => Math.floor((now - t) / 60_000);
    const trips = orders.filter((o) => ACTIVE.includes(o.state)).map((o) => {
      const d = this.platform.drivers.get(o.driverId);
      const stateMin = ago(o.events.findLast((e) => e.type === o.state)?.at ?? o.createdAt);
      return {
        id: o.id, state: o.state, type: kindOf(o), vehicleClass: o.vehicleClass, from: o.pickup.label || 'Pickup', to: o.dropoff.label || 'Drop-off',
        fareKobo: o.fareKobo, ageMin: ago(o.createdAt), stateMin, flag: this.#flag(o, stateMin),
        pickup: o.pickup, dropoff: o.dropoff, driverRef: d?.mapRef ?? null,
        region: stateOfPoint(o.pickup), area: `${areaOfPoint(o.pickup)} ${areaOfPoint(o.dropoff)}`,
        driverName: d?.name ?? null, plate: d?.plate ?? null,
        driverPhone: d ? this.phoneOf('driver', d.id) : null, riderPhone: o.riderId ? this.phoneOf('rider', o.riderId) : null,
      };
    }).sort((a, b) => !!b.flag - !!a.flag || b.ageMin - a.ageMin);
    const drivers = [...this.platform.drivers.values()].filter((d) => d.online && d.location).map((d) => ({
      ...this.platform.mapCar(d), name: d.name, plate: d.plate, busy: !!d.lock,
      // The kinds of trip this driver takes.
      takes: [CLASSES[d.vehicleClass].modes.includes('ride') && 'ride', d.shared && 'shared', d.deliveries && 'delivery'].filter(Boolean),
      // Dispatch sees where the car is, not the rounded position a passenger gets.
      lat: d.location.lat, lng: d.location.lng,
      region: stateOfPoint(d.location), area: areaOfPoint(d.location),
    }));
    const today = orders.filter((o) => day(o.completedAt ?? o.createdAt) === day(now));
    return {
      counts: {
        online: drivers.length, free: drivers.filter((d) => !d.busy).length,
        searching: trips.filter((t) => t.state === 'SEARCHING').length, underway: trips.filter((t) => t.state !== 'SEARCHING').length,
        waitMin: Math.max(0, ...trips.filter((t) => t.state === 'SEARCHING').map((t) => t.stateMin)), flagged: trips.filter((t) => t.flag).length,
        alerts: this.platform.incidents.filter((i) => i.status !== 'RESOLVED').length,
        noDriverToday: today.filter((o) => o.state === 'NO_DRIVER').length,
      },
      trips, drivers, states: STATES,
    };
  }

  // ---- trip records: every booking, whatever became of it ----
  trips({ state = '', area = '', status = '', type = '', from = '', to = '', q = '', page = 0, size = TRIP_PAGE } = {}) {
    const wanted = String(q).trim().toLowerCase();
    const near = String(area).trim().toLowerCase();
    const all = [...this.platform.orders.values()].map((o) => {
      const d = this.platform.drivers.get(o.driverId);
      return {
        id: o.id, ref: o.id.slice(0, 8).toUpperCase(), at: o.createdAt, state: o.state, mode: kindOf(o),
        from: o.pickup.label || 'Pickup', to: o.dropoff.label || 'Drop-off', fareKobo: o.fareKobo,
        driverName: d?.name ?? '', plate: d?.plate ?? '', region: stateOfPoint(o.pickup),
        areas: [o.pickup.label, o.dropoff.label, areaOfPoint(o.pickup), areaOfPoint(o.dropoff)].join(' ').toLowerCase(),
      };
    });
    const found = all.filter((t) => (!state || t.region === state) && (!near || t.areas.includes(near))
      && (!status || t.state === status) && (!type || t.mode === type) && inDays(t.at, from, to)
      && (!wanted || [t.ref, t.driverName, t.plate, t.from, t.to].some((v) => v.toLowerCase().includes(wanted))))
      .sort((a, b) => b.at - a.at);
    const done = found.filter((t) => t.state === 'COMPLETED');
    // The export asks for everything that matches, up to a limit.
    const per = Math.min(2000, Math.max(1, Number(size) || TRIP_PAGE));
    const at = pageStart(page, per, found.length);
    return {
      size: per, page: at / per, total: found.length, completed: done.length, faresKobo: done.reduce((n, t) => n + t.fareKobo, 0),
      states: STATES, trips: found.slice(at, at + per).map(({ areas, ...t }) => t),
    };
  }

  trip(orderId) {
    const o = this.platform.orders.get(orderId);
    if (!o) throw new AppError(404, 'not_found', 'Trip not found');
    const d = this.platform.drivers.get(o.driverId);
    this.#log('viewed records of', 'trip', o.id, '');
    return {
      id: o.id, ref: o.id.slice(0, 8).toUpperCase(), at: o.createdAt, completedAt: o.completedAt ?? null, state: o.state,
      mode: o.shared ? 'shared' : o.mode, vehicleClass: o.vehicleClass, pickup: o.pickup, dropoff: o.dropoff, region: stateOfPoint(o.pickup),
      km: Math.round(o.km * 10) / 10, fareKobo: o.fareKobo, cancelFeeKobo: o.cancelFeeKobo ?? 0, payment: o.payment, cancelReasons: o.cancelReasons ?? [], endedAwayKm: o.endedAwayKm ?? null,
      split: o.split ?? null, parcel: o.parcel ? { description: o.parcel.description, weightKg: o.parcel.weightKg } : null,
      driver: d ? { id: d.id, ref: d.mapRef, name: d.name, plate: d.plate, vehicleClass: d.vehicleClass, color: d.color, phone: this.phoneOf('driver', d.id),
        // The position only means something while the trip is running.
        ...(ACTIVE.includes(o.state) && d.location && { lat: d.location.lat, lng: d.location.lng }) } : null,
      riderId: o.riderId && this.phoneOf('rider', o.riderId) ? o.riderId : null, riderPhone: o.riderId ? this.phoneOf('rider', o.riderId) : null,
      timeline: o.events.map((e) => ({ type: e.type, at: e.at })),
    };
  }

  cancelTrip(orderId, body) {
    const why = reasonOf(body);
    this.platform.adminCancel(orderId);
    this.#log('cancelled', 'trip', orderId, why);
    return { ok: true };
  }

  assignable(orderId) {
    return this.platform.assignable(orderId).slice(0, 10).map((c) => ({
      id: c.driver.id, name: c.driver.name, plate: c.driver.plate, km: Math.round(c.pickupKm * 10) / 10,
    }));
  }

  assign(orderId, body) {
    const why = reasonOf(body);
    this.platform.assign(orderId, body.driverId);
    this.#log('assigned a driver to', 'trip', orderId, why);
    return { ok: true };
  }

  // ---- audit ----
  #name(entry) {
    if (entry.kind === 'driver') return this.platform.drivers.get(entry.id)?.name;
    if (entry.kind === 'company') return this.fleet.companies.get(entry.id)?.name;
    if (entry.kind === 'company integration') return this.fleet.companies.get(entry.id)?.name;
    if (entry.kind === 'partner') return this.platform.partners[entry.id]?.name;
    if (entry.kind === 'document') {
      const doc = this.documents.items.get(entry.id);
      return doc && `${doc.ownerRole} ${doc.type.replaceAll('_', ' ')}`;
    }
    return null;
  }

  audit() {
    const ours = this.fleet.audit.map((a) => ({
      at: a.at, by: a.by ?? 'Operations', action: a.action, kind: a.kind, about: this.#name(a) ?? '', detail: a.detail ?? '', reason: a.reason ?? '',
    }));
    const theirs = this.fleet.activity.map((a) => ({
      at: a.at, by: a.by === 'owner' ? 'Company owner' : a.by, action: a.action.replaceAll('/', ' '), kind: 'company activity',
      about: this.fleet.companies.get(a.companyId)?.name ?? '', detail: '', reason: '',
    }));
    return [...ours, ...theirs].sort((a, b) => b.at - a.at).slice(0, 200);
  }

  // ---- prices. A change applies to bookings made after it. ----
  pricing() {
    const t = this.platform.tariff;
    return { ...t, limits: LIMITS, capBps: RULES.capBps, classes: Object.fromEntries(Object.entries(t.classes).map(([id, c]) => [id, { ...c, label: CLASSES[id].label }])) };
  }

  setPricing(body) {
    const why = reasonOf(body);
    const current = this.platform.tariff;
    // Everything is checked before anything changes.
    const next = structuredClone(current);
    const changes = [];
    const set = (target, key, value, label) => {
      if (value === undefined) return;
      number(value, key, label);
      if (value !== target[key]) changes.push(`${label}: ${show(key, target[key])} → ${show(key, value)}`);
      target[key] = value;
    };
    for (const [id, rates] of Object.entries(body.classes ?? {})) {
      if (!Object.hasOwn(next.classes, id)) throw new AppError(400, 'bad_class', 'Unknown vehicle class');
      for (const key of ['base', 'perKm', 'perMin', 'min']) set(next.classes[id], key, rates[key], `${CLASSES[id].label}, ${NAMES[key]}`);
    }
    for (const key of ['sharePct', 'cancelFeeKobo', 'ownFeeBps', 'networkFeeBps']) set(next, key, body[key], NAMES[key]);
    if (!changes.length) throw new AppError(400, 'no_change', 'Nothing was changed');
    this.platform.tariff = next;
    this.#log('changed', 'pricing', null, why, changes.join(', '));
    return this.pricing();
  }

  // ---- partners and managed companies ----
  partners() {
    const orders = [...this.platform.orders.values()].filter((o) => o.state === 'COMPLETED' && o.split && !o.test);
    const driverPartner = (o) => this.platform.drivers.get(o.driverId)?.partnerId;
    return Object.entries(this.platform.partners).map(([id, p]) => {
      const drivers = [...this.platform.drivers.values()].filter((d) => d.partnerId === id);
      const supplied = orders.filter((o) => driverPartner(o) === id);
      const brought = orders.filter((o) => o.sourcePartner === id);
      return {
        id, name: p.name, testing: !!p.testing, webhookUrl: p.webhookUrl ?? '', managed: !!p.managed, suspended: !!p.suspended, supplyBps: p.supplyBps, demandBps: p.demandBps,
        drivers: drivers.length, online: drivers.filter((d) => d.online).length,
        tripsSupplied: supplied.length, ordersBrought: brought.length,
        earnedKobo: supplied.reduce((n, o) => n + o.split.supplyPartner, 0) + brought.reduce((n, o) => n + o.split.demandPartner, 0),
        lastApiCall: p.lastSeen ?? null,
      };
    });
  }

  // Everything changed on the partner's form, saved in one go with one reason.
  savePartner(id, body) {
    const steps = [() => this.setPartner(id, body), () => this.setConnection(id, body)];
    let changed = false;
    for (const step of steps) {
      try {
        step();
        changed = true;
      } catch (e) {
        if (e.code !== 'no_change') throw e;
      }
    }
    if (!changed) throw new AppError(400, 'no_change', 'Nothing was changed');
    return { ok: true };
  }

  setPartner(id, body) {
    if (!Object.hasOwn(this.platform.partners, id)) throw new AppError(404, 'not_found', 'Partner not found');
    const why = reasonOf(body);
    const p = this.platform.partners[id];
    const next = {};
    const changes = [];
    if (typeof body.suspended === 'boolean' && body.suspended !== !!p.suspended) {
      next.suspended = body.suspended;
      changes.push(body.suspended ? 'suspended' : 'resumed');
    }
    for (const key of ['supplyBps', 'demandBps']) {
      if (body[key] === undefined || body[key] === p[key]) continue;
      if (p.managed) throw new AppError(409, 'managed', 'Managed companies are billed as Junction rides');
      next[key] = number(body[key], key);
      changes.push(`${NAMES[key]}: ${show(key, p[key])} → ${show(key, next[key])}`);
    }
    if (!changes.length) throw new AppError(400, 'no_change', 'Nothing was changed');
    Object.assign(p, next);
    this.platform.partnerSettings[id] = { ...this.platform.partnerSettings[id], ...next };
    this.#log('changed', 'partner', id, why, changes.join(', '));
    return { ok: true };
  }

  addPartner(body) {
    const why = reasonOf(body);
    const keys = this.hub.add(body);
    this.#log('added', 'partner', keys.id, why);
    return keys;
  }

  issueKeys(id, body) {
    const why = reasonOf(body);
    const keys = this.hub.issueKeys(id, { portalOnly: body.portalOnly === true });
    this.#log(keys.secret ? 'issued new keys to' : 'issued a new portal key to', 'partner', id, why);
    return keys;
  }

  setConnection(id, body) {
    const why = reasonOf(body);
    const p = this.hub.partner(id);
    const changes = [];
    if (body.webhookUrl !== undefined && body.webhookUrl !== (p.webhookUrl ?? '')) {
      this.hub.setWebhook(id, body.webhookUrl);
      changes.push(`message address: ${p.webhookUrl || 'none'}`);
    }
    if (typeof body.testing === 'boolean' && body.testing !== !!p.testing) {
      this.hub.setStage(id, body.testing);
      changes.push(body.testing ? 'back to testing' : 'gone live');
    }
    if (!changes.length) throw new AppError(400, 'no_change', 'Nothing was changed');
    this.#log('changed', 'partner', id, why, changes.join(', '));
    return { ok: true };
  }
}
