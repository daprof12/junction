// Operations: the cars and drivers our team manages, and the insurers and workshops behind them.
import { api, button, el, h2, naira, p, row } from '/common.js';
import { planTerms, signUpRows } from '/widgets.js';
import { SIDES, depositCard, depositForm, disagreementCard, recordCard, recordForm } from '/handover.js';
import { badge, confirmed, day, facts, filterBar, footbar, headline, input, items, part, popup, select, step, tabbed, table, tableSection, tick, tiles, toast, withReason, words } from '/ops-ui.js';

const numberInput = (label) => input(label, { type: 'number', min: 0, placeholder: '0' });
const kobo = (node) => Math.round(Number(node.value) * 100);
const km = (n) => `${n.toLocaleString('en-NG')} km`;
const NEXT = { REQUESTED: 'The workshop has not priced this yet.', QUOTED: 'The workshop has given a price. Approve it so work can start.', APPROVED: 'The workshop is doing the work.', DONE: 'The workshop says the work is done. Check the car, then confirm.' };

export async function fleetScreen(token, saved) {
  const d = await api('/v1/admin/fleet', { token });
  const send = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });
  // Runs one action, closes the pop-up, says it is done and rebuilds the page.
  const run = async (sheet, path, body, done) => {
    await send(path, body);
    sheet.close();
    toast(done);
    await saved();
  };
  // Photos follow once the record exists. If one fails, the record itself is already saved.
  const withPhotos = async (sheet, form, contractId, side, done) => {
    let note = done;
    try {
      await form.pictures.send(token, `/v1/admin/fleet/contracts/${contractId}`, side);
    } catch (e) {
      note = `${done}. A photo was not sent: ${e.message}`;
    }
    sheet.close();
    toast(note);
    await saved();
  };
  const recordStep = (sheet, c, side) => {
    const form = recordForm('', c[side], true);
    return [...form.nodes, footbar(back(sheet), sheet.act('Save and ask the driver to sign', async () => {
      await send(`fleet/contracts/${c.contractId}/handover`, { when: side, ...form.read() });
      await withPhotos(sheet, form, c.contractId, side, 'Record saved');
    }, 'primary'))];
  };
  const record = (sheet, c, side) => {
    const edit = c[side]?.answer?.agreed ? null : step(sheet, c[side] ? 'Correct or add photos' : `Record the ${SIDES[side].toLowerCase()}`, () => recordStep(sheet, c, side), 'compact');
    return recordCard(token, c, side, edit) ?? edit;
  };
  const act = (sheet, text, path, body, done, className = 'primary') => sheet.act(text, () => run(sheet, path, typeof body === 'function' ? body() : body, done), className);
  const back = (sheet) => button('Go back', sheet.pop);
  const insurers = d.vendors.filter((v) => v.kind === 'insurer' && v.status === 'APPROVED');
  const workshops = d.vendors.filter((v) => v.kind === 'workshop' && v.status === 'APPROVED');

  const request = (a) => popup(a.companyName, (sheet) => {
    const full = a.service === 'full';
    const fee = numberInput('Management fee, % of money collected');
    const placement = numberInput('Fee for each driver placed (₦)');
    const costs = select('Who pays for insurance and repairs', [['junction', 'Junction pays'], ['owner', 'The owner pays']]);
    if (a.status === 'OFFERED') Object.assign(fee, { value: a.feeBps / 100 });
    if (a.status === 'OFFERED') Object.assign(placement, { value: a.placementFeeKobo / 100 });
    if (a.status === 'OFFERED') costs.value = a.costsBy;
    return [headline(full ? 'Asks for full management' : 'Asks for driver recruitment', badge(a.status === 'OFFERED' ? 'Waiting for the owner' : 'New', 'pending')),
      a.status === 'OFFERED' ? p(`Terms sent ${day(a.offeredAt)}. Nothing starts until the owner accepts. Sending again replaces them.`, 'muted') : null,
      facts(['Contact', a.contactName], ['Phone', a.phone]), a.note ? part('Their note', p(a.note)) : null,
      part('Our terms', ...(full ? [fee, costs] : [placement])),
      footbar(withReason(sheet, 'Decline', { note: 'They see this reason.', reasons: ['We do not cover this area yet', 'The cars do not meet our standard', 'We are at capacity'] },
        (reason) => run(sheet, `fleet/agreements/${a.id}`, { approve: false, reason }, 'Request declined')),
      act(sheet, a.status === 'OFFERED' ? 'Send new terms' : 'Send terms', `fleet/agreements/${a.id}`, () => {
        // Zero is allowed, an empty box is not: the owner would be sent terms nobody chose.
        if (!(full ? fee : placement).value.trim()) throw new Error('Enter our fee first. Type 0 if there is none');
        return { approve: true, feeBps: Math.round(Number(fee.value) * 100), placementFeeKobo: kobo(placement), costsBy: costs.value };
      }, `Terms sent to ${a.companyName}`))];
  });

  const applicant = (sheet, a, x) => {
    const path = `fleet/applications/${x.id}`;
    if (a.service === 'recruitment') {
      const note = input('Screening note', { placeholder: '' });
      const screen = (verdict) => () => ({ screen: verdict, note: note.value });
      return [facts(['Plan', x.title], ['Screening', x.screening ? words(x.screening.verdict) : 'Not screened']), note,
        footbar(act(sheet, 'Do not recommend', path, screen('not_recommended'), 'Screening saved', ''), act(sheet, 'Recommend', path, screen('recommended'), 'Screening saved'))];
    }
    // The car the driver asked for comes first.
    const car = select('Car to give', [...a.freeCars].sort((m, n) => (n.id === x.vehicleId) - (m.id === x.vehicleId)).map((c) => [c.id, c.id === x.vehicleId ? `${c.plate} (they chose this)` : c.plate]));
    const form = recordForm('The car today');
    return [x.answerBy ? p(`Answer by ${day(x.answerBy)}. After that the application closes.`, 'warn') : null, facts(['Plan', x.title], ['Identity', x.verified ? 'Checked' : 'Not checked']), ...signUpRows(x.signUp),
      a.freeCars.length ? car : p('Take over a free car first.', 'warn'), x.verified ? null : p('Their identity must be checked before they get a car.', 'warn'), ...(a.freeCars.length && x.verified ? form.nodes : []),
      footbar(confirmed(sheet, 'Decline', { note: `${x.name} is told the application was not accepted.`, yes: 'Decline applicant' }, () => run(sheet, path, { approve: false }, `${x.name} declined`)),
        a.freeCars.length && x.verified ? sheet.act('Approve and give car', async () => {
          await send(path, { approve: true, vehicleId: car.value, handover: form.read() });
          const now = form.pictures.any() ? (await api('/v1/admin/fleet', { token })).cars.find((c) => c.id === car.value) : null;
          await withPhotos(sheet, form, now?.contract.contractId, 'given', `${x.name} approved`);
        }, 'primary') : null)];
  };

  const handover = (sheet, v) => {
    const odo = numberInput('Odometer (km)');
    const condition = input('Condition of the car', { placeholder: 'e.g. Small scratch on the left door' });
    const checks = [['papers', 'Papers received'], ['keys', 'Both keys received'], ['condition', 'Condition inspected'], ['tools', 'Spare tyre and tools present']]
      .map(([id, text]) => ({ id, ...tick(text) }));
    return [odo, condition, part('Checked', ...checks.map((c) => c.node)), footbar(back(sheet), act(sheet, 'Confirm handover', `fleet/cars/${v.id}/handover`, () => ({
      odometerKm: Number(odo.value), condition: condition.value, checks: checks.filter((c) => c.box.checked).map((c) => c.id),
    }), `${v.plate} is with our team`))];
  };

  // Only the boxes the chosen plan type uses are shown.
  const plan = (sheet, a) => {
    const type = select('Plan type', [['drive_to_own', 'Drive to own'], ['rent_to_drive', 'Rent to drive'], ['commission', 'Commission']]);
    const title = input('Plan title', { maxLength: 80, placeholder: '' });
    const terms = input('Terms in plain words', { placeholder: 'Who pays fuel, repairs and insurance; notice to end; what money comes back' });
    const boxes = { total: numberInput('Total price (₦)'), deposit: numberInput('Deposit (₦)'), each: numberInput('Amount each week (₦)'), share: numberInput('Share of each fare (%)') };
    const uses = { drive_to_own: ['total', 'deposit', 'each'], rent_to_drive: ['deposit', 'each'], commission: ['deposit', 'share'] };
    const groups = Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, part('', box)]));
    for (const group of Object.values(groups)) group.querySelector('h3').remove();
    type.onchange = () => { for (const [key, group] of Object.entries(groups)) group.hidden = !uses[type.value].includes(key); };
    type.onchange();
    const value = (key) => (uses[type.value].includes(key) ? kobo(boxes[key]) : 0);
    return [type, title, terms, ...Object.values(groups), footbar(back(sheet), act(sheet, 'Publish plan', `fleet/companies/${a.companyId}/plans`, () => ({
      type: type.value, title: title.value, description: terms.value, totalKobo: value('total') || undefined, depositKobo: value('deposit'),
      periodKobo: value('each') || undefined, period: 'week', commissionBps: type.value === 'commission' ? Math.round(Number(boxes.share.value) * 100) : 0,
    }), 'Work plan published'))];
  };

  const money = (sheet, a, received) => {
    const amount = numberInput('Amount (₦)');
    const ref = input('Bank reference', { maxLength: 40, placeholder: '' });
    return [amount, ref, footbar(back(sheet), act(sheet, received ? 'Record receipt' : 'Record payment', `fleet/agreements/${a.id}/${received ? 'receipt' : 'payout'}`,
      () => ({ amountKobo: kobo(amount), ref: ref.value }), received ? 'Receipt recorded' : 'Payment recorded'))];
  };

  // A step as a row, so a long list of things to do reads as a list and not as a wall of buttons.
  const stepRow = (sheet, icon, label, hint, build, tone) => ({ icon, label, hint, tone, onclick: () => sheet.push(label, ...build().filter(Boolean)) });

  const agreement = (a) => popup(a.companyName, (sheet) => {
    const s = a.statement;
    const full = a.service === 'full';
    const ended = a.status === 'ENDED';
    const owes = full ? Math.max(0, -s.owedToOwnerKobo) : s.owedToJunctionKobo;
    const todo = [...a.applications.map((x) => stepRow(sheet, 'Account', x.name, `Applied for ${x.title}`, () => applicant(sheet, a, x))),
      ...a.toHandOver.map((v) => stepRow(sheet, 'car', `Take over ${v.plate}`, v.model, () => handover(sheet, v)))];
    return [headline(full ? 'Full management' : 'Recruitment only', ended ? badge('Ended') : badge('Active', 'approved')),
      ended ? p('This agreement has ended, but the balance is still open.', 'warn') : null,
      a.endAsked && !ended ? p(`The owner asked to end this on ${day(a.endAsked.at)}: ${a.endAsked.reason}`, 'warn') : null,
      tabbed([
        [todo.length ? `To do (${todo.length})` : 'To do', [items(todo, 'Nothing to do. Applicants and cars to take over show here.')]],
        ['Money', [
          full ? facts(['Collected from drivers', naira(s.collectedKobo)], ['Our fee', naira(s.feeKobo)], ['Costs charged to owner', naira(s.costsKobo)], ['Paid to owner', naira(s.paidKobo)],
            ['Received from owner', naira(s.receivedKobo)], [s.owedToOwnerKobo < 0 ? 'Owner owes us' : 'We owe the owner', naira(Math.abs(s.owedToOwnerKobo))])
            : facts(['Drivers placed', s.driversPlaced], ['Received from owner', naira(s.receivedKobo)], ['Owed to us', naira(s.owedToJunctionKobo)]),
          el('div', { className: 'actions' }, owes > 0 ? step(sheet, 'Record money received', () => money(sheet, a, true), 'compact') : null,
            full && s.owedToOwnerKobo > 0 ? step(sheet, 'Record a payment to the owner', () => money(sheet, a, false), 'compact') : null),
          s.receipts.length ? part('Receipts', ...s.receipts.map((x) => row(`${day(x.at)} · ${x.ref}`, naira(x.amountKobo)))) : null]],
        ['Terms', [full ? facts(['Management fee', `${a.feeBps / 100}% of money collected`], ['Insurance and repairs', a.costsBy === 'owner' ? 'Paid by the owner' : 'Paid by Junction'])
          : facts(['Fee for each driver placed', naira(a.placementFeeKobo)])]]]),
      ended ? null : footbar(withReason(sheet, 'End agreement', { note: 'Our team stops looking after these cars. Any balance stays open until it is settled.', reasons: ['The owner asked to stop', 'Terms were not kept'] },
        (reason) => run(sheet, `fleet/agreements/${a.id}`, { end: true, reason }, 'Agreement ended')),
      full ? step(sheet, 'Publish a work plan', () => plan(sheet, a), 'primary') : null)];
  });

  const jobPart = (sheet, job) => {
    const path = `fleet/jobs/${job.id}`;
    const last = job.history.at(-1);
    const decide = (text, name, done, className) => step(sheet, text, () => {
      const note = input('Note to the workshop (optional)', { placeholder: '' });
      return [note, footbar(back(sheet), act(sheet, text, path, () => ({ step: name, note: note.value }), done, className === 'compact' ? 'primary' : 'danger'))];
    }, className);
    return part('At the workshop', facts([`${words(job.kind)}: ${job.description}`, words(job.status)], job.quoteKobo ? ['Quoted price', naira(job.quoteKobo)] : null),
      p(NEXT[job.status] ?? '', 'muted'), last?.note ? p(`Latest note: ${last.note}`, 'muted') : null,
      el('div', { className: 'actions' }, job.status === 'QUOTED' ? decide('Approve price', 'approve', 'Price approved', 'compact') : null,
        job.status === 'DONE' ? decide('Confirm work', 'confirm', 'Work confirmed', 'compact') : null, job.status === 'DONE' ? decide('Send back', 'reject_work', 'Sent back to the workshop', 'compact') : null,
        ['REQUESTED', 'QUOTED', 'APPROVED'].includes(job.status) ? decide('Cancel job', 'cancel', 'Job cancelled', 'compact danger') : null));
  };

  // Money a driver says they sent. It counts only once someone here has seen it arrive.
  const said = (sheet, contract) => contract.said.map((x) => part(`Says they paid ${naira(x.amountKobo)}`, facts(['Reference', x.ref], ['Told us', day(x.at)]),
    el('div', { className: 'actions' }, act(sheet, 'Received', `fleet/contracts/${contract.contractId}/payments`, { amountKobo: x.amountKobo, ref: x.ref }, 'Driver payment recorded', 'compact'),
      withReason(sheet, 'Not received', { note: 'The driver sees this reason.', reasons: ['Not in our account yet', 'The amount is different'] },
        (reason) => run(sheet, `fleet/contracts/${contract.contractId}/payments`, { refuse: true, ref: x.ref, reason }, 'The driver has been told'), 'compact'))));

  // The contract is over; the deposit is still with us.
  const deposit = (c) => popup(`${c.plate} · ${c.driverName}`, (sheet) => [headline('Contract over', badge('Deposit to settle', 'pending')), facts(['Ended', day(c.endedAt)], ['Driver owes', naira(c.arrearsKobo)]),
    ...c.asked.map((x) => disagreementCard(token, x)), depositCard(c), record(sheet, c, 'returned'), record(sheet, c, 'given'),
    footbar(step(sheet, c.deposit.state === 'owed' ? 'Record it as sent back' : 'Settle the deposit', () => depositForm(sheet, c, (body) => send(`fleet/contracts/${c.contractId}/deposit`, body), async () => { sheet.close(); toast('Deposit settled'); await saved(); }), 'primary'))]);

  const endContract = (sheet, c) => {
    const { contract } = c;
    const form = recordForm('The car today');
    return [p(`The driver’s contract for ${c.plate} ends today and the car becomes free. This cannot be undone.`), contract.deposit ? p(`Next, settle their deposit of ${naira(contract.deposit.amountKobo)}. It waits under Waiting for you.`, 'muted') : null, ...form.nodes,
      footbar(back(sheet), sheet.act('End driver contract', async () => {
        await send(`fleet/contracts/${contract.contractId}/end`, { returned: form.read() });
        await withPhotos(sheet, form, contract.contractId, 'returned', 'Driver contract ended');
      }, 'danger'))].filter(Boolean);
  };

  const car = (c) => popup(`${c.plate} · ${c.model}`, (sheet) => {
    const { contract } = c;
    const partners = () => {
      const insurer = select('Insurer', [['', 'No insurer'], ...insurers.map((v) => [v.id, v.name])], c.insurerId ?? '');
      const workshop = select('Workshop', [['', 'No workshop'], ...workshops.map((v) => [v.id, v.name])], c.workshopId ?? '');
      return [insurer, workshop, footbar(back(sheet), act(sheet, 'Save changes', `fleet/cars/${c.id}/assign`, () => ({ insurerId: insurer.value, workshopId: workshop.value }), 'Insurer and workshop saved'))];
    };
    const cover = () => {
      const type = select('Type of cover', [['comprehensive', 'Comprehensive'], ['third_party', 'Third party']]);
      return [type, footbar(back(sheet), act(sheet, 'Ask for cover', `fleet/cars/${c.id}/cover`, () => ({ cover: type.value }), 'The insurer has your request'))];
    };
    const sendToWorkshop = () => {
      const kind = select('Kind of work', [['service', 'Service'], ['repair', 'Repair']]);
      const work = input('Work needed', { placeholder: 'e.g. Brakes squeal when stopping' });
      const claimable = c.claims.filter((x) => ['APPROVED', 'SETTLED'].includes(x.status));
      const linked = select('Insurance claim that pays for it', [['', 'No insurance claim'], ...claimable.map((x) => [x.id, x.description.slice(0, 40)])]);
      return [kind, work, claimable.length ? linked : null, footbar(back(sheet), act(sheet, 'Send to workshop', `fleet/cars/${c.id}/job`,
        () => ({ kind: kind.value, description: work.value, claimId: linked.value || undefined }), 'Sent to the workshop'))];
    };
    const claim = () => {
      const what = input('What happened', { placeholder: '' });
      const date = input('Date it happened', { type: 'date' });
      return [what, date, footbar(back(sheet), act(sheet, 'File claim', `fleet/cars/${c.id}/claim`, () => ({ description: what.value, incidentOn: date.value }), 'Claim sent to the insurer'))];
    };
    const payment = () => {
      const amount = numberInput('Amount (₦)');
      const ref = input('Payment reference', { maxLength: 40, placeholder: '' });
      return [amount, ref, footbar(back(sheet), act(sheet, 'Record payment', `fleet/contracts/${contract.contractId}/payments`, () => ({ amountKobo: kobo(amount), ref: ref.value }), 'Driver payment recorded'))];
    };
    return [headline(c.companyName, badge(c.insured ? 'Insured' : 'Not insured', c.insured ? 'approved' : 'pending')), ...c.flags.map((f) => p(f, 'warn')),
      tabbed([
        ['Overview', [facts(['Driver', c.driver ? `${c.driver.name} · ${c.driver.online ? 'online' : 'offline'}` : 'None'], c.driver?.phone ? ['Driver’s phone', c.driver.phone] : null,
          ['Odometer', km(c.odometerKm)], ['Next service', `${km(c.service.dueKm)} or ${day(c.service.dueAt)}`]), c.job ? jobPart(sheet, c.job) : null]],
        ['Insurance', [facts(['Cover', c.insured ? `Until ${day(c.policy.endsAt)}` : c.policy ? words(c.policy.status) : 'None'], c.insured ? ['Policy number', c.policy.policyNo] : null),
          el('div', { className: 'actions' }, step(sheet, 'Ask insurer for cover', cover, 'compact'), c.insured ? step(sheet, 'File a claim', claim, 'compact') : null),
          c.claims.length ? part('Claims', ...c.claims.map((x) => row(`${day(x.incidentAt)} · ${x.description}`, `${words(x.status)}${x.approvedKobo ? ` · ${naira(x.approvedKobo)}` : ''}`))) : null]],
        ['Driver contract', contract ? [contract.notice ? p(`Wants to stop: ${contract.notice.reason}`, 'warn') : null, ...said(sheet, contract), ...contract.asked.map((x) => disagreementCard(token, x)), ...planTerms(contract.terms), facts(['Driver owes', naira(contract.arrearsKobo)]), depositCard(contract), record(sheet, contract, 'given'),
          el('div', { className: 'actions' }, step(sheet, 'Record a payment', payment, 'compact'),
            step(sheet, 'End contract', () => endContract(sheet, c), 'compact danger'))].filter(Boolean) : []]]),
      footbar(step(sheet, 'Insurer and workshop', partners), c.job ? null : step(sheet, 'Send to workshop', sendToWorkshop, 'primary'))];
  });

  const report = (r) => popup(`${r.plate} · ${r.type}`, (sheet) => [headline(r.driverName, badge('Open', 'bad')), facts(['Odometer', km(r.odometerKm)]), part('What the driver said', p(r.note)),
    footbar(act(sheet, 'Mark handled', `fleet/reports/${r.id}`, {}, 'Report marked as handled'))]);

  const waiting = d.agreements.filter((a) => a.status === 'REQUESTED');
  const offered = d.agreements.filter((a) => a.status === 'OFFERED');
  const leaving = d.agreements.filter((a) => a.status === 'ACTIVE' && a.endAsked);
  const active = d.agreements.filter((a) => a.status === 'ACTIVE');
  const closing = d.agreements.filter((a) => a.status === 'ENDED');
  const work = [
    ...d.reports.map((r) => ({ id: r.id, icon: 'alert', onclick: () => report(r), cells: [`${r.plate} · ${r.type}`, 'Driver report', r.driverName, badge('Open', 'bad')] })),
    ...waiting.map((a) => ({ id: a.id, icon: 'building', onclick: () => request(a), cells: [a.companyName, a.service === 'full' ? 'Asks for full management' : 'Asks for driver recruitment', a.contactName ?? '', badge('New', 'pending')] })),
    ...leaving.map((a) => ({ id: a.id, icon: 'building', onclick: () => agreement(a), cells: [a.companyName, 'Asks to end the agreement', a.contactName ?? '', badge('Open', 'pending')] })),
    ...active.flatMap((a) => a.applications.map((x) => ({ id: x.id, icon: 'Account', onclick: () => popup(x.name, (sheet) => applicant(sheet, a, x)), cells: [x.name, 'Wants to drive', a.companyName, badge(x.answerBy ? `Answer by ${day(x.answerBy)}` : 'Open', 'pending')] }))),
    ...d.closing.map((c) => ({ id: c.contractId, icon: 'Wallet', onclick: () => deposit(c), cells: [c.driverName, 'Deposit to settle', c.plate, badge('Open', 'pending')] })),
    ...d.cars.filter((c) => c.contract?.given?.answer?.agreed === false).map((c) => ({ id: c.id, icon: 'car', onclick: () => car(c), cells: [c.driver.name, 'Disagrees about the car', c.plate, badge('Open', 'pending')] })),
    ...d.cars.filter((c) => c.contract?.said.length || c.contract?.notice).map((c) => ({ id: c.id, icon: 'Account', onclick: () => car(c), cells: [c.driver.name, c.contract.said.length ? 'Says they have paid' : 'Wants to stop driving', c.plate, badge('Open', 'pending')] }))];

  const cars = el('div');
  const drawCars = () => {
    const wanted = filters.value('q').toLowerCase();
    const show = filters.value('show');
    const shown = d.cars.filter((c) => (!wanted || `${c.plate} ${c.model} ${c.companyName} ${c.driver?.name ?? ''}`.toLowerCase().includes(wanted))
      && (!show || (show === 'flagged' ? c.flags.length : show === 'uninsured' ? !c.insured : !c.driver)));
    cars.replaceChildren(table('Cars with our team', ['Car', 'Owner', 'Driver', '#Odometer', 'Insurance', 'Status'], shown.map((c) => ({
      id: c.id, icon: 'car', onclick: () => car(c),
      cells: [{ text: c.plate, sub: c.model }, c.companyName, c.driver?.name ?? 'No driver', { text: km(c.odometerKm), sort: c.odometerKm }, c.insured ? `Until ${day(c.policy.endsAt)}` : 'None',
        c.flags.length ? badge(c.flags[0], 'bad') : badge(c.job ? 'At the workshop' : 'Good', c.job ? 'pending' : 'approved')],
    })), d.cars.length ? 'No car matches.' : 'No cars handed to us yet.'));
  };
  const filters = filterBar(drawCars, { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Plate, owner or driver' }),
    show: select('Show', [['', 'All cars'], ['flagged', 'Needs attention'], ['uninsured', 'Not insured'], ['free', 'Without a driver']]) });
  drawCars();

  return el('div', {},
    tiles([{ label: 'New requests', value: waiting.length, icon: 'building', alert: waiting.length > 0 }, { label: 'Driver reports', value: d.reports.length, icon: 'alert', alert: d.reports.length > 0 },
      { label: 'Car owners', value: active.length, icon: 'people' }, { label: 'Cars with our team', value: d.cars.length, icon: 'car' }]),
    tableSection('Waiting for you', ['Item', 'What it is', 'From', 'Status'], work, 'Nothing waiting. Requests from car owners, new drivers and deposits show here.'),
    tableSection('Car owners', ['Owner', 'Service', '#To do', 'Status'], [...offered, ...active, ...closing].map((a) => ({
      id: a.id, icon: 'building', onclick: () => (a.status === 'OFFERED' ? request(a) : agreement(a)),
      cells: [a.companyName, a.service === 'full' ? 'Full management' : 'Recruitment only', a.applications.length + a.toHandOver.length, a.status === 'ENDED' ? badge('Ended') : a.status === 'OFFERED' ? badge('Waiting for the owner', 'pending') : badge('Active', 'approved')],
    })), 'No agreements yet. Car owners ask from their company account.'),
    el('section', { className: 'group-box' }, el('header', {}, h2('Cars with our team'), el('span', { className: 'count', textContent: String(d.cars.length) })), filters.node, cars));
}
