// Trip history, two-way ratings, disputes and driver earnings, all read from orders.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';

const DAY_MS = 86_400_000;
const LAGOS_MS = 3_600_000;
const RATE_DAYS = 7;
const DISPUTE_DAYS = 14;
export const DISPUTE_REASONS = ['overcharged', 'wrong_route', 'behaviour', 'safety', 'lost_item', 'damaged_package', 'not_paid', 'co_passenger', 'other'];
const SHOWN_EVENTS = ['created', 'price_raised', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'NO_DRIVER', 'sos'];

const dayNumber = (t) => Math.floor((t + LAGOS_MS) / DAY_MS);
const clean = (value, max) => String(value ?? '').trim().slice(0, max);

export class Trips {
  constructor(platform, fleet, campaigns) {
    this.platform = platform;
    this.fleet = fleet;
    this.campaigns = campaigns;
    this.disputes = new Map();
    platform.onComplete.push((order, driver) => {
      order.completedAt = platform.now();
      order.planCommissionKobo = fleet.commissionFor(driver.id, order.fareKobo);
    });
  }

  #mine(role, id, order) {
    return role === 'rider' ? order.riderId === id : order.driverId === id;
  }

  #order(role, id, orderId) {
    const order = this.platform.order(orderId);
    if (!this.#mine(role, id, order)) throw new AppError(403, 'not_yours', 'Not your trip');
    return order;
  }

  #summary(role, order) {
    const driver = order.driverId ? this.platform.drivers.get(order.driverId) : null;
    const dispute = [...this.disputes.values()].find((d) => d.orderId === order.id && d.raisedBy === role);
    return {
      id: order.id, state: order.state, mode: order.mode, at: order.createdAt,
      from: order.pickup.label ?? 'Pickup', to: order.dropoff.label ?? 'Drop-off', km: Math.round(order.km * 10) / 10,
      fareKobo: order.fareKobo, payment: order.payment, cancelFeeKobo: order.cancelFeeKobo,
      netKobo: role === 'driver' && order.split ? order.split.driverNet - (order.planCommissionKobo ?? 0) : undefined,
      driverName: role === 'rider' ? driver?.name : undefined, plate: role === 'rider' ? driver?.plate : undefined,
      myStars: order.ratings?.[role]?.stars ?? null, disputeStatus: dispute?.status ?? null,
    };
  }

  history(role, id) {
    return [...this.platform.orders.values()].filter((o) => this.#mine(role, id, o))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map((o) => this.#summary(role, o));
  }

  detail(role, id, orderId) {
    const order = this.#order(role, id, orderId);
    const age = this.platform.now() - (order.completedAt ?? order.createdAt);
    const dispute = [...this.disputes.values()].find((d) => d.orderId === order.id && d.raisedBy === role) ?? null;
    return {
      ...this.#summary(role, order),
      timeline: order.events.filter((e) => SHOWN_EVENTS.includes(e.type)).map((e) => ({ type: e.type, at: e.at })),
      split: role === 'driver' && order.split ? { ...order.split, companyShare: order.planCommissionKobo ?? 0 } : undefined,
      parcel: order.parcel ? { description: order.parcel.description, weightKg: order.parcel.weightKg } : null,
      canRate: order.state === 'COMPLETED' && !order.ratings?.[role] && age <= RATE_DAYS * DAY_MS,
      canDispute: ['COMPLETED', 'CANCELLED'].includes(order.state) && !dispute && age <= DISPUTE_DAYS * DAY_MS,
      dispute: dispute && { reason: dispute.reason, status: dispute.status, note: dispute.note },
    };
  }

  rate(role, id, orderId, { stars, comment }) {
    const order = this.#order(role, id, orderId);
    if (!this.detail(role, id, orderId).canRate) throw new AppError(409, 'cannot_rate', 'This trip can no longer be rated');
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new AppError(400, 'bad_stars', 'Choose 1 to 5 stars');
    order.ratings = { ...order.ratings, [role]: { stars, comment: clean(comment, 300), at: this.platform.now() } };
    if (role === 'rider') {
      const d = this.platform.driver(order.driverId);
      d.ratingSum = (d.ratingSum ?? 0) + stars;
      d.ratingCount = (d.ratingCount ?? 0) + 1;
      // Five starting votes of 4.8, so one bad trip cannot sink a new driver.
      d.rating = Math.round(((4.8 * 5 + d.ratingSum) / (5 + d.ratingCount)) * 100) / 100;
    }
    return { ok: true };
  }

  // The newest finished trip the driver has not rated yet, from the last day.
  pendingRating(driverId) {
    const since = this.platform.now() - DAY_MS;
    const order = [...this.platform.orders.values()]
      .filter((o) => o.driverId === driverId && o.state === 'COMPLETED' && o.completedAt > since && !o.ratings?.driver)
      .sort((a, b) => b.completedAt - a.completedAt)[0];
    return order ? { id: order.id, to: order.dropoff.label ?? 'Drop-off' } : null;
  }

  openDispute(role, id, orderId, { reason, details }) {
    if (!this.detail(role, id, orderId).canDispute) throw new AppError(409, 'cannot_dispute', 'A report already exists, or the time limit has passed');
    if (!DISPUTE_REASONS.includes(reason)) throw new AppError(400, 'bad_reason', 'Choose a reason');
    const text = clean(details, 1000);
    if (!text) throw new AppError(400, 'missing_field', 'Tell us what happened');
    const dispute = { id: randomUUID(), orderId, raisedBy: role, userId: id, reason, details: text, status: 'OPEN', note: '', at: this.platform.now(), resolvedAt: null };
    this.disputes.set(dispute.id, dispute);
    return { status: dispute.status };
  }

  // Records a decision only. Refunds go through the payment provider, not this system.
  resolveDispute(disputeId, { outcome, note }) {
    const dispute = this.disputes.get(disputeId);
    if (!dispute) throw new AppError(404, 'not_found', 'Report not found');
    if (dispute.status !== 'OPEN') throw new AppError(409, 'bad_state', `Report is ${dispute.status}`);
    if (!['UPHELD', 'REJECTED'].includes(outcome)) throw new AppError(400, 'bad_status', 'Outcome must be upheld or rejected');
    const why = clean(note, 500);
    if (!why) throw new AppError(400, 'missing_field', 'Explain the decision to both sides');
    Object.assign(dispute, { status: outcome, note: why, resolvedAt: this.platform.now() });
    this.fleet.audit.push({ action: outcome.toLowerCase(), kind: 'dispute', id: disputeId, reason: why, at: this.platform.now() });
    return dispute;
  }

  disputeQueue() {
    return [...this.disputes.values()].filter((d) => d.status === 'OPEN').map((d) => {
      const order = this.platform.order(d.orderId);
      return { ...d, trip: { ...this.#summary('rider', order), timeline: order.events.map((e) => ({ type: e.type, at: e.at })) } };
    });
  }

  disputesForCompany(companyId) {
    return [...this.disputes.values()].flatMap((d) => {
      const driver = this.platform.drivers.get(this.platform.order(d.orderId).driverId);
      return driver?.partnerId === companyId
        ? [{ driverName: driver.name, reason: d.reason, status: d.status, raisedBy: d.raisedBy, at: d.at }] : [];
    });
  }

  earnings(driverId) {
    const done = [...this.platform.orders.values()].filter((o) => o.driverId === driverId && o.state === 'COMPLETED' && o.completedAt);
    const awards = this.campaigns.awards.filter((a) => a.driverId === driverId);
    const total = (from, to) => {
      const trips = done.filter((o) => dayNumber(o.completedAt) >= from && dayNumber(o.completedAt) <= to);
      const sum = (f) => trips.reduce((n, o) => n + f(o), 0);
      const fees = (o) => o.split.platform + o.split.supplyPartner + o.split.demandPartner + o.split.levy;
      return {
        trips: trips.length, faresKobo: sum((o) => o.fareKobo), feesKobo: sum(fees),
        companyKobo: sum((o) => o.planCommissionKobo ?? 0),
        netKobo: sum((o) => o.split.driverNet - (o.planCommissionKobo ?? 0)),
        cashKobo: sum((o) => (o.payment === 'cash' ? o.fareKobo : 0)),
        bonusKobo: awards.filter((a) => dayNumber(a.at) >= from && dayNumber(a.at) <= to).reduce((n, a) => n + a.amountKobo, 0),
      };
    };
    const today = dayNumber(this.platform.now());
    const monday = today - ((today + 3) % 7);
    return {
      today: total(today, today), week: total(monday, today), lastWeek: total(monday - 7, monday - 1), all: total(0, today),
      days: Array.from({ length: 7 }, (_, i) => ({ date: (today - i) * DAY_MS, ...total(today - i, today - i) })),
    };
  }
}
