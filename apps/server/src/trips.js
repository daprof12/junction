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
const startOf = (day) => day * DAY_MS - LAGOS_MS; // midnight in Lagos

// A named period, the same stretch before it, and the bars that show it.
export function periodOf(now, range) {
  const today = dayNumber(now);
  const monday = today - ((today + 3) % 7);
  const spans = {
    week: [monday, today, 7], last_week: [monday - 7, monday - 1, 7], month: [today - 29, today, 30], quarter: [monday - 84, today, 91],
  };
  if (!Object.hasOwn(spans, range)) throw new AppError(400, 'bad_range', 'Choose a period from the list');
  const [from, to, back] = spans[range];
  // A week shows all seven days, so the ones still to come are empty.
  const step = range === 'quarter' ? 7 : 1;
  const slots = [];
  for (let at = from; at <= (range === 'week' ? monday + 6 : to); at += step) {
    slots.push({ first: at, last: at + step - 1, at: startOf(at), until: startOf(Math.min(at + step - 1, to)), future: at > to });
  }
  return { from, to, back, step, slots, startAt: startOf(from), endAt: Math.min(startOf(to + 1) - 1, now) };
}
export { dayNumber, startOf };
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
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 200).map((o) => this.#summary(role, o));
  }

  detail(role, id, orderId) {
    const order = this.#order(role, id, orderId);
    const age = this.platform.now() - (order.completedAt ?? order.createdAt);
    // Someone in danger may be sitting beside the other person: only whoever raised an SOS sees it.
    const ownSos = this.platform.incidents.some((i) => i.orderId === order.id && i.raisedBy === role)
      && !this.platform.incidents.some((i) => i.orderId === order.id && i.raisedBy !== role);
    const dispute = [...this.disputes.values()].find((d) => d.orderId === order.id && d.raisedBy === role) ?? null;
    return {
      ...this.#summary(role, order),
      timeline: order.events.filter((e) => SHOWN_EVENTS.includes(e.type) && (e.type !== 'sos' || ownSos)).map((e) => ({ type: e.type, at: e.at })),
      split: role === 'driver' && order.split ? { ...order.split, companyShare: order.planCommissionKobo ?? 0 } : undefined,
      parcel: order.parcel ? { description: order.parcel.description } : null,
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
      const order = this.platform.order(d.orderId);
      const driver = this.platform.drivers.get(order.driverId);
      return driver && this.fleet.contractAt(companyId, driver.id, order.createdAt)
        ? [{ driverName: driver.name, reason: d.reason, status: d.status, raisedBy: d.raisedBy, at: d.at }] : [];
    });
  }

  // What a driver made between two days, and where the rest of each fare went.
  #totals(driverId) {
    const done = [...this.platform.orders.values()].filter((o) => o.driverId === driverId && o.state === 'COMPLETED' && o.completedAt);
    const awards = this.campaigns.awards.filter((a) => a.driverId === driverId);
    return (from, to, pick = () => true) => {
      const trips = done.filter((o) => dayNumber(o.completedAt) >= from && dayNumber(o.completedAt) <= to && pick(o));
      const sum = (f) => trips.reduce((n, o) => n + f(o), 0);
      const fees = (o) => o.split.platform + o.split.supplyPartner + o.split.demandPartner + o.split.levy;
      return {
        trips: trips.length, km: Math.round(sum((o) => o.km) * 10) / 10, days: new Set(trips.map((o) => dayNumber(o.completedAt))).size, faresKobo: sum((o) => o.fareKobo), feesKobo: sum(fees),
        junctionKobo: sum((o) => o.split.platform), partnerKobo: sum((o) => o.split.supplyPartner + o.split.demandPartner), levyKobo: sum((o) => o.split.levy),
        companyKobo: sum((o) => o.planCommissionKobo ?? 0),
        netKobo: sum((o) => o.split.driverNet - (o.planCommissionKobo ?? 0)),
        cashKobo: sum((o) => (o.payment === 'cash' ? o.fareKobo : 0)),
        bonusKobo: awards.filter((a) => dayNumber(a.at) >= from && dayNumber(a.at) <= to).reduce((n, a) => n + a.amountKobo, 0),
      };
    };
  }

  // The headline numbers on the driver's home screen.
  earnings(driverId) {
    const total = this.#totals(driverId);
    const today = dayNumber(this.platform.now());
    return { today: total(today, today), week: total(today - ((today + 3) % 7), today) };
  }

  // One period for the earnings page, with the same stretch of time before it to compare against.
  report(driverId, range) {
    const { from, to, back, step, slots, startAt, endAt } = periodOf(this.platform.now(), range);
    const total = this.#totals(driverId);
    const points = slots.map(({ first, last, ...x }) => ({ ...x, ...total(first, last) }));
    const hourOf = (o) => Math.floor(((o.completedAt + LAGOS_MS) % DAY_MS) / 3_600_000);
    return {
      range, from: startAt, to: startOf(to), points, step,
      total: total(from, to), before: total(from - back, to - back),
      dueKobo: this.fleet.dueBetween(driverId, startAt, endAt),
      hours: Array.from({ length: 6 }, (_, i) => ({ from: i * 4, ...total(from, to, (o) => Math.floor(hourOf(o) / 4) === i) })),
      weekdays: Array.from({ length: 7 }, (_, i) => ({ day: i, ...total(from, to, (o) => (dayNumber(o.completedAt) + 3) % 7 === i) })),
    };
  }
}
