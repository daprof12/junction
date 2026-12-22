// Insurance for the cars our team runs: buying cover, and a claim from the accident to the payment.
// Added to Managed. It records what was agreed and paid; it never moves money.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';
import { DAY, amount, dateOf, find, step, text } from './managed-core.js';

export const COVERS = ['comprehensive', 'third_party'];
const WAITING = ['REQUESTED', 'PRICED', 'ACCEPTED', 'PAID'];
export const OPEN_CLAIM = ['SUBMITTED', 'ASSESSING', 'INFO_NEEDED', 'OFFERED', 'APPROVED'];
const RENEW_DAYS = 30;
const PREMIUM_DAYS = 7;
// The law gives an insurer 60 days from being told to settle a claim it admits (NIIRA 2025, section 210).
export const CLAIM_DAYS = 60;

export const insurance = {
  // ---- cover ----
  policyFor(vehicleId) {
    const all = [...this.policies.values()].filter((x) => x.vehicleId === vehicleId);
    const live = all.filter((x) => x.status === 'ACTIVE' && x.startsAt <= this.now() && x.endsAt > this.now()).at(-1) ?? null;
    return { live, pending: all.find((x) => WAITING.includes(x.status)) ?? null, last: all.at(-1) ?? null };
  },

  requestCover(vehicleId, { cover, valueKobo }) {
    const v = this.running(vehicleId);
    if (!v.managed.insurerId) throw new AppError(409, 'no_insurer', 'Assign an insurer to this car first');
    if (!COVERS.includes(cover)) throw new AppError(400, 'bad_cover', 'Choose the type of cover');
    const { live, pending } = this.policyFor(v.id);
    if (pending) throw new AppError(409, 'duplicate', 'A cover request is already waiting');
    if (live && live.endsAt - this.now() > RENEW_DAYS * DAY) throw new AppError(409, 'covered', 'This car is covered. Renew in the last 30 days.');
    // Comprehensive cover pays up to what the car is worth, so the insurer must be told.
    const value = cover === 'comprehensive' ? amount(valueKobo, 'What the car is worth') : 0;
    const policy = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: v.managed.insurerId, cover, valueKobo: value, status: 'REQUESTED',
      policyNo: '', premiumKobo: 0, excessKobo: 0, months: 12, startsAt: null, endsAt: null, history: [{ status: 'REQUESTED', at: this.now(), note: '' }],
    };
    this.policies.set(policy.id, policy);
    this.log('operations', 'asked for insurance cover for', 'car', v.id, v.plate);
    return policy;
  },

  // The insurer's steps. A price comes first and the policy only after the premium: without it there is no cover.
  answerCover(vendorId, policyId, { step: next, policyNo, premiumKobo, excessKobo = 0, months = 12, note }) {
    const policy = this.mine(this.policies, vendorId, policyId, 'insurer', 'Cover request');
    if (next === 'price') {
      const terms = { premiumKobo: amount(premiumKobo, 'Premium'), excessKobo: amount(excessKobo, 'Excess', true), months };
      if (!Number.isInteger(months) || months < 1 || months > 12) throw new AppError(400, 'bad_months', 'Cover runs 1 to 12 months');
      step(policy, ['REQUESTED', 'PRICED'], 'PRICED', this.now(), text(note, 'Note', 200, false));
      Object.assign(policy, terms);
    } else if (next === 'decline') step(policy, ['REQUESTED', 'PRICED'], 'DECLINED', this.now(), text(note, 'Reason'));
    else if (next === 'issue') {
      const number = text(policyNo, 'Policy number', 40);
      step(policy, ['PAID'], 'ACTIVE', this.now());
      // A renewal starts when the old cover ends, so no days are paid twice.
      const current = this.policyFor(policy.vehicleId).live;
      const start = current && current.id !== policy.id ? current.endsAt : this.now();
      const end = new Date(start);
      end.setMonth(end.getMonth() + policy.months);
      Object.assign(policy, { policyNo: number, startsAt: start, endsAt: end.getTime() });
      this.syncRoad(policy.vehicleId);
    } else if (next === 'change_name') {
      if (!policy.newHolder || policy.newHolder.doneAt) throw new AppError(409, 'bad_state', 'There is no change of name to make');
      policy.newHolder.doneAt = this.now();
      const transfer = this.fleet.contracts.get(policy.newHolder.contractId)?.transfer;
      if (transfer && !transfer.given.includes('insurance')) transfer.given.push('insurance');
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log(this.vendor(vendorId).name, { price: 'gave a price for cover on', decline: 'declined cover for', issue: 'issued the policy for', change_name: 'changed the name on the policy for' }[next], 'car', policy.vehicleId, policy.policyNo);
    return policy;
  },

  decideCover(policyId, { step: next, note }) {
    const policy = find(this.policies, policyId, 'Cover request');
    if (next === 'accept') {
      step(policy, ['PRICED'], 'ACCEPTED', this.now());
      this.bill(policy.vendorId, policy.vehicleId, 'premium', policy.id, policy.premiumKobo, `Insurance for ${policy.months} months`, PREMIUM_DAYS);
    } else if (next === 'refuse') step(policy, ['REQUESTED', 'PRICED'], 'REFUSED', this.now(), text(note, 'Reason'));
    else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log('operations', next === 'accept' ? 'accepted the insurance price for' : 'turned down the insurance price for', 'car', policy.vehicleId);
    return policy;
  },

  // The car now belongs to its driver: the cover already paid for goes with it, and nothing new is bought.
  passCover(contract) {
    if (!this.fleet.vehicles.get(contract.vehicleId)?.managed) return;
    const { live, pending } = this.policyFor(contract.vehicleId);
    if (['REQUESTED', 'PRICED'].includes(pending?.status)) this.decideCover(pending.id, { step: 'refuse', note: 'The car now belongs to its driver' });
    if (live) this.renameCover(live, { contractId: contract.id, name: this.platform.driver(contract.driverId).name });
  },
  renameCover(policy, { contractId, name }) {
    policy.newHolder = { contractId, name, at: this.now(), doneAt: null };
    return policy;
  },

  // ---- claims ----
  claimsOf(vehicleId) {
    return [...this.claims.values()].filter((c) => c.vehicleId === vehicleId);
  },

  // Started from what the driver reported, so nothing is typed twice.
  fileClaim(vehicleId, { reportId, description, incidentOn, place, others }) {
    const v = this.car(vehicleId);
    const report = reportId ? find(this.reports, reportId, 'Report') : null;
    if (report && (report.vehicleId !== v.id || report.type !== 'accident')) throw new AppError(409, 'bad_report', 'That is not an accident report for this car');
    if (report?.claimId) throw new AppError(409, 'duplicate', 'A claim was already sent for this accident');
    const at = report ? report.happenedAt : Date.parse(incidentOn);
    if (!Number.isFinite(at) || at > this.now()) throw new AppError(400, 'bad_date', 'Give the date it happened. It cannot be in the future');
    // The policy that counts is the one in force on the day, which may have ended since.
    const policy = [...this.policies.values()].find((x) => x.vehicleId === v.id && x.status === 'ACTIVE' && at >= x.startsAt - DAY && at <= x.endsAt);
    if (!policy) throw new AppError(409, 'not_insured', 'This car had no cover on that day');
    const other = text(others ?? report?.others, 'The other side', 300, false);
    const own = policy.cover === 'comprehensive';
    if (!own && !other) throw new AppError(409, 'third_party_only', 'This car has third party cover, which pays only for harm to other people. Say who else was involved.');
    const claim = {
      id: randomUUID(), vehicleId: v.id, companyId: v.companyId, vendorId: policy.vendorId, policyId: policy.id, reportId: report?.id ?? null,
      // The driver who reported it is the one to keep told. A typed date has no hour, so the whole day counts.
      contractId: report?.contractId ?? (this.contractOn(v.id, at) ?? this.contractOn(v.id, at + DAY - 1))?.id ?? null, covers: own ? 'own' : 'third_party', incidentAt: at,
      description: text(description || report?.note, 'What happened', 500), place: text(place ?? report?.place, 'Where it happened', 160, false), others: other,
      hurt: report?.hurt ?? false, police: report?.police ?? '', status: 'SUBMITTED', approvedKobo: 0, excessKobo: 0, totalLoss: false,
      questions: [], photos: [], settleBy: this.now() + CLAIM_DAYS * DAY, history: [{ status: 'SUBMITTED', at: this.now(), note: '' }],
    };
    this.claims.set(claim.id, claim);
    if (report) {
      report.claimId = claim.id;
      this.handled(report, 'We sent a claim to the insurer.');
    }
    this.log('operations', 'sent a claim for', 'car', v.id, v.plate);
    return claim;
  },

  // The insurer's steps.
  stepClaim(vendorId, claimId, { step: next, approvedKobo, excessKobo, totalLoss, visitOn, note }) {
    const claim = this.mine(this.claims, vendorId, claimId, 'insurer', 'Claim');
    if (next === 'assess') {
      const visit = visitOn ? dateOf(visitOn, 'The inspection date', this.now()) : null;
      step(claim, ['SUBMITTED'], 'ASSESSING', this.now(), text(note, 'Note', 200, false));
      claim.visitAt = visit;
    } else if (next === 'ask') {
      const question = text(note, 'What you need', 300);
      step(claim, ['SUBMITTED', 'ASSESSING'], 'INFO_NEEDED', this.now(), question);
      (claim.questions ??= []).push({ question, at: this.now(), answer: '', answeredAt: null });
    } else if (next === 'offer') {
      const terms = { approvedKobo: amount(approvedKobo, 'Amount you will pay for'), excessKobo: amount(excessKobo ?? this.policies.get(claim.policyId)?.excessKobo ?? 0, 'Excess', true), totalLoss: totalLoss === true };
      if (terms.excessKobo >= terms.approvedKobo) throw new AppError(400, 'bad_amount', 'The excess must be less than the amount you approve');
      if (terms.totalLoss && claim.covers !== 'own') throw new AppError(409, 'third_party_only', 'Third party cover does not pay for this car');
      step(claim, ['SUBMITTED', 'ASSESSING'], 'OFFERED', this.now(), text(note, 'Note', 200, false));
      Object.assign(claim, terms);
    } else if (next === 'reject') step(claim, ['SUBMITTED', 'ASSESSING', 'INFO_NEEDED'], 'REJECTED', this.now(), text(note, 'Reason'));
    else if (next === 'settle') {
      const ref = text(note, 'Payment reference', 40);
      step(claim, ['APPROVED'], 'SETTLED', this.now(), ref);
      claim.settled = { ref, amountKobo: claim.approvedKobo - claim.excessKobo, at: this.now() };
    } else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log(this.vendor(vendorId).name, `moved a claim to ${claim.status.toLowerCase().replaceAll('_', ' ')} for`, 'car', claim.vehicleId);
    return claim;
  },

  // Our steps: answer the insurer, take or turn down the offer, ask for a second look, or withdraw.
  decideClaim(claimId, { step: next, note, driverPays, reason }) {
    const claim = find(this.claims, claimId, 'Claim');
    if (next === 'answer') {
      const answer = text(note, 'Your answer', 500);
      step(claim, ['INFO_NEEDED'], 'ASSESSING', this.now(), answer);
      Object.assign(claim.questions.at(-1), { answer, answeredAt: this.now() });
    } else if (next === 'accept') {
      if (claim.status === 'OFFERED' && driverPays && claim.excessKobo) this.chargeDriver(claim, { amountKobo: claim.excessKobo, most: claim.excessKobo, what: 'Insurance excess', reason });
      step(claim, ['OFFERED'], 'APPROVED', this.now());
      claim.excessBy = driverPays && claim.excessKobo ? 'driver' : this.agreements.get(this.fleet.vehicles.get(claim.vehicleId)?.managed?.agreementId)?.costsBy ?? 'junction';
    } else if (next === 'refuse') step(claim, ['OFFERED'], 'ASSESSING', this.now(), text(note, 'Why the offer is not right'));
    else if (next === 'again') {
      if (claim.again) throw new AppError(409, 'bad_state', 'The insurer has already looked twice. Take it to NAICOM, the insurance regulator.');
      step(claim, ['REJECTED'], 'ASSESSING', this.now(), text(note, 'Why they should look again', 300));
      claim.again = true;
    } else if (next === 'withdraw') step(claim, ['SUBMITTED', 'ASSESSING', 'INFO_NEEDED', 'OFFERED'], 'WITHDRAWN', this.now(), text(note, 'Reason'));
    else throw new AppError(400, 'bad_step', 'Unknown step');
    this.log('operations', { answer: 'answered the insurer about', accept: 'accepted the claim offer for', refuse: 'turned down the claim offer for', again: 'asked the insurer to look again at', withdraw: 'withdrew a claim for' }[next], 'car', claim.vehicleId);
    return claim;
  },

  // The car is beyond repair and the insurer has paid. What the driver gets back is a decision a person must
  // make and explain: a driver buying the car has paid into it.
  writeOff(claimId, { driverKobo, reason }) {
    const claim = find(this.claims, claimId, 'Claim');
    if (!claim.totalLoss || claim.status !== 'SETTLED') throw new AppError(409, 'bad_state', 'Wait until the insurer has paid for the car');
    const v = this.car(claim.vehicleId);
    if (v.status === 'WRITTEN_OFF') throw new AppError(409, 'bad_state', 'This car is already closed');
    const contract = this.contractOn(v.id);
    const share = amount(driverKobo, 'What goes to the driver', true);
    if (share > claim.settled.amountKobo) throw new AppError(400, 'bad_amount', 'That is more than the insurer paid');
    const why = text(reason, 'Reason', 300, !!contract);
    if (contract) {
      if (contract.status === 'ACTIVE') this.fleet.endContract(contract.companyId, contract.id);
      contract.loss = { amountKobo: share, reason: why, paidKobo: claim.settled.amountKobo, at: this.now(), ref: '' };
      if (contract.transfer && !contract.transfer.doneAt) contract.transfer.doneAt = this.now();
      Object.assign(this.platform.driver(contract.driverId), { plate: '', hasVehicle: false, online: false });
    }
    v.status = 'WRITTEN_OFF';
    v.managed.unsafe = null;
    // Paying for the whole car uses up its cover.
    const { live } = this.policyFor(v.id);
    if (live) live.endsAt = this.now();
    this.log('operations', 'closed the record of a written-off', 'car', v.id, v.plate);
    return { claim, contract };
  },

  // A renewal is asked for a month early, on the same terms. A person still accepts the price.
  renewCover() {
    for (const v of this.cars()) {
      const { live, pending } = this.policyFor(v.id);
      if (!live || pending || !this.isRunning(v) || live.endsAt - this.now() > RENEW_DAYS * DAY || !this.vendors.get(v.managed.insurerId)?.active) continue;
      if ([...this.policies.values()].some((x) => x.vehicleId === v.id && x.id !== live.id && x.history[0].at > live.startsAt)) continue; // already tried
      if (live.cover === 'comprehensive' && !live.valueKobo) continue; // an older policy: someone must say what the car is worth
      this.requestCover(v.id, { cover: live.cover, valueKobo: live.valueKobo });
    }
  },
};
