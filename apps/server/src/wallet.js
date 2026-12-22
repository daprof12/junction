// Wallets for riders, drivers and car owners, and how our commission is taken from them.
// This is a ledger only: no money is held or moved here. Money comes in and goes out by bank
// transfer, and finance confirms each one. Holding real balances needs a licensed provider.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';
import { checkPin, namesMatch, setPin } from './identity.js';

export const KINDS = ['rider', 'driver', 'company'];
// Our share of what a company or car owner earns from drivers. Finance can change it.
export const DEFAULT_COMPANY_FEE_BPS = 500;
const RIDING = ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];

const text = (value, max, missing) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (!s) throw new AppError(400, 'missing_field', missing);
  return s;
};
const amount = (kobo) => {
  if (!Number.isInteger(kobo) || kobo <= 0 || kobo > 100_000_000) throw new AppError(400, 'bad_amount', 'Enter an amount between ₦0.01 and ₦1,000,000');
  return kobo;
};
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;
const feesOf = (o) => o.split.platform + o.split.supplyPartner + o.split.demandPartner + o.split.levy;
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

export class Wallet {
  constructor(platform, fleet, managed) {
    Object.assign(this, { platform, fleet, managed });
    this.entries = new Map(); // top-ups, payments, adjustments and withdrawals
    this.settings = new Map(); // limitKobo, companyFeeBps, payInto
    this.banks = new Map(); // where each person is paid
    this.identities = new Map(); // the name on each person's NIN, once staff have checked it
    this.pins = new Map();
    this.rules = null; // the limits set at the desk; see settings.js
    // Off until finance sets a limit: then a driver who owes more cannot go online.
    const before = platform.blocker;
    platform.blocker = (d) => before?.(d) ?? this.#blocked(d);
    platform.canPay = (riderId, fareKobo, orderId) => this.#canPay(riderId, fareKobo, orderId);
    platform.onComplete.push((order, driver) => this.#tripDone(order, driver));
    fleet.paymentFee = (contract, kobo) => this.#paymentFee(contract, kobo);
    if (managed) managed.canPayOwner = (companyId, kobo) => this.#canPayOwner(companyId, kobo);
  }

  #blocked(d) {
    const limit = this.limitKobo;
    if (!limit || d.bot || -this.balance('driver', d.id) <= limit) return null;
    return `You owe ${naira(-this.balance('driver', d.id))} in fees. Pay some of it to go online.`;
  }

  get limitKobo() {
    return this.settings.get('limitKobo') ?? 0;
  }

  get companyFeeBps() {
    return this.settings.get('companyFeeBps') ?? DEFAULT_COMPANY_FEE_BPS;
  }

  get payInto() {
    return this.settings.get('payInto') ?? '';
  }

  #rule(key, otherwise) {
    return this.rules?.get(key) ?? otherwise;
  }

  configure({ limitKobo, companyFeeBps, payInto }) {
    if (!Number.isInteger(limitKobo) || limitKobo < 0 || limitKobo > 100_000_000) throw new AppError(400, 'bad_amount', 'Enter a debt limit of 0 or more');
    if (!Number.isInteger(companyFeeBps) || companyFeeBps < 0 || companyFeeBps > 3000) throw new AppError(400, 'bad_fee', 'Commission from companies must be 0% to 30%');
    this.settings.set('limitKobo', limitKobo);
    this.settings.set('companyFeeBps', companyFeeBps);
    this.settings.set('payInto', String(payInto ?? '').trim().slice(0, 120));
    return { limitKobo, companyFeeBps, payInto: this.payInto };
  }

  // ---- commission ----
  // At the end of a trip: what the driver's company earned, and our share of it.
  #tripDone(order, driver) {
    const contract = this.fleet.activeContract(driver.id);
    const commissionKobo = contract ? this.fleet.commissionFor(driver.id, order.fareKobo) : 0;
    if (!commissionKobo || order.test) return;
    // A wallet fare passes through us, so the company's part is collected here and now.
    const collected = order.payment === 'wallet';
    if (collected) {
      contract.paidKobo += commissionKobo;
      contract.payments.push({ ref: `WALLET-${order.id.slice(0, 8)}`, amountKobo: commissionKobo, method: 'wallet', at: this.platform.now() });
    }
    // A car we manage pays our management fee instead; its earnings reach the owner that way.
    const managed = !!this.managed?.isManagedDriver(driver.id);
    order.companyShare = {
      companyId: contract.companyId, commissionKobo, collected,
      creditKobo: collected && !managed ? commissionKobo : 0,
      feeKobo: managed ? 0 : Math.floor((commissionKobo * this.companyFeeBps) / 10000),
    };
  }

  // Our share of rent or instalments a company records receiving. Salary is money going out.
  #paymentFee(contract, kobo) {
    if (contract.terms.type === 'salary' || this.fleet.vehicles.get(contract.vehicleId)?.managed) return 0;
    // Our part of a share of fares was taken when each trip ended, so handing over that share is not charged again.
    const charged = Math.min(kobo, Math.max(0, contract.commissionKobo - (contract.paidKobo - (contract.terms.depositKobo ?? 0) - kobo)));
    return Math.floor(((kobo - charged) * this.companyFeeBps) / 10000);
  }

  earned() {
    const orders = [...this.platform.orders.values()].filter((o) => o.state === 'COMPLETED' && o.split && !o.test);
    const payments = [...this.fleet.contracts.values()].flatMap((c) => c.payments);
    const agreements = [...(this.managed?.agreements.values() ?? [])].filter((a) => a.startedAt).map((a) => this.managed.statement(a));
    return {
      driversKobo: sum(orders, (o) => o.split.platform),
      companiesKobo: sum(orders, (o) => o.companyShare?.feeKobo ?? 0) + sum(payments, (p) => p.feeKobo ?? 0),
      managedKobo: sum(agreements, (s) => s.feeKobo ?? s.receivedKobo + s.owedToJunctionKobo),
    };
  }

  // ---- balances ----
  #orders() {
    return [...this.platform.orders.values()].filter((o) => !o.test);
  }

  #mine(kind, id) {
    return [...this.entries.values()].filter((e) => e.owner === `${kind}:${id}`);
  }

  #counts(entry) {
    return !['PENDING', 'REJECTED', 'CHECKOUT', 'REVIEW'].includes(entry.status);
  }

  // Money that moves because of trips and agreements, as dated lines.
  #activity(kind, id) {
    const line = (at, type, amountKobo, note) => ({ at, type, amountKobo, note });
    const km = (o) => `${o.km.toFixed(1)} km trip`;
    if (kind === 'rider') {
      return this.#orders().filter((o) => o.riderId === id && o.payment === 'wallet').flatMap((o) => {
        if (o.state === 'COMPLETED') return [line(o.completedAt ?? o.createdAt, 'fare', -o.fareKobo, `Fare for a ${km(o)}`)];
        return o.state === 'CANCELLED' && o.cancelFeeKobo ? [line(o.createdAt, 'fee', -o.cancelFeeKobo, 'Late cancellation')] : [];
      });
    }
    if (kind === 'driver') {
      return this.#orders().filter((o) => o.driverId === id).flatMap((o) => {
        const wallet = o.payment === 'wallet';
        if (o.state === 'CANCELLED') return wallet && o.cancelFeeKobo ? [line(o.createdAt, 'fare', o.cancelFeeKobo, 'Late cancellation by the passenger')] : [];
        if (o.state !== 'COMPLETED' || !o.split) return [];
        const at = o.completedAt ?? o.createdAt;
        const lines = [line(at, 'fee', -feesOf(o), `Our commission on a ${km(o)}`)];
        if (wallet) lines.push(line(at, 'fare', o.fareKobo, `Wallet fare for a ${km(o)}`));
        if (wallet && o.companyShare?.collected) lines.push(line(at, 'share', -o.companyShare.commissionKobo, 'Company share'));
        return lines;
      });
    }
    const lines = [];
    for (const o of this.#orders()) {
      const share = o.companyShare;
      if (share?.companyId !== id) continue;
      const at = o.completedAt ?? o.createdAt;
      if (share.creditKobo) lines.push(line(at, 'share', share.creditKobo, `Your share of a ${km(o)}`));
      if (share.feeKobo) lines.push(line(at, 'fee', -share.feeKobo, `Our commission on your share of a ${km(o)}`));
    }
    for (const c of this.fleet.contracts.values()) {
      if (c.companyId !== id) continue;
      for (const p of c.payments) if (p.feeKobo) lines.push(line(p.at, 'fee', -p.feeKobo, `Our commission on payment ${p.ref}`));
    }
    for (const a of this.managed?.agreements.values() ?? []) {
      if (a.companyId !== id || !a.startedAt) continue;
      const s = this.managed.statement(a);
      // Already net of our management fee and the costs of the cars.
      const net = s.owedToOwnerKobo ?? -s.owedToJunctionKobo;
      if (net) lines.push(line(this.platform.now(), 'managed', net, a.service === 'full' ? 'Cars we manage for you, after our fee and costs' : 'Driver placement fees'));
    }
    return lines;
  }

  balance(kind, id) {
    return sum(this.#activity(kind, id), (l) => l.amountKobo) + sum(this.#mine(kind, id).filter((e) => this.#counts(e)), (e) => e.amountKobo);
  }

  // A rider's money already promised to a trip in progress cannot be spent or withdrawn again.
  available(kind, id, exceptOrder) {
    const held = kind !== 'rider' ? 0 : sum(this.#orders().filter((o) => o.riderId === id && o.payment === 'wallet' && o.id !== exceptOrder && RIDING.includes(o.state)), (o) => o.fareKobo);
    return this.balance(kind, id) - held;
  }

  #canPay(riderId, fareKobo, orderId) {
    const have = this.available('rider', riderId, orderId);
    if (have < fareKobo) throw new AppError(402, 'insufficient', `Your wallet has ${naira(Math.max(0, have))}. Add money or pay another way.`);
  }

  #canPayOwner(companyId, kobo) {
    if (!this.settling && kobo > this.balance('company', companyId)) throw new AppError(409, 'insufficient', 'That is more than this owner’s wallet balance');
  }

  statement(kind, id) {
    const mine = this.#mine(kind, id);
    const entries = mine.filter((e) => !['CHECKOUT', 'REVIEW'].includes(e.status) && !e.refused).map(({ id: entryId, at, type, amountKobo, shownKobo, note, ref, status }) => ({ id: entryId, at, type, amountKobo: shownKobo ?? amountKobo, note, ref, status }));
    const lines = [...this.#activity(kind, id), ...entries].sort((a, b) => b.at - a.at).slice(0, 200);
    // The last 30 days by kind of money, for the summary. Requests still waiting are left out.
    const since = this.platform.now() - 30 * 86_400_000;
    const moved = [...this.#activity(kind, id), ...mine.filter((e) => !e.status || e.status === 'DONE' || e.status === 'PAID')]
      // Cars we manage are one running total, not a line for each day.
      .filter((l) => l.at >= since && l.type !== 'managed');
    const month = { inKobo: sum(moved.filter((l) => l.amountKobo > 0), (l) => l.amountKobo), outKobo: sum(moved.filter((l) => l.amountKobo < 0), (l) => Math.abs(l.amountKobo)), kinds: {} };
    for (const l of moved) {
      const at = `${l.type}:${l.amountKobo > 0 ? 'in' : 'out'}`;
      month.kinds[at] = (month.kinds[at] ?? 0) + Math.abs(l.amountKobo);
    }
    // Payments started today that we have not heard back about.
    const unfinished = mine.filter((e) => e.status === 'CHECKOUT' && this.platform.now() - e.at < 86_400_000).slice(-3).map((e) => ({ reference: e.ref, amountKobo: e.amountKobo }));
    return {
      kind, balanceKobo: this.balance(kind, id), availableKobo: this.available(kind, id), payInto: this.payInto, unfinished, month,
      limitKobo: kind === 'driver' ? this.limitKobo : 0, companyFeeBps: kind === 'company' ? this.companyFeeBps : 0, lines,
      rules: { topUpOn: this.#rule('topUpOn', true), topUpMinKobo: this.#rule('topUpMinKobo', 10_000), withdrawOn: this.#rule('withdrawOn', true), withdrawMinKobo: this.#rule('withdrawMinKobo', 10_000) },
    };
  }

  // ---- money in and out ----
  #add(kind, id, type, amountKobo, extra, by) {
    if (!KINDS.includes(kind)) throw new AppError(400, 'bad_type', 'Unknown wallet');
    const entry = { id: randomUUID(), owner: `${kind}:${id}`, type, amountKobo, at: this.platform.now(), by, note: '', ref: '', status: 'DONE', ...extra };
    this.entries.set(entry.id, entry);
    return entry;
  }

  #unused(ref, except) {
    if ([...this.entries.values()].some((e) => e.id !== except && e.ref === ref && e.status !== 'REJECTED')) throw new AppError(409, 'duplicate', 'That reference has already been entered');
    return ref;
  }

  #mayAdd(kobo) {
    if (!this.#rule('topUpOn', true)) throw new AppError(503, 'not_available', 'Adding money is switched off right now. Please try again later.');
    const value = amount(kobo);
    const least = this.#rule('topUpMinKobo', 10_000);
    const most = this.#rule('topUpMaxKobo', Infinity);
    if (value < least) throw new AppError(400, 'bad_amount', `The least you can add is ${naira(least)}`);
    if (value > most) throw new AppError(400, 'bad_amount', `The most you can add at a time is ${naira(most)}`);
  }

  // The person says they have sent money. It counts once finance has seen it arrive.
  topUp(kind, id, { amountKobo, ref }) {
    this.#mayAdd(amountKobo);
    const reference = this.#unused(text(ref, 40, 'Enter the reference from your bank transfer'));
    return this.#add(kind, id, 'topup', amount(amountKobo), { ref: reference, status: 'PENDING', note: 'Money added' }, kind);
  }

  // Held back from the balance at once, so it cannot be asked for twice.
  withdraw(kind, id, { amountKobo, pin }, { gateway = false } = {}) {
    const value = amount(amountKobo);
    if (!this.#rule('withdrawOn', true)) throw new AppError(503, 'not_available', 'Withdrawals are switched off right now. Your money is safe in your wallet.');
    const least = this.#rule('withdrawMinKobo', 10_000);
    const most = this.#rule('withdrawMaxKobo', 0);
    const inDay = this.#rule('withdrawDayKobo', 0);
    if (value < least) throw new AppError(400, 'bad_amount', `The least you can withdraw is ${naira(least)}`);
    if (most && value > most) throw new AppError(400, 'bad_amount', `The most you can withdraw at a time is ${naira(most)}`);
    const asked = sum(this.#mine(kind, id).filter((e) => e.type === 'withdrawal' && e.status !== 'REJECTED' && this.platform.now() - e.at < 86_400_000), (e) => Math.abs(e.shownKobo ?? e.amountKobo));
    if (inDay && asked + value > inDay) throw new AppError(400, 'bad_amount', `You can withdraw ${naira(inDay)} in 24 hours. You have ${naira(Math.max(0, inDay - asked))} left.`);
    if (!this.bankOf(kind, id, gateway)) throw new AppError(400, 'no_bank', 'Add your bank account first');
    const bank = this.banks.get(`${kind}:${id}`);
    this.checkAccountName(kind, id, bank.accountName); // names can change after an account is saved
    if (value > this.available(kind, id)) throw new AppError(400, 'insufficient', 'That is more than you can withdraw');
    this.confirmPin(kind, id, pin);
    const payTo = gateway ? `${bank.accountName} · ${bank.bankName} ····${bank.last4}` : bank.payTo;
    return this.#add(kind, id, 'withdrawal', -value, { status: 'REQUESTED', note: 'Withdrawal', payTo, ...(gateway && { recipient: bank.recipient }) }, kind);
  }

  // Changing your mind is allowed until the money is on its way.
  cancel(kind, id, entryId) {
    const entry = this.entries.get(entryId);
    if (entry?.owner !== `${kind}:${id}` || !['PENDING', 'REQUESTED'].includes(entry.status)) throw new AppError(409, 'bad_state', 'This cannot be cancelled now');
    Object.assign(entry, { status: 'REJECTED', note: `${entry.note} (cancelled)` });
  }

  // ---- who is being paid ----
  // A registered business is paid into an account in the business name.
  #business(kind, id) {
    const company = kind === 'company' ? this.fleet.companies.get(id) : null;
    return company && company.type !== 'private_owner' ? company : null;
  }

  // The name a payout account must carry, or null until it is confirmed.
  legalName(kind, id) {
    const business = this.#business(kind, id);
    if (business) return business.status === 'VERIFIED' ? business.name : null;
    const identity = this.identities.get(`${kind}:${id}`);
    return identity?.status === 'APPROVED' ? identity.name : null;
  }

  identityOf(kind, id) {
    const business = this.#business(kind, id);
    if (business) return { business: true, name: business.name, status: business.status === 'VERIFIED' ? 'APPROVED' : 'PENDING', reason: '' };
    const identity = this.identities.get(`${kind}:${id}`);
    return identity ? { business: false, name: identity.name, status: identity.status, reason: identity.reason } : { business: false, name: '', status: 'MISSING', reason: '' };
  }

  // Only the last four digits of the NIN are kept, enough for staff to compare with the slip.
  submitIdentity(kind, id, { name, nin }) {
    if (this.#business(kind, id)) throw new AppError(400, 'business', 'A business is paid into an account in its registered name');
    const full = text(name, 80, 'Enter your name as it is on your NIN');
    if (!namesMatch(full, full)) throw new AppError(400, 'bad_name', 'Enter your first name and surname as on your NIN');
    const number = String(nin ?? '').replace(/\s/g, '');
    if (!/^\d{11}$/.test(number)) throw new AppError(400, 'bad_nin', 'A NIN has 11 digits');
    const key = `${kind}:${id}`;
    this.identities.set(key, { name: full, last4: number.slice(-4), status: 'PENDING', reason: '', at: this.platform.now() });
    this.banks.delete(key); // a new name needs its own account
  }

  decideIdentity(key, { approve, reason }, by) {
    const identity = this.identities.get(key);
    if (identity?.status !== 'PENDING') throw new AppError(409, 'bad_state', 'Nothing is waiting here');
    const why = approve === true ? '' : text(reason, 120, 'Say why');
    Object.assign(identity, { status: approve === true ? 'APPROVED' : 'REJECTED', reason: why, decidedAt: this.platform.now(), decidedBy: by });
    return identity;
  }

  identityRequests() {
    return [...this.identities.entries()].filter(([, i]) => i.status === 'PENDING').map(([key, i]) => {
      const [kind, id] = key.split(':');
      return { kind, id, name: i.name, last4: i.last4, at: i.at };
    });
  }

  hasPin(kind, id) {
    return this.pins.has(`${kind}:${id}`);
  }

  createPin(kind, id, pin) {
    setPin(this.pins, `${kind}:${id}`, pin);
  }

  // The old PIN proves it is the same person. A refused new one leaves the old one in place.
  changePin(kind, id, current, pin) {
    this.confirmPin(kind, id, current);
    const key = `${kind}:${id}`;
    const fresh = new Map();
    setPin(fresh, key, pin);
    this.pins.set(key, fresh.get(key));
  }

  confirmPin(kind, id, pin) {
    checkPin(this.pins, `${kind}:${id}`, pin, this.platform.now());
  }

  resetPin(kind, id) {
    if (!this.pins.delete(`${kind}:${id}`)) throw new AppError(404, 'not_found', 'No PIN is set');
    this.banks.delete(`${kind}:${id}`);
  }

  // Throws unless the account is in the person's own name.
  checkAccountName(kind, id, accountName) {
    const expected = this.legalName(kind, id);
    if (!expected) throw new AppError(409, 'no_identity', 'Confirm your identity first');
    if (!namesMatch(expected, accountName, { business: !!this.#business(kind, id) })) {
      throw new AppError(400, 'name_mismatch', `The account is in the name “${accountName}”, which does not match “${expected}”. Use an account in your own name.`);
    }
  }

  saveBank(kind, id, { recipient, payTo, accountName, bankName, last4 }) {
    this.checkAccountName(kind, id, accountName);
    const bank = { accountName: String(accountName), bankName: String(bankName), last4, at: this.platform.now(), ...(recipient && { recipient: String(recipient) }), ...(payTo && { payTo }) };
    this.banks.set(`${kind}:${id}`, bank);
    return { accountName: bank.accountName, bankName: bank.bankName, last4 };
  }

  // The saved account, if it can be paid the way payouts are made now.
  bankOf(kind, id, gateway) {
    const bank = this.banks.get(`${kind}:${id}`);
    if (!bank || !(gateway ? bank.recipient : bank.payTo)) return null;
    return { accountName: bank.accountName, bankName: bank.bankName, last4: bank.last4 };
  }

  // ---- online payments ----
  startCheckout(kind, id, { amountKobo, reference }) {
    const value = amount(amountKobo);
    this.#mayAdd(value);
    if (value < 10_000) throw new AppError(400, 'bad_amount', 'The least you can pay online is ₦100');
    return this.#add(kind, id, 'topup', value, { ref: reference, status: 'CHECKOUT', note: 'Money added online' }, kind);
  }

  #checkout(reference) {
    return [...this.entries.values()].find((e) => e.type === 'topup' && e.ref === reference && e.note.startsWith('Money added online'));
  }

  hasCheckout(reference) {
    return !!this.#checkout(reference);
  }

  checkoutOf(kind, id, reference) {
    const entry = this.#checkout(reference);
    if (entry?.owner !== `${kind}:${id}`) throw new AppError(404, 'not_found', 'Payment not found');
    return entry;
  }

  // `paid` is Paystack's own record. Safe to call any number of times.
  settleCheckout(reference, paid) {
    const entry = this.#checkout(reference);
    if (!entry) return 'unknown';
    if (entry.status === 'DONE') return 'paid';
    if (paid?.status === 'success' && paid.reference === reference && paid.currency === 'NGN' && paid.amount === entry.amountKobo) {
      Object.assign(entry, { status: 'DONE', at: this.platform.now() });
      return 'paid';
    }
    return paid?.status === 'success' ? 'mismatch' : 'unpaid';
  }

  // ---- two people for large amounts ----
  needsTwo(kobo) {
    const from = this.#rule('secondPersonKobo', 0);
    return from > 0 && Math.abs(kobo) >= from;
  }

  // False when this is the first of two approvals, so nothing may move yet.
  #approve(entry, who) {
    if (!entry.first && !this.needsTwo(entry.amountKobo)) return true;
    if (!entry.first) {
      entry.first = { id: who.id, name: who.name, at: this.platform.now() };
      return false;
    }
    if (entry.first.id === who.id) throw new AppError(409, 'second_person', 'You approved this already. Someone else on the team must approve it too.');
    return true;
  }

  // ---- payouts ----
  // Null when a second person must approve first.
  beginTransfer(entryId, who) {
    const entry = this.entries.get(entryId);
    if (entry?.type !== 'withdrawal' || entry.status !== 'REQUESTED') throw new AppError(409, 'bad_state', 'This withdrawal is not waiting to be paid');
    if (!entry.recipient) throw new AppError(400, 'no_bank', 'This request has no confirmed bank account. Pay it from your bank.');
    if (!this.#approve(entry, who)) return null;
    entry.attempt ??= 1;
    Object.assign(entry, { status: 'SENDING', transferRef: `jn-${entry.id}-${entry.attempt}` });
    return entry;
  }

  transferOf(entryId) {
    const entry = this.entries.get(entryId);
    if (entry?.status !== 'SENDING') throw new AppError(409, 'bad_state', 'Nothing is being sent for this withdrawal');
    return entry;
  }

  #transfer(reference) {
    return [...this.entries.values()].find((e) => e.type === 'withdrawal' && e.transferRef === reference);
  }

  hasTransfer(reference) {
    return !!this.#transfer(reference);
  }

  // Paystack refused before anything was created, so the same reference can be used again.
  releaseTransfer(reference) {
    const entry = this.#transfer(reference);
    if (entry?.status === 'SENDING') entry.status = 'REQUESTED';
  }

  finishTransfer(reference, outcome, { by, transferCode } = {}) {
    const entry = this.#transfer(reference);
    if (!entry) return 'unknown';
    if (transferCode) entry.transferCode = transferCode;
    const failed = ['failed', 'rejected', 'blocked', 'abandoned', 'reversed'].includes(outcome);
    if (entry.status === 'SENDING' && outcome === 'success') this.#paid(entry, reference, by);
    else if (entry.status === 'SENDING' && failed) Object.assign(entry, { status: 'REQUESTED', attempt: entry.attempt + 1 });
    else if (entry.status === 'PAID' && outcome === 'reversed' && !entry.returned) {
      // The bank sent it back after it was marked paid: the money returns to the wallet.
      const [kind, id] = entry.owner.split(':');
      entry.returned = true;
      this.#add(kind, id, 'adjustment', -(entry.shownKobo ?? entry.amountKobo), { note: 'Withdrawal returned by the bank' }, by);
    }
    return entry.status;
  }


  // Finance confirms money received, or money sent, or turns a request down.
  // Null when a second person must approve first.
  decide(entryId, { approve, ref }, who) {
    const by = who.name;
    const entry = this.entries.get(entryId);
    if (!entry || !['PENDING', 'REQUESTED', 'REVIEW'].includes(entry.status)) throw new AppError(409, 'bad_state', 'Nothing is waiting here');
    if (entry.status === 'REVIEW') {
      // Written down by one of our own team, so the person never saw it if it is turned down.
      if (approve === true) this.#approve(entry, who);
      return Object.assign(entry, { status: approve === true ? 'DONE' : 'REJECTED', refused: approve !== true, at: this.platform.now(), decidedAt: this.platform.now(), decidedBy: by });
    }
    if (approve === true && !this.#approve(entry, who)) return null;
    if (approve !== true) {
      Object.assign(entry, { status: 'REJECTED', note: `${entry.note} (not accepted)`, decidedAt: this.platform.now(), decidedBy: by });
    } else if (entry.type === 'topup') {
      Object.assign(entry, { status: 'DONE', decidedAt: this.platform.now(), decidedBy: by });
    } else {
      this.#paid(entry, this.#unused(text(ref, 40, 'Enter the bank reference'), entry.id), by);
    }
    return entry;
  }

  #paid(entry, ref, by) {
    Object.assign(entry, { ref, status: 'PAID', decidedAt: this.platform.now(), decidedBy: by });
    const [kind, id] = entry.owner.split(':');
    if (kind === 'company') this.#settleManaged(id, entry);
  }

  // Money paid to an owner also settles what their managed cars earned, so it is not paid twice.
  #settleManaged(companyId, entry) {
    const paid = -entry.amountKobo;
    let left = paid;
    this.settling = true;
    entry.amountKobo = 0;
    for (const a of this.managed?.agreements.values() ?? []) {
      if (a.companyId !== companyId || !a.startedAt) continue;
      const part = Math.min(left, this.managed.statement(a).owedToOwnerKobo ?? 0);
      if (part <= 0) continue;
      this.managed.payOwner(a.id, { amountKobo: part, ref: entry.ref });
      left -= part;
    }
    this.settling = false;
    Object.assign(entry, { amountKobo: -left, shownKobo: -paid });
  }

  // Money finance has received directly, without a request.
  payment(kind, id, { amountKobo, ref }, who) {
    return this.#record(kind, id, 'payment', amount(amountKobo), { ref: this.#unused(text(ref, 40, 'Enter the bank reference')), note: 'Payment received' }, who);
  }

  // A correction in either direction, always with a reason the person can read.
  adjust(kind, id, { amountKobo, direction, note }, who) {
    const why = text(note, 120, 'Say why');
    if (!['add', 'take'].includes(direction)) throw new AppError(400, 'bad_type', 'Choose whether to add or take');
    return this.#record(kind, id, 'adjustment', (direction === 'add' ? 1 : -1) * amount(amountKobo), { note: why }, who);
  }

  // A large entry made by one of us counts only once someone else agrees.
  #record(kind, id, type, kobo, extra, who) {
    const two = this.needsTwo(kobo) && { status: 'REVIEW', first: { id: who.id, name: who.name, at: this.platform.now() } };
    return this.#add(kind, id, type, kobo, { ...extra, ...two }, who.name);
  }

  // For finance: every account with money in it, what is waiting, and what we have earned.
  board(info) {
    const keys = new Set([
      ...[...this.platform.drivers.values()].filter((d) => !d.bot).map((d) => `driver:${d.id}`),
      ...[...this.fleet.companies.keys()].map((id) => `company:${id}`),
      ...[...this.entries.values()].map((e) => e.owner),
      ...this.#orders().filter((o) => o.riderId && o.payment === 'wallet').map((o) => `rider:${o.riderId}`),
    ]);
    const accounts = [...keys].map((key) => {
      const [kind, id] = key.split(':');
      return { kind, id, ...info(kind, id), balanceKobo: this.balance(kind, id) };
    }).sort((a, b) => a.balanceKobo - b.balanceKobo);
    const waiting = [...this.entries.values()].filter((e) => ['PENDING', 'REQUESTED', 'SENDING', 'REVIEW'].includes(e.status)).map((e) => {
      const [kind, id] = e.owner.split(':');
      return { id: e.id, type: e.type, kind, ...info(kind, id), amountKobo: Math.abs(e.amountKobo), takes: e.type === 'adjustment' && e.amountKobo < 0, note: e.note, first: e.first ?? null, two: this.needsTwo(e.amountKobo), ref: e.ref, payTo: e.payTo ?? '', at: e.at, status: e.status, canSend: !!e.recipient, needsOtp: e.status === 'SENDING' && !!e.transferCode };
    });
    const history = [...this.entries.values()].filter((e) => ['DONE', 'PAID', 'REJECTED'].includes(e.status)).sort((a, b) => (b.decidedAt ?? b.at) - (a.decidedAt ?? a.at)).slice(0, 500).map((e) => {
      const [kind, id] = e.owner.split(':');
      return { id: e.id, type: e.type, kind, owner: id, name: info(kind, id).name, amountKobo: e.shownKobo ?? e.amountKobo, ref: e.ref, note: e.note, payTo: e.payTo ?? '', status: e.status, at: e.decidedAt ?? e.at, askedAt: e.at, by: e.decidedBy ?? (['rider', 'driver', 'company'].includes(e.by) ? '' : e.by ?? ''), first: e.first?.name ?? '' };
    });
    return {
      limitKobo: this.limitKobo, companyFeeBps: this.companyFeeBps, payInto: this.payInto, accounts, waiting, history, earned: this.earned(),
      owedToUsKobo: sum(accounts, (a) => Math.max(0, -a.balanceKobo)),
      weOweKobo: sum(accounts, (a) => Math.max(0, a.balanceKobo)) + sum(waiting.filter((w) => w.type === 'withdrawal'), (w) => w.amountKobo),
    };
  }
}
