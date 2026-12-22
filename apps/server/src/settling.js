// The parts of an agreement people argue about: how the car was when it changed hands, what became
// of the deposit, and money the driver says was paid and the company says was not. Each side puts
// its word and its photos on record. When they cannot agree, our team decides and says why.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';
import { money, text } from './fleet.js';

export const PHOTOS_EACH = 8; // from each side, for each record
export const WAIT_DAYS = 3; // how long a company has before the driver can bring an unanswered matter to us
const WAIT_MS = WAIT_DAYS * 86_400_000;
const SIDES = ['given', 'returned'];
const plain = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export function createSettling({ platform, fleet, phoneOf }) {
  const now = () => platform.now();
  const contractOf = (id) => {
    const contract = fleet.contracts.get(id);
    if (!contract) throw new AppError(404, 'not_found', 'Contract not found');
    return contract;
  };
  // "Not found" and not "not yours": a stranger learns nothing about which contracts exist.
  const forDriver = (driverId, id) => {
    const contract = contractOf(id);
    if (contract.driverId !== driverId) throw new AppError(404, 'not_found', 'Contract not found');
    return contract;
  };
  const forCompany = (companyId, id) => {
    const contract = contractOf(id);
    if (contract.companyId !== companyId) throw new AppError(404, 'not_found', 'Contract not found');
    return contract;
  };
  const sideOf = (which) => {
    if (!SIDES.includes(which)) throw new AppError(400, 'bad_side', 'Say whether the car was given or returned');
    return which;
  };
  const byId = (id) => {
    const item = fleet.disagreements.get(id);
    if (!item) throw new AppError(404, 'not_found', 'Disagreement not found');
    return item;
  };
  const openOne = (item) => {
    if (item.status !== 'OPEN') throw new AppError(409, 'bad_state', 'This has already been settled');
    return item;
  };

  function view(item) {
    const contract = contractOf(item.contractId);
    const vehicle = fleet.vehicles.get(contract.vehicleId);
    const company = fleet.company(item.companyId);
    return {
      ...item, driverName: platform.driver(item.driverId).name, driverPhone: phoneOf('driver', item.driverId), companyName: company.name, companyPhone: company.phone,
      plate: vehicle.plate, managed: !!vehicle.managed, contract: fleet.statement(contract),
    };
  }

  return {
    // ---- the car, when it changes hands ----
    // The company may correct a record until the driver has agreed to it. A correction asks the driver again.
    record(companyId, contractId, { when, odometerKm, condition }) {
      const contract = forCompany(companyId, contractId);
      const side = sideOf(when);
      const right = side === 'given' ? contract.status === 'ACTIVE' : contract.status === 'ENDED';
      if (!right) throw new AppError(409, 'bad_state', side === 'given' ? 'This contract is over' : 'End the contract first');
      const before = contract[side];
      if (before?.answer?.agreed) throw new AppError(409, 'agreed', 'The driver has already agreed to this record');
      contract[side] = { ...fleet.conditionOf({ odometerKm, condition }, side === 'returned' ? contract.given : null), photos: before?.photos ?? [], version: (before?.version ?? 1) + 1 };
      return fleet.statement(contract);
    },

    // target: 'given', 'returned' or the id of a disagreement. save() runs only once everything is allowed.
    addPhoto(side, contract, target, save) {
      let list;
      if (SIDES.includes(target)) {
        const record = contract[target];
        if (!record) throw new AppError(409, 'no_record', 'Record the odometer and condition first');
        if (record.answer?.agreed) throw new AppError(409, 'agreed', 'The driver has already agreed to this record');
        list = record.photos ??= [];
      } else {
        const item = byId(target);
        if (item.contractId !== contract.id) throw new AppError(404, 'not_found', 'Disagreement not found');
        list = openOne(item).photos;
      }
      if (list.filter((x) => x.by === side).length >= PHOTOS_EACH) throw new AppError(409, 'too_many', `You can add up to ${PHOTOS_EACH} photos`);
      const { id, mime } = save();
      const photo = { id, mime, by: side, at: now() };
      list.push(photo);
      if (SIDES.includes(target)) contract[target].version = (contract[target].version ?? 1) + 1;
      return photo;
    },
    forDriver, forCompany,

    photo(role, subjectId, contractId, photoId) {
      const contract = role === 'driver' ? forDriver(subjectId, contractId) : role === 'company' ? forCompany(subjectId, contractId) : contractOf(contractId);
      const kept = [...SIDES.map((s) => contract[s]), ...[...fleet.disagreements.values()].filter((x) => x.contractId === contractId)];
      const found = kept.flatMap((x) => x?.photos ?? []).find((x) => x.id === photoId);
      if (!found) throw new AppError(404, 'not_found', 'Photo not found');
      return found;
    },

    // The driver signs by typing their name. Saying the record is wrong needs no signature, only what is wrong.
    confirm(driverId, contractId, { when, agree, name, note, version }) {
      const contract = forDriver(driverId, contractId);
      const record = contract[sideOf(when)];
      if (!record) throw new AppError(409, 'no_record', 'The company has not recorded this yet');
      if (record.answer?.agreed) throw new AppError(409, 'agreed', 'You have already agreed to this record');
      if (typeof agree !== 'boolean') throw new AppError(400, 'missing_field', 'Say whether the record is right');
      const mine = platform.driver(driverId).name;
      if (agree) {
        if (plain(name) !== plain(mine)) throw new AppError(400, 'bad_name', `Type your name as it is on your account: ${mine}`);
        // They agree to what is there now, not to what was there when the page opened.
        if (version !== (record.version ?? 1)) throw new AppError(409, 'changed', 'The record has changed. Look at it again before you sign.');
      }
      record.answer = agree ? { agreed: true, name: mine, note: '', at: now() } : { agreed: false, name: '', note: text(note, 'What is wrong', 500), at: now() };
      return fleet.statement(contract);
    },

    // ---- the deposit ----
    // What goes back, what covers unpaid rent and what is kept for something else. It is said once.
    settleDeposit(companyId, contractId, { rentKobo, otherKobo, reason, ref }) {
      const contract = forCompany(companyId, contractId);
      const state = fleet.depositOf(contract);
      if (!state) throw new AppError(409, 'no_deposit', 'There is no deposit to return on this contract');
      if (contract.status !== 'ENDED') throw new AppError(409, 'bad_state', 'End the contract before you settle the deposit');
      // Our team decided more must go back: only the transfer is left to record.
      if (contract.deposit?.toReturnKobo) {
        const reference = text(ref, 'Payment reference', 40);
        contract.deposit.returns.push({ kobo: contract.deposit.toReturnKobo, ref: reference, at: now() });
        contract.deposit.toReturnKobo = 0;
        return fleet.statement(contract);
      }
      if (contract.deposit) throw new AppError(409, 'settled', 'This deposit is already settled');
      const rent = money(rentKobo, 'Amount for unpaid rent', false);
      const other = money(otherKobo, 'Amount kept', false);
      const owed = fleet.statement(contract).arrearsKobo;
      if (rent > owed) throw new AppError(400, 'bad_amount', 'That is more than the driver owes');
      const back = state.amountKobo - rent - other;
      if (back < 0) throw new AppError(400, 'bad_amount', 'That is more than the deposit');
      const why = text(reason, 'Why you are keeping part of it', 300, other > 0);
      const reference = text(ref, 'Payment reference', 40, back > 0);
      contract.deposit = { rentKobo: rent, otherKobo: other, reason: other ? why : '', at: now(), returns: back ? [{ kobo: back, ref: reference, at: now() }] : [], toReturnKobo: 0 };
      if (rent) fleet.recordPayment(companyId, contractId, { amountKobo: rent, ref: `Deposit-${contractId.slice(0, 8)}`, method: 'deposit' });
      return fleet.statement(contract);
    },

    // ---- disagreements ----
    // The company answers first. We are asked only about a payment it turned down or left unanswered,
    // or a deposit it settled or has said nothing about.
    ask(driverId, contractId, { kind, ref, note }) {
      const contract = forDriver(driverId, contractId);
      const waited = (at) => now() - at >= WAIT_MS;
      const wait = (at) => new AppError(409, 'too_soon', `Give the company ${WAIT_DAYS} days to answer first. You can ask us from ${new Date(at + WAIT_MS).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' })}.`);
      let about;
      if (kind === 'payment') {
        const refused = (contract.refused ?? []).find((x) => x.ref === ref);
        const claim = refused ?? (contract.said ?? []).find((x) => x.ref === ref);
        if (!claim) throw new AppError(404, 'not_found', 'Payment not found');
        if (!refused && !waited(claim.at)) throw wait(claim.at);
        about = { ref: claim.ref, amountKobo: claim.amountKobo, claimedAt: claim.at, refused: refused ? { reason: refused.reason, at: refused.refusedAt } : null };
      } else if (kind === 'deposit') {
        const deposit = fleet.depositOf(contract);
        if (!deposit || contract.status !== 'ENDED') throw new AppError(409, 'no_deposit', 'There is no deposit to settle on this contract');
        if (!contract.deposit && !waited(contract.endedAt)) throw wait(contract.endedAt);
        about = { ref: '', amountKobo: deposit.amountKobo, claimedAt: contract.endedAt, refused: null };
      } else throw new AppError(400, 'bad_kind', 'Choose a payment or the deposit');
      const same = [...fleet.disagreements.values()].find((x) => x.contractId === contractId && x.kind === kind && x.ref === about.ref && x.status !== 'SETTLED');
      if (same) throw new AppError(409, 'duplicate', same.status === 'OPEN' ? 'Our team is already looking at this' : 'Our team has already decided this');
      const item = {
        id: randomUUID(), kind, contractId, companyId: contract.companyId, driverId, ...about,
        note: text(note, 'What happened', 500), answer: null, photos: [], status: 'OPEN', decision: null, at: now(),
      };
      fleet.disagreements.set(item.id, item);
      return item;
    },

    answer(companyId, id, { note }) {
      const item = byId(id);
      if (item.companyId !== companyId) throw new AppError(404, 'not_found', 'Disagreement not found');
      if (fleet.vehicles.get(contractOf(item.contractId).vehicleId).managed) throw new AppError(409, 'managed', 'Our team answers for this car');
      openOne(item).answer = { text: text(note, 'Your side', 500), at: now() };
      return item;
    },

    // uphold: the driver is right. A payment then counts as paid; for a deposit, amountKobo is what must still go back.
    decide(id, { uphold, reason, amountKobo }, by) {
      const item = openOne(byId(id));
      if (typeof uphold !== 'boolean') throw new AppError(400, 'missing_field', 'Say who is right');
      const why = text(reason, 'Your reason', 500);
      const contract = contractOf(item.contractId);
      let kobo = 0;
      if (uphold && item.kind === 'payment') {
        kobo = item.amountKobo;
        fleet.recordPayment(item.companyId, contract.id, { amountKobo: kobo, ref: item.ref, method: 'junction' });
      }
      if (uphold && item.kind === 'deposit') {
        kobo = money(amountKobo, 'Amount to go back', true);
        if (kobo > item.amountKobo - (contract.deposit?.rentKobo ?? 0)) throw new AppError(400, 'bad_amount', 'That is more than can go back from this deposit');
        contract.deposit ??= { rentKobo: 0, otherKobo: item.amountKobo - kobo, reason: why, at: now(), returns: [], toReturnKobo: 0 };
        // More than was kept means a transfer the company recorded never arrived, so that record goes.
        const sent = contract.deposit.returns.reduce((n, x) => n + x.kobo, 0);
        if (kobo > item.amountKobo - contract.deposit.rentKobo - sent) contract.deposit.returns = [];
        contract.deposit.toReturnKobo = kobo;
      }
      if (!uphold && item.kind === 'payment') contract.said = (contract.said ?? []).filter((x) => x.ref !== item.ref);
      Object.assign(item, { status: uphold ? 'UPHELD' : 'TURNED_DOWN', decision: { reason: why, amountKobo: kobo, at: now() } });
      fleet.audit.push({ action: uphold ? 'sided with the driver on' : 'sided with the company on', kind: `${item.kind} disagreement`, id: item.id, reason: why, detail: `${platform.driver(item.driverId).name} and ${fleet.company(item.companyId).name}`, at: now(), by });
      return item;
    },

    queue: () => [...fleet.disagreements.values()].filter((x) => x.status === 'OPEN').map(view),
  };
}
