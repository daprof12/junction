// Junction-managed fleets: agreements with car owners, cars handed to our team, insurers,
// workshops, and what we owe each of them. It records money; it never moves it.
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError } from './domain.js';

export const SERVICES = ['recruitment', 'full'];
const VENDOR_KINDS = ['insurer', 'workshop'];
const DAY = 86_400_000;
export const RULES = {
  billDueDays: 14, renewWarnDays: 30, serviceEveryKm: 5000, serviceEveryDays: 180, maxFeeBps: 4000,
};
const HANDOVER_CHECKS = ['papers', 'keys', 'condition', 'tools'];
const OPEN_JOB = ['REQUESTED', 'QUOTED', 'APPROVED', 'IN_WORKSHOP', 'DONE'];

const text = (value, name, max = 200, required = true) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (required && !s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};
const amount = (value, name, zero = false) => {
  if (!Number.isSafeInteger(value) || value < (zero ? 0 : 1) || value > 10 ** 11) {
    throw new AppError(400, 'bad_amount', `${name} must be a ${zero ? 'valid' : 'positive'} amount`);
  }
  return value;
};
const km = (value) => {
  if (!Number.isInteger(value) || value < 0 || value > 2_000_000) throw new AppError(400, 'bad_odometer', 'Give the odometer reading in whole km');
  return value;
};
const find = (map, id, what) => {
  const item = map.get(id);
  if (!item) throw new AppError(404, 'not_found', `${what} not found`);
  return item;
};
const sha = (s) => createHash('sha256').update(s).digest();
const step = (record, from, to, at, note = '') => {
  if (!from.includes(record.status)) throw new AppError(409, 'bad_state', `This is ${record.status.toLowerCase().replaceAll('_', ' ')}, so that step is not possible`);
  record.status = to;
  record.history.push({ status: to, at, note });
};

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
    // A managed car must be road-ready before its driver can take work.
    const before = platform.blocker;
    platform.blocker = (d) => before?.(d) ?? this.#driverBlock(d);
    // An owner who chose our service when signing up does not have to ask again once verified.
    fleet.onVerified.push((c) => {
      if (!c.usage || c.usage === 'self' || this.agreementFor(c.id)) return;
      this.request(c.id, { service: c.usage === 'managed' ? 'full' : 'recruitment', note: 'Chosen at registration' });
    });
  }

  #log(by, action, kind, id, detail = '') {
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
    this.#log('operations', approve ? 'sent terms for' : 'declined', 'management request', a.companyId);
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
    this.#log(name, accept ? 'accepted the terms of' : 'turned down', 'management request', companyId);
    return a;
  }

  askToEnd(companyId, { reason }) {
    const a = this.#active(companyId);
    a.endAsked ??= { reason: text(reason, 'Reason'), at: this.now() };
    this.#log(this.fleet.company(companyId).name, 'asked to end', 'management agreement', companyId, a.endAsked.reason);
    return a;
  }

  end(id, { reason }) {
    const a = find(this.agreements, id, 'Agreement');
    if (a.status !== 'ACTIVE') throw new AppError(409, 'bad_state', 'This agreement is not active');
    const why = text(reason, 'Reason');
    const cars = this.#cars(a.companyId);
    if (cars.some((v) => this.openJob(v.id))) throw new AppError(409, 'open_jobs', 'Finish the workshop jobs first');
    Object.assign(a, { status: 'ENDED', endedAt: this.now(), reason: why });
    for (const v of cars) delete v.managed;
    this.#log('operations', 'ended', 'management agreement', a.companyId, why);
    return a;
  }

  // ---- cars ----
  #cars(companyId = null) {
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
      odometerKm: reading, servicedKm: reading, servicedAt: this.now(), insurerId: null, workshopId: null,
    };
    // Kept after an agreement ends, so past statements still add up.
    v.handedOver = { ...v.handedOver, [a.id]: this.now() };
    this.#log('operations', 'took over', 'car', v.id, v.plate);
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
    this.#log('operations', 'assigned partners to', 'car', v.id, v.plate);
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
    this.#log('operations', 'added', kind, vendor.id, vendor.name);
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
    this.#log('operations', 'issued a portal key to', vendor.kind, id, vendor.name);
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

  // ---- insurance ----
  policyFor(vehicleId) {
    const all = [...this.policies.values()].filter((x) => x.vehicleId === vehicleId);
    const live = all.filter((x) => x.status === 'ACTIVE' && x.startsAt <= this.now() && x.endsAt > this.now()).at(-1) ?? null;
    return { live, pending: all.find((x) => x.status === 'REQUESTED') ?? null, last: all.at(-1) ?? null };
  }

  requestCover(vehicleId, { cover }) {
    const v = this.car(vehicleId);
    if (!v.managed.insurerId) throw new AppError(409, 'no_insurer', 'Assign an insurer to this car first');
    if (!['comprehensive', 'third_party'].includes(cover)) throw new AppError(400, 'bad_cover', 'Choose the type of cover');
    const { live, pending } = this.policyFor(v.id);
    if (pending) throw new AppError(409, 'duplicate', 'A cover request is already waiting');
    if (live && live.endsAt - this.now() > RULES.renewWarnDays * DAY) throw new AppError(409, 'covered', 'This car is covered. Renew in the last 30 days.');
    const policy = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: v.managed.insurerId, cover, status: 'REQUESTED',
      policyNo: '', premiumKobo: 0, startsAt: null, endsAt: null, history: [{ status: 'REQUESTED', at: this.now(), note: '' }],
    };
    this.policies.set(policy.id, policy);
    this.#log('operations', 'asked for insurance cover for', 'car', v.id, v.plate);
    return policy;
  }

  #mine(map, vendorId, id, kind, what) {
    const vendor = this.vendor(vendorId);
    const item = find(map, id, what);
    if (vendor.kind !== kind || item.vendorId !== vendorId) throw new AppError(403, 'not_yours', 'Not assigned to you');
    return item;
  }

  answerCover(vendorId, policyId, { accept, policyNo, premiumKobo, months = 12, note }) {
    const policy = this.#mine(this.policies, vendorId, policyId, 'insurer', 'Cover request');
    if (!accept) {
      step(policy, ['REQUESTED'], 'DECLINED', this.now(), text(note, 'Reason'));
      return policy;
    }
    const number = text(policyNo, 'Policy number', 40);
    const premium = amount(premiumKobo, 'Premium');
    if (!Number.isInteger(months) || months < 1 || months > 12) throw new AppError(400, 'bad_months', 'Cover runs 1 to 12 months');
    step(policy, ['REQUESTED'], 'ACTIVE', this.now());
    // A renewal starts when the old cover ends, so no days are paid twice.
    const current = this.policyFor(policy.vehicleId).live;
    const start = current && current.id !== policy.id ? current.endsAt : this.now();
    const end = new Date(start);
    end.setMonth(end.getMonth() + months);
    Object.assign(policy, { policyNo: number, premiumKobo: premium, startsAt: start, endsAt: end.getTime() });
    this.#bill(vendorId, policy.vehicleId, 'premium', policy.id, premium, `Policy ${number}`);
    this.#log(this.vendor(vendorId).name, 'issued policy', 'car', policy.vehicleId, number);
    return policy;
  }

  fileClaim(vehicleId, { description, incidentOn }) {
    const v = this.car(vehicleId);
    const { live } = this.policyFor(v.id);
    if (!live) throw new AppError(409, 'not_insured', 'This car has no cover in force');
    const at = Date.parse(incidentOn);
    if (!Number.isFinite(at) || at > this.now() || at < live.startsAt - DAY) throw new AppError(400, 'bad_date', 'The incident date must fall within the cover and not be in the future');
    const claim = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: live.vendorId, policyId: live.id, incidentAt: at,
      description: text(description, 'What happened', 500), status: 'SUBMITTED', approvedKobo: 0, excessKobo: 0,
      history: [{ status: 'SUBMITTED', at: this.now(), note: '' }],
    };
    this.claims.set(claim.id, claim);
    this.#log('operations', 'filed a claim for', 'car', v.id, v.plate);
    return claim;
  }

  stepClaim(vendorId, claimId, { step: next, approvedKobo, excessKobo = 0, note }) {
    const claim = this.#mine(this.claims, vendorId, claimId, 'insurer', 'Claim');
    if (next === 'assess') step(claim, ['SUBMITTED'], 'ASSESSING', this.now(), text(note, 'Note', 200, false));
    else if (next === 'approve') {
      const approved = amount(approvedKobo, 'Approved amount');
      const excess = amount(excessKobo, 'Excess', true);
      step(claim, ['ASSESSING'], 'APPROVED', this.now(), text(note, 'Note', 200, false));
      Object.assign(claim, { approvedKobo: approved, excessKobo: excess });
    } else if (next === 'reject') step(claim, ['SUBMITTED', 'ASSESSING'], 'REJECTED', this.now(), text(note, 'Reason'));
    else if (next === 'settle') step(claim, ['APPROVED'], 'SETTLED', this.now(), text(note, 'Payment reference'));
    else throw new AppError(400, 'bad_step', 'Unknown step');
    this.#log(this.vendor(vendorId).name, `moved a claim to ${claim.status.toLowerCase()} for`, 'car', claim.vehicleId);
    return claim;
  }

  // ---- maintenance ----
  openJob(vehicleId) {
    return [...this.jobs.values()].find((j) => j.vehicleId === vehicleId && OPEN_JOB.includes(j.status)) ?? null;
  }

  serviceDue(v) {
    const dueKm = v.managed.servicedKm + RULES.serviceEveryKm;
    const dueAt = v.managed.servicedAt + RULES.serviceEveryDays * DAY;
    return { dueKm, dueAt, overdue: v.managed.odometerKm >= dueKm || this.now() >= dueAt };
  }

  requestJob(vehicleId, { kind, description, claimId }) {
    const v = this.car(vehicleId);
    if (!v.managed.workshopId) throw new AppError(409, 'no_workshop', 'Assign a workshop to this car first');
    if (!['service', 'repair'].includes(kind)) throw new AppError(400, 'bad_kind', 'Choose service or repair');
    if (this.openJob(v.id)) throw new AppError(409, 'duplicate', 'This car already has an open workshop job');
    let claim = null;
    if (claimId) {
      claim = find(this.claims, claimId, 'Claim');
      if (claim.vehicleId !== v.id || !['APPROVED', 'SETTLED'].includes(claim.status)) throw new AppError(409, 'bad_claim', 'Link an approved claim on this car');
      if ([...this.jobs.values()].some((j) => j.claimId === claim.id && !['DECLINED', 'CANCELLED'].includes(j.status))) throw new AppError(409, 'duplicate', 'That claim already has a repair job');
    }
    const job = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: v.managed.workshopId, kind, claimId: claim?.id ?? null,
      description: text(description, 'Work needed', 500), status: 'REQUESTED', quoteKobo: 0, odometerKm: 0,
      history: [{ status: 'REQUESTED', at: this.now(), note: '' }],
    };
    this.jobs.set(job.id, job);
    this.#log('operations', `asked for a ${kind} for`, 'car', v.id, v.plate);
    return job;
  }

  // The workshop's steps: quote, decline, start, done.
  stepJob(vendorId, jobId, { step: next, amountKobo, odometerKm, note }) {
    const job = this.#mine(this.jobs, vendorId, jobId, 'workshop', 'Job');
    if (next === 'quote') {
      const quote = amount(amountKobo, 'Quote');
      step(job, ['REQUESTED', 'QUOTED'], 'QUOTED', this.now(), text(note, 'Work quoted', 300));
      job.quoteKobo = quote;
    } else if (next === 'decline') step(job, ['REQUESTED', 'QUOTED'], 'DECLINED', this.now(), text(note, 'Reason'));
    else if (next === 'start') step(job, ['APPROVED'], 'IN_WORKSHOP', this.now());
    else if (next === 'done') {
      const reading = km(odometerKm);
      const v = this.car(job.vehicleId);
      if (reading < v.managed.odometerKm) throw new AppError(400, 'bad_odometer', `The last reading was ${v.managed.odometerKm} km`);
      step(job, ['IN_WORKSHOP'], 'DONE', this.now(), text(note, 'Work done', 500));
      job.odometerKm = reading;
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.#log(this.vendor(vendorId).name, `moved a job to ${job.status.toLowerCase().replaceAll('_', ' ')} for`, 'car', job.vehicleId);
    return job;
  }

  // Our steps: approve the price, confirm the finished work, or cancel.
  decideJob(jobId, { step: next, note }) {
    const job = find(this.jobs, jobId, 'Job');
    if (next === 'approve') step(job, ['QUOTED'], 'APPROVED', this.now());
    else if (next === 'cancel') step(job, ['REQUESTED', 'QUOTED', 'APPROVED'], 'CANCELLED', this.now(), text(note, 'Reason'));
    else if (next === 'reject_work') step(job, ['DONE'], 'IN_WORKSHOP', this.now(), text(note, 'What is still wrong'));
    else if (next === 'confirm') {
      step(job, ['DONE'], 'CONFIRMED', this.now());
      const v = this.car(job.vehicleId);
      v.managed.odometerKm = job.odometerKm;
      if (job.kind === 'service') Object.assign(v.managed, { servicedKm: job.odometerKm, servicedAt: this.now() });
      // The insurer pays the workshop its approved amount, less the excess. We owe the rest.
      const claim = job.claimId ? this.claims.get(job.claimId) : null;
      const covered = claim ? Math.max(0, Math.min(claim.approvedKobo - claim.excessKobo, job.quoteKobo)) : 0;
      if (job.quoteKobo > covered) this.#bill(job.vendorId, job.vehicleId, 'repair', job.id, job.quoteKobo - covered, job.description.slice(0, 80));
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.#log('operations', `${next.replace('_', ' ')} on a workshop job for`, 'car', job.vehicleId);
    return job;
  }

  // ---- what drivers tell us ----
  #carOf(driverId) {
    const contract = this.fleet.activeContract(driverId);
    const v = contract && this.fleet.vehicles.get(contract.vehicleId);
    return v?.managed ? v : null;
  }

  isManagedDriver(driverId) {
    return !!this.#carOf(driverId);
  }

  #driverBlock(d) {
    const v = d.bot ? null : this.#carOf(d.id);
    if (!v) return null;
    if (!this.policyFor(v.id).live) return 'Your car has no insurance in force yet. Our fleet team is arranging it.';
    if (this.openJob(v.id)?.status === 'IN_WORKSHOP') return 'Your car is in the workshop';
    return null;
  }

  driverCar(driverId) {
    const v = this.#carOf(driverId);
    if (!v) return { car: null };
    const { live } = this.policyFor(v.id);
    const job = this.openJob(v.id);
    return {
      car: {
        plate: v.plate, model: v.model, odometerKm: v.managed.odometerKm, service: this.serviceDue(v),
        insuredUntil: live?.endsAt ?? null, policyNo: live?.policyNo ?? null,
        workshop: job && this.vendors.get(job.vendorId)?.name, jobStatus: job?.status ?? null,
      },
      reports: [...this.reports.values()].filter((r) => r.driverId === driverId).slice(-5).reverse(),
    };
  }

  report(driverId, { type, odometerKm, note }) {
    const v = this.#carOf(driverId);
    if (!v) throw new AppError(409, 'not_managed', 'You are not driving a car our team manages');
    if (!['odometer', 'fault', 'accident'].includes(type)) throw new AppError(400, 'bad_type', 'Unknown report');
    const reading = km(odometerKm);
    if (reading < v.managed.odometerKm || reading > v.managed.odometerKm + 20_000) throw new AppError(400, 'bad_odometer', `Check the reading. The last one was ${v.managed.odometerKm} km`);
    const open = [...this.reports.values()].filter((r) => r.driverId === driverId && r.status === 'NEW');
    if (type !== 'odometer' && open.length >= 5) throw new AppError(429, 'too_many', 'Your earlier reports are still being looked at');
    const words = text(note, 'What is wrong', 500, type !== 'odometer');
    v.managed.odometerKm = reading;
    if (type === 'odometer') return { ok: true };
    const item = { id: randomUUID(), driverId, vehicleId: v.id, type, note: words, odometerKm: reading, status: 'NEW', at: this.now() };
    this.reports.set(item.id, item);
    return item;
  }

  closeReport(id) {
    find(this.reports, id, 'Report').status = 'HANDLED';
    return { ok: true };
  }

  // ---- acting for the owner: drivers, plans and money ----
  addPlan(companyId, body) {
    this.#active(companyId, 'full');
    if (!['drive_to_own', 'rent_to_drive', 'commission'].includes(body.type)) throw new AppError(400, 'bad_type', 'Managed fleets use drive to own, rent to drive or commission');
    const plan = this.fleet.addPlan(companyId, body);
    this.#log('operations', 'published a work plan for', 'company', companyId, plan.title);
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
    this.#log('operations', 'reviewed a driver application for', 'company', application.companyId);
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
    this.#log('operations', 'recorded a driver payment for', 'company', contract.companyId, String(body.ref));
    return result;
  }

  refuseDriverPayment(contractId, body) {
    const contract = this.contract(contractId);
    const result = this.fleet.refusePayment(contract.companyId, contractId, body);
    this.#log('operations', 'could not find a driver payment for', 'company', contract.companyId, String(body.ref));
    return result;
  }

  endContract(contractId, { returned } = {}) {
    const contract = this.contract(contractId);
    const result = this.fleet.endContract(contract.companyId, contractId, { returned });
    this.#log('operations', 'ended a driver contract for', 'company', contract.companyId);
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
  #bill(vendorId, vehicleId, kind, sourceId, amountKobo, what) {
    const v = this.fleet.vehicles.get(vehicleId);
    const bill = {
      id: randomUUID(), vendorId, vehicleId, companyId: v.companyId, agreementId: v.managed?.agreementId ?? null, kind, sourceId, what,
      amountKobo, commissionKobo: Math.floor((amountKobo * (this.vendors.get(vendorId)?.feeBps ?? 0)) / 10000), at: this.now(), dueAt: this.now() + RULES.billDueDays * DAY, paidAt: null, ref: '',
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
    Object.assign(bill, { paidAt: this.now(), ref: reference });
    this.#log('operations', 'recorded a payment to a service partner for', 'car', bill.vehicleId, reference);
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
      ? [...this.bills.values()].filter((b) => b.agreementId === agreement.id).reduce((n, b) => n + b.amountKobo, 0) : 0;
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
    this.#log('operations', 'recorded a payment to a car owner', 'company', a.companyId, reference);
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
    this.#log('operations', 'recorded money received from a car owner', 'company', a.companyId, reference);
    return this.statement(a);
  }

  // ---- views ----
  #carView(v) {
    const contract = [...this.fleet.contracts.values()].find((c) => c.vehicleId === v.id && c.status === 'ACTIVE');
    const driver = contract && this.platform.drivers.get(contract.driverId);
    const { live, pending, last } = this.policyFor(v.id);
    const flags = [];
    if (!v.managed.insurerId) flags.push('No insurer assigned');
    else if (!live) flags.push(pending ? 'Waiting for the insurer' : last?.status === 'DECLINED' ? 'Insurer declined cover' : 'Not insured');
    else if (live.endsAt - this.now() < RULES.renewWarnDays * DAY && !pending) flags.push('Insurance ends soon');
    if (!v.managed.workshopId) flags.push('No workshop assigned');
    if (this.serviceDue(v).overdue) flags.push('Service due');
    if (!driver) flags.push('No driver');
    const statement = contract && this.fleet.statement(contract);
    if (statement?.said.length) flags.push('Driver says they have paid');
    if (statement?.notice) flags.push('Driver wants to stop');
    if (statement?.arrearsKobo > 0) flags.push('Driver is behind on payments');
    return {
      id: v.id, companyId: v.companyId, companyName: this.fleet.company(v.companyId).name, plate: v.plate, model: v.model,
      ...v.managed, service: this.serviceDue(v), flags,
      policy: live ?? pending ?? last, insured: !!live,
      job: this.openJob(v.id),
      claims: [...this.claims.values()].filter((c) => c.vehicleId === v.id).slice(-5).reverse(),
      driver: driver && { name: driver.name, phone: this.phoneOf?.(driver.id) ?? null, online: driver.online },
      contract: statement,
    };
  }

  vendorList() {
    return [...this.vendors.values()].map((v) => {
      const bills = [...this.bills.values()].filter((b) => b.vendorId === v.id && !b.paidAt);
      return {
        id: v.id, kind: v.kind, name: v.name, contactName: v.contactName, phone: v.phone,
        cars: this.#cars().filter((c) => c.managed[v.kind === 'insurer' ? 'insurerId' : 'workshopId'] === v.id).length,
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
      cars: this.#cars().map((v) => this.#carView(v)).sort((a, b) => b.flags.length - a.flags.length),
      reports: [...this.reports.values()].filter((r) => r.status === 'NEW').map((r) => ({ ...r, plate: this.fleet.vehicles.get(r.vehicleId)?.plate, driverName: this.platform.drivers.get(r.driverId)?.name })),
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
      cars: this.#cars(companyId).map((v) => {
        const c = this.#carView(v);
        return {
          id: v.id, jobs: [...this.jobs.values()].filter((j) => j.vehicleId === v.id).slice(-5).reverse().map(({ kind, description, status, quoteKobo, history }) => ({ kind, description, status, quoteKobo, at: history.at(-1).at })),
          claims: c.claims.map(({ description, status, approvedKobo, incidentAt }) => ({ description, status, approvedKobo, at: incidentAt })),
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
    const mine = (map) => [...map.values()].filter((x) => x.vendorId === vendorId).map((x) => ({ ...x, car: car(x.vehicleId), companyId: undefined }));
    const contact = (vehicleId) => {
      const c = [...this.fleet.contracts.values()].find((x) => x.vehicleId === vehicleId && x.status === 'ACTIVE');
      const d = c && this.platform.drivers.get(c.driverId);
      return d && { name: d.name.split(' ')[0], phone: this.phoneOf?.(d.id) ?? null };
    };
    return {
      name: vendor.name, kind: vendor.kind,
      cars: this.#cars().filter((v) => v.managed[insurer ? 'insurerId' : 'workshopId'] === vendorId)
        .map((v) => ({ ...car(v.id), owner: this.fleet.company(v.companyId).name, ...(!insurer && { service: this.serviceDue(v) }) })),
      ...(insurer
        ? { policies: mine(this.policies).reverse(), claims: mine(this.claims).reverse() }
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
