// Companies without their own app: verification, vehicles, plans (drive-to-own, rent,
// commission, salary), contracts, payment records, support desk and safety desk.
// This records money; it never moves it. In memory, like platform.js.
import { randomUUID } from 'node:crypto';
import { termsVersion } from './work-terms.js';
import { AppError, CLASSES, cleanList, fuelOf } from './domain.js';
import { companyBrand } from './brands.js';

export const CAR_SIDES = ['front', 'back', 'left', 'right'];

export const COMPANY_TYPES = ['fleet', 'dealer', 'operator', 'private_owner'];
// Above this, someone is running a business and registers as one.
export const PRIVATE_OWNER_CARS = 5;
export const PLAN_TYPES = ['drive_to_own', 'rent_to_drive', 'commission', 'salary', 'other'];
// How an owner wants to use us: run it themselves, hand us the cars, or only have us find drivers.
export const USAGES = ['self', 'managed', 'recruit'];
// Cars that can be listed before anyone has checked who is listing them.
const UNCHECKED_CARS = 20;
// Papers an owner keeps an eye on, and what each is called.
export const CARE = { insurance: 'Insurance', roadworthiness: 'Roadworthiness', licence: 'Vehicle licence', service: 'Next service' };
const CARE_WARN_MS = 30 * 86_400_000;
// What a driver who has paid for a car must be given, and how long the seller has to do it.
export const TRANSFER_ITEMS = {
  papers: 'Original proof of ownership, licence and roadworthiness', change: 'Signed change of ownership', keys: 'Every key, and the tracker taken off', insurance: 'Insurance moved to the driver, or ended',
};
const TRANSFER_MS = 14 * 86_400_000;
const FAULTS = ['fault', 'accident'];
const PERIOD_MS = { day: 86_400_000, week: 604_800_000 };
const MAX_COMMISSION_BPS = 4000;
// A driver is not left waiting: an application nobody answers closes by itself.
export const ANSWER_MS = 3 * 86_400_000;
const REMIND_MS = 86_400_000; // the company is reminded this long before

export const text = (value, name, max = 80, required = true) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (required && !s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};
export const money = (value, name, required) => {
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
    this.disagreements = new Map(); // payments and deposits a driver has asked our team to look at
    this.faults = new Map(); // what drivers report about cars their owner looks after
    this.notes = []; // { companyId, driverId, text, at }
    this.audit = [];
    this.activity = []; // what company staff did
    this.onVerified = [];
    // A car its owner has taken off the road takes no work.
    const before = platform.blocker;
    platform.blocker = (d) => before?.(d) ?? this.#offRoad(d);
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

  // ---- looking after a car ----
  setCare(companyId, vehicleId, body) {
    const v = this.#ownVehicle(companyId, vehicleId);
    const care = { ...v.care };
    for (const key of Object.keys(CARE)) {
      if (body[key] === undefined) continue;
      const value = String(body[key]);
      const at = Date.parse(`${value}T23:59:59+01:00`); // the whole last day counts
      if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(at))) throw new AppError(400, 'bad_date', `Check the date for ${CARE[key].toLowerCase()}`);
      if (value) care[key] = at;
      else delete care[key];
    }
    v.care = care;
    return this.careOf(v);
  }

  careOf(v) {
    const now = this.now();
    return Object.entries(CARE).map(([key, label]) => {
      const until = v.care?.[key] ?? null;
      return { key, label, until, state: !until ? 'unknown' : until < now ? 'late' : until - now < CARE_WARN_MS ? 'soon' : 'ok' };
    });
  }

  #offRoad(d) {
    if (d.bot) return null;
    const contract = this.activeContract(d.id);
    const off = contract && this.vehicles.get(contract.vehicleId)?.offRoad;
    return off ? `${this.company(contract.companyId).name} has taken your car off the road: ${off.reason}` : null;
  }

  setOffRoad(companyId, vehicleId, { off, reason }) {
    const v = this.#ownVehicle(companyId, vehicleId);
    if (!['AVAILABLE', 'ASSIGNED'].includes(v.status)) throw new AppError(409, 'vehicle_unavailable', 'This car is no longer in your fleet');
    if (off !== true) {
      delete v.offRoad;
      return v;
    }
    const why = text(reason, 'Reason', 200);
    const contract = [...this.contracts.values()].find((c) => c.vehicleId === v.id && c.status === 'ACTIVE');
    const driver = contract && this.platform.driver(contract.driverId);
    if (driver?.lock) throw new AppError(409, 'busy', 'The car is on a trip. Try again when it ends.');
    if (driver) driver.online = false;
    v.offRoad = { reason: why, at: this.now() };
    return v;
  }

  // What a driver of an owner-run car sees and can report.
  driverCar(driverId) {
    const contract = this.activeContract(driverId);
    if (!contract) return { car: null, reports: [] };
    const v = this.vehicles.get(contract.vehicleId);
    return {
      car: { plate: v.plate, model: v.model, runBy: this.company(contract.companyId).name, care: this.careOf(v), offRoad: v.offRoad ?? null },
      reports: [...this.faults.values()].filter((f) => f.driverId === driverId && f.companyId === contract.companyId).slice(-5).reverse(),
    };
  }

  reportFault(driverId, { type, note }) {
    const contract = this.activeContract(driverId);
    if (!contract) throw new AppError(409, 'no_contract', 'You are not driving a company’s car');
    if (!FAULTS.includes(type)) throw new AppError(400, 'bad_type', 'Say whether it is a fault or an accident');
    if ([...this.faults.values()].filter((f) => f.driverId === driverId && f.status === 'NEW').length >= 5) throw new AppError(429, 'too_many', 'Your earlier reports are still being looked at');
    const fault = {
      id: randomUUID(), companyId: contract.companyId, vehicleId: contract.vehicleId, driverId, type,
      note: text(note, 'What is wrong', 500), status: 'NEW', answer: '', at: this.now(), closedAt: null,
    };
    this.faults.set(fault.id, fault);
    return fault;
  }

  closeFault(companyId, faultId, { answer }) {
    const fault = find(this.faults, faultId, 'Report');
    if (fault.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your report');
    if (fault.status !== 'NEW') throw new AppError(409, 'bad_state', 'This report is already closed');
    return Object.assign(fault, { status: 'HANDLED', answer: text(answer, 'What you did', 300), closedAt: this.now() });
  }

  // Cars a new driver can ask for, with the company that owns each. No plates.
  freeCars() {
    return [...this.vehicles.values()].filter((v) => v.status === 'AVAILABLE' && !v.offRoad && this.companies.get(v.companyId)?.status === 'VERIFIED')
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
    const driver = this.platform.driver(driverId);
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
    const application = { id: randomUUID(), driverId, planId, companyId: plan.companyId, terms: { ...plan }, agreed: { version: termsVersion(plan.type), at: this.now() }, status: 'APPLIED', at: this.now(), answerBy: driver.verified ? this.now() + ANSWER_MS : null, ...(wanted && { vehicleId }) };
    this.applications.set(application.id, application);
    return application;
  }

  // The company's time starts once our team has checked the driver, because it cannot approve them before.
  tick() {
    const now = this.now();
    for (const a of this.applications.values()) {
      if (a.status !== 'APPLIED') continue;
      if (!a.answerBy) {
        if (this.platform.drivers.get(a.driverId)?.verified) a.answerBy = now + ANSWER_MS;
      } else if (a.answerBy <= now) this.expire(a);
      else if (a.answerBy - now <= REMIND_MS && !a.remindedAt) this.remind(a);
    }
    for (const c of this.contracts.values()) {
      if (c.status !== 'COMPLETED') continue;
      if (!c.transfer) this.startTransfer(c); // paid off before the handover of papers was recorded here
      const x = c.transfer;
      if (x.doneAt || (x.handedAt && !x.answer)) continue;
      if (x.dueAt <= now) { if (!x.lateAt) this.lateTransfer(c); } else if (x.dueAt - now <= 3 * 86_400_000 && !x.remindedAt) this.remindTransfer(c);
    }
  }

  expire(application) {
    return Object.assign(application, { status: 'EXPIRED', closedAt: this.now() });
  }

  remind(application) {
    return Object.assign(application, { remindedAt: this.now() });
  }

  // A driver may change their mind until the company has answered.
  withdraw(driverId, applicationId) {
    const application = find(this.applications, applicationId, 'Application');
    if (application.driverId !== driverId) throw new AppError(403, 'not_yours', 'Not your application');
    if (application.status !== 'APPLIED') throw new AppError(409, 'bad_state', 'This application was already answered');
    application.status = 'WITHDRAWN';
    return application;
  }

  // The driver asks to stop. The company still ends the contract, once the car is back.
  giveNotice(driverId, { reason }) {
    const contract = this.activeContract(driverId);
    if (!contract) throw new AppError(409, 'no_contract', 'You have no contract to end');
    contract.notice ??= { reason: text(reason, 'Reason', 200), at: this.now() };
    return this.statement(contract);
  }

  cancelNotice(driverId) {
    const contract = this.activeContract(driverId);
    if (contract) delete contract.notice;
    return { ok: true };
  }

  // Which of a company's contracts a driver was working under at a moment, if any.
  contractAt(companyId, driverId, at) {
    return [...this.contracts.values()].find((c) => c.companyId === companyId && c.driverId === driverId && at >= c.startedAt && at <= (c.endedAt ?? Infinity)) ?? null;
  }

  // How the car was when it changed hands. Optional, but it settles arguments later.
  conditionOf(record, given = null) {
    if (!record) return null;
    const km = Number(record.odometerKm);
    if (!Number.isInteger(km) || km < 0 || km > 2_000_000) throw new AppError(400, 'bad_odometer', 'Enter the odometer reading in km');
    if (given && km < given.odometerKm) throw new AppError(400, 'bad_odometer', `The odometer read ${given.odometerKm} km when the car was given. Check the number.`);
    return { odometerKm: km, condition: text(record.condition, 'Condition of the car', 300), at: this.now(), photos: [], version: 1 };
  }

  decide(companyId, applicationId, { approve, vehicleId, handover }) {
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
    if (vehicle.companyId !== companyId || vehicle.status !== 'AVAILABLE' || vehicle.offRoad) {
      throw new AppError(409, 'vehicle_unavailable', 'Choose one of your available vehicles');
    }
    const given = this.conditionOf(handover);
    const contract = {
      id: randomUUID(), companyId, driverId: driver.id, ...(given && { given }), vehicleId, terms: application.terms, agreed: application.agreed,
      status: 'ACTIVE', startedAt: this.now(), endedAt: null, paidKobo: application.terms.type === 'salary' ? 0 : application.terms.depositKobo,
      commissionKobo: 0, payments: [],
    };
    this.contracts.set(contract.id, contract);
    vehicle.status = 'ASSIGNED';
    application.status = 'APPROVED';
    // One driver, one car: other companies stop waiting for them.
    for (const a of this.applications.values()) if (a.driverId === driver.id && a.status === 'APPLIED') a.status = 'WITHDRAWN';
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

  // Who the driver calls about the car. Private owners are reached through Junction.
  #phoneFor(contract) {
    const c = this.company(contract.companyId);
    return (contract.status === 'ACTIVE' || this.passing(contract)) && c.type !== 'private_owner' && !this.vehicles.get(contract.vehicleId).managed ? c.phone : null;
  }

  // A deposit is held apart from what the driver owes, except in drive to own, where it is part of the price.
  depositOf(contract) {
    const { type, depositKobo } = contract.terms;
    if (!depositKobo || type === 'drive_to_own') return null;
    const done = contract.deposit;
    const returnedKobo = (done?.returns ?? []).reduce((n, x) => n + x.kobo, 0);
    const toReturnKobo = done?.toReturnKobo ?? 0;
    return {
      amountKobo: depositKobo, state: done ? (toReturnKobo ? 'owed' : 'settled') : contract.status === 'ENDED' ? 'due' : 'held',
      rentKobo: done?.rentKobo ?? 0, returnedKobo, toReturnKobo, keptKobo: done ? Math.max(0, depositKobo - done.rentKobo - returnedKobo - toReturnKobo) : 0,
      reason: done?.reason ?? '', returns: done?.returns ?? [], settledAt: done?.at ?? null,
    };
  }

  // When a deposit left the company's hands: sent back, or turned into rent (which is then a payment of its own).
  depositOut(contract) {
    const done = contract.deposit;
    return done ? [...(done.rentKobo ? [{ at: done.at, kobo: done.rentKobo }] : []), ...done.returns.map(({ at, kobo }) => ({ at, kobo }))] : [];
  }

  // Time a driver could use the car. While our team keeps it off the road the clock stands still, so no rent
  // falls due and the next date moves on.
  #used(contract, at) {
    const stopped = (contract.pauses ?? []).reduce((n, x) => n + Math.max(0, Math.min(at, x.to ?? at) - Math.min(at, x.from)), 0);
    return at - contract.startedAt - stopped;
  }

  #transferView(contract) {
    const x = contract.transfer;
    if (!x) return null;
    const state = x.doneAt ? 'done' : x.answer?.agreed === false ? 'missing' : x.handedAt ? 'check' : 'preparing';
    return { ...x, state, late: state !== 'done' && state !== 'check' && this.now() > x.dueAt, items: Object.entries(TRANSFER_ITEMS).map(([key, label]) => ({ key, label, given: x.given.includes(key) })) };
  }

  // What the driver owes (or, for salary, has been paid) as of now.
  statement(contract) {
    const t = contract.terms;
    const until = contract.endedAt ?? this.now();
    const used = this.#used(contract, until);
    const periods = t.period ? Math.floor(used / PERIOD_MS[t.period]) + 1 : 0;
    let chargedKobo = contract.commissionKobo + (t.type === 'salary' ? 0 : t.depositKobo);
    if (t.type === 'rent_to_drive') chargedKobo = t.depositKobo + periods * t.periodKobo;
    if (t.type === 'drive_to_own') chargedKobo = Math.min(t.totalKobo, t.depositKobo + periods * t.periodKobo);
    const salary = t.type === 'salary';
    return {
      contractId: contract.id, status: contract.status, terms: t, agreed: contract.agreed ?? null, startedAt: contract.startedAt, endedAt: contract.endedAt,
      // When the next rent or instalment falls due.
      nextDueAt: contract.status === 'ACTIVE' && t.period && !(t.type === 'drive_to_own' && chargedKobo >= t.totalKobo) ? until + periods * PERIOD_MS[t.period] - used : null,
      plate: this.vehicles.get(contract.vehicleId).plate, companyName: this.company(contract.companyId).name, companyPhone: this.#phoneFor(contract), notice: contract.notice ?? null,
      given: contract.given ?? null, returned: contract.returned ?? null, said: contract.said ?? [], refused: contract.refused ?? [],
      deposit: this.depositOf(contract), asked: [...this.disagreements.values()].filter((x) => x.contractId === contract.id),
      chargedKobo, paidKobo: contract.paidKobo,
      arrearsKobo: salary ? 0 : Math.max(0, chargedKobo - contract.paidKobo),
      toOwnKobo: t.type === 'drive_to_own' ? Math.max(0, t.totalKobo - contract.paidKobo) : null,
      payments: contract.payments.slice(-20),
      charges: contract.charges ?? [], loss: contract.loss ?? null, transfer: this.#transferView(contract),
      paused: contract.status === 'ACTIVE' && contract.pauses?.at(-1)?.to === null ? contract.pauses.at(-1) : null, pausedDays: Math.floor((until - contract.startedAt - used) / 86_400_000),
    };
  }

  // Rent and instalments that fell due between two moments, for the driver's own sums.
  dueBetween(driverId, from, to) {
    return [...this.contracts.values()].filter((c) => c.driverId === driverId).reduce((n, c) => n + this.dueFor(c, from, to), 0);
  }

  dueFor(c, from, to) {
    const t = c.terms;
    if (!['rent_to_drive', 'drive_to_own'].includes(t.type)) return 0;
    const last = Math.min(to, c.endedAt ?? Infinity);
    // How many payments had fallen due by a moment; the first is due at the start.
    const by = (at) => (at < c.startedAt ? 0 : Math.floor(this.#used(c, at) / PERIOD_MS[t.period]) + 1);
    const charged = (n) => (t.type === 'drive_to_own' ? Math.min(t.totalKobo - t.depositKobo, n * t.periodKobo) : n * t.periodKobo);
    return last >= from ? charged(by(last)) - charged(by(from - 1)) : 0;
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
    contract.said = (contract.said ?? []).filter((x) => x.ref !== reference);
    contract.refused = (contract.refused ?? []).filter((x) => x.ref !== reference);
    // The company found the money after all, so there is nothing left for us to decide.
    for (const x of this.disagreements.values()) if (x.contractId === contractId && x.kind === 'payment' && x.ref === reference && x.status === 'OPEN') Object.assign(x, { status: 'SETTLED', closedAt: this.now() });
    contract.payments.push({ ref: reference, amountKobo: amount, method: text(method, 'Method', 20, false) || 'transfer', at: this.now(), ...(feeKobo && { feeKobo }) });
    if (t.type === 'drive_to_own' && contract.paidKobo === t.totalKobo) {
      contract.status = 'COMPLETED';
      contract.endedAt = this.now();
      this.vehicles.get(contract.vehicleId).status = 'OWNED_BY_DRIVER';
      // The car and its driver are independent from now on.
      this.platform.driver(contract.driverId).partnerId = null;
      this.startTransfer(contract);
    }
    return this.statement(contract);
  }

  // ---- paid in full: the papers follow the car ----
  startTransfer(contract) {
    contract.transfer = { startedAt: this.now(), dueAt: this.now() + TRANSFER_MS, given: [], note: '', handedAt: null, photos: [], answer: null, doneAt: null };
    this.onOwned?.(contract);
    return contract;
  }

  // Paid for, but the driver has not yet signed that they have everything.
  passing(contract) {
    return contract.status === 'COMPLETED' && !!contract.transfer && !contract.transfer.doneAt;
  }

  remindTransfer(contract) {
    contract.transfer.remindedAt = this.now();
    return contract;
  }

  lateTransfer(contract) {
    contract.transfer.lateAt = this.now();
    return contract;
  }

  // Money a driver owes besides rent. It is kept apart, so it never counts towards owning the car.
  addCharge(contract, { amountKobo, what, reason, sourceId, agreementId = null }) {
    const charge = { id: randomUUID(), amountKobo, what, reason, sourceId, agreementId, at: this.now(), paidAt: null, ref: '', cancelledAt: null };
    (contract.charges ??= []).push(charge);
    return charge;
  }

  payCharge(contractId, chargeId, { ref }) {
    const contract = find(this.contracts, contractId, 'Contract');
    const charge = contract.charges?.find((x) => x.id === chargeId);
    if (!charge) throw new AppError(404, 'not_found', 'Charge not found');
    if (charge.paidAt || charge.cancelledAt) throw new AppError(409, 'bad_state', 'This charge is already closed');
    Object.assign(charge, { ref: text(ref, 'Payment reference', 40), paidAt: this.now() });
    return this.statement(contract);
  }

  chargesPaid(agreementId, from = 0, to = Infinity) {
    return [...this.contracts.values()].flatMap((c) => c.charges ?? []).filter((x) => x.agreementId === agreementId && x.paidAt && x.paidAt >= from && x.paidAt <= to).reduce((n, x) => n + x.amountKobo, 0);
  }

  // A driver says money is on its way or already sent. Nothing changes until the company confirms it.
  sayPaid(driverId, contractId, { amountKobo, ref }) {
    const contract = find(this.contracts, contractId, 'Contract');
    if (contract.driverId !== driverId) throw new AppError(403, 'not_yours', 'Not your contract');
    if (contract.status === 'COMPLETED' || contract.terms.type === 'salary') throw new AppError(409, 'bad_state', 'There is nothing to pay on this contract');
    const said = { ref: text(ref, 'Payment reference', 40), amountKobo: money(amountKobo, 'Amount', true), at: this.now() };
    if (contract.payments.some((p) => p.ref === said.ref)) throw new AppError(409, 'duplicate', 'That payment is already recorded');
    const asked = [...this.disagreements.values()].find((x) => x.contractId === contractId && x.kind === 'payment' && x.ref === said.ref);
    if (asked) throw new AppError(409, 'duplicate', asked.status === 'OPEN' ? 'Our team is already looking at this payment' : 'Our team has already decided about this payment');
    contract.said ??= [];
    contract.refused = (contract.refused ?? []).filter((x) => x.ref !== said.ref);
    if (!contract.said.some((x) => x.ref === said.ref)) {
      if (contract.said.length >= 5) throw new AppError(429, 'too_many', 'Wait for the company to check the payments you already told them about');
      contract.said.push(said);
    }
    return this.statement(contract);
  }

  refusePayment(companyId, contractId, { ref, reason }) {
    const contract = find(this.contracts, contractId, 'Contract');
    if (contract.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your contract');
    const why = text(reason, 'Reason', 200); // the driver is told
    const claim = contract.said?.find((x) => x.ref === ref);
    if (!claim) throw new AppError(404, 'not_found', 'Payment not found');
    // Kept, so the driver can ask our team to look at it.
    contract.refused = [...(contract.refused ?? []), { ...claim, reason: why, refusedAt: this.now() }].slice(-10);
    contract.said = contract.said.filter((x) => x.ref !== ref);
    return this.statement(contract);
  }

  endContract(companyId, contractId, { returned } = {}) {
    const contract = find(this.contracts, contractId, 'Contract');
    if (contract.companyId !== companyId) throw new AppError(403, 'not_yours', 'Not your contract');
    if (contract.status !== 'ACTIVE') throw new AppError(409, 'bad_state', `Contract is ${contract.status}`);
    const driver = this.platform.driver(contract.driverId);
    if (driver.lock) throw new AppError(409, 'busy', 'Driver is on a trip');
    const back = this.conditionOf(returned, contract.given);
    if (back) contract.returned = back;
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
  // A passenger's address can be their home, so a company gets the area and never the address.
  orders(companyId) {
    const near = (point) => this.areaOf?.(point) || 'Area not known';
    return [...this.platform.orders.values()].flatMap((o) => {
      const c = o.driverId && this.contractAt(companyId, o.driverId, o.createdAt);
      if (!c) return [];
      return [{
        id: o.id.slice(0, 8).toUpperCase(), at: o.createdAt, state: o.state, mode: o.mode, driverName: this.platform.driver(o.driverId).name,
        from: near(o.pickup), to: near(o.dropoff), plate: this.vehicles.get(c.vehicleId)?.plate ?? '', km: Math.round(o.km * 10) / 10, fareKobo: o.fareKobo,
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
        driverId: id, name: d.name, verified: d.verified, rejection: d.rejection, trips: d.completed, rating: d.rating, notes: this.notes.filter((n) => n.companyId === companyId && n.driverId === id),
      };
    };
    const contracts = own(this.contracts);
    const trips = new Map();
    for (const o of this.platform.orders.values()) {
      const c = o.state === 'COMPLETED' && this.contractAt(companyId, o.driverId, o.createdAt);
      if (c) trips.set(c.id, (trips.get(c.id) ?? 0) + 1);
    }
    // A driver's movements and phone are the company's business only while they hold its car.
    const now = (c) => {
      // Once the car is paid off they only need to meet for the papers.
      if (c.status !== 'ACTIVE') return { online: false, onTrip: false, area: '', phone: this.passing(c) ? this.phoneOf?.(c.driverId) ?? null : null, blocked: false };
      const d = this.platform.driver(c.driverId);
      return { online: d.online, onTrip: !!d.lock, area: d.online ? this.areaOf?.(d.location) ?? '' : '', phone: this.phoneOf?.(d.id) ?? null, blocked: !d.verified || !!this.platform.blocker?.(d) };
    };
    return {
      company,
      vehicles: own(this.vehicles).map((v) => ({ ...v, care: this.careOf(v) })),
      plans: own(this.plans),
      applications: own(this.applications).filter((a) => a.status === 'APPLIED').map((a) => ({ ...a, driver: { ...person(a.driverId), signUp: this.platform.driver(a.driverId).onboarding } })),
      drivers: contracts.map((c) => ({ ...person(c.driverId), ...now(c), trips: trips.get(c.id) ?? 0, contract: this.statement(c) })),
      faults: own(this.faults).slice(-50).reverse().map((f) => ({ ...f, driverName: this.platform.driver(f.driverId).name, plate: this.vehicles.get(f.vehicleId).plate })),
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

  // A company writes to a driver who holds its car. The driver answers in the same place.
  messageDriver(companyId, driverId, { message }) {
    const contract = [...this.contracts.values()].find((c) => c.driverId === driverId && c.companyId === companyId && (c.status === 'ACTIVE' || this.passing(c)));
    if (!contract) throw new AppError(403, 'not_yours', 'Not one of your drivers');
    const said = { from: 'company', text: text(message, 'Message', 1000), at: this.now() };
    const open = [...this.tickets.values()].find((t) => t.direct && t.companyId === companyId && t.userId === driverId && t.status === 'OPEN');
    if (open) {
      open.messages.push(said);
      return open;
    }
    const ticket = { id: randomUUID(), role: 'driver', userId: driverId, companyId, direct: true, subject: `Messages with ${this.company(companyId).name}`, status: 'OPEN', at: this.now(), messages: [said] };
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
  // A company learns that a driver was in an SOS in its car, not what the desk knows or did.
  incidentsFor(companyId) {
    return this.platform.incidents
      .filter((i) => i.driverId && this.contractAt(companyId, i.driverId, i.at))
      .map(({ id, at, status, raisedBy, driverId }) => ({ id, at, status, raisedBy, driverName: this.platform.drivers.get(driverId).name }));
  }
}
