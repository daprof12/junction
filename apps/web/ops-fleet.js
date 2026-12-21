// Operations: the cars and drivers our team manages, and the insurers and workshops behind them.
import { api, button, el, h2, naira, p, row, stats } from '/common.js';
import { planTerms, signUpRows } from '/widgets.js';
import { badge, day, input, popup, section, select, tick, words } from '/ops-ui.js';

const numberInput = (placeholder) => input(placeholder, { type: 'number', min: 0 });
const kobo = (node) => Math.round(Number(node.value) * 100);

export async function fleetScreen(token, saved) {
  const d = await api('/v1/admin/fleet', { token });
  const send = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });
  // Runs one action, closes the pop-up and rebuilds the screen.
  const act = (sheet, text, path, body, className = '') => sheet.act(text, async () => {
    await send(path, typeof body === 'function' ? body() : body);
    sheet.close();
    await saved();
  }, className);
  // A second step inside the same pop-up, with a way back.
  const next = (sheet, title, back, build, className = '') => button(title, () => sheet.show(title, ...build().filter(Boolean), button('Back', back, 'link')), className);
  const insurers = d.vendors.filter((v) => v.kind === 'insurer' && v.status === 'APPROVED');
  const workshops = d.vendors.filter((v) => v.kind === 'workshop' && v.status === 'APPROVED');

  const request = (a) => popup(a.companyName, (sheet) => {
    const fee = numberInput('Management fee, % of money collected');
    const placement = numberInput('Fee per driver placed, naira');
    const costs = select('Who bears insurance and repairs', [['junction', 'Junction bears insurance and repairs'], ['owner', 'Owner bears insurance and repairs']]);
    const reason = input('Reason if declining');
    return [h2(`Asks for ${a.service === 'full' ? 'full management' : 'driver recruitment'}`), p(`${a.contactName} · ${a.phone}`, 'muted'), a.note ? p(a.note) : null,
      ...(a.service === 'full' ? [fee, costs] : [placement]),
      act(sheet, 'Accept', `fleet/agreements/${a.id}`, () => ({ approve: true, feeBps: Math.round(Number(fee.value) * 100), placementFeeKobo: kobo(placement), costsBy: costs.value }), 'primary'),
      reason, act(sheet, 'Decline', `fleet/agreements/${a.id}`, () => ({ approve: false, reason: reason.value }), 'danger')];
  });

  const applicant = (sheet, a, x, back) => {
    if (a.service === 'recruitment') {
      const note = input(`Screening note on ${x.name}`);
      const screen = (verdict) => () => ({ screen: verdict, note: note.value });
      return [row('Plan', x.title), row('Screening', x.screening ? words(x.screening.verdict) : 'not screened'), note,
        act(sheet, 'Recommend', `fleet/applications/${x.id}`, screen('recommended'), 'primary'), act(sheet, 'Do not recommend', `fleet/applications/${x.id}`, screen('not_recommended'))];
    }
    // The car the driver asked for comes first.
    const car = select(`Car for ${x.name}`, [...a.freeCars].sort((m, n) => (n.id === x.vehicleId) - (m.id === x.vehicleId)).map((c) => [c.id, c.id === x.vehicleId ? `${c.plate} (they chose this)` : c.plate]));
    return [row('Plan', x.title), row('Identity', x.verified ? 'checked' : 'not checked'), ...signUpRows(x.signUp),
      a.freeCars.length ? car : p('Take over a free car first.', 'muted'),
      a.freeCars.length && x.verified ? act(sheet, 'Approve and give car', `fleet/applications/${x.id}`, () => ({ approve: true, vehicleId: car.value }), 'primary') : null,
      act(sheet, 'Decline applicant', `fleet/applications/${x.id}`, { approve: false }, 'danger')];
  };

  const handover = (sheet, v) => {
    const odo = numberInput(`Odometer of ${v.plate}, km`);
    const condition = input(`Condition of ${v.plate}`);
    const checks = [['papers', 'Papers received'], ['keys', 'Both keys received'], ['condition', 'Condition inspected'], ['tools', 'Spare tyre and tools present']]
      .map(([id, text]) => ({ id, ...tick(text) }));
    return [odo, condition, ...checks.map((c) => c.node), act(sheet, 'Confirm handover', `fleet/cars/${v.id}/handover`, () => ({
      odometerKm: Number(odo.value), condition: condition.value, checks: checks.filter((c) => c.box.checked).map((c) => c.id),
    }), 'primary')];
  };

  const plan = (sheet, a) => {
    const type = select('Plan type', [['drive_to_own', 'Drive to own'], ['rent_to_drive', 'Rent to drive'], ['commission', 'Commission']]);
    const title = input('Plan title', { maxLength: 80 });
    const terms = input('Terms in plain words');
    const total = numberInput('Total price, naira (drive to own)');
    const deposit = numberInput('Deposit, naira');
    const each = numberInput('Amount per week, naira (own or rent)');
    const share = numberInput('Share of each fare, % (commission)');
    return [type, title, terms, total, deposit, each, share, act(sheet, 'Publish', `fleet/companies/${a.companyId}/plans`, () => ({
      type: type.value, title: title.value, description: terms.value, totalKobo: kobo(total) || undefined, depositKobo: kobo(deposit),
      periodKobo: kobo(each) || undefined, period: 'week', commissionBps: Math.round(Number(share.value) * 100),
    }), 'primary')];
  };

  const money = (sheet, a, amountLabel, refLabel, text, path) => {
    const amount = numberInput(amountLabel);
    const ref = input(refLabel, { maxLength: 40 });
    return [amount, ref, act(sheet, text, `fleet/agreements/${a.id}/${path}`, () => ({ amountKobo: kobo(amount), ref: ref.value }), 'primary')];
  };

  const agreement = (a) => popup(a.companyName, (sheet) => {
    const s = a.statement;
    const full = a.service === 'full';
    const ended = a.status === 'ENDED';
    const owes = full ? Math.max(0, -s.owedToOwnerKobo) : s.owedToJunctionKobo;
    const home = () => sheet.show(a.companyName, ...view().filter(Boolean));
    const view = () => [
      ended ? p('Agreement ended. Balance still open.', 'warn') : null,
      p(full ? `Full management · fee ${a.feeBps / 100}% · ${a.costsBy === 'owner' ? 'owner' : 'Junction'} bears insurance and repairs`
        : `Recruitment only · ${naira(a.placementFeeKobo)} per driver placed`, 'muted'),
      ...(full
        ? [row('Collected from drivers', naira(s.collectedKobo)), row('Our fee', naira(s.feeKobo)), row('Costs charged to owner', naira(s.costsKobo)),
          row('Paid to owner', naira(s.paidKobo)), row('Received from owner', naira(s.receivedKobo)), row(s.owedToOwnerKobo < 0 ? 'Owner owes us' : 'We owe the owner', naira(Math.abs(s.owedToOwnerKobo)))]
        : [row('Drivers placed', String(s.driversPlaced)), row('Received from owner', naira(s.receivedKobo)), row('Owed to us', naira(s.owedToJunctionKobo))]),
      ...s.receipts.map((x) => row(`Received ${day(x.at)} · ${x.ref}`, naira(x.amountKobo))),
      ...a.applications.map((x) => next(sheet, `Applicant: ${x.name}`, home, () => applicant(sheet, a, x, home))),
      ...a.toHandOver.map((v) => next(sheet, `Take over ${v.plate} · ${v.model}`, home, () => handover(sheet, v), 'primary')),
      full && !ended ? next(sheet, 'Publish a work plan', home, () => plan(sheet, a)) : null,
      owes > 0 ? next(sheet, 'Record money received from the owner', home, () => money(sheet, a, `Amount received from ${a.companyName}, naira`, 'Reference of the money', 'Record receipt', 'receipt')) : null,
      full && s.owedToOwnerKobo > 0 ? next(sheet, 'Record a payment to the owner', home, () => money(sheet, a, `Amount paid to ${a.companyName}, naira`, 'Bank reference', 'Record payment', 'payout')) : null,
      ended ? null : next(sheet, 'End this agreement', home, () => {
        const why = input(`Reason for ending the agreement with ${a.companyName}`);
        return [why, act(sheet, 'End agreement', `fleet/agreements/${a.id}`, () => ({ end: true, reason: why.value }), 'danger')];
      }, 'danger'),
    ];
    return view();
  });

  const jobActions = (sheet, job) => {
    const note = input('Note to the workshop');
    const step = (text, name, className) => act(sheet, text, `fleet/jobs/${job.id}`, () => ({ step: name, note: note.value }), className);
    const last = job.history.at(-1);
    return [row(`${words(job.kind)}: ${job.description}`, words(job.status)), job.quoteKobo ? row('Quoted price', naira(job.quoteKobo)) : null,
      last?.note ? p(`Latest note: ${last.note}`, 'muted') : null,
      ['REQUESTED', 'QUOTED', 'APPROVED', 'DONE'].includes(job.status) ? note : null,
      job.status === 'QUOTED' ? step('Approve price', 'approve', 'primary') : null,
      job.status === 'DONE' ? step('Confirm work', 'confirm', 'primary') : null,
      job.status === 'DONE' ? step('Send back', 'reject_work') : null,
      ['REQUESTED', 'QUOTED', 'APPROVED'].includes(job.status) ? step('Cancel job', 'cancel', 'danger') : null];
  };

  const car = (c) => popup(`${c.plate} · ${c.model}`, (sheet) => {
    const home = () => sheet.show(`${c.plate} · ${c.model}`, ...view().filter(Boolean));
    const { contract } = c;
    const partners = () => {
      const insurer = select(`Insurer for ${c.plate}`, [['', 'No insurer'], ...insurers.map((v) => [v.id, v.name])], c.insurerId ?? '');
      const workshop = select(`Workshop for ${c.plate}`, [['', 'No workshop'], ...workshops.map((v) => [v.id, v.name])], c.workshopId ?? '');
      const cover = select(`Cover for ${c.plate}`, [['comprehensive', 'Comprehensive'], ['third_party', 'Third party']]);
      return [insurer, workshop, act(sheet, 'Save partners', `fleet/cars/${c.id}/assign`, () => ({ insurerId: insurer.value, workshopId: workshop.value }), 'primary'),
        cover, act(sheet, 'Ask insurer for cover', `fleet/cars/${c.id}/cover`, () => ({ cover: cover.value }))];
    };
    const sendToWorkshop = () => {
      const kind = select(`Workshop work for ${c.plate}`, [['service', 'Service'], ['repair', 'Repair']]);
      const work = input(`Work needed on ${c.plate}`);
      const claimable = c.claims.filter((x) => ['APPROVED', 'SETTLED'].includes(x.status));
      const linked = select(`Claim paying for work on ${c.plate}`, [['', 'No insurance claim'], ...claimable.map((x) => [x.id, x.description.slice(0, 40)])]);
      return [kind, work, claimable.length ? linked : null,
        act(sheet, 'Send to workshop', `fleet/cars/${c.id}/job`, () => ({ kind: kind.value, description: work.value, claimId: linked.value || undefined }), 'primary')];
    };
    const claim = () => {
      const what = input(`What happened to ${c.plate}`);
      const date = input(`Date of incident for ${c.plate}`, { type: 'date' });
      return [what, date, act(sheet, 'File insurance claim', `fleet/cars/${c.id}/claim`, () => ({ description: what.value, incidentOn: date.value }), 'primary')];
    };
    const driverMoney = () => {
      const amount = numberInput(`Amount received from the driver of ${c.plate}, naira`);
      const ref = input(`Payment reference for ${c.plate}`, { maxLength: 40 });
      return [...planTerms(contract.terms), amount, ref,
        act(sheet, 'Record driver payment', `fleet/contracts/${contract.contractId}/payments`, () => ({ amountKobo: kobo(amount), ref: ref.value }), 'primary'),
        sheet.act('End driver contract', async () => {
          if (!window.confirm(`End the driver's contract for ${c.plate}?`)) return;
          await send(`fleet/contracts/${contract.contractId}/end`);
          sheet.close();
          await saved();
        }, 'danger')];
    };
    const view = () => [p(c.companyName, 'muted'), ...c.flags.map((f) => p(f, 'warn')),
      row('Driver', c.driver ? `${c.driver.name}${c.driver.phone ? ` · ${c.driver.phone}` : ''} · ${c.driver.online ? 'online' : 'offline'}` : 'none'),
      row('Insurance', c.insured ? `until ${day(c.policy.endsAt)} · ${c.policy.policyNo}` : c.policy ? words(c.policy.status) : 'none'),
      row('Odometer', `${c.odometerKm.toLocaleString('en-NG')} km`),
      row('Next service', `${c.service.dueKm.toLocaleString('en-NG')} km or ${day(c.service.dueAt)}`),
      contract ? row('Driver owes', naira(contract.arrearsKobo)) : null,
      ...(c.job ? jobActions(sheet, c.job) : []),
      ...c.claims.map((x) => row(`Claim ${day(x.incidentAt)}: ${x.description}`, `${words(x.status)}${x.approvedKobo ? ` · ${naira(x.approvedKobo)}` : ''}`)),
      next(sheet, 'Insurer and workshop', home, partners),
      c.job ? null : next(sheet, 'Send to workshop', home, sendToWorkshop),
      c.insured ? next(sheet, 'File an insurance claim', home, claim) : null,
      contract ? next(sheet, 'Driver contract and payments', home, driverMoney) : null];
    return view();
  });

  const report = (r) => popup(`${r.plate} · ${r.type}`, (sheet) => [p(`${r.driverName} · ${r.odometerKm.toLocaleString('en-NG')} km`, 'muted'), p(r.note),
    act(sheet, 'Mark handled', `fleet/reports/${r.id}`, {}, 'primary')]);

  const waiting = d.agreements.filter((a) => a.status === 'REQUESTED');
  const active = d.agreements.filter((a) => a.status === 'ACTIVE');
  const closing = d.agreements.filter((a) => a.status === 'ENDED');
  return el('div', {},
    stats([['New requests', waiting.length, waiting.length > 0], ['Car owners', active.length], ['Cars with our team', d.cars.length],
      ['Driver reports', d.reports.length, d.reports.length > 0]]),
    section('Requests from car owners', waiting.map((a) => ({
      icon: 'Account', label: a.companyName, hint: a.service === 'full' ? 'Full management' : 'Driver recruitment', end: badge('New', 'pending'), onclick: () => request(a),
    })), 'No new requests. Car owners ask from their company account.'),
    section('Reports from drivers', d.reports.map((r) => ({
      icon: 'inApp', label: `${r.plate} · ${r.type}`, hint: r.driverName, end: badge('Open', 'bad'), onclick: () => report(r),
    })), 'No faults or accidents reported.'),
    section('Car owners', [...active, ...closing].map((a) => {
      const todo = a.applications.length + a.toHandOver.length;
      return {
        icon: 'Account', label: a.companyName, hint: a.service === 'full' ? 'Full management' : 'Recruitment only',
        end: a.status === 'ENDED' ? badge('Ended') : todo ? badge(`${todo} to do`, 'pending') : badge('Active', 'approved'), onclick: () => agreement(a),
      };
    }), 'No agreements yet.'),
    section('Cars with our team', d.cars.map((c) => ({
      icon: 'car', label: `${c.plate} · ${c.model}`, hint: `${c.companyName} · ${c.driver?.name ?? 'no driver'}`,
      end: c.flags.length ? badge(c.flags[0], 'bad') : badge(c.insured ? 'Insured' : 'Not insured', c.insured ? 'approved' : 'pending'), onclick: () => car(c),
    })), 'No cars handed to us yet.'));
}
