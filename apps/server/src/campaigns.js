// Driver bonus campaigns a company runs for its own contracted drivers: trip quests,
// fuel support, EV charging bonus, weekend and peak-hour rewards. Awards are recorded
// as money the company owes the driver; nothing is paid from here.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';

const LAGOS_MS = 3_600_000; // Africa/Lagos is UTC+1 all year
const DAY_MS = 86_400_000;
const bad = (message) => new AppError(400, 'bad_campaign', message);

const int = (value, min, max, name, fallback) => {
  const n = value === undefined || value === '' || value === null ? fallback : value;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${name} must be a whole number from ${min} to ${max}`);
  return n;
};
const oneOf = (value, allowed, name) => {
  if (!allowed.includes(value)) throw bad(`${name} must be one of: ${allowed.join(', ')}`);
  return value;
};
const lagosDate = (text) => {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00+01:00`) : NaN;
  if (Number.isNaN(t)) throw bad('Dates must be YYYY-MM-DD');
  return t;
};

export class Campaigns {
  constructor(fleet) {
    this.fleet = fleet;
    this.platform = fleet.platform;
    this.all = new Map();
    this.progress = new Map(); // campaign|driver|period -> { count, riders }
    this.awards = [];
    this.platform.onComplete.push((order, driver) => this.#tripDone(order, driver));
  }

  create(companyId, input) {
    const company = this.fleet.company(companyId);
    if (company.status !== 'VERIFIED') throw new AppError(403, 'not_verified', 'Your company is still waiting for verification');
    const name = String(input.name ?? '').trim().slice(0, 80);
    if (!name) throw bad('Name is required');
    const rewardType = oneOf(input.rewardType, ['target', 'per_trip'], 'Reward type');
    const rewardKobo = int(input.rewardKobo, 1, 10 ** 9, 'Reward');
    const budgetKobo = int(input.budgetKobo, rewardKobo, 10 ** 11, 'Budget');
    const startsAt = lagosDate(input.startDate);
    const endsAt = lagosDate(input.endDate) + DAY_MS;
    if (endsAt <= startsAt || endsAt <= this.platform.now()) throw bad('End date must be after the start date and not in the past');
    const days = Array.isArray(input.days) ? [...new Set(input.days)] : [];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw bad('Days must be 0 (Sunday) to 6');
    const campaign = {
      id: randomUUID(), companyId, name, rewardType, rewardKobo, budgetKobo, spentKobo: 0, startsAt, endsAt, days,
      targetTrips: rewardType === 'target' ? int(input.targetTrips, 1, 500, 'Target trips') : null,
      fromHour: int(input.fromHour, 0, 23, 'Start hour', 0),
      toHour: int(input.toHour, 1, 24, 'End hour', 24),
      vehicle: oneOf(input.vehicle ?? 'any', ['any', 'ev', 'non_ev'], 'Vehicle'),
      orderType: oneOf(input.orderType ?? 'any', ['any', 'ride', 'delivery'], 'Order type'),
      repeat: oneOf(input.repeat ?? 'once', ['once', 'daily', 'weekly'], 'Repeat'),
      minKm: int(input.minKm, 0, 100, 'Minimum distance', 1),
      perRiderCap: int(input.perRiderCap, 1, 20, 'Trips counted per rider', 2),
      status: 'ACTIVE',
    };
    if (campaign.fromHour === campaign.toHour) throw bad('Start and end hour cannot be the same');
    this.all.set(campaign.id, campaign);
    return campaign;
  }

  // Terms cannot be edited. Stopping keeps every reward already earned.
  stop(companyId, id) {
    const campaign = this.all.get(id);
    if (!campaign) throw new AppError(404, 'not_found', 'Campaign not found');
    if (campaign.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your campaign');
    campaign.status = 'STOPPED';
    return campaign;
  }

  pay(companyId, awardId, ref) {
    const award = this.awards.find((a) => a.id === awardId);
    if (!award) throw new AppError(404, 'not_found', 'Reward not found');
    if (award.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your reward');
    const reference = String(ref ?? '').trim().slice(0, 40);
    if (!reference) throw new AppError(400, 'missing_field', 'Payment reference is required');
    if (!award.paidAt) Object.assign(award, { paidAt: this.platform.now(), ref: reference });
    return award;
  }

  #period(campaign, at) {
    const day = Math.floor((at + LAGOS_MS) / DAY_MS);
    if (campaign.repeat === 'daily') return `d${day}`;
    if (campaign.repeat === 'weekly') return `w${Math.floor((day + 3) / 7)}`; // weeks start Monday
    return 'all';
  }

  #qualifies(c, order, driver, at) {
    const local = new Date(at + LAGOS_MS);
    const hour = local.getUTCHours();
    // A window such as 22 to 4 runs past midnight.
    const inHours = c.fromHour < c.toHour ? hour >= c.fromHour && hour < c.toHour : hour >= c.fromHour || hour < c.toHour;
    return c.status === 'ACTIVE' && at >= c.startsAt && at < c.endsAt && inHours &&
      (!c.days.length || c.days.includes(local.getUTCDay())) &&
      (c.vehicle === 'any' || (c.vehicle === 'ev') === driver.ev) &&
      (c.orderType === 'any' || c.orderType === order.mode) &&
      order.km >= c.minKm;
  }

  #tripDone(order, driver) {
    if (order.shared && !order.countsForBonus) return;
    const contract = this.fleet.activeContract(driver.id);
    if (!contract) return;
    const at = this.platform.now();
    for (const c of this.all.values()) {
      if (c.companyId !== contract.companyId || !this.#qualifies(c, order, driver, at)) continue;
      const key = `${c.id}|${driver.id}|${this.#period(c, at)}`;
      const p = this.progress.get(key) ?? { count: 0, riders: new Map() };
      // Stops a driver and one rider from farming the bonus with repeated trips.
      const rider = order.riderId ?? order.id;
      const seen = p.riders.get(rider) ?? 0;
      if (seen >= c.perRiderCap) continue;
      p.riders.set(rider, seen + 1);
      p.count += 1;
      this.progress.set(key, p);
      const earned = c.rewardType === 'per_trip' || p.count === c.targetTrips;
      if (!earned || c.spentKobo + c.rewardKobo > c.budgetKobo) continue;
      c.spentKobo += c.rewardKobo;
      this.awards.push({
        id: randomUUID(), campaignId: c.id, campaignName: c.name, companyId: c.companyId, driverId: driver.id,
        orderId: order.id, amountKobo: c.rewardKobo, at, paidAt: null, ref: null,
      });
    }
  }

  forCompany(companyId) {
    return {
      campaigns: [...this.all.values()].filter((c) => c.companyId === companyId),
      awards: this.awards.filter((a) => a.companyId === companyId)
        .map((a) => ({ ...a, driverName: this.platform.drivers.get(a.driverId)?.name })),
    };
  }

  forDriver(driverId) {
    const contract = this.fleet.activeContract(driverId);
    const driver = this.platform.driver(driverId);
    const now = this.platform.now();
    const open = [...this.all.values()].filter((c) => c.companyId === contract?.companyId && c.status === 'ACTIVE' &&
      now < c.endsAt && (c.vehicle === 'any' || (c.vehicle === 'ev') === driver.ev));
    return {
      campaigns: open.map((c) => ({
        ...c, budgetKobo: undefined, spentKobo: undefined,
        fundsLeft: c.budgetKobo - c.spentKobo >= c.rewardKobo,
        count: this.progress.get(`${c.id}|${driverId}|${this.#period(c, now)}`)?.count ?? 0,
      })),
      awards: this.awards.filter((a) => a.driverId === driverId),
    };
  }
}
