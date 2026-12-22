// Care of the cars our team runs: a plan for each car, visits to the workshop, prices, extra work and guarantees.
// Added to Managed. It records what was agreed and billed; it never moves money.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';
import { DAY, amount, dateOf, find, km, step, text } from './managed-core.js';

// Where every car starts. The maker's handbook comes first, so our team can change these for each car.
export const CARE_ITEMS = {
  oil: { label: 'Engine oil and filter', km: 5000, days: 180, fuel: true },
  brakes: { label: 'Brakes', km: 10_000, days: 180 },
  tyres: { label: 'Tyres and alignment', km: 10_000, days: 180 },
  inspection: { label: 'Full safety check', km: 10_000, days: 180 },
  filters: { label: 'Air and cabin filters', km: 20_000, days: 365 },
  battery: { label: 'Battery and electrics', km: 20_000, days: 365 },
  cooling: { label: 'Coolant and other fluids', km: 20_000, days: 365 },
};
const SOON_KM = 500;
const SOON_DAYS = 14;
const LINES = 20;
export const OPEN_JOB = ['REQUESTED', 'QUOTED', 'APPROVED', 'IN_WORKSHOP', 'DONE'];
// The car is with the workshop, or back but not yet checked by us.
export const OFF_ROAD_JOB = ['IN_WORKSHOP', 'DONE'];

const total = (lines) => lines.reduce((n, x) => n + x.amountKobo, 0);
// A price is a list of parts and labour, so anyone can see what the money is for.
function priced(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > LINES) throw new AppError(400, 'bad_lines', `List the parts and labour, up to ${LINES} lines`);
  return lines.map((x) => {
    if (!['part', 'labour'].includes(x?.kind)) throw new AppError(400, 'bad_lines', 'Say whether each line is a part or labour');
    return { what: text(x.what, 'What each line is for', 80), kind: x.kind, amountKobo: amount(x.amountKobo, 'Each price') };
  });
}

export const maintenance = {
  // ---- the plan ----
  careItems(v) {
    const ev = v.fuel === 'ev' || v.ev;
    return Object.entries(CARE_ITEMS).filter(([, x]) => !(ev && x.fuel)).map(([key, item]) => {
      const every = v.managed.every?.[key] ?? { km: item.km, days: item.days };
      const done = v.managed.done?.[key] ?? { km: v.managed.servicedKm, at: v.managed.servicedAt };
      const dueKm = done.km + every.km;
      const dueAt = done.at + every.days * DAY;
      const late = v.managed.odometerKm >= dueKm || this.now() >= dueAt;
      const soon = v.managed.odometerKm >= dueKm - SOON_KM || this.now() >= dueAt - SOON_DAYS * DAY;
      return { key, label: item.label, everyKm: every.km, everyDays: every.days, doneKm: done.km, doneAt: done.at, dueKm, dueAt, state: late ? 'late' : soon ? 'soon' : 'ok' };
    });
  },

  // The next thing due on this car, whichever comes first.
  serviceDue(v) {
    const items = this.careItems(v);
    return { dueKm: Math.min(...items.map((x) => x.dueKm)), dueAt: Math.min(...items.map((x) => x.dueAt)), overdue: items.some((x) => x.state === 'late'), items };
  },

  setCarePlan(vehicleId, { item, everyKm, everyDays }) {
    const v = this.running(vehicleId);
    if (!this.careItems(v).some((x) => x.key === item)) throw new AppError(400, 'bad_item', 'Choose what to change');
    if (!Number.isInteger(everyKm) || everyKm < 500 || everyKm > 100_000 || !Number.isInteger(everyDays) || everyDays < 7 || everyDays > 1095) {
      throw new AppError(400, 'bad_interval', 'Give 500 to 100,000 km and 7 to 1,095 days');
    }
    v.managed.every = { ...v.managed.every, [item]: { km: everyKm, days: everyDays } };
    this.log('operations', 'changed the care plan of', 'car', v.id, `${v.plate}: ${CARE_ITEMS[item].label} every ${everyKm} km or ${everyDays} days`);
    return this.serviceDue(v);
  },

  // Up to this price, a service that was already due needs no one's approval. Zero means someone checks every price.
  setLimit({ serviceLimitKobo }) {
    this.settings.serviceLimitKobo = amount(serviceLimitKobo, 'Limit', true);
    this.log('operations', 'set the price limit for', 'services', 'limit', `₦${serviceLimitKobo / 100}`);
    return this.settings;
  },

  // ---- jobs ----
  jobsOf(vehicleId) {
    return [...this.jobs.values()].filter((j) => j.vehicleId === vehicleId);
  },

  openJob(vehicleId) {
    return this.jobsOf(vehicleId).find((j) => OPEN_JOB.includes(j.status)) ?? null;
  },

  // Finished work this workshop still stands behind.
  guaranteed(vehicleId) {
    return this.jobsOf(vehicleId).filter((j) => j.status === 'CONFIRMED' && j.guaranteeUntil > this.now());
  },

  requestJob(vehicleId, { kind, items, description, visitOn, claimId, reportId, guaranteeOf, auto = false }) {
    const v = this.car(vehicleId);
    if (!v.managed.workshopId) throw new AppError(409, 'no_workshop', 'Assign a workshop to this car first');
    if (!['service', 'repair'].includes(kind)) throw new AppError(400, 'bad_kind', 'Choose service or repair');
    if (this.openJob(v.id)) throw new AppError(409, 'duplicate', 'This car already has an open workshop job');
    let claim = null;
    if (claimId) {
      claim = find(this.claims, claimId, 'Claim');
      if (claim.vehicleId !== v.id || claim.covers !== 'own' || claim.totalLoss || !['APPROVED', 'SETTLED'].includes(claim.status)) throw new AppError(409, 'bad_claim', 'Link an approved claim for repairs to this car');
      if ([...this.jobs.values()].some((j) => j.claimId === claim.id && !['DECLINED', 'CANCELLED'].includes(j.status))) throw new AppError(409, 'duplicate', 'That claim already has a repair job');
    } else this.running(vehicleId); // a car that is paid off is the driver's to look after
    const report = reportId ? find(this.reports, reportId, 'Report') : null;
    if (report && report.vehicleId !== v.id) throw new AppError(409, 'bad_report', 'That report is about another car');
    let earlier = null;
    if (guaranteeOf) {
      earlier = this.guaranteed(v.id).find((j) => j.id === guaranteeOf);
      if (!earlier) throw new AppError(409, 'no_guarantee', 'That work is no longer under guarantee');
    }
    const plan = this.careItems(v);
    let chosen = [];
    if (kind === 'service') {
      const due = plan.filter((x) => x.state !== 'ok');
      chosen = Array.isArray(items) && items.length ? plan.filter((x) => items.includes(x.key)) : due.length ? due : plan.slice(0, 1);
      if (!chosen.length) throw new AppError(400, 'bad_item', 'Choose what to service');
    }
    const words = [chosen.map((x) => x.label).join(', '), text(description ?? report?.note, 'Work needed', 400, kind === 'repair')].filter(Boolean).join('. ');
    const job = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: earlier?.vendorId ?? v.managed.workshopId, contractId: this.contractOn(v.id)?.id ?? null, kind, claimId: claim?.id ?? null, reportId: report?.id ?? null,
      items: chosen.map((x) => x.key), description: words, visitAt: visitOn ? dateOf(visitOn, 'The visit', this.now()) : this.now() + 2 * DAY, auto,
      status: 'REQUESTED', lines: [], quoteKobo: 0, extra: null, odometerKm: 0, photos: [], guaranteeOf: earlier?.id ?? null, history: [{ status: 'REQUESTED', at: this.now(), note: auto ? 'Booked by the care plan' : '' }],
    };
    // The workshop puts its own work right at its own cost, so there is no price to agree.
    if (earlier) step(job, ['REQUESTED'], 'APPROVED', this.now(), 'Under guarantee');
    this.jobs.set(job.id, job);
    if (report) {
      report.jobId = job.id;
      this.handled(report, 'We are sending the car to the workshop.');
    }
    this.log('operations', `booked a ${kind} for`, 'car', v.id, v.plate);
    return job;
  },

  // The workshop's steps: quote, decline, start, ask for extra work, done.
  stepJob(vendorId, jobId, { step: next, lines, visitOn, odometerKm, guaranteeDays = 0, invoiceNo, note }) {
    const job = this.mine(this.jobs, vendorId, jobId, 'workshop', 'Job');
    if (next === 'quote') {
      const price = priced(lines);
      const visit = visitOn ? dateOf(visitOn, 'The visit', this.now()) : job.visitAt;
      if (job.guaranteeOf) throw new AppError(409, 'guarantee', 'This work is under your guarantee, so there is no price');
      step(job, ['REQUESTED', 'QUOTED'], 'QUOTED', this.now(), text(note, 'Note', 300, false));
      Object.assign(job, { lines: price, quoteKobo: total(price), visitAt: visit });
      if (job.kind === 'service' && job.quoteKobo <= this.settings.serviceLimitKobo) this.approveJob(job, 'Within the price limit');
    } else if (next === 'decline') step(job, ['REQUESTED', 'QUOTED'], 'DECLINED', this.now(), text(note, 'Reason'));
    else if (next === 'start') {
      step(job, ['APPROVED'], 'IN_WORKSHOP', this.now());
      this.syncRoad(job.vehicleId);
    } else if (next === 'extra') {
      const price = priced(lines);
      const why = text(note, 'Why it is needed', 300);
      if (job.status !== 'IN_WORKSHOP') throw new AppError(409, 'bad_state', 'Ask for extra work while the car is with you');
      if (job.extra) throw new AppError(409, 'duplicate', 'Junction has not answered your last request yet');
      job.extra = { lines: price, amountKobo: total(price), note: why, at: this.now() };
      job.history.push({ status: 'EXTRA_ASKED', at: this.now(), note: why });
    } else if (next === 'done') {
      const reading = km(odometerKm);
      const v = this.car(job.vehicleId);
      if (job.extra) throw new AppError(409, 'extra_waiting', 'Junction has not answered your request for extra work yet');
      if (reading < v.managed.odometerKm) throw new AppError(400, 'bad_odometer', `The last reading was ${v.managed.odometerKm} km`);
      if (!Number.isInteger(guaranteeDays) || guaranteeDays < 0 || guaranteeDays > 730) throw new AppError(400, 'bad_guarantee', 'Give a guarantee of 0 to 730 days');
      step(job, ['IN_WORKSHOP'], 'DONE', this.now(), text(note, 'Work done', 500));
      Object.assign(job, { odometerKm: reading, guaranteeDays, invoiceNo: text(invoiceNo, 'Invoice number', 40, false) });
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log(this.vendor(vendorId).name, next === 'extra' ? 'asked for extra work on' : `moved a job to ${job.status.toLowerCase().replaceAll('_', ' ')} for`, 'car', job.vehicleId);
    return job;
  },

  approveJob(job, note = '') {
    step(job, ['QUOTED'], 'APPROVED', this.now(), note);
    return job;
  },

  // Our steps: the price, extra work, the finished car, or cancel.
  decideJob(jobId, { step: next, note }) {
    const job = find(this.jobs, jobId, 'Job');
    if (next === 'approve') this.approveJob(job, text(note, 'Note', 300, false));
    else if (next === 'cancel') step(job, ['REQUESTED', 'QUOTED', 'APPROVED'], 'CANCELLED', this.now(), text(note, 'Reason'));
    else if (next === 'extra_yes' || next === 'extra_no') {
      if (!job.extra) throw new AppError(409, 'bad_state', 'There is no extra work to answer');
      const why = text(note, 'Reason', 300, next === 'extra_no');
      if (next === 'extra_yes') Object.assign(job, { lines: [...job.lines, ...job.extra.lines.map((x) => ({ ...x, extra: true }))], quoteKobo: job.quoteKobo + job.extra.amountKobo });
      job.history.push({ status: next === 'extra_yes' ? 'EXTRA_APPROVED' : 'EXTRA_REFUSED', at: this.now(), note: why });
      job.extra = null;
    } else if (next === 'reject_work') step(job, ['DONE'], 'IN_WORKSHOP', this.now(), text(note, 'What is still wrong'));
    else if (next === 'confirm') {
      const v = this.car(job.vehicleId);
      step(job, ['DONE'], 'CONFIRMED', this.now());
      const reading = Math.max(job.odometerKm, v.managed.odometerKm);
      Object.assign(v.managed, { odometerKm: reading, readAt: this.now() });
      // Only what was done starts counting again.
      if (job.kind === 'service') v.managed.done = { ...v.managed.done, ...Object.fromEntries(job.items.map((key) => [key, { km: reading, at: this.now() }])) };
      job.guaranteeUntil = job.guaranteeDays ? this.now() + job.guaranteeDays * DAY : 0;
      // The insurer pays the workshop its approved amount, less the excess. We owe the rest.
      const claim = job.claimId ? this.claims.get(job.claimId) : null;
      job.insurerKobo = claim ? Math.max(0, Math.min(claim.approvedKobo - claim.excessKobo, job.quoteKobo)) : 0;
      job.billedKobo = job.quoteKobo - job.insurerKobo;
      if (job.billedKobo) this.bill(job.vendorId, job.vehicleId, job.kind, job.id, job.billedKobo, job.description.slice(0, 80));
      // Checked and signed off, so a repair clears the warning not to drive.
      if (job.kind === 'repair') delete v.managed.unsafe;
      this.syncRoad(v.id);
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log('operations', `${next.replaceAll('_', ' ')} on a workshop job for`, 'car', job.vehicleId);
    return job;
  },

  // Damage the driver caused, not ordinary wear. The driver is told why and can ask someone else here to decide.
  chargeJob(jobId, { amountKobo, reason }) {
    const job = find(this.jobs, jobId, 'Job');
    if (job.status !== 'CONFIRMED' || job.kind !== 'repair' || !job.billedKobo) throw new AppError(409, 'bad_state', 'Only a finished repair that we were billed for can be charged');
    // If they already pay the insurance excess, that part of the bill is not asked for twice.
    const excess = job.claimId && this.claims.get(job.claimId)?.excessBy === 'driver' ? this.claims.get(job.claimId).excessKobo : 0;
    return this.chargeDriver(job, { amountKobo, most: Math.max(0, job.billedKobo - excess), what: `Repair: ${job.description.slice(0, 60)}`, reason });
  },

  // A visit is booked as soon as something is nearly due. Nobody has to remember.
  bookDue() {
    for (const v of this.cars()) {
      if (!this.isRunning(v) || v.managed.unsafe || !this.vendors.get(v.managed.workshopId)?.active || this.openJob(v.id)) continue;
      if (this.jobsOf(v.id).some((j) => j.kind === 'service' && j.history.at(-1).at > this.now() - 7 * DAY)) continue; // turned down or cancelled just now
      const due = this.careItems(v).filter((x) => x.state !== 'ok').map((x) => x.key);
      if (due.length) this.requestJob(v.id, { kind: 'service', items: due, auto: true });
    }
  },

  // A visit is easy to forget: a reminder the day before, and a question if the car never came.
  watchVisits() {
    const now = this.now();
    for (const j of this.jobs.values()) {
      if (j.status !== 'APPROVED') continue;
      if (!j.remindedAt && now < j.visitAt && j.visitAt - now <= 1.5 * DAY && now - j.history.at(-1).at > DAY / 2) this.remindVisit(j);
      if (!j.missedAt && now > j.visitAt + DAY / 2) this.missVisit(j);
    }
  },
  remindVisit(job) {
    return Object.assign(job, { remindedAt: this.now() });
  },
  missVisit(job) {
    return Object.assign(job, { missedAt: this.now() });
  },

  // The plan counts kilometres, so an old reading makes it wrong.
  askReadings() {
    for (const v of this.cars()) {
      const contract = this.isRunning(v) && v.status === 'ASSIGNED' ? this.contractOn(v.id) : null;
      if (!contract || this.now() - Math.max(v.managed.readAt ?? v.managed.at, contract.startedAt) < 14 * DAY || this.now() - (v.managed.askedAt ?? 0) < 7 * DAY) continue;
      this.askReading(v, contract);
    }
  },
  askReading(v, contract) {
    v.managed.askedAt = this.now();
    return { v, contract };
  },
};
