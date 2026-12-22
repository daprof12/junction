// Junction-managed fleets: agreements with car owners, cars handed to our team, insurers,
// workshops, and what we owe each of them. It records money; it never moves it.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';
import { insurance, OPEN_CLAIM } from './insurance.js';
import { maintenance, OPEN_JOB, OFF_ROAD_JOB } from './maintenance.js';
import { DAY, amount, find, km, step, text } from './managed-core.js';

export const SERVICES = ['recruitment', 'full'];
const VENDOR_KINDS = ['insurer', 'workshop'];
export const RULES = {
  billDueDays: 14, renewWarnDays: 30, maxFeeBps: 4000,
};
const HANDOVER_CHECKS = ['papers', 'keys', 'condition', 'tools'];

const sha = (s) => createHash('sha256').update(s).digest();

export class Managed {
  constructor(platform, fleet) {
    Object.assign(this, { platform, fleet });
    this.now = () => platform.now();
    this.agreements = new Map();
    this.vendors = new Map();
    this.policies = new Map();
    this.claims = new Map();
    this.jobs = new Map();
    this.bills = new Map(); // what we owe insurers and workshops
    this.reports = new Map(); // from drivers
    this.payouts = new Map(); // what we have paid car owners
    this.receipts = new Map(); // what car owners have paid us
    this.settings = { serviceLimitKobo: 0 };
    fleet.onOwned = (contract) => this.passCover(contract);
    // A managed car must be road-ready before its driver can take work.
    const before = platform.blocker;
    platform.blocker = (d) => before?.(d) ?? this.#driverBlock(d);
    // An owner who chose our service when signing up does not have to ask again once verified.
    fleet.onVerified.push((c) => {
      if (!c.usage || c.usage === 'self' || this.agreementFor(c.id)) return;
      this.request(c.id, { service: c.usage === 'managed' ? 'full' : 'recruitment', note: 'Chosen at registration' });
    });
  }

  log(by, action, kind, id, detail = '') {
    this.fleet.audit.push({ action, kind, id, reason: '', detail: `${detail}${detail ? ' · ' : ''}by ${by}`, at: this.now() });
  }

  // ---- agreements ----
  agreementFor(companyId) {
    return [...this.agreements.values()].filter((a) => a.companyId === companyId).at(-1) ?? null;
  }

  #active(companyId, service) {
    const a = this.agreementFor(companyId);
    if (a?.status !== 'ACTIVE' || (service && a.service !== service)) {
      throw new AppError(409, 'no_agreement', service === 'full' ? 'This company has no full management agreement' : 'This company has no active agreement with our team');
    }
    return a;
  }

  request(companyId, { service, note }) {
    const company = this.fleet.company(companyId);
    if (company.status !== 'VERIFIED') throw new AppError(403, 'not_verified', 'Your company is still waiting for verification');
    if (!SERVICES.includes(service)) throw new AppError(400, 'bad_service', 'Choose a service');
    if (['REQUESTED', 'OFFERED', 'ACTIVE'].includes(this.agreementFor(companyId)?.status)) throw new AppError(409, 'duplicate', 'You already have a request or agreement');
    const agreement = {
      id: randomUUID(), companyId, service, note: text(note, 'Note', 500, false), status: 'REQUESTED',
      feeBps: 0, placementFeeKobo: 0, costsBy: 'junction', requestedAt: this.now(), startedAt: null, endedAt: null, reason: '',
    };
    this.agreements.set(agreement.id, agreement);
    return agreement;
  }

  // We answer a request with our terms. Nothing starts until the owner accepts them.
  decide(id, { approve, feeBps, placementFeeKobo, costsBy, reason }) {
    const a = find(this.agreements, id, 'Request');
    if (!['REQUESTED', 'OFFERED'].includes(a.status)) throw new AppError(409, 'bad_state', 'This request was already decided');
    if (!approve) {
      Object.assign(a, { status: 'DECLINED', reason: text(reason, 'Reason') });
    } else {
      // No fee is ever assumed: the owner is about to be asked to accept it.
      if (a.service === 'full' && (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > RULES.maxFeeBps)) throw new AppError(400, 'bad_fee', 'Give a management fee from 0% to 40%');
      if (!['junction', 'owner'].includes(costsBy)) throw new AppError(400, 'bad_costs', 'Say who bears insurance and repairs');
      Object.assign(a, {
        status: 'OFFERED', offeredAt: this.now(), costsBy,
        feeBps: a.service === 'full' ? feeBps : 0,
        placementFeeKobo: a.service === 'recruitment' ? amount(placementFeeKobo, 'Fee per driver placed', true) : 0,
      });
    }
    this.log('operations', approve ? 'sent terms for' : 'declined', 'management request', a.companyId);
    return a;
  }

  // The owner's answer. offeredAt says which terms they were looking at.
  answer(companyId, { accept, offeredAt }) {
    const a = this.agreementFor(companyId);
    if (typeof accept !== 'boolean') throw new AppError(400, 'missing_field', 'Accept or turn down the terms');
    if (!['REQUESTED', 'OFFERED'].includes(a?.status)) throw new AppError(409, 'bad_state', 'There are no terms waiting for you');
    const name = this.fleet.company(companyId).name;
    if (!accept) Object.assign(a, { status: 'WITHDRAWN', endedAt: this.now() });
    else {
      if (a.status !== 'OFFERED') throw new AppError(409, 'bad_state', 'Our team has not sent the terms yet');
      if (offeredAt !== a.offeredAt) throw new AppError(409, 'terms_changed', 'The terms have changed. Read them again.');
      Object.assign(a, { status: 'ACTIVE', startedAt: this.now(), acceptedAt: this.now() });
    }
    this.log(name, accept ? 'accepted the terms of' : 'turned down', 'management request', companyId);
    return a;
  }

  askToEnd(companyId, { reason }) {
    const a = this.#active(companyId);
    a.endAsked ??= { reason: text(reason, 'Reason'), at: this.now() };
    this.log(this.fleet.company(companyId).name, 'asked to end', 'management agreement', companyId, a.endAsked.reason);
    return a;
  }

  end(id, { reason }) {
    const a = find(this.agreements, id, 'Agreement');
    if (a.status !== 'ACTIVE') throw new AppError(409, 'bad_state', 'This agreement is not active');
    const why = text(reason, 'Reason');
    const cars = this.cars(a.companyId);
    if (cars.some((v) => this.openJob(v.id))) throw new AppError(409, 'open_jobs', 'Finish the workshop jobs first');
    if (cars.some((v) => this.claimsOf(v.id).some((c) => OPEN_CLAIM.includes(c.status)))) throw new AppError(409, 'open_claims', 'Finish the insurance claims first');
    Object.assign(a, { status: 'ENDED', endedAt: this.now(), reason: why });
    for (const v of cars) {
      const paused = this.contractOn(v.id)?.pauses?.at(-1);
      if (paused && paused.to === null) paused.to = this.now();
      delete v.managed;
    }
    this.log('operations', 'ended', 'management agreement', a.companyId, why);
    return a;
  }

  // ---- cars ----
  cars(companyId = null) {
    return [...this.fleet.vehicles.values()].filter((v) => v.managed && (companyId === null || v.companyId === companyId));
  }

  car(vehicleId) {
    const v = find(this.fleet.vehicles, vehicleId, 'Vehicle');
    if (!v.managed) throw new AppError(409, 'not_managed', 'This car has not been handed to our team');
    return v;
  }

  handover(vehicleId, { odometerKm, checks = [], condition }) {
    const v = find(this.fleet.vehicles, vehicleId, 'Vehicle');
    const a = this.#active(v.companyId, 'full');
    if (v.managed) throw new AppError(409, 'duplicate', 'This car is already with us');
    if (!['AVAILABLE', 'ASSIGNED'].includes(v.status)) throw new AppError(409, 'vehicle_unavailable', 'This car cannot be handed over');
    if (!HANDOVER_CHECKS.every((c) => checks.includes(c))) throw new AppError(400, 'checks', 'Complete every handover check');
    const reading = km(odometerKm);
    v.managed = {
      agreementId: a.id, at: this.now(), condition: text(condition, 'Condition notes', 500),
      odometerKm: reading, servicedKm: reading, servicedAt: this.now(), readAt: this.now(), insurerId: null, workshopId: null,
    };
    // Kept after an agreement ends, so past statements still add up.
    v.handedOver = { ...v.handedOver, [a.id]: this.now() };
    this.log('operations', 'took over', 'car', v.id, v.plate);
    return v;
  }

  assign(vehicleId, { insurerId, workshopId }) {
    const v = this.car(vehicleId);
    for (const [key, id, kind] of [['insurerId', insurerId, 'insurer'], ['workshopId', workshopId, 'workshop']]) {
      if (id === undefined || id === '') continue;
      const vendor = this.vendor(id);
      if (vendor.status === 'PENDING') throw new AppError(409, 'not_approved', `${vendor.name} is not approved yet`);
      if (vendor.kind !== kind || !vendor.active) throw new AppError(400, 'bad_vendor', `Choose an active ${kind}`);
      if (key === 'workshopId' && this.openJob(v.id) && v.managed.workshopId !== id) throw new AppError(409, 'open_jobs', 'Finish the open workshop job first');
      v.managed[key] = id;
    }
    this.log('operations', 'assigned partners to', 'car', v.id, v.plate);
    return v;
  }

  // ---- vendors (insurers and workshops) ----
  addVendor({ kind, name, contactName, phone }) {
    if (!VENDOR_KINDS.includes(kind)) throw new AppError(400, 'bad_kind', 'Choose insurer or workshop');
    const taken = String(name ?? '').trim().toLowerCase();
    if ([...this.vendors.values()].some((v) => v.name.toLowerCase() === taken)) throw new AppError(409, 'duplicate', 'A service partner with that name exists');
    const vendor = {
      id: randomUUID(), kind, name: text(name, 'Name', 60), contactName: text(contactName, 'Contact person', 60),
      phone: text(phone, 'Phone', 20), active: true, portalHash: null, keyVersion: 0,
    };
    this.vendors.set(vendor.id, vendor);
    this.log('operations', 'added', kind, vendor.id, vendor.name);
    return { id: vendor.id, ...this.issueKey(vendor.id) };
  }

  vendor(id) {
    return find(this.vendors, id, 'Service partner');
  }

  issueKey(id) {
    const vendor = this.vendor(id);
    const portalKey = randomBytes(18).toString('base64url');
    vendor.portalHash = sha(portalKey).toString('hex');
    vendor.keyVersion += 1;
    this.log('operations', 'issued a portal key to', vendor.kind, id, vendor.name);
    return { portalKey };
  }

  // Sign-in is by company name as operations entered it.
  login(name, key) {
    const vendor = [...this.vendors.values()].find((v) => v.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
    if (!vendor?.portalHash || !vendor.active || !timingSafeEqual(sha(String(key ?? '')), Buffer.from(vendor.portalHash, 'hex'))) {
      throw new AppError(401, 'unauthorised', 'Wrong name or portal key');
    }
    vendor.lastSignInAt = this.now();
    return vendor;
  }

  // A sign-in holds the partner's id and the version of its key. A new key ends every earlier sign-in.
  signedIn(session) {
    const [id, version] = session.split('~');
    const vendor = this.vendor(id);
    if (String(vendor.keyVersion) !== version || !vendor.active) throw new AppError(401, 'unauthorised', 'Sign in again with your new portal key');
    return vendor;
  }

  // ---- insurance and maintenance live in their own files ----
  mine(map, vendorId, id, kind, what) {
    const vendor = this.vendor(vendorId);
    const item = find(map, id, what);
    if (vendor.kind !== kind || item.vendorId !== vendorId) throw new AppError(403, 'not_yours', 'Not assigned to you');
    return item;
  }

  // Paid off and written-off cars are still with us until their last papers and money are settled.
  isRunning(v) {
    return !!v.managed && ['AVAILABLE', 'ASSIGNED'].includes(v.status);
  }

  running(vehicleId) {
    const v = this.car(vehicleId);
    if (!this.isRunning(v)) throw new AppError(409, 'not_ours', v.status === 'WRITTEN_OFF' ? 'This car was written off' : 'This car now belongs to its driver');
    return v;
  }

  // Who held the car: now, or at a moment in the past.
  contractOn(vehicleId, at = null) {
    const all = [...this.fleet.contracts.values()].filter((c) => c.vehicleId === vehicleId);
    if (at !== null) return all.find((c) => at >= c.startedAt && at <= (c.endedAt ?? Infinity)) ?? null;
    return all.find((c) => c.status === 'ACTIVE') ?? all.find((c) => this.fleet.passing(c)) ?? null;
  }

  // Why this car must stay parked, if it must. The rent clock stops for as long as it does.
  offRoad(v) {
    if (!this.isRunning(v)) return null;
    if (v.managed.unsafe) return { kind: 'unsafe', text: `Do not drive this car: ${v.managed.unsafe.reason}`, why: v.managed.unsafe.reason };
    if (OFF_ROAD_JOB.includes(this.openJob(v.id)?.status)) return { kind: 'workshop', text: 'Your car is in the workshop' };
    if (!this.policyFor(v.id).live) return { kind: 'insurance', text: 'Your car has no insurance in force yet. Our fleet team is arranging it.' };
    return null;
  }

  // Called after anything that takes a car off the road or puts it back.
  syncRoad(vehicleId) {
    const v = this.fleet.vehicles.get(vehicleId);
    const contract = v?.managed && [...this.fleet.contracts.values()].find((c) => c.vehicleId === vehicleId && c.status === 'ACTIVE');
    if (!contract) return;
    const off = this.offRoad(v);
    const paused = contract.pauses?.at(-1);
    const running = paused && paused.to === null;
    if (off && !running) {
      (contract.pauses ??= []).push({ from: this.now(), to: null, why: off.kind });
      if (off.kind === 'insurance') this.uninsured(v, contract);
    }
    if (!off && running) paused.to = this.now();
    const driver = this.platform.drivers.get(contract.driverId);
    if (off && driver && !driver.lock) driver.online = false;
  }

  // Named so the driver can be told: the cover ran out, or never began.
  uninsured(v, contract) {
    return { v, contract };
  }

  tick() {
    for (const v of this.cars()) {
      this.syncRoad(v.id);
      this.release(v);
    }
    this.renewCover();
    this.bookDue();
    this.askReadings();
    this.watchVisits();
  }

  // The last papers are signed, the last job is done and the last claim is closed: the car leaves our care.
  release(v) {
    if (this.isRunning(v) || this.openJob(v.id) || this.claimsOf(v.id).some((c) => OPEN_CLAIM.includes(c.status))) return;
    const contracts = [...this.fleet.contracts.values()].filter((c) => c.vehicleId === v.id);
    if (contracts.some((c) => this.fleet.passing(c) || ['due', 'owed'].includes(this.fleet.depositOf(c)?.state) || (c.loss?.amountKobo && !c.loss.ref))) return;
    delete v.managed;
    this.log('operations', 'closed our care of', 'car', v.id, v.plate);
  }

  // ---- what drivers tell us ----
  carOf(driverId) {
    const contract = this.fleet.activeContract(driverId);
    const v = contract && this.fleet.vehicles.get(contract.vehicleId);
    return v?.managed ? v : null;
  }

  isManagedDriver(driverId) {
    return !!this.carOf(driverId);
  }

  // Someone who has just paid off a car of ours keeps working on our insurance while the papers change hands,
  // and for two weeks after, so they have time to register the car and send their own papers.
  papersFrom(driverId) {
    if (this.isManagedDriver(driverId)) return { until: null };
    const contract = [...this.fleet.contracts.values()].find((c) => c.driverId === driverId && c.transfer && !c.loss && this.fleet.vehicles.get(c.vehicleId)?.handedOver);
    if (!contract || this.platform.drivers.get(driverId)?.plate !== this.fleet.vehicles.get(contract.vehicleId).plate) return null;
    const live = this.policyFor(contract.vehicleId).live;
    const until = contract.transfer.doneAt ? Math.min(live?.endsAt ?? 0, contract.transfer.doneAt + 14 * DAY) : live?.endsAt ?? 0;
    return until > this.now() ? { until: contract.transfer.doneAt ? until : null } : null;
  }

  #driverBlock(d) {
    const v = d.bot ? null : this.carOf(d.id);
    return v ? this.offRoad(v)?.text ?? null : null;
  }

  driverCar(driverId) {
    const v = this.carOf(driverId);
    if (!v) return { car: null };
    const { live } = this.policyFor(v.id);
    const job = this.openJob(v.id);
    const shop = this.vendors.get(job?.vendorId ?? v.managed.workshopId);
    const insurer = live && this.vendors.get(live.vendorId);
    const due = this.serviceDue(v);
    return {
      car: {
        plate: v.plate, model: v.model, odometerKm: v.managed.odometerKm, service: { ...due, items: due.items.map(({ key, label, dueKm, dueAt, state }) => ({ key, label, dueKm, dueAt, state })) },
        stopped: this.offRoad(v), insurance: live && { until: live.endsAt, policyNo: live.policyNo, cover: live.cover, insurer: insurer.name, phone: insurer.phone },
        job: job && { status: job.status, kind: job.kind, description: job.description, visitAt: job.visitAt, takenAt: job.history.find((h) => h.status === 'IN_WORKSHOP')?.at ?? null, workshop: shop.name, address: shop.address ?? '', phone: shop.phone },
        history: this.jobsOf(v.id).filter((j) => j.status === 'CONFIRMED' && j.contractId === this.fleet.activeContract(driverId).id).slice(-5).reverse().map((j) => ({ description: j.description, at: j.history.at(-1).at, guaranteeUntil: j.guaranteeUntil })),
        claims: this.claimsOf(v.id).filter((c) => this.fleet.contracts.get(c.contractId)?.driverId === driverId).slice(-3).reverse().map((c) => ({ status: c.status, at: c.incidentAt, description: c.description, excessKobo: c.excessKobo, excessBy: c.excessBy ?? null })),
      },
      reports: [...this.reports.values()].filter((r) => r.driverId === driverId).slice(-5).reverse(),
    };
  }

  report(driverId, { type, odometerKm, note, canDrive = true, happenedAt, place, hurt, others, police }) {
    const v = this.carOf(driverId);
    if (!v) throw new AppError(409, 'not_managed', 'You are not driving a car our team manages');
    if (!['odometer', 'fault', 'accident'].includes(type)) throw new AppError(400, 'bad_type', 'Unknown report');
    // After an accident nobody should have to go back to the car for a number.
    const reading = type !== 'odometer' && !odometerKm ? v.managed.odometerKm : km(odometerKm);
    if (reading < v.managed.odometerKm || reading > v.managed.odometerKm + 20_000) throw new AppError(400, 'bad_odometer', `Check the reading. The last one was ${v.managed.odometerKm} km`);
    const open = [...this.reports.values()].filter((r) => r.driverId === driverId && r.status === 'NEW');
    if (type !== 'odometer' && open.length >= 5) throw new AppError(429, 'too_many', 'Your earlier reports are still being looked at');
    const words = text(note, type === 'accident' ? 'What happened' : 'What is wrong', 500, type !== 'odometer');
    const crash = {};
    if (type === 'accident') {
      const at = happenedAt === undefined ? this.now() : Number(happenedAt);
      if (!Number.isFinite(at) || at > this.now() + 60_000 || at < this.now() - 30 * DAY) throw new AppError(400, 'bad_date', 'Check when it happened. It must be in the last 30 days');
      if (typeof hurt !== 'boolean') throw new AppError(400, 'missing_field', 'Say whether anyone was hurt');
      Object.assign(crash, { happenedAt: Math.min(at, this.now()), place: text(place, 'Where it happened', 160), hurt, others: text(others, 'The other side', 300, false), police: text(police, 'Police report', 160, false) });
    }
    Object.assign(v.managed, { odometerKm: reading, readAt: this.now() });
    if (type === 'odometer') return { ok: true };
    const item = { id: randomUUID(), driverId, contractId: this.contractOn(v.id)?.id ?? null, vehicleId: v.id, type, note: words, odometerKm: reading, canDrive: canDrive !== false, ...crash, photos: [], answer: '', status: 'NEW', at: this.now() };
    this.reports.set(item.id, item);
    if (!item.canDrive) {
      v.managed.unsafe ??= { reason: type === 'accident' ? 'it was in an accident' : 'it has a fault', reportId: item.id, at: this.now() };
      this.syncRoad(v.id);
    }
    return item;
  }

  // The driver always hears what became of a report.
  handled(report, answer) {
    if (report.status !== 'NEW') return report;
    return Object.assign(report, { status: 'HANDLED', answer: text(answer, 'What we are doing', 300), closedAt: this.now() });
  }

  answerReport(id, { answer, safe }) {
    const report = find(this.reports, id, 'Report');
    if (report.status !== 'NEW') throw new AppError(409, 'bad_state', 'This report is already answered');
    const v = this.fleet.vehicles.get(report.vehicleId);
    const stopped = v.managed?.unsafe?.reportId === report.id;
    if (stopped && typeof safe !== 'boolean') throw new AppError(400, 'missing_field', 'Say whether the car is safe to drive');
    this.handled(report, answer);
    if (stopped && safe) this.setSafe(v.id, { safe: true });
    return report;
  }

  setSafe(vehicleId, { safe, reason }) {
    const v = this.running(vehicleId);
    if (typeof safe !== 'boolean') throw new AppError(400, 'missing_field', 'Say whether the car is safe to drive');
    if (safe) delete v.managed.unsafe;
    else v.managed.unsafe = { reason: text(reason, 'Reason', 160), reportId: null, at: this.now() };
    this.syncRoad(v.id);
    this.log('operations', safe ? 'cleared to drive the' : 'stopped the use of the', 'car', v.id, v.plate);
    return v;
  }

  // Something the driver must pay besides rent: an excess, or damage they caused. source: the claim or job behind it.
  chargeDriver(source, { amountKobo, most, what, reason }) {
    const contract = source.contractId && this.fleet.contracts.get(source.contractId);
    if (!contract) throw new AppError(409, 'no_driver', 'No driver held the car then');
    const already = (contract.charges ?? []).filter((x) => x.sourceId === source.id && !x.cancelledAt).reduce((n, x) => n + x.amountKobo, 0);
    if (amount(amountKobo, 'Amount') > most - already) throw new AppError(400, 'bad_amount', `At most ₦${(most - already) / 100} can be charged`);
    const v = this.fleet.vehicles.get(contract.vehicleId);
    const charge = this.fleet.addCharge(contract, { amountKobo, what, reason: text(reason, 'Why the driver pays', 300), sourceId: source.id, agreementId: v.managed?.agreementId ?? null });
    this.log('operations', 'charged a driver for', 'car', v.id, `${what}: ${charge.reason}`);
    return charge;
  }

  // The driver's part of what the insurer paid for a written-off car.
  payLoss(contractId, { ref }) {
    const contract = this.contract(contractId);
    if (!contract.loss?.amountKobo || contract.loss.ref) throw new AppError(409, 'bad_state', 'There is nothing to send');
    contract.loss.ref = text(ref, 'Payment reference', 40);
    this.log('operations', 'sent the driver’s share for', 'car', contract.vehicleId, contract.loss.ref);
    return this.fleet.statement(contract);
  }

  // ---- photos: of an accident or fault, of the work, of a receipt ----
  #record(kind, id) {
    const map = { report: this.reports, claim: this.claims, job: this.jobs }[kind];
    if (!map) throw new AppError(400, 'bad_kind', 'Unknown record');
    return find(map, id, 'Record');
  }

  // save() runs only once everything is allowed.
  addPhoto(role, subjectId, kind, id, save) {
    const item = this.#record(kind, id);
    const allowed = role === 'admin' || (role === 'driver' && kind === 'report' && item.driverId === subjectId) || (role === 'vendor' && item.vendorId === subjectId);
    if (!allowed) throw new AppError(404, 'not_found', 'Record not found');
    if (['CONFIRMED', 'CANCELLED', 'DECLINED', 'SETTLED', 'REJECTED', 'WITHDRAWN'].includes(item.status)) throw new AppError(409, 'bad_state', 'This is closed, so photos can no longer be added');
    const list = (item.photos ??= []);
    if (list.filter((x) => x.by === role).length >= 8) throw new AppError(409, 'too_many', 'You can add up to 8 photos');
    const { id: photoId, mime } = save();
    const photo = { id: photoId, mime, by: role, at: this.now() };
    list.push(photo);
    return photo;
  }

  photosOf(item) {
    const report = item.reportId ? this.reports.get(item.reportId) : null;
    return [...(report?.photos ?? []), ...(item.photos ?? [])];
  }

  // A driver sees their own reports; a partner sees the work given to them and the report behind it; an owner sees repairs to their cars.
  photo(role, subjectId, photoId) {
    const lists = role === 'driver' ? [...this.reports.values()].filter((r) => r.driverId === subjectId).map((r) => r.photos ?? [])
      : [...(role === 'admin' ? [...this.reports.values()] : []), ...this.claims.values(), ...this.jobs.values()]
        .filter((x) => role === 'admin' || (role === 'vendor' ? x.vendorId === subjectId : x.companyId === subjectId && x.kind)).map((x) => (role === 'company' ? x.photos ?? [] : this.photosOf(x)));
    const found = lists.flat().find((x) => x.id === photoId);
    if (!found) throw new AppError(404, 'not_found', 'Photo not found');
    return found;
  }

  // ---- acting for the owner: drivers, plans and money ----
  addPlan(companyId, body) {
    this.#active(companyId, 'full');
    if (!['drive_to_own', 'rent_to_drive', 'commission'].includes(body.type)) throw new AppError(400, 'bad_type', 'Managed fleets use drive to own, rent to drive or commission');
    const plan = this.fleet.addPlan(companyId, body);
    this.log('operations', 'published a work plan for', 'company', companyId, plan.title);
    return plan;
  }

  // Full service: we decide and assign. Recruitment only: we screen, the company decides.
  application(applicationId, { screen, note, approve, vehicleId, handover }) {
    const application = find(this.fleet.applications, applicationId, 'Application');
    const a = this.#active(application.companyId);
    if (a.service === 'recruitment') {
      if (!['recommended', 'not_recommended'].includes(screen)) throw new AppError(400, 'bad_screen', 'Say whether you recommend this driver');
      application.screening = { verdict: screen, note: text(note, 'Note', 300), at: this.now() };
    } else {
      if (approve) this.car(vehicleId);
      this.fleet.decide(application.companyId, applicationId, { approve: !!approve, vehicleId, handover });
    }
    this.log('operations', 'reviewed a driver application for', 'company', application.companyId);
    return application;
  }

  contract(contractId) {
    const contract = find(this.fleet.contracts, contractId, 'Contract');
    this.car(contract.vehicleId);
    return contract;
  }

  driverPayment(contractId, body) {
    const contract = this.contract(contractId);
    const result = this.fleet.recordPayment(contract.companyId, contractId, body);
    this.log('operations', 'recorded a driver payment for', 'company', contract.companyId, String(body.ref));
    return result;
  }

  refuseDriverPayment(contractId, body) {
    const contract = this.contract(contractId);
    const result = this.fleet.refusePayment(contract.companyId, contractId, body);
    this.log('operations', 'could not find a driver payment for', 'company', contract.companyId, String(body.ref));
    return result;
  }

  endContract(contractId, { returned } = {}) {
    const contract = this.contract(contractId);
    const result = this.fleet.endContract(contract.companyId, contractId, { returned });
    this.log('operations', 'ended a driver contract for', 'company', contract.companyId);
    return result;
  }

  // While our team manages something, the owner can watch it but not change it.
  assertOwnerMay(companyId, path, body) {
    const a = this.agreementFor(companyId);
    if (a?.status !== 'ACTIVE' || a.service !== 'full') return;
    const refuse = () => { throw new AppError(409, 'managed', 'Junction manages this under your agreement. Ask the fleet team for changes.'); };
    let m;
    if (/^\/v1\/company\/(plans|applications)(\/|$)/.test(path)) refuse();
    if ((m = path.match(/^\/v1\/company\/vehicles\/([\w-]+)\//)) && this.fleet.vehicles.get(m[1])?.managed) refuse();
    if ((m = path.match(/^\/v1\/company\/contracts\/([\w-]+)\//)) && this.fleet.vehicles.get(this.fleet.contracts.get(m[1])?.vehicleId)?.managed) refuse();
  }

  // ---- money we owe and are owed ----
  bill(vendorId, vehicleId, kind, sourceId, amountKobo, what, days = RULES.billDueDays) {
    const v = this.fleet.vehicles.get(vehicleId);
    const bill = {
      id: randomUUID(), vendorId, vehicleId, companyId: v.companyId, agreementId: v.managed?.agreementId ?? null, kind, sourceId, what,
      amountKobo, commissionKobo: Math.floor((amountKobo * (this.vendors.get(vendorId)?.feeBps ?? 0)) / 10000), at: this.now(), dueAt: this.now() + days * DAY, paidAt: null, ref: '',
    };
    this.bills.set(bill.id, bill);
  }

  billView(b) {
    return {
      ...b, payableKobo: b.amountKobo - (b.commissionKobo ?? 0), vendorName: this.vendors.get(b.vendorId)?.name, plate: this.fleet.vehicles.get(b.vehicleId)?.plate,
      overdue: !b.paidAt && b.dueAt < this.now(),
    };
  }

  payBill(billId, { ref }) {
    const bill = find(this.bills, billId, 'Bill');
    const reference = text(ref, 'Bank reference', 40);
    if (bill.paidAt) throw new AppError(409, 'paid', 'This bill is already marked as paid');
    if ([...this.bills.values()].some((b) => b.vendorId === bill.vendorId && b.ref === reference)) throw new AppError(409, 'duplicate', 'That reference was used for another bill');
    const policy = bill.kind === 'premium' && this.policies.get(bill.sourceId);
    if (policy?.status === 'ACCEPTED') step(policy, ['ACCEPTED'], 'PAID', this.now(), reference);
    Object.assign(bill, { paidAt: this.now(), ref: reference });
    this.log('operations', 'recorded a payment to a service partner for', 'car', bill.vehicleId, reference);
    return this.billView(bill);
  }

  // Full service: money collected from drivers, less our fee, less costs the owner bears.
  statement(agreement) {
    const until = agreement.endedAt ?? this.now();
    const handed = new Map();
    for (const c of this.fleet.contracts.values()) {
      if (c.companyId === agreement.companyId) handed.set(c.id, c);
    }
    const placed = [...handed.values()].filter((c) => c.startedAt >= agreement.startedAt && c.startedAt <= until);
    const receipts = this.receipts.get(agreement.id) ?? [];
    const received = receipts.reduce((n, x) => n + x.amountKobo, 0);
    if (agreement.service === 'recruitment') {
      return { driversPlaced: placed.length, receivedKobo: received, owedToJunctionKobo: placed.length * agreement.placementFeeKobo - received, receipts: receipts.slice(-10) };
    }
    let collected = 0;
    for (const c of handed.values()) {
      // Only cars handed to our team count, and only from the day we took them.
      const since = this.fleet.vehicles.get(c.vehicleId)?.handedOver?.[agreement.id];
      if (since === undefined) continue;
      for (const x of c.payments) if (x.at >= since && x.at <= until) collected += x.amountKobo;
      if (c.startedAt >= since && c.startedAt <= until) collected += c.terms.depositKobo;
      for (const x of this.fleet.depositOut(c)) if (x.at >= since && x.at <= until) collected -= x.kobo;
    }
    const fee = Math.floor((Math.max(0, collected) * agreement.feeBps) / 10000);
    const costs = agreement.costsBy === 'owner'
      ? [...this.bills.values()].filter((b) => b.agreementId === agreement.id).reduce((n, b) => n + b.amountKobo, 0) - this.fleet.chargesPaid(agreement.id) : 0;
    const payments = this.payouts.get(agreement.id) ?? [];
    const paid = payments.reduce((n, x) => n + x.amountKobo, 0);
    return {
      collectedKobo: collected, feeKobo: fee, costsKobo: costs, paidKobo: paid, receivedKobo: received,
      owedToOwnerKobo: collected - fee - costs - paid + received, // below zero: the owner owes us
      payments: payments.slice(-10), receipts: receipts.slice(-10),
    };
  }

  payOwner(agreementId, { amountKobo, ref }) {
    const a = find(this.agreements, agreementId, 'Agreement');
    if (a.service !== 'full' || !a.startedAt) throw new AppError(409, 'bad_state', 'No payments are due under this agreement');
    const reference = text(ref, 'Bank reference', 40);
    const list = this.payouts.get(a.id) ?? [];
    if (list.some((x) => x.ref === reference)) return this.statement(a);
    const value = amount(amountKobo, 'Amount');
    if (value > this.statement(a).owedToOwnerKobo) throw new AppError(400, 'overpaid', 'That is more than we owe this owner');
    this.canPayOwner?.(a.companyId, value);
    this.payouts.set(a.id, [...list, { ref: reference, amountKobo: value, at: this.now() }]);
    this.log('operations', 'recorded a payment to a car owner', 'company', a.companyId, reference);
    return this.statement(a);
  }

  // Money an owner paid us: placement fees, or costs higher than what their cars collected.
  receiveFromOwner(agreementId, { amountKobo, ref }) {
    const a = find(this.agreements, agreementId, 'Agreement');
    if (!a.startedAt) throw new AppError(409, 'bad_state', 'No payments are due under this agreement');
    const reference = text(ref, 'Bank reference', 40);
    const list = this.receipts.get(a.id) ?? [];
    if (list.some((x) => x.ref === reference)) return this.statement(a);
    const value = amount(amountKobo, 'Amount');
    const s = this.statement(a);
    if (value > (s.owedToJunctionKobo ?? -s.owedToOwnerKobo)) throw new AppError(400, 'overpaid', 'That is more than this owner owes');
    this.receipts.set(a.id, [...list, { ref: reference, amountKobo: value, at: this.now() }]);
    this.log('operations', 'recorded money received from a car owner', 'company', a.companyId, reference);
    return this.statement(a);
  }

  // ---- views ----
  #carView(v) {
    const contract = this.contractOn(v.id);
    const driver = contract && this.platform.drivers.get(contract.driverId);
    const { live, pending, last } = this.policyFor(v.id);
    const running = this.isRunning(v);
    const claims = this.claimsOf(v.id);
    const job = this.openJob(v.id);
    const service = this.serviceDue(v);
    const papers = this.fleet.careOf(v).filter((x) => ['licence', 'roadworthiness'].includes(x.key));
    const flags = [];
    const statement = contract && this.fleet.statement(contract);
    if (v.managed.unsafe) flags.push('Not safe to drive');
    if (v.status === 'WRITTEN_OFF') flags.push('Written off');
    if (v.status === 'OWNED_BY_DRIVER') flags.push(statement?.transfer?.state === 'check' ? 'Driver to sign for the papers' : statement ? 'Paid off: hand over the papers' : 'Paid off');
    if (running) {
      if (!v.managed.insurerId) flags.push('No insurer assigned');
      else if (!live) flags.push(pending ? 'Waiting for insurance' : last?.status === 'DECLINED' ? 'Insurer declined cover' : 'Not insured');
      else if (live.endsAt - this.now() < RULES.renewWarnDays * DAY && !pending) flags.push('Insurance ends soon');
      if (!v.managed.workshopId) flags.push('No workshop assigned');
      if (service.overdue && !job) flags.push('Service due');
      for (const x of papers) if (['late', 'soon'].includes(x.state)) flags.push(`${x.label} ${x.state === 'late' ? 'has run out' : 'ends soon'}`);
      if (!driver) flags.push('No driver');
      if (statement?.said.length) flags.push('Driver says they have paid');
      if (statement?.notice) flags.push('Driver wants to stop');
      if (statement?.arrearsKobo > 0) flags.push('Driver is behind on payments');
    }
    return {
      id: v.id, companyId: v.companyId, companyName: this.fleet.company(v.companyId).name, plate: v.plate, model: v.model, status: v.status, running,
      ...v.managed, service, papers, flags, costsBy: this.agreements.get(v.managed.agreementId)?.costsBy ?? 'junction',
      policy: live ?? pending ?? last, pending, insured: !!live, stopped: this.offRoad(v),
      job, jobs: this.jobsOf(v.id).filter((j) => j !== job).slice(-10).reverse(),
      claims: claims.slice(-5).reverse().map((c) => ({ ...c, photos: this.photosOf(c), late: OPEN_CLAIM.includes(c.status) && this.now() > c.settleBy })),
      reports: [...this.reports.values()].filter((r) => r.vehicleId === v.id).slice(-5).reverse(),
      driver: driver && { name: driver.name, phone: this.phoneOf?.(driver.id) ?? null, online: driver.online },
      contract: statement,
    };
  }

  // Everything about cars that needs someone here, for the desk's list and its bell.
  waiting() {
    const out = [];
    const add = (vehicleId, kind, id, title, from, at, urgent = false) => out.push({ vehicleId, plate: this.fleet.vehicles.get(vehicleId)?.plate ?? '', kind, id, title, from, at, urgent });
    const by = (id) => this.vendors.get(id)?.name ?? '';
    const last = (x) => x.history.at(-1).at;
    for (const r of this.reports.values()) if (r.status === 'NEW') add(r.vehicleId, 'report', r.id, r.type === 'accident' ? (r.hurt ? 'Accident: someone is hurt' : 'Accident reported') : 'Fault reported', this.platform.drivers.get(r.driverId)?.name ?? '', r.at, !!r.hurt);
    for (const x of this.policies.values()) if (x.status === 'PRICED') add(x.vehicleId, 'policy', x.id, 'Insurance price to answer', by(x.vendorId), last(x));
    for (const c of this.claims.values()) {
      const title = { INFO_NEEDED: 'Insurer has a question', OFFERED: c.totalLoss ? 'Offer: the car is a total loss' : 'Claim offer to answer' }[c.status]
        ?? (c.status === 'SETTLED' && c.totalLoss && this.fleet.vehicles.get(c.vehicleId)?.status !== 'WRITTEN_OFF' ? 'Close the written-off car' : c.status === 'REJECTED' && !c.again && last(c) > this.now() - 14 * DAY ? 'Claim turned down' : null)
        ?? (OPEN_CLAIM.includes(c.status) && this.now() > c.settleBy ? 'Claim past 60 days' : null);
      if (title) add(c.vehicleId, 'claim', c.id, title, by(c.vendorId), last(c));
    }
    for (const j of this.jobs.values()) {
      const title = j.status === 'APPROVED' && j.missedAt ? 'Car did not reach the workshop' : j.extra ? 'Extra work to approve' : { QUOTED: 'Workshop price to approve', DONE: 'Check the finished work' }[j.status];
      if (title) add(j.vehicleId, 'job', j.id, title, by(j.vendorId), last(j));
    }
    for (const c of this.fleet.contracts.values()) {
      const v = this.fleet.vehicles.get(c.vehicleId);
      if (!v?.managed) continue;
      const name = this.platform.drivers.get(c.driverId)?.name ?? '';
      if (this.fleet.passing(c) && !(c.transfer.handedAt && !c.transfer.answer)) add(v.id, 'transfer', c.id, c.transfer.answer ? 'Driver says papers are missing' : 'Paid off: hand over the papers', name, c.transfer.answer?.at ?? c.transfer.startedAt, this.now() > c.transfer.dueAt);
      if (c.loss?.amountKobo && !c.loss.ref) add(v.id, 'loss', c.id, 'Send the driver’s share', name, c.loss.at);
    }
    return out.sort((a, b) => b.urgent - a.urgent || b.at - a.at);
  }

  vendorList() {
    return [...this.vendors.values()].map((v) => {
      const bills = [...this.bills.values()].filter((b) => b.vendorId === v.id && !b.paidAt);
      return {
        id: v.id, kind: v.kind, name: v.name, contactName: v.contactName, phone: v.phone,
        cars: this.cars().filter((c) => c.managed[v.kind === 'insurer' ? 'insurerId' : 'workshopId'] === v.id).length,
        status: !v.active ? 'SUSPENDED' : v.status === 'PENDING' ? 'PENDING' : 'APPROVED',
        weOweKobo: bills.reduce((n, b) => n + b.amountKobo - (b.commissionKobo ?? 0), 0),
        overdueKobo: bills.filter((b) => b.dueAt < this.now()).reduce((n, b) => n + b.amountKobo - (b.commissionKobo ?? 0), 0),
      };
    });
  }

  board() {
    const open = (a) => {
      if (a.status !== 'ENDED') return ['REQUESTED', 'OFFERED', 'ACTIVE'].includes(a.status);
      const s = a.startedAt && this.statement(a);
      return !!s && (s.owedToJunctionKobo ?? s.owedToOwnerKobo) !== 0;
    };
    const agreements = [...this.agreements.values()].filter(open).map((a) => {
      const data = this.fleet.dashboard(a.companyId);
      return {
        ...a, companyName: data.company.name, contactName: data.company.contactName, phone: data.company.phone,
        statement: a.startedAt ? this.statement(a) : null,
        toHandOver: a.service === 'full' && a.status === 'ACTIVE'
          ? data.vehicles.filter((v) => !v.managed && ['AVAILABLE', 'ASSIGNED'].includes(v.status)).map((v) => ({ id: v.id, plate: v.plate, model: v.model })) : [],
        freeCars: data.vehicles.filter((v) => v.managed && v.status === 'AVAILABLE').map((v) => ({ id: v.id, plate: v.plate })),
        plans: data.plans.filter((x) => x.open).map((x) => ({ id: x.id, title: x.title })),
        applications: a.status === 'ACTIVE' ? data.applications.map((x) => ({ id: x.id, name: x.driver.name, verified: x.driver.verified, title: x.terms.title, screening: x.screening, signUp: x.driver.signUp, vehicleId: x.vehicleId, at: x.at, answerBy: x.answerBy ?? null })) : [],
      };
    });
    return {
      agreements,
      cars: this.cars().map((v) => this.#carView(v)).sort((a, b) => b.flags.length - a.flags.length),
      reports: [...this.reports.values()].filter((r) => r.status === 'NEW').map((r) => ({ ...r, plate: this.fleet.vehicles.get(r.vehicleId)?.plate, driverName: this.platform.drivers.get(r.driverId)?.name })),
      waiting: this.waiting(), settings: this.settings,
      // Contracts that are over but not finished: a deposit to send back.
      closing: [...this.fleet.contracts.values()].filter((c) => c.status === 'ENDED' && this.fleet.vehicles.get(c.vehicleId)?.managed && ['due', 'owed'].includes(this.fleet.depositOf(c)?.state))
        .map((c) => ({ ...this.fleet.statement(c), driverName: this.platform.drivers.get(c.driverId)?.name })),
      bills: [...this.bills.values()].filter((b) => !b.paidAt).map((b) => this.billView(b)).sort((a, b) => a.dueAt - b.dueAt),
      vendors: this.vendorList(),
    };
  }

  // What the car owner sees. No driver phone numbers beyond what their own dashboard already has.
  ownerView(companyId) {
    const a = this.agreementFor(companyId);
    if (!a) return { agreement: null, cars: [] };
    return {
      agreement: a,
      statement: a.startedAt ? this.statement(a) : null,
      // When the owner pays for the cars, every bill is theirs to see.
      costs: a.costsBy === 'owner' ? [...this.bills.values()].filter((b) => b.agreementId === a.id).map((b) => this.billView(b))
        .map(({ id, plate, kind, what, amountKobo, vendorName, at }) => ({ id, plate, kind, what, amountKobo, vendorName, at })).reverse() : [],
      cars: this.cars(companyId).map((v) => {
        const c = this.#carView(v);
        return {
          id: v.id, service: { ...c.service, items: c.service.items.map(({ label, dueKm, dueAt, state }) => ({ label, dueKm, dueAt, state })) }, stopped: c.stopped?.kind ?? null, status: v.status,
          jobs: this.jobsOf(v.id).slice(-5).reverse().map((j) => ({ id: j.id, kind: j.kind, description: j.description, status: j.status, lines: j.lines ?? [], quoteKobo: j.quoteKobo, billedKobo: j.billedKobo ?? null, insurerKobo: j.insurerKobo ?? 0, guaranteeUntil: j.guaranteeUntil ?? 0, photos: j.photos ?? [], at: j.history.at(-1).at })),
          claims: c.claims.map(({ description, status, approvedKobo, excessKobo, excessBy = null, totalLoss = false, incidentAt }) => ({ description, status, approvedKobo, excessKobo, excessBy, totalLoss, at: incidentAt })),
          plate: c.plate, model: c.model, odometerKm: c.odometerKm, insured: c.insured, insuredUntil: c.insured ? c.policy.endsAt : null,
          driver: c.driver?.name ?? null, jobStatus: c.job?.status ?? null, serviceOverdue: c.service.overdue,
        };
      }),
    };
  }

  // A service partner sees only the cars and work assigned to them.
  portal(vendorId) {
    const vendor = this.vendor(vendorId);
    const insurer = vendor.kind === 'insurer';
    const car = (id) => {
      const v = this.fleet.vehicles.get(id);
      return { plate: v.plate, model: v.model, vehicleClass: v.vehicleClass, odometerKm: v.managed?.odometerKm ?? null };
    };
    const mine = (map) => [...map.values()].filter((x) => x.vendorId === vendorId).map((x) => ({ ...x, photos: this.photosOf(x), car: car(x.vehicleId), companyId: undefined, contractId: undefined }));
    const contact = (vehicleId) => {
      const c = [...this.fleet.contracts.values()].find((x) => x.vehicleId === vehicleId && x.status === 'ACTIVE');
      const d = c && this.platform.drivers.get(c.driverId);
      return d && { name: d.name.split(' ')[0], phone: this.phoneOf?.(d.id) ?? null };
    };
    return {
      name: vendor.name, kind: vendor.kind,
      cars: this.cars().filter((v) => v.managed[insurer ? 'insurerId' : 'workshopId'] === vendorId)
        .map((v) => ({ ...car(v.id), owner: this.fleet.company(v.companyId).name, ...(!insurer && { service: this.serviceDue(v) }) })),
      ...(insurer
        ? { policies: mine(this.policies).reverse(), claims: mine(this.claims).reverse().map((c) => ({ ...c, late: OPEN_CLAIM.includes(c.status) && this.now() > c.settleBy, driver: OPEN_CLAIM.includes(c.status) ? contact(c.vehicleId) : null })) }
        : { jobs: mine(this.jobs).reverse().map((j) => ({ ...j, driver: OPEN_JOB.includes(j.status) ? contact(j.vehicleId) : null })) }),
      bills: [...this.bills.values()].filter((b) => b.vendorId === vendorId).map((b) => this.billView(b)).reverse(),
    };
  }

  // Invented companies, so the workflows can be tried. Operations issues their portal keys.
  seedDemo() {
    if (this.vendors.size) return;
    this.addVendor({ kind: 'insurer', name: 'SafeCover Insurance (demo)', contactName: 'Demo contact', phone: '08000000001' });
    this.addVendor({ kind: 'workshop', name: 'MotorCare Workshop (demo)', contactName: 'Demo contact', phone: '08000000002' });
  }
}

Object.assign(Managed.prototype, insurance, maintenance);
