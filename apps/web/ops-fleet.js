// Operations: the cars and drivers our team manages, and the insurers and workshops behind them.
import { api, board, button, card, el, h2, naira, p, panel, row, stats } from '/common.js';
import { choices, planTerms, signUpRows } from '/widgets.js';

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
const words = (s) => String(s).toLowerCase().replaceAll('_', ' ');
const input = (placeholder, props = {}) => {
  const node = el('input', { placeholder, maxLength: 500, ...props });
  node.setAttribute('aria-label', placeholder);
  return node;
};
const numberInput = (placeholder) => input(placeholder, { type: 'number', min: 0 });
const kobo = (node) => Math.round(Number(node.value) * 100);
const pick = (label, pairs, value) => {
  const node = choices(pairs);
  node.setAttribute('aria-label', label);
  if (value) node.value = value;
  return node;
};
const fold = (title, ...children) => el('details', {}, el('summary', { textContent: title }), ...children);

let shownKey = null;
const openFolds = new Set(); // stays open when the screen is rebuilt after an action

export async function fleetScreen(token, saved) {
  const d = await api('/v1/admin/fleet', { token });
  const post = async (path, body = {}) => {
    const result = await api(`/v1/admin/${path}`, { method: 'POST', token, body });
    await saved();
    return result;
  };
  const insurers = d.vendors.filter((v) => v.kind === 'insurer');
  const workshops = d.vendors.filter((v) => v.kind === 'workshop');
  const keep = (key, node) => {
    node.open = openFolds.has(key);
    node.addEventListener('toggle', () => (node.open ? openFolds.add(key) : openFolds.delete(key)));
    return node;
  };

  const request = (a) => {
    const fee = numberInput('Management fee, % of money collected');
    const placement = numberInput('Fee per driver placed, naira');
    const costs = pick('Who bears insurance and repairs', [['junction', 'Junction bears insurance and repairs'], ['owner', 'Owner bears insurance and repairs']]);
    const reason = input('Reason if declining');
    return card(h2(`${a.companyName} asks for ${a.service === 'full' ? 'full management' : 'driver recruitment'}`),
      p(`${a.contactName} · ${a.phone}`, 'muted'), a.note ? p(a.note) : null,
      ...(a.service === 'full' ? [fee, costs] : [placement]),
      button('Accept', () => post(`fleet/agreements/${a.id}`, { approve: true, feeBps: Math.round(Number(fee.value) * 100), placementFeeKobo: kobo(placement), costsBy: costs.value }), 'primary'),
      reason, button('Decline', () => post(`fleet/agreements/${a.id}`, { approve: false, reason: reason.value }), 'danger'));
  };

  const applicationRow = (a, x) => {
    if (a.service === 'recruitment') {
      const note = input(`Screening note on ${x.name}`);
      const screen = (verdict) => post(`fleet/applications/${x.id}`, { screen: verdict, note: note.value });
      return el('div', {}, row(`${x.name} → ${x.title}`, x.screening ? words(x.screening.verdict) : 'not screened'), note,
        button('Recommend', () => screen('recommended')), button('Do not recommend', () => screen('not_recommended')));
    }
    // The car the driver asked for comes first.
    const car = pick(`Car for ${x.name}`, [...a.freeCars].sort((m, n) => (n.id === x.vehicleId) - (m.id === x.vehicleId)).map((c) => [c.id, c.id === x.vehicleId ? `${c.plate} (they chose this)` : c.plate]));
    return el('div', {}, row(`${x.name} → ${x.title}`, x.verified ? 'identity checked' : 'identity not checked'),
      ...signUpRows(x.signUp),
      a.freeCars.length ? car : p('Take over a free car first.', 'muted'),
      a.freeCars.length && x.verified ? button('Approve and give car', () => post(`fleet/applications/${x.id}`, { approve: true, vehicleId: car.value }), 'primary') : null,
      button('Decline applicant', () => post(`fleet/applications/${x.id}`, { approve: false })));
  };

  const handoverForm = (v) => {
    const odo = numberInput(`Odometer of ${v.plate}, km`);
    const condition = input(`Condition of ${v.plate}`);
    const checks = [['papers', 'Papers received'], ['keys', 'Both keys received'], ['condition', 'Condition inspected'], ['tools', 'Spare tyre and tools present']]
      .map(([id, text]) => {
        const box = el('input', { type: 'checkbox' });
        return { id, box, node: el('label', { className: 'check' }, box, ` ${text}`) };
      });
    return keep(`hand-${v.id}`, fold(`Take over ${v.plate} · ${v.model}`, odo, condition, ...checks.map((c) => c.node),
      button('Confirm handover', () => post(`fleet/cars/${v.id}/handover`, {
        odometerKm: Number(odo.value), condition: condition.value, checks: checks.filter((c) => c.box.checked).map((c) => c.id),
      }), 'primary')));
  };

  const planForm = (a) => {
    const type = pick('Plan type', [['drive_to_own', 'Drive to own'], ['rent_to_drive', 'Rent to drive'], ['commission', 'Commission']]);
    const title = input('Plan title', { maxLength: 80 });
    const terms = input('Terms in plain words');
    const total = numberInput('Total price, naira (drive to own)');
    const deposit = numberInput('Deposit, naira');
    const each = numberInput('Amount per week, naira (own or rent)');
    const share = numberInput('Share of each fare, % (commission)');
    return keep(`plan-${a.id}`, fold('Publish a work plan to recruit drivers', type, title, terms, total, deposit, each, share,
      button('Publish', () => post(`fleet/companies/${a.companyId}/plans`, {
        type: type.value, title: title.value, description: terms.value, totalKobo: kobo(total) || undefined, depositKobo: kobo(deposit),
        periodKobo: kobo(each) || undefined, period: 'week', commissionBps: Math.round(Number(share.value) * 100),
      }), 'primary')));
  };

  const agreement = (a) => {
    const s = a.statement;
    const amount = numberInput(`Amount paid to ${a.companyName}, naira`);
    const ref = input(`Bank reference for ${a.companyName}`, { maxLength: 40 });
    const why = input(`Reason for ending the agreement with ${a.companyName}`);
    const full = a.service === 'full';
    const ended = a.status === 'ENDED';
    const owes = full ? Math.max(0, -s.owedToOwnerKobo) : s.owedToJunctionKobo;
    const got = numberInput(`Amount received from ${a.companyName}, naira`);
    const gotRef = input(`Reference of the money from ${a.companyName}`, { maxLength: 40 });
    return card(h2(a.companyName),
      ended ? p('Agreement ended. Balance still open.', 'warn') : null,
      p(full ? `Full management · fee ${a.feeBps / 100}% · ${a.costsBy === 'owner' ? 'owner' : 'Junction'} bears insurance and repairs`
        : `Recruitment only · ${naira(a.placementFeeKobo)} per driver placed`, 'muted'),
      ...(full
        ? [row('Collected from drivers', naira(s.collectedKobo)), row('Our fee', naira(s.feeKobo)), row('Costs charged to owner', naira(s.costsKobo)),
          row('Paid to owner', naira(s.paidKobo)), row('Received from owner', naira(s.receivedKobo)), row(s.owedToOwnerKobo < 0 ? 'Owner owes us' : 'We owe the owner', naira(Math.abs(s.owedToOwnerKobo)))]
        : [row('Drivers placed', String(s.driversPlaced)), row('Received from owner', naira(s.receivedKobo)), row('Owed to us', naira(s.owedToJunctionKobo))]),
      ...s.receipts.map((x) => row(`Received ${day(x.at)} · ${x.ref}`, naira(x.amountKobo))),
      ...a.applications.map((x) => applicationRow(a, x)),
      ...a.toHandOver.map(handoverForm),
      full && !ended ? planForm(a) : null,
      owes > 0 ? keep(`got-${a.id}`, fold('Record money received from the owner', got, gotRef,
        button('Record receipt', () => post(`fleet/agreements/${a.id}/receipt`, { amountKobo: kobo(got), ref: gotRef.value })))) : null,
      full && s.owedToOwnerKobo > 0 ? keep(`pay-${a.id}`, fold('Record a payment to the owner', amount, ref,
        button('Record', () => post(`fleet/agreements/${a.id}/payout`, { amountKobo: kobo(amount), ref: ref.value })))) : null,
      ended ? null : keep(`end-${a.id}`, fold('End this agreement', why, button('End agreement', () => post(`fleet/agreements/${a.id}`, { end: true, reason: why.value }), 'danger'))));
  };

  const jobActions = (job) => {
    const note = input('Note to the workshop');
    const act = (step) => post(`fleet/jobs/${job.id}`, { step, note: note.value });
    const last = job.history.at(-1);
    return el('div', {},
      row(`${words(job.kind)}: ${job.description}`, words(job.status)),
      job.quoteKobo ? row('Quoted price', naira(job.quoteKobo)) : null,
      last?.note ? p(`Latest note: ${last.note}`, 'muted') : null,
      ['REQUESTED', 'QUOTED', 'APPROVED', 'DONE'].includes(job.status) ? note : null,
      job.status === 'QUOTED' ? button('Approve price', () => act('approve'), 'primary') : null,
      job.status === 'DONE' ? button('Confirm work', () => act('confirm'), 'primary') : null,
      job.status === 'DONE' ? button('Send back', () => act('reject_work')) : null,
      ['REQUESTED', 'QUOTED', 'APPROVED'].includes(job.status) ? button('Cancel job', () => act('cancel'), 'danger') : null);
  };

  const car = (c) => {
    const insurer = pick(`Insurer for ${c.plate}`, [['', 'No insurer'], ...insurers.map((v) => [v.id, v.name])], c.insurerId);
    const workshop = pick(`Workshop for ${c.plate}`, [['', 'No workshop'], ...workshops.map((v) => [v.id, v.name])], c.workshopId);
    const cover = pick(`Cover for ${c.plate}`, [['comprehensive', 'Comprehensive'], ['third_party', 'Third party']]);
    const kind = pick(`Workshop work for ${c.plate}`, [['service', 'Service'], ['repair', 'Repair']]);
    const work = input(`Work needed on ${c.plate}`);
    const claimable = c.claims.filter((x) => ['APPROVED', 'SETTLED'].includes(x.status));
    const linked = pick(`Claim paying for work on ${c.plate}`, [['', 'No insurance claim'], ...claimable.map((x) => [x.id, x.description.slice(0, 40)])]);
    const what = input(`What happened to ${c.plate}`);
    const when = input(`Date of incident for ${c.plate}`, { type: 'date' });
    const { contract } = c;
    const amount = numberInput(`Amount received from the driver of ${c.plate}, naira`);
    const ref = input(`Payment reference for ${c.plate}`, { maxLength: 40 });
    return card(h2(`${c.plate} · ${c.model}`), p(c.companyName, 'muted'),
      ...c.flags.map((f) => p(f, 'warn')),
      row('Driver', c.driver ? `${c.driver.name}${c.driver.phone ? ` · ${c.driver.phone}` : ''} · ${c.driver.online ? 'online' : 'offline'}` : 'none'),
      row('Insurance', c.insured ? `until ${day(c.policy.endsAt)} · ${c.policy.policyNo}` : c.policy ? words(c.policy.status) : 'none'),
      row('Odometer', `${c.odometerKm.toLocaleString('en-NG')} km`),
      row('Next service', `${c.service.dueKm.toLocaleString('en-NG')} km or ${day(c.service.dueAt)}`),
      contract ? row('Driver owes', naira(contract.arrearsKobo)) : null,
      c.job ? jobActions(c.job) : null,
      ...c.claims.map((x) => row(`Claim ${day(x.incidentAt)}: ${x.description}`, `${words(x.status)}${x.approvedKobo ? ` · ${naira(x.approvedKobo)}` : ''}`)),
      keep(`car-${c.id}`, fold('Manage',
        insurer, workshop, button('Save partners', () => post(`fleet/cars/${c.id}/assign`, { insurerId: insurer.value, workshopId: workshop.value })),
        cover, button('Ask insurer for cover', () => post(`fleet/cars/${c.id}/cover`, { cover: cover.value })),
        ...(c.job ? [] : [kind, work, claimable.length ? linked : null,
          button('Send to workshop', () => post(`fleet/cars/${c.id}/job`, { kind: kind.value, description: work.value, claimId: linked.value || undefined }))]),
        c.insured ? what : null, c.insured ? when : null,
        c.insured ? button('File insurance claim', () => post(`fleet/cars/${c.id}/claim`, { description: what.value, incidentOn: when.value })) : null,
        ...(contract ? [amount, ref,
          button('Record driver payment', () => post(`fleet/contracts/${contract.contractId}/payments`, { amountKobo: kobo(amount), ref: ref.value })),
          ...planTerms(contract.terms),
          button('End driver contract', async () => {
            if (window.confirm(`End the driver's contract for ${c.plate}?`)) await post(`fleet/contracts/${contract.contractId}/end`);
          }, 'danger')] : []))));
  };

  const bill = (b) => {
    const ref = input(`Bank reference for ${b.vendorName}`, { maxLength: 40 });
    return card(row(`${b.vendorName} · ${b.plate} · ${b.what}`, naira(b.amountKobo)),
      p(`${b.kind === 'premium' ? 'Insurance premium' : 'Repair or service'} · due ${day(b.dueAt)}${b.overdue ? ' · OVERDUE' : ''}`, b.overdue ? 'warn' : 'muted'),
      ref, button('Mark as paid', () => post(`fleet/bills/${b.id}/pay`, { ref: ref.value })));
  };

  const issued = (name, key) => { shownKey = { name, key }; };
  const addVendor = () => {
    const kind = pick('Kind of partner', [['insurer', 'Insurance company'], ['workshop', 'Maintenance workshop']]);
    const name = input('Company name', { maxLength: 60 });
    const contact = input('Contact person', { maxLength: 60 });
    const phone = input('Phone', { maxLength: 20 });
    return keep('add-vendor', fold('Add an insurer or workshop', kind, name, contact, phone,
      button('Add', async () => {
        const made = await api('/v1/admin/vendors', { method: 'POST', token, body: { kind: kind.value, name: name.value, contactName: contact.value, phone: phone.value } });
        issued(name.value.trim(), made.portalKey);
        await saved();
      }, 'primary')));
  };

  const waiting = d.agreements.filter((a) => a.status === 'REQUESTED');
  const active = d.agreements.filter((a) => a.status === 'ACTIVE');
  const closing = d.agreements.filter((a) => a.status === 'ENDED');
  return el('div', {},
    stats([['New requests', waiting.length, waiting.length > 0], ['Car owners', active.length], ['Cars with our team', d.cars.length],
      ['Driver reports', d.reports.length, d.reports.length > 0], ['Bills to pay', d.bills.length, d.bills.some((b) => b.overdue)]]),
    shownKey ? card(h2(`Portal key for ${shownKey.name}`), p('Give it to them now. It is not shown again. They sign in at /service.', 'warn'), p(shownKey.key, 'code')) : null,
    board(
      panel('Requests from car owners', waiting.map(request), 'No new requests. Car owners ask from their company account.'),
      panel('Reports from drivers', d.reports.map((r) => card(p(`${r.plate} · ${r.driverName} · ${r.type} · ${r.odometerKm.toLocaleString('en-NG')} km`, 'warn'), p(r.note),
        button('Mark handled', () => post(`fleet/reports/${r.id}`)))), 'No faults or accidents reported.'),
      panel('Car owners', [...active, ...closing].map(agreement), 'No agreements yet.'),
      panel('Cars with our team', d.cars.map(car), 'No cars handed to us yet.'),
      panel('We owe service partners', d.bills.map(bill), 'Nothing to pay.'),
      el('section', { className: 'panel' }, h2('Insurers and workshops'),
        ...d.vendors.map((v) => card(row(`${v.name} · ${v.kind}`, `${v.cars} ${v.cars === 1 ? 'car' : 'cars'}`), row('We owe', naira(v.weOweKobo)),
          v.overdueKobo ? p(`Overdue: ${naira(v.overdueKobo)}`, 'warn') : null,
          button('New portal key', async () => {
            const made = await api(`/v1/admin/vendors/${v.id}/key`, { method: 'POST', token, body: {} });
            issued(v.name, made.portalKey);
            await saved();
          }))),
        addVendor())));
}
