// Demo data only. Operator names are fictional.
import { randomBytes } from 'node:crypto';
import { along } from './roads.js';
import { straightKm } from './domain.js';

export const PLACES = [
  { id: 'wuse2', label: 'Wuse 2', lat: 9.0766, lng: 7.4694 },
  { id: 'cbd', label: 'Central Business District', lat: 9.0546, lng: 7.4896 },
  { id: 'maitama', label: 'Maitama', lat: 9.0923, lng: 7.4964 },
  { id: 'garki', label: 'Garki Area 11', lat: 9.0346, lng: 7.4897 },
  { id: 'jabi', label: 'Jabi Lake Mall', lat: 9.0764, lng: 7.4256 },
  { id: 'gwarinpa', label: 'Gwarinpa', lat: 9.1099, lng: 7.4042 },
  { id: 'airport', label: 'Abuja Airport', lat: 9.0067, lng: 7.2724 },
];

export function demoPartners(env = process.env) {
  return {
    voltfleet: { name: 'VoltFleet EV (demo)', brand: { color: '#0f8a7a', livery: 'two' }, secret: env.VOLTFLEET_SECRET || randomBytes(32).toString('hex'), supplyBps: 700, demandBps: 500 },
    citycab: { name: 'CityCab (demo)', brand: { color: '#f2c014', livery: 'full' }, secret: env.CITYCAB_SECRET || randomBytes(32).toString('hex'), supplyBps: 500, demandBps: 500 },
  };
}

// Made-up cars for the demo drivers, by plate.
export const DEMO_LOOKS = Object.fromEntries([
  ['ABJ-505-EV', 'BYD', 'Dolphin', 'White'], ['ABJ-606-CC', 'Bajaj', 'RE', 'Yellow'], ['ABJ-707-BK', 'TVS', 'HLX 125', 'Red'],
  ['ABJ-808-VN', 'Toyota', 'HiAce', 'White'], ['ABJ-101-EV', 'Hyundai', 'Kona Electric', 'Blue'], ['ABJ-202-CC', 'Toyota', 'Corolla', 'Silver'],
  ['ABJ-303-JN', 'Honda', 'Accord', 'Black'], ['ABJ-404-KK', 'TVS', 'King', 'Green'], ['ABJ-909-TK', 'Ford', 'Cargo', 'Blue'],
].map(([plate, make, model, color]) => [plate, { make, model, color }]));

export function seedBots(platform) {
  const bots = [
    { name: 'Aisha (bot)', plate: 'ABJ-505-EV', partnerId: null, ev: true, rangeKm: 180, place: 'wuse2', features: ['ac'], nudge: [0.008, 0.006] },
    { name: 'Tunde (bot)', plate: 'ABJ-606-CC', partnerId: 'citycab', place: 'cbd', vehicleClass: 'keke', nudge: [0.012, -0.01] },
    { name: 'Ngozi (bot)', plate: 'ABJ-707-BK', partnerId: null, place: 'wuse2', vehicleClass: 'bike', nudge: [-0.006, 0.009] },
    { name: 'Sani (bot)', plate: 'ABJ-808-VN', partnerId: null, place: 'jabi', vehicleClass: 'van', features: ['large_boot'], nudge: [0.006, 0.01] },
    { name: 'Bala (bot)', plate: 'ABJ-909-TK', partnerId: null, place: 'garki', vehicleClass: 'truck', nudge: [-0.008, 0.007] },
    { name: 'Musa (bot)', plate: 'ABJ-101-EV', partnerId: 'voltfleet', ev: true, rangeKm: 220, place: 'maitama' },
    { name: 'Chidi (bot)', plate: 'ABJ-202-CC', partnerId: 'citycab', place: 'garki', features: ['ac', 'large_boot'] },
    { name: 'Halima (bot)', plate: 'ABJ-303-JN', partnerId: null, place: 'jabi', vehicleClass: 'comfort' },
    { name: 'Emeka (bot)', plate: 'ABJ-404-KK', partnerId: null, place: 'cbd', vehicleClass: 'keke' },
  ];
  // Data saved before a new demo driver was added still gets that driver.
  const have = new Set([...platform.drivers.values()].map((d) => d.plate));
  return bots.filter((b) => !have.has(b.plate)).map(({ place, nudge = [0, 0], ...b }) => {
    const d = platform.addDriver({ ...b, ...DEMO_LOOKS[b.plate], verified: true, bot: true });
    d.shared = ['economy', 'comfort', 'keke'].includes(d.vehicleClass);
    const spot = PLACES.find((p) => p.id === place);
    d.home = { lat: spot.lat + nudge[0], lng: spot.lng + nudge[1] };
    if (platform.roads) d.home = platform.roads.onRoad(d.home);
    platform.setPresence(d.id, { online: true, location: d.home });
    return d;
  });
}

const between = (a, b, t) => ({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });

// Follows the streets from one point to another. t runs from 0 to 1.
function follow(roads, d, goal, t) {
  if (!roads) return between(d.leg.from, goal, t);
  d.leg.way ??= roads.route(d.leg.from, goal);
  return along(d.leg.way.points, wayKm(d.leg.way) * t);
}
const wayKm = (way) => (way.long ??= way.points.reduce((km, p, i) => (i ? km + straightKm(way.points[i - 1], p) : 0), 0));

// Demo trips are played fast: longer ones take a little longer, so the car can be watched on its way.
const playMs = (roads, d, goal, usual) => (roads ? Math.min(70_000, Math.max(usual, 8000 + (d.leg.way ??= roads.route(d.leg.from, goal)).km * 2200)) : usual);

// Idle bots drive the streets near home, or head back after a long trip.
function cruise(roads, d, now) {
  const spin = d.spin;
  if (spin && now < spin.until) {
    if (now >= spin.at) d.location = along(spin.way.points, wayKm(spin.way) * Math.min(1, (now - spin.at) / spin.ms));
    return;
  }
  const near = straightKm(d.location, d.home) > 2 ? d.home : { lat: d.home.lat + (Math.random() - 0.5) * 0.016, lng: d.home.lng + (Math.random() - 0.5) * 0.016 };
  const way = roads.route(d.location, near);
  const ms = Math.max(4000, (way.km / 34) * 3_600_000);
  const wait = Math.random() * 6000; // stands a moment between drives
  Object.defineProperty(d, 'spin', { value: { way, at: now + wait, ms, until: now + wait + ms }, configurable: true, enumerable: false });
}

// Without a street network they circle.
function wander(d, now) {
  const angle = now / 12_000 + d.mapRef.charCodeAt(0);
  const spot = { lat: d.home.lat + Math.sin(angle) * 0.003, lng: d.home.lng + Math.cos(angle) * 0.003 };
  const gap = Math.hypot(spot.lat - d.location.lat, spot.lng - d.location.lng);
  d.location = between(d.location, spot, gap > 0.004 ? 0.004 / gap : 1);
}

// A bot with shared passengers answers requests and works through its stops in order.
function sharedStep(platform, pool, d, now) {
  const view = pool.driverView(d.id);
  if (view.request && view.request.secondsLeft <= 10) return platform.respond(d.id, view.request.orderId, true);
  const [stop] = view.stops;
  if (!stop) return;
  const order = platform.order(stop.orderId);
  const key = `${order.id}:${stop.type}`;
  if (d.leg?.key !== key) d.leg = { key, from: d.location, at: now };
  if (order.state === 'ARRIVED') {
    if (now - order.events.findLast((e) => e.type === 'ARRIVED').at >= 6000) platform.start(d.id, order.id, order.pin);
    return;
  }
  const t = Math.min(1, (now - d.leg.at) / playMs(platform.roads, d, stop, 15_000));
  d.location = follow(platform.roads, d, stop, t);
  if (t < 1) return;
  if (stop.type === 'pickup') platform.arrived(d.id, order.id);
  else platform.complete(d.id, order.id);
}

// Bots accept and drive on a short fixed schedule so the rider app can be tried alone.
export function runBots(platform, pool) {
  const now = platform.now();
  for (const d of platform.drivers.values()) {
    if (!d.bot) continue;
    if (!d.lock) {
      if (d.home) platform.roads ? cruise(platform.roads, d, now) : wander(d, now);
      continue;
    }
    if (pool?.groups.has(d.lock)) {
      sharedStep(platform, pool, d, now);
      continue;
    }
    const order = platform.order(d.lock);
    const type = order.state === 'SEARCHING' ? 'offered' : order.state;
    const age = now - order.events.findLast((e) => e.type === type).at;
    const drive = (goal, usual) => {
      if (d.leg?.key !== `${order.id}:${order.state}`) d.leg = { key: `${order.id}:${order.state}`, from: d.location };
      const ms = playMs(platform.roads, d, goal, usual);
      d.location = follow(platform.roads, d, goal, Math.min(1, age / ms));
      return age >= ms;
    };
    if (order.state === 'SEARCHING' && age >= 5000) platform.respond(d.id, order.id, true);
    else if (order.state === 'ACCEPTED' && drive(order.pickup, 15_000)) platform.arrived(d.id, order.id);
    else if (order.state === 'ARRIVED' && age >= 6000) platform.start(d.id, order.id, order.pin);
    else if (order.state === 'IN_PROGRESS' && drive(order.dropoff, 25_000)) platform.complete(d.id, order.id, order.dropoffCode);
  }
}

export function seedCompany(fleet) {
  const company = fleet.registerCompany({ name: 'Demo Motors (demo)', type: 'dealer', regNo: 'DEMO-0001', contactName: 'Demo Manager', phone: '0000000000' });
  fleet.review('company', company.id, true);
  for (const [plate, model] of [['DMO-001-AA', 'Corolla'], ['DMO-002-AA', 'Rio']]) {
    fleet.addVehicle(company.id, { plate, model, vehicleClass: 'economy', make: model === 'Rio' ? 'Kia' : 'Toyota', color: model === 'Rio' ? 'Red' : 'Silver' });
  }
  fleet.addPlan(company.id, {
    type: 'drive_to_own', title: 'Drive to own', description: 'Weekly payments. The car is yours when the total is paid. Demo figures.',
    totalKobo: 650000000, depositKobo: 20000000, periodKobo: 7000000, period: 'week',
  });
  fleet.addPlan(company.id, {
    type: 'commission', title: 'Drive on commission', description: 'No deposit. The company takes a share of each trip. Demo figures.',
    commissionBps: 2500,
  });
}

// Also run for demo data saved before the rent offer existed.
export function seedRentPlan(fleet) {
  const demo = [...fleet.companies.values()].find((c) => c.regNo === 'DEMO-0001' && c.status === 'VERIFIED');
  if (!demo || [...fleet.plans.values()].some((x) => x.companyId === demo.id && x.type === 'rent_to_drive')) return;
  fleet.addPlan(demo.id, {
    type: 'rent_to_drive', title: 'Rent to drive', description: 'Pay rent each day and keep what is left. The car stays the company’s. Demo figures.',
    depositKobo: 5000000, periodKobo: 1200000, period: 'day',
  });
}
