// Pure business rules: distance, fares, commission split, dispatch scoring.
// Money is always integer kobo. Rates are placeholders, not market prices.

export const CLASSES = {
  keke: { label: 'Keke', base: 20000, perKm: 9000, perMin: 1000, min: 50000, maxKm: 10, modes: ['ride', 'delivery'], maxKg: 100 },
  economy: { label: 'Economy car', base: 50000, perKm: 22000, perMin: 3000, min: 150000, modes: ['ride', 'delivery'], maxKg: 150 },
  comfort: { label: 'Comfort car', base: 80000, perKm: 30000, perMin: 4000, min: 220000, modes: ['ride'] },
  // Delivery only. Motorbike rules differ by city and must be checked before launch.
  bike: { label: 'Motorbike', base: 15000, perKm: 7000, perMin: 800, min: 40000, maxKm: 25, modes: ['delivery'], maxKg: 25 },
  van: { label: 'Van', base: 150000, perKm: 40000, perMin: 4000, min: 350000, modes: ['delivery'], maxKg: 800 },
  // Heavy loads and moving house. Starting prices; operations can change them.
  truck: { label: 'Truck', base: 500000, perKm: 70000, perMin: 6000, min: 1500000, modes: ['delivery'], maxKg: 5000 },
};

// Prices operations can change while the server runs. New bookings use the current values.
export const defaultTariff = () => ({
  classes: Object.fromEntries(Object.entries(CLASSES).map(([id, c]) => [id, { base: c.base, perKm: c.perKm, perMin: c.perMin, min: c.min }])),
  sharePct: 55, cancelFeeKobo: RULES.cancelFeeKobo, ownFeeBps: RULES.ownFeeBps, networkFeeBps: RULES.networkFeeBps,
});

// What a rider can insist on. 'ev' comes from the vehicle; the rest are declared features.
export const REQUIREMENTS = {
  ac: 'Air conditioning', large_boot: 'Large boot', six_seats: '6 or more seats', child_seat: 'Child seat', ev: 'Electric',
};
export const cleanList = (list) => (Array.isArray(list) ? [...new Set(list)].filter((x) => Object.hasOwn(REQUIREMENTS, x)) : []);

export const RULES = {
  offerMinPct: 85,
  offerMaxPct: 130,
  surgeMax: 1.5,
  ownFeeBps: 800, // 8% on our own rides
  networkFeeBps: 300, // 3% when any partner is involved
  capBps: 1000, // platform + partner never exceed 10%
  radiiKm: [2, 4, 8],
  maxTripKm: 100,
  offerMs: 15_000,
  searchMs: 120_000,
  quoteMs: 300_000,
  staleMs: 60_000,
  pinAttempts: 5,
  evReserve: 1.2,
  cancelFreeMs: 120_000,
  cancelFeeKobo: 30000,
};

export const FUELS = ['fuel', 'ev', 'hybrid'];
// Older records and partner apps only say whether a car is electric.
export function fuelOf(fuel, ev) {
  if (fuel === undefined || fuel === '') return ev ? 'ev' : 'fuel';
  if (!FUELS.includes(fuel)) throw new AppError(400, 'bad_fuel', 'Choose fuel, electric or hybrid');
  return fuel;
}

export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function assertPoint(p, name) {
  const ok = p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
  if (!ok) throw new AppError(400, 'bad_location', `${name} must have a valid lat and lng`);
  return { lat: p.lat, lng: p.lng, label: String(p.label ?? '').slice(0, 80) };
}

export function straightKm(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Stand-in for a routing engine.
export const roadKm = (a, b) => straightKm(a, b) * 1.35;
export const minutesFor = (km) => Math.max(1, Math.round((km / 32) * 60));

export function fareFor(classId, km, minutes, surge = 1, rates = CLASSES[classId]) {
  const c = rates;
  if (!c) throw new AppError(400, 'bad_class', 'Unknown vehicle class');
  const s = Math.min(Math.max(surge, 1), RULES.surgeMax);
  const raw = Math.max(c.base + c.perKm * km + c.perMin * minutes, c.min) * s;
  return Math.round(raw / 5000) * 5000; // nearest NGN 50
}

export function checkOffer(estimate, offer, rules = RULES) {
  const min = Math.ceil((estimate * rules.offerMinPct) / 100);
  const max = Math.floor((estimate * rules.offerMaxPct) / 100);
  if (!Number.isInteger(offer) || offer < min || offer > max) {
    throw new AppError(400, 'offer_out_of_range', `Offer must be between ${min} and ${max} kobo`);
  }
  return offer;
}

export function splitFare({ fare, supplyBps = 0, demandBps = 0, partnerInvolved = false, levy = 0, ownBps = RULES.ownFeeBps, networkBps = RULES.networkFeeBps }) {
  const platform = Math.floor((fare * (partnerInvolved ? networkBps : ownBps)) / 10000);
  const room = Math.floor((fare * RULES.capBps) / 10000) - platform;
  let supply = Math.floor((fare * supplyBps) / 10000);
  let demand = Math.floor((fare * demandBps) / 10000);
  if (supply + demand > room) {
    const scale = room / (supply + demand);
    supply = Math.floor(supply * scale);
    demand = Math.floor(demand * scale);
  }
  return { fare, platform, supplyPartner: supply, demandPartner: demand, levy, driverNet: fare - platform - supply - demand - levy };
}

export function scoreDriver(driver, pickupKm, radiusKm, now) {
  const proximity = Math.max(0, 1 - pickupKm / radiusKm);
  const reliability = driver.offered ? driver.accepted / driver.offered : 0.8;
  const rating = Math.min(Math.max((driver.rating - 3) / 2, 0), 1);
  const idle = Math.min((now - driver.idleSince) / 1_800_000, 1);
  const newcomer = 0.1 * Math.max(0, 1 - driver.completed / 50);
  return 0.5 * proximity + 0.2 * reliability + 0.15 * rating + 0.15 * idle + newcomer;
}

export const evCanCover = (driver, pickupKm, tripKm) =>
  !driver.ev || driver.rangeKm >= RULES.evReserve * (pickupKm + tripKm);
