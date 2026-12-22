// What a car owner's cars brought in over a period: by day, by car and by driver.
import { periodOf, startOf } from './trips.js';

const DAY_MS = 86_400_000;
const sum = (list, pick) => list.reduce((n, x) => n + pick(x), 0);

export function createOwnerReport({ platform, fleet, campaigns, managed }) {
  // Every naira that moved, as dated lines that know their contract. The deposit changes hands with the keys.
  function lines(companyId) {
    const contracts = [...fleet.contracts.values()].filter((c) => c.companyId === companyId);
    const paid = contracts.flatMap((c) => [
      ...(c.terms.depositKobo && c.terms.type !== 'salary' ? [{ at: c.startedAt, kobo: c.terms.depositKobo, feeKobo: 0, c }] : []),
      ...c.payments.map((p) => ({ at: p.at, kobo: p.amountKobo, feeKobo: p.feeKobo ?? 0, c }))]);
    const trips = [...platform.orders.values()].filter((o) => o.state === 'COMPLETED' && o.completedAt && o.driverId)
      .map((o) => ({ at: o.completedAt, o, c: fleet.contractAt(companyId, o.driverId, o.createdAt) })).filter((x) => x.c);
    return {
      contracts, trips,
      received: paid.filter((x) => x.c.terms.type !== 'salary'),
      // Deposits sent back, or turned into rent that is counted above as a payment.
      deposits: contracts.flatMap((c) => fleet.depositOut(c).map((x) => ({ ...x, c }))),
      salaries: paid.filter((x) => x.c.terms.type === 'salary'),
      bonuses: campaigns.awards.filter((a) => a.companyId === companyId && a.paidAt).map((a) => ({ at: a.paidAt, kobo: a.amountKobo })),
    };
  }

  // What our team keeps for running the cars, and the bills an owner agreed to bear.
  function managedCosts(companyId, received, from, to) {
    let feeKobo = 0;
    let costsKobo = 0;
    for (const a of managed.agreements.values()) {
      if (a.companyId !== companyId || a.service !== 'full' || !a.startedAt) continue;
      const until = Math.min(to, a.endedAt ?? Infinity);
      const collected = sum(received.filter((x) => {
        const since = fleet.vehicles.get(x.c.vehicleId)?.handedOver?.[a.id];
        return since !== undefined && x.at >= Math.max(since, from) && x.at <= until;
      }), (x) => x.kobo);
      feeKobo += Math.floor((collected * a.feeBps) / 10000);
      if (a.costsBy === 'owner') costsKobo += sum([...managed.bills.values()].filter((b) => b.agreementId === a.id && b.at >= from && b.at <= to), (b) => b.amountKobo) - fleet.chargesPaid(a.id, from, to);
    }
    return { feeKobo, costsKobo };
  }

  const due = (c, trips, from, to) => fleet.dueFor(c, from, to) + (c.startedAt >= from && c.startedAt <= to && c.terms.type !== 'salary' ? c.terms.depositKobo : 0)
    + sum(trips.filter((x) => x.c === c), (x) => x.o.planCommissionKobo ?? 0);

  function between(all, companyId, from, to) {
    const inside = (list) => list.filter((x) => x.at >= from && x.at <= to);
    const [received, salaries, bonuses, trips, deposits] = [all.received, all.salaries, all.bonuses, all.trips, all.deposits].map(inside);
    const cost = managedCosts(companyId, [...all.received, ...all.deposits.map((x) => ({ ...x, kobo: -x.kobo }))], from, to);
    const total = {
      receivedKobo: sum(received, (x) => x.kobo), dueKobo: sum(all.contracts, (c) => due(c, trips, from, to)),
      feesKobo: sum(received, (x) => x.feeKobo) + sum(trips, (x) => x.o.companyShare?.feeKobo ?? 0) + cost.feeKobo,
      costsKobo: cost.costsKobo, salariesKobo: sum(salaries, (x) => x.kobo), bonusesKobo: sum(bonuses, (x) => x.kobo), depositsKobo: sum(deposits, (x) => x.kobo),
      trips: trips.length, faresKobo: sum(trips, (x) => x.o.fareKobo), km: Math.round(sum(trips, (x) => x.o.km) * 10) / 10,
    };
    total.leftKobo = total.receivedKobo - total.feesKobo - total.costsKobo - total.salariesKobo - total.bonusesKobo - total.depositsKobo;
    return { total, received, trips };
  }

  return {
    report(companyId, range) {
      const period = periodOf(platform.now(), range ?? 'month');
      const { from, to, back, step, slots, startAt, endAt } = period;
      const all = lines(companyId);
      const { total, received, trips } = between(all, companyId, startAt, endAt);
      const earlier = between(all, companyId, startOf(from - back), startOf(to - back + 1) - 1).total;
      const days = to - from + 1;
      const share = (pick) => ({
        receivedKobo: sum(received.filter(pick), (x) => x.kobo), dueKobo: sum(all.contracts.filter((c) => pick({ c })), (c) => due(c, trips, startAt, endAt)),
        trips: trips.filter(pick).length, faresKobo: sum(trips.filter(pick), (x) => x.o.fareKobo),
      });
      // How much of the period a driver held the car.
      const held = (list) => Math.min(days, Math.ceil(sum(list, (c) => Math.max(0, Math.min(endAt, c.endedAt ?? endAt) - Math.max(startAt, c.startedAt))) / DAY_MS));
      return {
        range: range ?? 'month', from: startAt, to: endAt, step, days, total, before: { receivedKobo: earlier.receivedKobo, trips: earlier.trips },
        points: slots.map(({ at, until, future }) => {
          const end = until + DAY_MS - 1;
          const inside = (x) => x.at >= at && x.at <= end;
          return { at, until, future, receivedKobo: sum(received.filter(inside), (x) => x.kobo), trips: trips.filter(inside).length };
        }),
        cars: [...fleet.vehicles.values()].filter((v) => v.companyId === companyId).map((v) => ({
          vehicleId: v.id, plate: v.plate, model: v.model, status: v.status, ...share((x) => x.c.vehicleId === v.id), heldDays: held(all.contracts.filter((c) => c.vehicleId === v.id)),
        })).filter((v) => v.status !== 'RETIRED' || v.heldDays || v.receivedKobo).sort((a, b) => b.receivedKobo - a.receivedKobo || a.plate.localeCompare(b.plate)),
        drivers: all.contracts.map((c) => ({
          contractId: c.id, name: platform.driver(c.driverId).name, plate: fleet.vehicles.get(c.vehicleId).plate, type: c.terms.type, ...share((x) => x.c === c), heldDays: held([c]),
        })).filter((x) => x.heldDays || x.receivedKobo).sort((a, b) => b.receivedKobo - a.receivedKobo || a.name.localeCompare(b.name)),
      };
    },
  };
}
