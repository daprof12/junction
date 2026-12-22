// Companies without their own app: verification, vehicles, plans (drive-to-own, rent,
// commission, salary), contracts, payment records, support desk and safety desk.
// This records money; it never moves it. In memory, like platform.js.
import { randomUUID } from 'node:crypto';
import { termsVersion } from './work-terms.js';
import { AppError, CLASSES, cleanList, fuelOf } from './domain.js';

export const CAR_SIDES = ['front', 'back', 'left', 'right'];
import { companyBrand } from './brands.js';

export const COMPANY_TYPES = ['fleet', 'dealer', 'operator', 'private_owner'];
// Above this, someone is running a business and registers as one.
export const PRIVATE_OWNER_CARS = 5;
export const PLAN_TYPES = ['drive_to_own', 'rent_to_drive', 'commission', 'salary', 'other'];
// How an owner wants to use us: run it themselves, hand us the cars, or only have us find drivers.
export const USAGES = ['self', 'managed', 'recruit'];
// Cars that can be listed before anyone has checked who is listing them.
const UNCHECKED_CARS = 20;
const PERIOD_MS = { day: 86_400_000, week: 604_800_000 };
const MAX_COMMISSION_BPS = 4000;

const text = (value, name, max = 80, required = true) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (required && !s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};
const money = (value, name, required) => {
  if (!required && (value == null || value === 0)) return 0;
  if (!Number.isSafeInteger(value) || value <= 0 || value > 10 ** 11) {
    throw new AppError(400, 'bad_amount', `${name} must be a positive amount`);
  }
  return value;
};
const find = (map, id, what) => {
  const item = map.get(id);
  if (!item) throw new AppError(404, 'not_found', `${what} not found`);
  return item;
};

export class Fleet {
  constructor(platform) {
    this.platform = platform;
    this.now = () => platform.now();
    this.companies = new Map();
    this.vehicles = new Map();
    this.plans = new Map();
    this.applications = new Map();
    this.contracts = new Map();
    this.tickets = new Map();
    this.notes = []; // { companyId, driverId, text, at }
    this.audit = [];
    this.activity = []; // what company staff did
    this.onVerified = [];
    platform.onComplete.push((order, driver) => this.#tripDone(order, driver));
  }

  // ---- companies and verification ----
  registerCompany({ name, type, regNo, contactName, phone, usage = 'self', arrangement = '', area = '', email = '', cars = [] }) {
    if (!COMPANY_TYPES.includes(type)) throw new AppError(400, 'bad_type', 'Unknown company type');
    if (!USAGES.includes(usage)) throw new AppError(400, 'bad_usage', 'Choose how you want to use Junction');
    if (arrangement && !PLAN_TYPES.includes(arrangement)) throw new AppError(400, 'bad_type', 'Unknown arrangement');
    if (!Array.isArray(cars) || cars.length > UNCHECKED_CARS) throw new AppError(400, 'bad_cars', `Add up to ${UNCHECKED_CARS} cars now. You can add the rest once verified.`);
    const id = randomUUID();
    const own = type === 'private_owner';
    const company = {
      // A private owner's own name is not shown to riders or drivers, and they need no business number.
      id, name: own ? `Private owner ${id.slice(0, 4).toUpperCase()}` : text(name, 'Company name'), type, regNo: own ? '' : text(regNo, 'Registration number', 30),
      contactName: text(own ? name : contactName, own ? 'Your name' : 'Contact name'), phone: text(phone, 'Phone', 20),
      status: 'PENDING', reason: '', createdAt: this.now(),
      usage, arrangement: usage === 'self' ? arrangement : '', area: text(area, 'Area', 60, false), email: text(email, 'Email', 80, false),
    };
    if (company.regNo && [...this.companies.values()].some((c) => c.regNo.toLowerCase() === company.regNo.toLowerCase())) {
      throw new AppError(409, 'duplicate', 'That registration number is already registered');
    }
    this.companies.set(company.id, company);
    // All or nothing: a bad car must not leave half a registration behind.
    try {
      for (const car of cars) this.addVehicle(company.id, car ?? {});
    } catch (e) {
      for (const v of this.vehicles.values()) if (v.companyId === company.id) this.vehicles.delete(v.id);
      this.companies.delete(company.id);
      throw e;
    }
    return company;
  }

  resubmit(companyId) {
    const c = this.company(companyId);
    if (c.status !== 'REJECTED') throw new AppError(409, 'bad_state', 'Your registration is not waiting for changes');
    Object.assign(c, { status: 'PENDING', reason: '' });
    return c;
  }

  // Owners may list and correct their cars while they wait. Nobody sees them until the owner is verified.
  #carOwner(id) {
    const c = this.company(id);
    if (c.status === 'PENDING') return c;
    return this.#verified(id);
  }

  company(id) {
    return find(this.companies, id, 'Company');
  }

  #verified(id) {
    const c = this.company(id);
    if (c.status !== 'VERIFIED') throw new AppError(403, 'not_verified', 'Your company is still waiting for verification');
    const missing = this.blocker?.(id);
    if (missing) throw new AppError(403, 'documents', missing);
    return c;
  }

  review(kind, id, approve, reason = '') {
    const why = text(reason, 'Reason', 200, !approve);
    if (kind === 'company') {
      const c = this.company(id);
      c.status = approve ? 'VERIFIED' : 'REJECTED';
      c.reason = why;
      if (approve) {
        this.platform.partners[c.id] = { name: c.name, managed: true, supplyBps: 0, demandBps: 0 };
        for (const then of this.onVerified) then(c);
      }
    } else if (kind === 'driver') {
      const d = this.platform.driver(id);
      if (!approve && d.lock) throw new AppError(409, 'busy', 'Driver is on a trip');
      d.verified = !!approve;
      d.rejection = why;
      if (!approve) d.online = false;
    } else throw new AppError(400, 'bad_kind', 'Unknown review type');
    this.audit.push({ action: approve ? 'approve' : 'reject', kind, id, reason: why, at: this.now() });
  }

  reviewQueue() {
    return {
      companies: [...this.companies.values()].filter((c) => c.status === 'PENDING')
        .map((c) => ({ ...c, cars: [...this.vehicles.values()].filter((v) => v.companyId === c.id && v.status !== 'RETIRED').map((v) => [v.plate, v.color, v.make, v.model, v.year].filter(Boolean).join(' ')) })),
      drivers: [...this.platform.drivers.values()].filter((d) => !d.verified && !d.rejection)
        .map((d) => ({
          id: d.id, name: d.name, plate: d.plate, licenceNo: d.licenceNo, ninLast4: d.ninLast4, signUp: d.onboarding,
          offers: [...this.applications.values()].filter((a) => a.driverId === d.id && a.status === 'APPLIED').map((a) => `${a.terms.title} · ${this.company(a.companyId).name}`),
        })),
    };
  }

  // Name and registration number were verified, so only contact details can be edited here.
  updateCompany(companyId, { contactName, email }) {
    const c = this.company(companyId);
    if (contactName !== undefined) c.contactName = text(contactName, 'Contact name');
    if (email !== undefined) c.email = text(email, 'Email', 80, false);
    return c;
  }

  #ownVehicle(companyId, vehicleId) {
    this.#carOwner(companyId);
    const v = find(this.vehicles, vehicleId, 'Vehicle');
    if (v.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your vehicle');
    return v;
  }

  editVehicle(companyId, vehicleId, { model, make, color, features, rangeKm, fuel }) {
    const v = this.#ownVehicle(companyId, vehicleId);
    if (fuel !== undefined) {
      v.fuel = fuelOf(fuel);
      v.ev = v.fuel === 'ev';
      if (!v.ev) v.rangeKm = 0;
    }
    if (model !== undefined) v.model = text(model, 'Model', 40);
    if (features !== undefined) v.features = cleanList(features).filter((x) => x !== 'ev');
    if (make !== undefined) v.make = String(make).trim().slice(0, 30);
    if (color !== undefined) v.color = String(color).trim().slice(0, 30);
    if (rangeKm !== undefined) v.rangeKm = Math.max(0, Number(rangeKm) || 0);
    const contract = [...this.contracts.values()].find((c) => c.vehicleId === v.id && c.status === 'ACTIVE');
    if (contract) Object.assign(this.platform.driver(contract.driverId), { fuel: v.fuel, ev: v.ev, features: v.features, rangeKm: v.rangeKm, make: v.make ?? '', model: v.model, color: v.color ?? '' });
    return v;
  }

  // The livery a fleet company's cars wear on the map.
  setBrand(companyId, { color, logo }) {
    const c = this.#verified(companyId);
    if (color !== undefined && !/^#[0-9a-f]{6}$/i.test(color)) throw new AppError(400, 'bad_colour', 'Choose a colour');
    c.brand = { ...c.brand, ...(color !== undefined && { color }), ...(logo !== undefined && { logo }) };
    return c.brand;
  }

  // Up to four photos and one video, shown to drivers choosing a car.
  addVehicleMedia(companyId, vehicleId, save, view = '') {
    const v = this.#ownVehicle(companyId, vehicleId);
    const item = save();
    const side = item.mime.startsWith('image/') && CAR_SIDES.includes(view) ? view : '';
    if (side) item.view = side;
    // A new photo of a side takes the place of the old one.
    const media = (v.media ?? []).filter((m) => !side || m.view !== side);
    const video = item.mime.startsWith('video/');
    const same = media.filter((m) => m.mime.startsWith('video/') === video);
    if (same.length >= (video ? 1 : 4)) throw new AppError(409, 'too_many', video ? 'Remove the current video first' : 'A car can have 4 photos. Remove one first.');
    v.media = [...media, item];
    return item;
  }

  removeVehicleMedia(companyId, vehicleId, mediaId) {
    const v = this.#ownVehicle(companyId, vehicleId);
    if (!v.media?.some((m) => m.id === mediaId)) throw new AppError(404, 'not_found', 'File not found');
    v.media = v.media.filter((m) => m.id !== mediaId);
  }

  // Cars a new driver can ask for, with the company that owns each. No plates.
  freeCars() {
    return [...this.vehicles.values()].filter((v) => v.status === 'AVAILABLE' && this.companies.get(v.companyId)?.status === 'VERIFIED')
      .map((v) => ({
        id: v.id, companyId: v.companyId, companyName: this.company(v.companyId).name, vehicleClass: v.vehicleClass,
        make: v.make, model: v.model, color: v.color, ev: v.ev, fuel: fuelOf(v.fuel, v.ev), features: v.features, media: v.media ?? [], brand: companyBrand(this.company(v.companyId)),
      }));
  }

  // Retired vehicles are kept, because past statements refer to them.
  retireVehicle(companyId, vehicleId) {
    const v = this.#ownVehicle(companyId, vehicleId);
    if (v.status !== 'AVAILABLE') throw new AppError(409, 'vehicle_unavailable', 'Only a free vehicle can be removed');
    v.status = 'RETIRED';
    return v;
  }

  // Closing stops new applications. Signed contracts keep their terms.
  closePlan(companyId, planId) {
    const plan = find(this.plans, planId, 'Plan');
    if (plan.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your plan');
    plan.open = false;
    for (const a of this.applications.values()) if (a.planId === planId && a.status === 'APPLIED') a.status = 'DECLINED';
    return plan;
  }

  // ---- vehicles and plans ----
  addVehicle(companyId, { plate, model, make, color, year, vehicleClass, ev, fuel, rangeKm, features }) {
    const owner = this.#carOwner(companyId);
    if (!CLASSES[vehicleClass]) throw new AppError(400, 'bad_class', 'Unknown vehicle class');
    const power = fuelOf(fuel, ev);
    const vehicle = {
      id: randomUUID(), companyId, plate: text(plate, 'Plate', 12).toUpperCase(), model: text(model, 'Model', 40),
      vehicleClass, fuel: power, ev: power === 'ev', rangeKm: power === 'ev' ? Math.max(0, Number(rangeKm) || 0) : 0, status: 'AVAILABLE',
      features: cleanList(features).filter((x) => x !== 'ev'),
      make: String(make ?? '').trim().slice(0, 30), color: String(color ?? '').trim().slice(0, 30),
    };
    if (year) {
      const made = Number(year);
      if (!Number.isInteger(made) || made < 1990 || made > new Date(this.now()).getUTCFullYear() + 1) throw new AppError(400, 'bad_year', 'Check the year of the car');
      vehicle.year = made;
    }
    const cars = [...this.vehicles.values()].filter((v) => v.companyId === companyId && v.status !== 'RETIRED').length;
    if (owner.status === 'PENDING' && cars >= UNCHECKED_CARS) throw new AppError(409, 'car_limit', `Add up to ${UNCHECKED_CARS} cars now. You can add the rest once verified.`);
    if (owner.type === 'private_owner' && cars >= PRIVATE_OWNER_CARS) {
      throw new AppError(409, 'car_limit', `A private owner can list up to ${PRIVATE_OWNER_CARS} cars. Register as a business to add more.`);
    }
    // A turned-down registration does not keep a plate from its real owner.
    if ([...this.vehicles.values()].some((v) => v.plate === vehicle.plate && this.companies.get(v.companyId)?.status !== 'REJECTED')) {
      throw new AppError(409, 'duplicate', 'That plate is already registered');
    }
    this.vehicles.set(vehicle.id, vehicle);
    return vehicle;
  }

  addPlan(companyId, { type, title, description, totalKobo, periodKobo, period, depositKobo, commissionBps }) {
    this.#verified(companyId);
    if (!PLAN_TYPES.includes(type)) throw new AppError(400, 'bad_type', 'Unknown plan type');
    const recurring = ['drive_to_own', 'rent_to_drive', 'salary'].includes(type);
    if (recurring && !PERIOD_MS[period]) throw new AppError(400, 'bad_period', 'Period must be day or week');
    const bps = type === 'commission' ? commissionBps : 0;
    if (type === 'commission' && !(Number.isInteger(bps) && bps > 0 && bps <= MAX_COMMISSION_BPS)) {
      throw new AppError(400, 'bad_commission', 'Commission must be above 0% and at most 40%');
    }
    const plan = {
      id: randomUUID(), companyId, type, title: text(title, 'Title'), description: text(description, 'Description', 500),
      totalKobo: money(totalKobo, 'Total price', type === 'drive_to_own'),
      periodKobo: money(periodKobo, 'Amount per period', recurring), period: recurring ? period : null,
      depositKobo: money(depositKobo, 'Deposit', false), commissionBps: bps, open: true,
    };
    if (type === 'drive_to_own' && plan.depositKobo >= plan.totalKobo) {
      throw new AppError(400, 'bad_amount', 'Deposit must be below the total price');
    }
    this.plans.set(plan.id, plan);
    return plan;
  }

  openPlans() {
    return [...this.plans.values()].filter((p) => p.open && this.company(p.companyId).status === 'VERIFIED')
      .map((p) => ({ ...p, companyName: this.company(p.companyId).name }));
  }

  // ---- applications and contracts ----
  apply(driverId, planId, acceptTerms, vehicleId) {
    this.platform.driver(driverId);
    const plan = find(this.plans, planId, 'Plan');
    if (!plan.open || this.company(plan.companyId).status !== 'VERIFIED') throw new AppError(409, 'closed', 'This plan is closed');
    if (acceptTerms !== true) throw new AppError(400, 'terms', 'Accept the terms to apply');
    if (this.activeContract(driverId)) throw new AppError(409, 'has_contract', 'You already have an active contract');
    const same = [...this.applications.values()]
      .find((a) => a.driverId === driverId && a.planId === planId && a.status === 'APPLIED');
    if (same) return same;
    const wanted = vehicleId ? this.freeCars().find((v) => v.id === vehicleId && v.companyId === plan.companyId) : null;
    if (vehicleId && !wanted) throw new AppError(409, 'vehicle_unavailable', 'That car is no longer available');
    // Terms are frozen at the moment the driver accepts them.
    const application = { id: randomUUID(), driverId, planId, companyId: plan.companyId, terms: { ...plan }, agreed: { version: termsVersion(plan.type), at: this.now() }, status: 'APPLIED', at: this.now(), ...(wanted && { vehicleId }) };
    this.applications.set(application.id, application);
    return application;
  }

  decide(companyId, applicationId, { approve, vehicleId }) {
    this.#verified(companyId);
    const application = find(this.applications, applicationId, 'Application');
    if (application.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your application');
    if (application.status !== 'APPLIED') throw new AppError(409, 'bad_state', `Application is ${application.status}`);
    if (!approve) {
      application.status = 'DECLINED';
      return application;
    }
    const driver = this.platform.driver(application.driverId);
    if (!driver.verified) throw new AppError(409, 'not_verified', 'Platform verification of this driver is still pending');
    if (driver.lock) throw new AppError(409, 'busy', 'Driver is on a trip');
    if (this.activeContract(driver.id)) throw new AppError(409, 'has_contract', 'Driver already has a contract');
    const vehicle = find(this.vehicles, vehicleId, 'Vehicle');
    if (vehicle.companyId !== companyId || vehicle.status !== 'AVAILABLE') {
      throw new AppError(409, 'vehicle_unavailable', 'Choose one of your available vehicles');
    }
    const contract = {
      id: randomUUID(), companyId, driverId: driver.id, vehicleId, terms: application.terms, agreed: application.agreed,
      status: 'ACTIVE', startedAt: this.now(), endedAt: null, paidKobo: application.terms.depositKobo,
      commissionKobo: 0, payments: [],
    };
    this.contracts.set(contract.id, contract);
    vehicle.status = 'ASSIGNED';
    application.status = 'APPROVED';
    Object.assign(driver, {
      partnerId: companyId, plate: vehicle.plate, vehicleClass: vehicle.vehicleClass,
      ev: vehicle.ev, fuel: fuelOf(vehicle.fuel, vehicle.ev), rangeKm: vehicle.rangeKm, hasVehicle: true, features: vehicle.features,
      make: vehicle.make ?? '', model: vehicle.model, color: vehicle.color ?? '',
      deliveries: CLASSES[vehicle.vehicleClass].modes.includes('delivery'),
    });
    return contract;
  }

  activeContract(driverId) {
    return [...this.contracts.values()].find((c) => c.driverId === driverId && c.status === 'ACTIVE') ?? null;
  }

  // What the driver owes (or, for salary, has been paid) as of now.
  statement(contract) {
    const t = contract.terms;
    const until = contract.endedAt ?? this.now();
    const periods = t.period ? Math.floor((until - contract.startedAt) / PERIOD_MS[t.period]) + 1 : 0;
    let chargedKobo = contract.commissionKobo;
    if (t.type === 'rent_to_drive') chargedKobo = t.depositKobo + periods * t.periodKobo;
    if (t.type === 'drive_to_own') chargedKobo = Math.min(t.totalKobo, t.depositKobo + periods * t.periodKobo);
    const salary = t.type === 'salary';
    return {
      contractId: contract.id, status: contract.status, terms: t, agreed: contract.agreed ?? null, startedAt: contract.startedAt, endedAt: contract.endedAt,
      // When the next rent or instalment falls due.
      nextDueAt: contract.status === 'ACTIVE' && t.period && !(t.type === 'drive_to_own' && chargedKobo >= t.totalKobo) ? contract.startedAt + periods * PERIOD_MS[t.period] : null,
      plate: this.vehicles.get(contract.vehicleId).plate, companyName: this.company(contract.companyId).name,
      chargedKobo, paidKobo: contract.paidKobo,
      arrearsKobo: salary ? 0 : Math.max(0, chargedKobo - contract.paidKobo),
      toOwnKobo: t.type === 'drive_to_own' ? Math.max(0, t.totalKobo - contract.paidKobo) : null,
      payments: contract.payments.slice(-20),
    };
  }

  // Rent and instalments that fell due between two moments, for the driver's own sums.
  dueBetween(driverId, from, to) {
    let kobo = 0;
    for (const c of this.contracts.values()) {
      const t = c.terms;
      if (c.driverId !== driverId || !['rent_to_drive', 'drive_to_own'].includes(t.type)) continue;
      const last = Math.min(to, c.endedAt ?? Infinity);
      // How many payments had fallen due by a moment; the first is due at the start.
      const by = (at) => (at < c.startedAt ? 0 : Math.floor((at - c.startedAt) / PERIOD_MS[t.period]) + 1);
      const charged = (n) => (t.type === 'drive_to_own' ? Math.min(t.totalKobo - t.depositKobo, n * t.periodKobo) : n * t.periodKobo);
      if (last >= from) kobo += charged(by(last)) - charged(by(from - 1));
    }
    return kobo;
  }

  // The company records money it has received (or, for salary, paid). `ref` stops double entry.
  recordPayment(companyId, contractId, { amountKobo, ref, method }) {
    const contract = find(this.contracts, contractId, 'Contract');
    if (contract.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your contract');
    const reference = text(ref, 'Payment reference', 40);
    if (contract.payments.some((p) => p.ref === reference)) return this.statement(contract);
    if (contract.status === 'COMPLETED') throw new AppError(409, 'bad_state', 'Contract is already paid off');
    const amount = money(amountKobo, 'Amount', true);
    const t = contract.terms;
    if (t.type === 'drive_to_own' && contract.paidKobo + amount > t.totalKobo) {
      throw new AppError(400, 'overpaid', 'Amount is more than what is left to own the vehicle');
    }
    contract.paidKobo += amount;
    const feeKobo = this.paymentFee?.(contract, amount) ?? 0; // our commission, fixed at the time
    contract.payments.push({ ref: reference, amountKobo: amount, method: text(method, 'Method', 20, false) || 'transfer', at: this.now(), ...(feeKobo && { feeKobo }) });
    if (t.type === 'drive_to_own' && contract.paidKobo === t.totalKobo) {
      contract.status = 'COMPLETED';
      contract.endedAt = this.now();
      this.vehicles.get(contract.vehicleId).status = 'OWNED_BY_DRIVER';
    }
    return this.statement(contract);
  }

  endContract(companyId, contractId) {
    const contract = find(this.contracts, contractId, 'Contract');
    if (contract.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your contract');
    if (contract.status !== 'ACTIVE') throw new AppError(409, 'bad_state', `Contract is ${contract.status}`);
    const driver = this.platform.driver(contract.driverId);
    if (driver.lock) throw new AppError(409, 'busy', 'Driver is on a trip');
    contract.status = 'ENDED';
    contract.endedAt = this.now();
    this.vehicles.get(contract.vehicleId).status = 'AVAILABLE';
    Object.assign(driver, { partnerId: null, plate: '', hasVehicle: false, online: false, features: [] });
    return this.statement(contract);
  }

  commissionFor(driverId, fareKobo) {
    const contract = this.activeContract(driverId);
    return contract?.terms.type === 'commission' ? Math.floor((fareKobo * contract.terms.commissionBps) / 10000) : 0;
  }

  #tripDone(order, driver) {
    const contract = this.activeContract(driver.id);
    if (contract) contract.commissionKobo += this.commissionFor(driver.id, order.fareKobo);
  }

  // ---- company dashboard and CRM ----
  // Trips by the company's drivers while they held its car. Riders and places are not included.
  orders(companyId) {
    const contracts = [...this.contracts.values()].filter((c) => c.companyId === companyId);
    return [...this.platform.orders.values()].flatMap((o) => {
      const c = contracts.find((x) => x.driverId === o.driverId && o.createdAt >= x.startedAt && o.createdAt <= (x.endedAt ?? Infinity));
      if (!c) return [];
      return [{
        id: o.id.slice(0, 8).toUpperCase(), at: o.createdAt, state: o.state, mode: o.mode, driverName: this.platform.driver(o.driverId).name,
        from: o.pickup.label ?? 'Pickup', to: o.dropoff.label ?? 'Drop-off', plate: this.vehicles.get(c.vehicleId)?.plate ?? '', km: Math.round(o.km * 10) / 10, fareKobo: o.fareKobo,
        commissionKobo: o.planCommissionKobo ?? 0,
      }];
    }).sort((a, b) => b.at - a.at).slice(0, 200);
  }

  dashboard(companyId) {
    const company = this.company(companyId);
    const own = (map) => [...map.values()].filter((x) => x.companyId === companyId);
    const person = (id) => {
      const d = this.platform.driver(id);
      return {
        driverId: id, name: d.name, verified: d.verified, online: d.online, onTrip: !!d.lock, trips: d.completed,
        earningsKobo: d.earningsKobo, notes: this.notes.filter((n) => n.companyId === companyId && n.driverId === id),
      };
    };
    const contracts = own(this.contracts);
    return {
      company,
      vehicles: own(this.vehicles),
      plans: own(this.plans),
      applications: own(this.applications).filter((a) => a.status === 'APPLIED').map((a) => ({ ...a, driver: { ...person(a.driverId), signUp: this.platform.driver(a.driverId).onboarding } })),
      drivers: contracts.map((c) => ({ ...person(c.driverId), contract: this.statement(c) })),
      incidents: this.incidentsFor(companyId),
      tickets: [...this.tickets.values()].filter((t) => t.companyId === companyId),
    };
  }

  addNote(companyId, driverId, note) {
    const related = [...this.applications.values(), ...this.contracts.values()]
      .some((x) => x.companyId === companyId && x.driverId === driverId);
    if (!related) throw new AppError(403, 'not_yours', 'Not one of your drivers or applicants');
    this.notes.push({ companyId, driverId, text: text(note, 'Note', 500), at: this.now() });
  }

  // ---- support desk ----
  openTicket(role, userId, { subject, message }) {
    const companyId = role === 'driver' ? this.platform.driver(userId).partnerId : null;
    const open = [...this.tickets.values()].filter((t) => t.userId === userId && t.status === 'OPEN');
    if (open.length >= 5) throw new AppError(429, 'too_many', 'You already have 5 open requests');
    const ticket = {
      id: randomUUID(), role, userId, companyId: this.companies.has(companyId) ? companyId : null,
      subject: text(subject, 'Subject'), status: 'OPEN', at: this.now(),
      messages: [{ from: role, text: text(message, 'Message', 1000), at: this.now() }],
    };
    this.tickets.set(ticket.id, ticket);
    return ticket;
  }

  myTickets(userId) {
    return [...this.tickets.values()].filter((t) => t.userId === userId);
  }

  replyTicket(role, actorId, ticketId, { message, resolve }) {
    const t = find(this.tickets, ticketId, 'Ticket');
    const allowed = role === 'admin' || (role === 'company' ? t.companyId === actorId : t.userId === actorId);
    if (!allowed) throw new AppError(403, 'not_yours', 'Not your request');
    if (message) t.messages.push({ from: role, text: text(message, 'Message', 1000), at: this.now() });
    if (resolve === true) t.status = 'RESOLVED';
    return t;
  }

  // ---- safety desk ----
  // A company learns that its driver was in an SOS, not what the desk knows or did.
  incidentsFor(companyId) {
    return this.platform.incidents
      .filter((i) => this.platform.drivers.get(i.driverId)?.partnerId === companyId)
      .map(({ id, at, status, raisedBy, driverId }) => ({ id, at, status, raisedBy, driverName: this.platform.drivers.get(driverId).name }));
  }
}
