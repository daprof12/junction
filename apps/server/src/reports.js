// How the business is doing over a number of days, beside the same number of days before.
import { CLASSES } from './domain.js';
import { areaOfPoint } from './regions.js';

const DAY = 86_400_000;
const LAGOS = 3_600_000;
const dayOf = (t) => Math.floor((t + LAGOS) / DAY);
// What the desk calls a trip: a ride, a shared seat or a delivery.
export const kindOf = (o) => (o.shared ? 'shared' : o.mode === 'delivery' ? 'delivery' : 'ride');
const add = (list, f) => list.reduce((n, x) => n + f(x), 0);
const top = (map, size) => [...map].sort((a, b) => b[1] - a[1]).slice(0, size).map(([label, count]) => ({ label, count }));
const count = (list, f) => {
  const found = new Map();
  for (const x of list) {
    const key = f(x);
    if (key) found.set(key, (found.get(key) ?? 0) + 1);
  }
  return found;
};

export function createReports({ platform, accounts, fleet }) {
  // Today by the hour, beside yesterday up to the same minute.
  const today = () => {
    const now = platform.now();
    const start = dayOf(now) * DAY - LAGOS;
    const orders = [...platform.orders.values()].filter((o) => !o.test);
    const fees = (o) => o.split.platform + (o.companyShare?.feeKobo ?? 0);
    const during = (from, to) => {
      const within = (t) => t >= from && t <= to;
      const booked = orders.filter((o) => within(o.createdAt));
      const done = orders.filter((o) => o.state === 'COMPLETED' && o.split && within(o.completedAt ?? o.createdAt));
      return { booked, done, totals: {
        booked: booked.length, completed: done.length, faresKobo: add(done, (o) => o.fareKobo), feesKobo: add(done, fees),
        cancelled: booked.filter((o) => o.state === 'CANCELLED').length, noDriver: booked.filter((o) => o.state === 'NO_DRIVER').length,
      } };
    };
    const mine = during(start, now);
    const last = during(start - DAY, start - 1);
    const hourly = (list, from) => {
      const hours = Array(24).fill(0);
      for (const o of list) hours[Math.floor((o.createdAt - from) / LAGOS)]++;
      return hours;
    };
    const kinds = Object.fromEntries(['ride', 'shared', 'delivery'].map((kind) => [kind, { waiting: 0, underway: 0, completed: 0 }]));
    for (const o of mine.done) kinds[kindOf(o)].completed++;
    for (const o of orders) {
      if (o.state === 'SEARCHING') kinds[kindOf(o)].waiting++;
      else if (['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(o.state)) kinds[kindOf(o)].underway++;
    }
    return {
      hour: Math.floor((now - start) / LAGOS), now: mine.totals, before: during(start - DAY, now - DAY).totals,
      hours: hourly(mine.booked, start), hoursBefore: hourly(last.booked, start - DAY), kinds,
    };
  };
  const DAYS = [7, 30, 91];
  const report = (asked) => {
    const days = DAYS.includes(Number(asked)) ? Number(asked) : 30;
    const today = dayOf(platform.now());
    const first = today - days + 1;
    const orders = [...platform.orders.values()].filter((o) => !o.test).map((o) => ({ ...o, day: dayOf(o.createdAt) }));
    const during = (from) => orders.filter((o) => o.day >= from && o.day < from + days);
    const joined = (role, from) => [...accounts.accounts.values()].filter((a) => a.role === role && dayOf(a.createdAt) >= from && dayOf(a.createdAt) < from + days).length;
    const figures = (from) => {
      const list = during(from);
      const done = list.filter((o) => o.state === 'COMPLETED' && o.split);
      const ended = list.filter((o) => ['COMPLETED', 'CANCELLED', 'NO_DRIVER'].includes(o.state));
      const waits = list.filter((o) => o.acceptedAt).map((o) => o.acceptedAt - o.createdAt);
      return {
        booked: list.length, completed: done.length, faresKobo: add(done, (o) => o.fareKobo),
        feesKobo: add(done, (o) => o.split.platform + (o.companyShare?.feeKobo ?? 0)),
        donePct: ended.length ? Math.round((done.length / ended.length) * 100) : null,
        waitSec: waits.length ? Math.round(add(waits, (w) => w) / waits.length / 1000) : null,
        riders: joined('rider', from), drivers: joined('driver', from), companies: joined('company', from),
      };
    };
    const list = during(first);
    const done = list.filter((o) => o.state === 'COMPLETED' && o.split);
    return {
      days, now: figures(first), before: figures(first - days),
      byDay: Array.from({ length: days }, (_, i) => {
        const of = done.filter((o) => o.day === first + i);
        return { at: (first + i) * DAY, trips: of.length, faresKobo: add(of, (o) => o.fareKobo), feesKobo: add(of, (o) => o.split.platform + (o.companyShare?.feeKobo ?? 0)) };
      }),
      ends: { completed: done.length, cancelled: list.filter((o) => o.state === 'CANCELLED').length, noDriver: list.filter((o) => o.state === 'NO_DRIVER').length },
      types: Object.entries(CLASSES).map(([id, c]) => {
        const of = done.filter((o) => o.vehicleClass === id);
        return { id, label: c.label, trips: of.length, faresKobo: add(of, (o) => o.fareKobo) };
      }).filter((x) => x.trips).sort((a, b) => b.faresKobo - a.faresKobo),
      paidBy: top(count(done, (o) => o.payment), 5),
      places: top(count(list, (o) => areaOfPoint(o.pickup)), 8),
      reasons: top(count(list.flatMap((o) => o.cancelReasons ?? []), (x) => x.reason), 6),
      operators: top(count(done, (o) => { const id = platform.drivers.get(o.driverId)?.partnerId; return id ? platform.partners[id]?.name : 'Junction drivers'; }), 8),
      cars: [...fleet.vehicles.values()].filter((v) => v.status !== 'RETIRED').length,
    };
  };
  return { report, today };
}
