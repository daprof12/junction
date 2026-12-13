import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Campaigns } from '../src/campaigns.js';
import { PLACES, demoPartners } from '../src/demo.js';

const [WUSE, CBD] = PLACES;
const refused = (fn, code) => assert.throws(fn, (e) => e.code === code);
// Saturday 12 December 2026, 08:00 in Lagos.
const SATURDAY_8AM = Date.parse('2026-12-12T08:00:00+01:00');

function world() {
  const clock = { t: SATURDAY_8AM };
  const p = new Platform({ now: () => clock.t, partners: demoPartners({}) });
  const f = new Fleet(p);
  const c = new Campaigns(f);
  const company = f.registerCompany({ name: 'Lot', type: 'dealer', regNo: 'R1', contactName: 'M', phone: '1' });
  f.review('company', company.id, true);
  const online = (extra = {}) => {
    const d = p.addDriver({ name: 'D', plate: `P-${p.drivers.size}`, verified: true, ...extra });
    p.setPresence(d.id, { online: true, location: WUSE });
    return d;
  };
  const contracted = () => {
    const d = p.addDriver({ name: 'C', verified: true, hasVehicle: false });
    const plan = f.addPlan(company.id, { type: 'other', title: 't', description: 'd' });
    const vehicle = f.addVehicle(company.id, { plate: `V-${f.vehicles.size}`, model: 'm', vehicleClass: 'economy', features: ['ac'] });
    f.decide(company.id, f.apply(d.id, plan.id, true).id, { approve: true, vehicleId: vehicle.id });
    p.setPresence(d.id, { online: true, location: WUSE });
    return d;
  };
  let n = 0;
  const trip = (d, rider = `rider${n}`, extra = {}) => {
    n += 1;
    p.setPresence(d.id, { online: true, location: WUSE });
    const q = p.quote(rider, { pickup: WUSE, dropoff: CBD, ...extra });
    const o = p.createOrder(rider, { quoteId: q.id, optionId: 'economy:any', parcel: extra.parcel }, `k${n}`);
    p.respond(d.id, o.id, true);
    p.arrived(d.id, o.id);
    p.start(d.id, o.id, o.pin);
    p.complete(d.id, o.id, o.dropoffCode);
    return o;
  };
  const campaign = (extra = {}) => c.create(company.id, {
    name: 'Quest', rewardType: 'target', targetTrips: 2, rewardKobo: 100_000, budgetKobo: 100_000,
    startDate: '2026-12-01', endDate: '2026-12-31', ...extra,
  });
  return { p, f, c, clock, company, online, contracted, trip, campaign };
}

test('quest pays once at the target, within budget, and one rider cannot farm it', () => {
  const { c, contracted, trip, campaign } = world();
  const d = contracted();
  const quest = campaign({ perRiderCap: 1 });
  trip(d, 'same');
  trip(d, 'same');
  assert.equal(c.awards.length, 0);
  trip(d, 'other');
  trip(d, 'third');
  assert.equal(c.awards.length, 1);
  assert.equal(quest.spentKobo, 100_000);
  const second = contracted();
  trip(second, 'a');
  trip(second, 'b');
  assert.equal(c.awards.length, 1, 'budget is used up');
});

test('weekend, hours, vehicle and stop rules', () => {
  const { c, clock, company, contracted, trip, campaign } = world();
  const d = contracted();
  const weekend = campaign({ rewardType: 'per_trip', days: [0, 6], fromHour: 7, toHour: 10, budgetKobo: 900_000 });
  campaign({ rewardType: 'per_trip', vehicle: 'ev' });
  campaign({ rewardType: 'per_trip', fromHour: 22, toHour: 4 });
  trip(d);
  assert.equal(c.awards.length, 1);
  clock.t += 5 * 3_600_000; // 13:00, outside the window
  trip(d);
  assert.equal(c.awards.length, 1);
  c.stop(company.id, weekend.id);
  clock.t = SATURDAY_8AM;
  trip(d);
  assert.equal(c.awards.length, 1);
  const paid = c.pay(company.id, c.awards[0].id, 'TRF-1');
  assert.equal(c.pay(company.id, paid.id, 'TRF-2').ref, 'TRF-1');
  refused(() => c.pay('someone-else', paid.id, 'x'), 'not_yours');
  refused(() => campaign({ endDate: '2026-01-01' }), 'bad_campaign');
});

test('rider requirements filter drivers', () => {
  const { p, online } = world();
  online();
  const electric = online({ ev: true, rangeKm: 200, features: ['ac', 'child_seat'] });
  const q = p.quote('r', { pickup: WUSE, dropoff: CBD, requirements: ['ev', 'child_seat'] });
  const o = p.createOrder('r', { quoteId: q.id, optionId: 'economy:any' }, 'k');
  assert.equal(o.offer.driverId, electric.id);
  const none = p.quote('r2', { pickup: WUSE, dropoff: CBD, requirements: ['six_seats'] });
  assert.ok(none.options.every((x) => !x.available));
});

test('delivery: parcel needed, recipient hidden until accepted, drop-off code', () => {
  const { p, online } = world();
  const d = online({ vehicleClass: 'bike' });
  const q = p.quote('r', { pickup: WUSE, dropoff: CBD, mode: 'delivery', weightKg: 5 });
  assert.ok(!q.options.some((x) => x.vehicleClass === 'comfort'));
  refused(() => p.createOrder('r', { quoteId: q.id, optionId: 'bike:any' }, 'k0'), 'bad_parcel');
  const parcel = { description: 'Documents', recipientName: 'Bisi', recipientPhone: '08000000000', noProhibitedItems: true };
  const o = p.createOrder('r', { quoteId: q.id, optionId: 'bike:any', parcel }, 'k1');
  assert.equal(p.driverState(d.id).offer.parcel.recipientPhone, undefined);
  p.respond(d.id, o.id, true);
  assert.equal(p.driverState(d.id).trip.parcel.recipientPhone, parcel.recipientPhone);
  p.arrived(d.id, o.id);
  p.start(d.id, o.id, o.pin);
  refused(() => p.complete(d.id, o.id, o.dropoffCode === '0000' ? '1111' : '0000'), 'wrong_pin');
  p.complete(d.id, o.id, o.dropoffCode);
  assert.equal(o.state, 'COMPLETED');
  assert.ok(!p.quote('r', { pickup: WUSE, dropoff: CBD, mode: 'delivery', weightKg: 60 }).options.some((x) => x.vehicleClass === 'bike'));
});

test('rider raises the price while searching, within the band', () => {
  const { p, online } = world();
  const d = online();
  const q = p.quote('r', { pickup: WUSE, dropoff: CBD });
  const o = p.createOrder('r', { quoteId: q.id, optionId: 'economy:any' }, 'k');
  p.respond(d.id, o.id, false);
  refused(() => p.raisePrice('r', o.id, o.fareKobo), 'not_higher');
  refused(() => p.raisePrice('r', o.id, o.estimateKobo * 2), 'offer_out_of_range');
  refused(() => p.raisePrice('x', o.id, o.fareKobo + 100), 'not_yours');
  p.raisePrice('r', o.id, Math.round(o.estimateKobo * 1.2));
  assert.equal(o.offer.driverId, d.id);
});
