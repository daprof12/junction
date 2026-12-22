// Insurers and workshops as partners: onboarding, their own records on each car, reports and our fee.
import { AppError } from './domain.js';
import { OPEN_CLAIM } from './insurance.js';

export const VENDOR_SERVICES = {
  insurer: ['comprehensive', 'third_party'],
  workshop: ['servicing', 'mechanical', 'electrical', 'body', 'tyres', 'ev'],
};
export const MAX_VENDOR_FEE_BPS = 3000;
const DAY = 86_400_000;
const LIMITS = { contactName: 60, phone: 20, email: 80, address: 160, state: 30, regNo: 30, licenceNo: 40 };
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);

export function createVendorDesk(managed, fleet, platform) {
  const now = () => platform.now();
  const log = (vendor, action, detail = '') => fleet.audit.push({ action, kind: vendor.kind, id: vendor.id, reason: '', detail, at: now() });
  const of = (map, id) => [...map.values()].filter((x) => x.vendorId === id);
  const assignedKey = (vendor) => (vendor.kind === 'insurer' ? 'insurerId' : 'workshopId');
  const statusOf = (v) => (!v.active ? 'SUSPENDED' : v.status === 'PENDING' ? 'PENDING' : 'APPROVED');

  function checklist(v) {
    const insurer = v.kind === 'insurer';
    return [
      { step: 'Business details', done: !!(v.regNo && v.address && v.state && v.email) },
      { step: insurer ? 'Insurance licence and cover offered' : 'Services offered', done: !!(v.services?.length && (!insurer || v.licenceNo)) },
      { step: 'Bank account for payments', done: !!(v.bankName && v.accountNumber && v.accountName) },
      { step: 'Our fee agreed', done: v.feeSetAt !== undefined },
      { step: 'Signed in to the partner desk', done: !!v.lastSignInAt },
      { step: 'Approved by Junction', done: statusOf(v) === 'APPROVED' },
    ];
  }

  // Business details either side may change.
  function setProfile(v, body) {
    for (const [key, max] of Object.entries(LIMITS)) {
      if (body[key] === undefined) continue;
      const value = clean(body[key], max);
      if (!value && ['contactName', 'phone'].includes(key)) throw new AppError(400, 'missing_field', 'A contact person and phone are required');
      if (value && key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new AppError(400, 'bad_email', 'Check the email address');
      v[key] = value;
    }
    if (body.services !== undefined) v.services = VENDOR_SERVICES[v.kind].filter((s) => [body.services].flat().includes(s));
  }

  function setBank(v, { bankName, accountNumber, accountName }) {
    if (bankName === undefined && accountNumber === undefined && accountName === undefined) return;
    const next = { bankName: clean(bankName, 60), accountNumber: clean(accountNumber, 10), accountName: clean(accountName, 80) };
    if (!next.bankName && !next.accountNumber && !next.accountName) return;
    if (!next.bankName || !next.accountName || !/^\d{10}$/.test(next.accountNumber)) throw new AppError(400, 'bad_account', 'Give the bank, the account name and a 10 digit account number');
    if (next.accountNumber !== v.accountNumber || next.bankName !== v.bankName) log(v, 'changed the payment account of', `ends ${next.accountNumber.slice(-4)}`);
    Object.assign(v, next);
  }

  // Cars this partner has now, or has ever worked on.
  function carIds(v) {
    const records = [...of(managed.policies, v.id), ...of(managed.claims, v.id), ...of(managed.jobs, v.id)].map((x) => x.vehicleId);
    const current = [...fleet.vehicles.values()].filter((c) => c.managed?.[assignedKey(v)] === v.id).map((c) => c.id);
    return [...new Set([...current, ...records])];
  }

  // One car's record with this partner only: what was done, what it cost, what was reported.
  function carRecord(v, id) {
    const car = fleet.vehicles.get(id);
    const mine = (map) => of(map, v.id).filter((x) => x.vehicleId === id);
    const policies = mine(managed.policies);
    const claims = mine(managed.claims);
    const jobs = mine(managed.jobs);
    const bills = mine(managed.bills);
    const contract = [...fleet.contracts.values()].find((c) => c.vehicleId === id && c.status === 'ACTIVE');
    const current = car.managed?.[assignedKey(v)] === v.id;
    const history = [
      ...policies.flatMap((x) => x.history.map((h) => ({ at: h.at, what: `Cover ${h.status}`, note: h.note || x.policyNo }))),
      ...claims.flatMap((x) => x.history.map((h) => ({ at: h.at, what: `Claim ${h.status}`, note: h.note || x.description }))),
      ...jobs.flatMap((x) => x.history.map((h) => ({ at: h.at, what: `${x.kind} ${h.status}`, note: h.note || x.description }))),
    ].sort((a, b) => b.at - a.at).slice(0, 30);
    return {
      id, plate: car.plate, model: [car.make, car.model].filter(Boolean).join(' '), vehicleClass: car.vehicleClass, current,
      owner: fleet.company(car.companyId).name,
      driver: current && contract ? platform.drivers.get(contract.driverId)?.name.split(' ')[0] ?? null : null,
      odometerKm: car.managed?.odometerKm ?? null,
      service: v.kind === 'workshop' && car.managed ? managed.serviceDue(car) : null,
      insuredUntil: v.kind === 'insurer' ? managed.policyFor(id).live?.endsAt ?? null : null,
      claims: claims.length, jobs: jobs.length, billedKobo: sum(bills, (b) => b.amountKobo),
      // Faults and accidents the driver reported, which the workshop or insurer needs to see.
      driverReports: current ? [...managed.reports.values()].filter((r) => r.vehicleId === id).slice(-10).reverse()
        .map(({ type, note, odometerKm, status, at }) => ({ type, note, odometerKm, status, at })) : [],
      history,
    };
  }

  function money(v) {
    const bills = of(managed.bills, v.id);
    const unpaid = bills.filter((b) => !b.paidAt);
    const payable = (b) => b.amountKobo - (b.commissionKobo ?? 0);
    return {
      billedKobo: sum(bills, (b) => b.amountKobo), feeKobo: sum(bills, (b) => b.commissionKobo ?? 0),
      paidKobo: sum(bills.filter((b) => b.paidAt), payable), owedKobo: sum(unpaid, payable),
      overdueKobo: sum(unpaid.filter((b) => b.dueAt < now()), payable),
    };
  }

  // How the partner is doing, from their own records.
  function figures(v) {
    const days = (list, from, to) => {
      const spans = list.map((x) => {
        const a = x.history.find((h) => h.status === from);
        const b = x.history.find((h) => h.status === to);
        return a && b ? (b.at - a.at) / DAY : null;
      }).filter((n) => n !== null);
      return spans.length ? Math.round((sum(spans, (n) => n) / spans.length) * 10) / 10 : null;
    };
    if (v.kind === 'insurer') {
      const policies = of(managed.policies, v.id);
      const claims = of(managed.claims, v.id);
      const live = policies.filter((x) => x.status === 'ACTIVE' && x.endsAt > now());
      return [
        ['Policies in force', live.length], ['Ending in 30 days', live.filter((x) => x.endsAt - now() < 30 * DAY).length],
        ['Cover requests waiting', policies.filter((x) => ['REQUESTED', 'PAID'].includes(x.status)).length], ['Requests declined', policies.filter((x) => x.status === 'DECLINED').length],
        ['Claims filed', claims.length], ['Claims open', claims.filter((x) => OPEN_CLAIM.includes(x.status)).length],
        ['Claims settled', claims.filter((x) => x.status === 'SETTLED').length], ['Claims rejected', claims.filter((x) => x.status === 'REJECTED').length],
        ['Average days to issue cover', days(policies, 'REQUESTED', 'ACTIVE')], ['Average days to settle a claim', days(claims, 'SUBMITTED', 'SETTLED')],
      ];
    }
    const jobs = of(managed.jobs, v.id);
    return [
      ['Jobs sent', jobs.length], ['Waiting for a quote', jobs.filter((j) => j.status === 'REQUESTED').length],
      ['In the workshop', jobs.filter((j) => j.status === 'IN_WORKSHOP').length], ['Completed', jobs.filter((j) => j.status === 'CONFIRMED').length],
      ['Declined', jobs.filter((j) => j.status === 'DECLINED').length],
      ['Work sent back', sum(jobs, (j) => j.history.filter((h, i) => h.status === 'IN_WORKSHOP' && j.history[i - 1]?.status === 'DONE').length)],
      ['Average days to quote', days(jobs, 'REQUESTED', 'QUOTED')], ['Average days in the workshop', days(jobs, 'IN_WORKSHOP', 'DONE')],
    ];
  }

  function summary(v, { bank = false } = {}) {
    const { bankName = '', accountNumber = '', accountName = '' } = v;
    return {
      id: v.id, kind: v.kind, name: v.name, status: statusOf(v), feeBps: v.feeBps ?? 0, services: v.services ?? [],
      ...Object.fromEntries(Object.keys(LIMITS).map((k) => [k, v[k] ?? ''])),
      createdAt: v.createdAt ?? null, lastSignInAt: v.lastSignInAt ?? null,
      bank: bank ? { bankName, accountNumber, accountName } : null,
      checklist: checklist(v), money: money(v),
      cars: [...fleet.vehicles.values()].filter((c) => c.managed?.[assignedKey(v)] === v.id).length,
    };
  }

  return {
    list: () => ({ services: VENDOR_SERVICES, maxFeeBps: MAX_VENDOR_FEE_BPS, vendors: [...managed.vendors.values()].map((v) => summary(v)) }),

    detail(id, options) {
      const v = managed.vendor(id);
      return {
        ...summary(v, options), report: figures(v), vehicles: carIds(v).map((c) => carRecord(v, c)),
        bills: of(managed.bills, v.id).map((b) => managed.billView(b)).reverse(),
        activity: fleet.audit.filter((a) => a.id === id).slice(-30).reverse().map(({ action, detail = '', at }) => ({ action, detail, at })),
      };
    },

    // A new partner waits for approval before any car is sent to them.
    register(body) {
      const made = managed.addVendor(body);
      const v = managed.vendor(made.id);
      Object.assign(v, { status: 'PENDING', createdAt: now() });
      try {
        setProfile(v, body);
      } catch (e) {
        managed.vendors.delete(v.id);
        throw e;
      }
      return made;
    },

    update(id, body) {
      const v = managed.vendor(id);
      let fee = null;
      if (body.feeBps !== undefined) {
        if (!Number.isInteger(body.feeBps) || body.feeBps < 0 || body.feeBps > MAX_VENDOR_FEE_BPS) throw new AppError(400, 'bad_fee', 'Our fee must be 0% to 30%');
        fee = body.feeBps;
      }
      setProfile(v, body);
      if (fee !== null) {
        if (v.feeSetAt === undefined || fee !== v.feeBps) log(v, 'set our fee for', `${fee / 100}% of each bill`);
        Object.assign(v, { feeBps: fee, feeSetAt: now() });
      }
      return { ok: true };
    },

    // The partner's own changes, including where they are paid.
    ownProfile(id, body) {
      const v = managed.vendor(id);
      setProfile(v, body);
      setBank(v, body);
      return { ok: true };
    },

    decide(id, { action, reason }) {
      const v = managed.vendor(id);
      const why = clean(reason, 200);
      if (action === 'approve') {
        const missing = checklist(v).slice(0, 4).filter((x) => !x.done).map((x) => x.step.toLowerCase());
        if (missing.length) throw new AppError(409, 'incomplete', `Still needed: ${missing.join(', ')}`);
        v.status = 'APPROVED';
      } else if (action === 'suspend') {
        if (!why) throw new AppError(400, 'missing_field', 'Give the reason');
        v.active = false;
      } else if (action === 'resume') v.active = true;
      else throw new AppError(400, 'bad_step', 'Unknown step');
      log(v, { approve: 'approved', suspend: 'suspended', resume: 'restored' }[action], why);
      return { ok: true };
    },

    // What the partner sees about themselves, added to their desk.
    own(id) {
      const v = managed.vendor(id);
      return { ...summary(v, { bank: true }), serviceChoices: VENDOR_SERVICES[v.kind], report: figures(v), vehicles: carIds(v).map((c) => carRecord(v, c)) };
    },
  };
}
