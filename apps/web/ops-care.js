// Operations: insurance, claims, service and repairs of one car our team runs, and the papers of a car that is paid for.
import { button, el, naira, p, row } from '/common.js';
import { CLAIM, COVER, JOB, POLICY, carePhotos, claimFacts, historyList, km, lineRows, record, scheduleRows } from '/care.js';
import { chargeCards, lossCard, transferCard, transferForm } from '/handover.js';
import { badge, confirmed, day, facts, footbar, headline, input, labelled, part, select, step, tick, toast, withReason } from '/ops-ui.js';

const naira0 = (label, value = '') => input(label, { type: 'number', min: 0, placeholder: '0', value });
const kobo = (node) => Math.round(Number(node.value) * 100);
const actions = (...list) => el('div', { className: 'actions' }, ...list.filter(Boolean));
const yesNo = (label) => select(label, [['', 'Choose'], ['yes', 'Yes'], ['no', 'No']], '');
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};

// kit: { token, act, back, run, send, saved, bills } from the fleet page.
export function careKit({ token, act, back, run, saved, bills }) {
  const form = (sheet, text, fields, path, body, done, className = 'compact', yes = 'primary') => step(sheet, text, () => {
    const nodes = fields();
    return [...nodes.filter(Boolean), footbar(back(sheet), act(sheet, text, path, body, done, yes))];
  }, className);
  const because = (sheet, text, path, stepName, done, { note, reasons, label } = {}, className = 'compact') =>
    withReason(sheet, text, { note, reasons, label }, (reason) => run(sheet, path, { step: stepName, note: reason }, done), className);

  // ---- insurance ----
  function policyPart(sheet, c) {
    const live = c.insured ? c.policy : null;
    const x = c.pending ?? (live ? null : c.policy);
    const path = x && `fleet/policies/${x.id}`;
    const bill = x && bills.find((b) => b.sourceId === x.id);
    const kind = select('Type of cover', [['comprehensive', 'Comprehensive: our car too'], ['third_party', 'Third party: other people only']]);
    const value = naira0('What the car is worth (₦)', live?.valueKobo ? live.valueKobo / 100 : '');
    const ref = input('Bank reference', { maxLength: 40, placeholder: '' });
    const change = live?.newHolder;
    return [
      live ? record('Policy', POLICY.ACTIVE, row('Number', live.policyNo), row('Cover', COVER[live.cover]), row('Until', day(live.endsAt)), row('Excess', naira(live.excessKobo ?? 0)), live.valueKobo ? row('Car value', naira(live.valueKobo)) : null,
        change ? p(change.doneAt ? `Now in the name of ${change.name}.` : `The insurer was asked to put it in the name of ${change.name}.`, 'muted') : null) : null,
      x ? record(live ? 'Renewal' : 'Cover request', POLICY[x.status], row('Cover', COVER[x.cover]), x.premiumKobo ? row(`Premium, ${x.months} months`, naira(x.premiumKobo)) : null, x.premiumKobo ? row('Excess', naira(x.excessKobo)) : null, x.history.at(-1).note ? p(x.history.at(-1).note, 'muted') : null,
        x.status === 'ACCEPTED' ? p(`Pay the insurer${bill ? ` by ${day(bill.dueAt)}` : ''}. Cover starts only after the premium is paid.`, 'warn') : null,
        actions(x.status === 'PRICED' ? act(sheet, 'Accept the price', path, { step: 'accept' }, 'Price accepted. Pay the premium next', 'compact primary') : null,
          ['REQUESTED', 'PRICED'].includes(x.status) ? because(sheet, x.status === 'PRICED' ? 'Turn it down' : 'Cancel the request', path, 'refuse', 'The insurer has been told', { reasons: ['The price is too high', 'We chose another insurer'] }) : null,
          bill ? form(sheet, 'Record the premium', () => [row('Send to the insurer', naira(bill.payableKobo)), p('Record it after you have paid. This does not move money.', 'muted'), ref], `fleet/bills/${bill.id}/pay`, () => ({ ref: ref.value }), 'Premium recorded', 'compact primary') : null)) : null,
      !c.running ? null : !c.pending && (!live || live.endsAt - Date.now() < 30 * 86_400_000) ? actions(form(sheet, live ? 'Renew now' : 'Ask for cover', () => {
        const worth = el('div', {}, ...labelled([value]));
        kind.onchange = () => (worth.hidden = kind.value !== 'comprehensive');
        kind.onchange();
        return [p('The insurer gives a price. You decide on it.', 'muted'), kind, worth];
      }, `fleet/cars/${c.id}/cover`, () => ({ cover: kind.value, valueKobo: kobo(value) }), 'The insurer has your request', 'compact primary')) : null,
    ].filter(Boolean);
  }

  function claimForm(sheet, c, report = null) {
    const what = input('What happened', { maxLength: 500, value: report?.note ?? '' });
    const date = input('Date it happened', { type: 'date' });
    const place = input('Where', { maxLength: 160, value: report?.place ?? '' });
    const others = input('The other driver or car, if any', { maxLength: 300, value: report?.others ?? '' });
    return form(sheet, 'File a claim', () => [p('The insurer has 60 days to settle a claim it accepts.', 'muted'), what, report ? null : date, place, others, report ? p('The driver’s photos go with it.', 'muted') : null], `fleet/cars/${c.id}/claim`,
      () => ({ reportId: report?.id, description: what.value, incidentOn: date.value || undefined, place: place.value, others: others.value }), 'Claim sent to the insurer', report ? 'compact primary' : 'compact');
  }

  function acceptOffer(sheet, c, x) {
    const driver = x.contractId && x.excessKobo;
    const who = select('Who pays the excess', [['', c.costsBy === 'owner' ? 'The car owner' : 'Junction'], ['driver', 'The driver']]);
    const why = input('Why the driver pays. They see this', { maxLength: 300, placeholder: '' });
    return form(sheet, 'Accept the offer', () => {
      const reason = el('div', {}, ...labelled([why]));
      who.onchange = () => (reason.hidden = !who.value);
      who.onchange();
      return [facts(['Insurer pays', naira(x.approvedKobo - x.excessKobo)], ['Excess', naira(x.excessKobo)]), x.totalLoss ? p('This ends in writing off the car.', 'warn') : null, driver ? who : null, driver ? reason : null];
    }, `fleet/claims/${x.id}`, () => ({ step: 'accept', driverPays: !!who.value, reason: why.value }), 'Offer accepted', 'compact primary');
  }

  function writeOff(sheet, c, x) {
    const share = input('What goes to the driver (₦). Type 0 if nothing', { type: 'number', min: 0, placeholder: '' });
    const why = input('Why. The driver and the owner see this', { maxLength: 300, placeholder: '' });
    const s = c.contract;
    return step(sheet, 'Close the car', () => [p(`${c.plate} leaves the fleet${s ? ' and the driver’s contract ends' : ''}. This cannot be undone.`, 'warn'), facts(['The insurer paid', naira(x.settled.amountKobo)], s ? ['The driver has paid in', naira(s.paidKobo)] : null, s?.terms.totalKobo ? ['Full price', naira(s.terms.totalKobo)] : null, s ? ['The driver owes', naira(s.arrearsKobo)] : null),
      s ? share : null, s ? why : null, footbar(back(sheet), sheet.act('Write it off', () => {
        need(!s || share.value.trim(), 'Enter what goes to the driver. Type 0 if nothing');
        need(!s || why.value.trim(), 'Say why');
        return run(sheet, `fleet/claims/${x.id}/write-off`, { driverKobo: s ? kobo(share) : 0, reason: why.value }, `${c.plate} is written off`);
      }, 'danger'))].filter(Boolean), 'compact danger');
  }

  function claimStep(sheet, c, x) {
    const path = `fleet/claims/${x.id}`;
    const can = (...list) => list.includes(x.status);
    const answer = input('Your answer', { maxLength: 500, placeholder: '' });
    return [headline(`Accident on ${day(x.incidentAt)}`, badge(...CLAIM[x.status])), x.late ? p('The 60 days are over. Remind the insurer, or complain to NAICOM.', 'warn') : null, facts(can('SETTLED', 'REJECTED', 'WITHDRAWN') ? ['Closed', day(x.history.at(-1).at)] : ['Settle by', day(x.settleBy)]), ...claimFacts(x),
      x.excessBy && x.excessKobo ? row('Excess paid by', { driver: 'The driver', owner: 'The car owner', junction: 'Junction' }[x.excessBy]) : null, x.settled ? row('Paid', x.settled.ref) : null, ...carePhotos(token, x.photos),
      actions(can('INFO_NEEDED') ? form(sheet, 'Answer the insurer', () => [p(x.questions.at(-1).question), answer], path, () => ({ step: 'answer', note: answer.value }), 'Answer sent', 'compact primary') : null,
        can('OFFERED') ? acceptOffer(sheet, c, x) : null, can('OFFERED') ? because(sheet, 'Turn down the offer', path, 'refuse', 'The insurer will look again', { reasons: ['The amount does not cover the repair', 'Some damage was left out'] }) : null,
        can('REJECTED') && !x.again ? because(sheet, 'Ask them to look again', path, 'again', 'The insurer was asked to look again', { note: 'You can do this once.', label: 'Why they should' }, 'compact primary') : null,
        can('SETTLED') && x.totalLoss && c.status !== 'WRITTEN_OFF' ? writeOff(sheet, c, x) : null,
        can('SUBMITTED', 'ASSESSING', 'INFO_NEEDED', 'OFFERED') ? because(sheet, 'Withdraw the claim', path, 'withdraw', 'Claim withdrawn', { reasons: ['The other side paid', 'The damage is smaller than the excess'] }, 'compact danger') : null),
      part('Steps', historyList(x.history))].filter(Boolean);
  }
  const claimRow = (sheet, c, x) => record(day(x.incidentAt), CLAIM[x.status], p(x.description), x.approvedKobo ? row('Insurer pays', naira(x.approvedKobo - x.excessKobo)) : null, step(sheet, ['INFO_NEEDED', 'OFFERED'].includes(x.status) || (x.status === 'SETTLED' && x.totalLoss && c.status !== 'WRITTEN_OFF') ? 'Answer' : 'Open claim', () => claimStep(sheet, c, x), 'compact'));

  const insuranceTab = (sheet, c) => [...policyPart(sheet, c), part('Claims', ...(c.claims.length ? c.claims.map((x) => claimRow(sheet, c, x)) : [p('None.', 'muted')]), c.running ? claimForm(sheet, c) : null)];

  // ---- the workshop ----
  function bookForm(sheet, c, report = null) {
    const kind = select('Kind of work', [['service', 'Service'], ['repair', 'Repair']], report ? 'repair' : 'service');
    const due = c.service.items.map((x) => ({ key: x.key, ...tick(`${x.label}${x.state === 'ok' ? '' : ' (due)'}`, x.state !== 'ok') }));
    const work = input('Work needed', { maxLength: 400, placeholder: 'e.g. Brakes squeal when stopping', value: report?.note ?? '' });
    const date = input('Proposed day', { type: 'date' });
    const paidFor = c.claims.filter((x) => x.covers === 'own' && !x.totalLoss && ['APPROVED', 'SETTLED'].includes(x.status) && !c.jobs.some((j) => j.claimId === x.id && j.status !== 'CANCELLED' && j.status !== 'DECLINED'));
    const claim = select('Insurance claim that pays for it', [['', 'No insurance claim'], ...paidFor.map((x) => [x.id, `${day(x.incidentAt)} · ${x.description.slice(0, 30)}`])], report?.claimId ?? '');
    const list = el('div', {}, ...due.map((x) => x.node));
    kind.onchange = () => (list.hidden = kind.value !== 'service');
    kind.onchange();
    return form(sheet, 'Book the workshop', () => [kind, list, work, paidFor.length ? claim : null, date, p('The workshop gives a price. You decide on it.', 'muted')], `fleet/cars/${c.id}/job`,
      () => ({ kind: kind.value, items: kind.value === 'service' ? due.filter((x) => x.box.checked).map((x) => x.key) : undefined, description: work.value, visitOn: date.value || undefined, claimId: kind.value === 'repair' && claim.value ? claim.value : undefined, reportId: report?.id }), 'Sent to the workshop', 'compact primary');
  }

  function jobPart(sheet, c, j) {
    const path = `fleet/jobs/${j.id}`;
    const can = (...list) => list.includes(j.status);
    const next = { REQUESTED: 'The workshop has not priced this yet.', QUOTED: 'Approve the price so the driver can take the car in.', APPROVED: `Booked for ${day(j.visitAt)}. The driver has been told.`, IN_WORKSHOP: 'The workshop has the car. No rent is added.', DONE: 'Look at the car or the photos, then confirm.' }[j.status];
    return record(j.kind === 'service' ? 'Service' : 'Repair', JOB[j.status], p(j.description), j.auto ? p('Booked by the care plan.', 'muted') : null, j.guaranteeOf ? p('Under guarantee, so there is no charge.', 'muted') : null, ...lineRows(j.lines, j.quoteKobo || null), can('REQUESTED', 'QUOTED') ? row('Day', day(j.visitAt)) : null,
      can('DONE') ? row('Odometer', km(j.odometerKm)) : null, can('DONE') && j.guaranteeDays ? row('Guarantee', `${j.guaranteeDays} days`) : null, j.invoiceNo ? row('Invoice', j.invoiceNo) : null, can('DONE') ? p(`Workshop: ${j.history.at(-1).note}`) : null, next && !j.extra ? p(next, 'muted') : null,
      j.extra ? record('Extra work', ['Waiting for you', 'pending'], p(j.extra.note), ...lineRows(j.extra.lines, j.extra.amountKobo), actions(act(sheet, 'Approve it', path, { step: 'extra_yes' }, 'Extra work approved', 'compact primary'), because(sheet, 'Refuse it', path, 'extra_no', 'The workshop has been told', { reasons: ['It can wait for the next service', 'The price is too high'] }))) : null,
      ...carePhotos(token, j.photos),
      actions(can('QUOTED') ? act(sheet, 'Approve the price', path, { step: 'approve' }, 'Price approved', 'compact primary') : null, can('DONE') ? act(sheet, 'Confirm the work', path, { step: 'confirm' }, 'Work confirmed. The car is back on the road', 'compact primary') : null,
        can('DONE') ? because(sheet, 'Send it back', path, 'reject_work', 'Sent back to the workshop', { label: 'What is still wrong' }) : null,
        can('REQUESTED', 'QUOTED', 'APPROVED') ? because(sheet, 'Cancel', path, 'cancel', 'Job cancelled', { reasons: ['The price is too high', 'No longer needed'] }, 'compact danger') : null));
  }

  function oldJob(sheet, c, j) {
    const again = input('What is wrong again', { maxLength: 400, placeholder: '' });
    const amount = naira0('Amount (₦)', j.billedKobo ? j.billedKobo / 100 : '');
    const why = input('Why the driver pays. They see this', { maxLength: 300, placeholder: 'e.g. Hit a gate while parking' });
    const covered = j.guaranteeUntil > Date.now();
    return el('details', {}, el('summary', { textContent: `${day(j.history.at(-1).at)} · ${j.description.slice(0, 60)}` }), row('Status', JOB[j.status][0]), ...lineRows(j.lines, j.quoteKobo || null), j.insurerKobo ? row('Insurer pays', naira(j.insurerKobo)) : null,
      covered ? row('Guaranteed until', day(j.guaranteeUntil)) : null, ...carePhotos(token, j.photos),
      actions(covered && !c.job && c.running ? form(sheet, 'Use the guarantee', () => [p('The workshop puts it right at its own cost.', 'muted'), again], `fleet/cars/${c.id}/job`, () => ({ kind: 'repair', guaranteeOf: j.id, description: again.value }), 'Booked under guarantee') : null,
        j.status === 'CONFIRMED' && j.kind === 'repair' && j.billedKobo && j.contractId ? form(sheet, 'Charge the driver', () => [p('Only for damage they caused, not for normal wear. They can ask our team to look again.', 'warn'), amount, why], `fleet/jobs/${j.id}/charge`, () => ({ amountKobo: kobo(amount), reason: why.value }), 'The driver has been told') : null));
  }

  function careTab(sheet, c) {
    const change = (x) => {
      const everyKm = input('Every, km', { type: 'number', min: 500, value: x.everyKm });
      const days = input('Or every, days', { type: 'number', min: 7, value: x.everyDays });
      return form(sheet, 'Change', () => [p(`${x.label}. Follow the maker’s handbook for this car.`, 'muted'), everyKm, days], `fleet/cars/${c.id}/plan`, () => ({ item: x.key, everyKm: Number(everyKm.value), everyDays: Number(days.value) }), 'Care plan changed');
    };
    const reason = { label: 'What is wrong with it', reasons: ['Brakes are not safe', 'Accident damage', 'Tyres are worn out'], note: 'The driver goes offline and no rent is added until it is safe again.' };
    const dates = Object.fromEntries(c.papers.map((x) => [x.key, input(`${x.label} ends`, { type: 'date', value: x.until ? new Date(x.until + 3_600_000).toISOString().slice(0, 10) : '' })]));
    return [c.stopped ? p(`Off the road. ${c.stopped.kind === 'unsafe' ? `The reason: ${c.unsafe?.reason}.` : c.stopped.kind === 'workshop' ? 'It is in the workshop.' : 'It has no insurance.'}`, 'warn') : null,
      c.job ? jobPart(sheet, c, c.job) : c.running ? actions(bookForm(sheet, c)) : null,
      part('Care plan', ...(c.running ? scheduleRows(c.service.items, change) : [p('The driver looks after this car now.', 'muted')])),
      c.jobs.length ? part('Earlier work', ...c.jobs.map((j) => oldJob(sheet, c, j))) : null,
      c.running ? part('Papers and safety', ...c.papers.map((x) => row(x.label, x.until ? `Until ${day(x.until)}` : 'Not recorded')),
        actions(form(sheet, 'Update the papers', () => Object.values(dates), `fleet/cars/${c.id}/papers`, () => Object.fromEntries(Object.entries(dates).map(([key, box]) => [key, box.value])), 'Papers updated'),
          c.unsafe ? confirmed(sheet, 'It is safe again', { note: 'Someone has checked the car. The driver can go online and the rent starts again.', yes: 'Yes, it is safe' }, () => run(sheet, `fleet/cars/${c.id}/road`, { safe: true }, `${c.plate} is safe to drive`), 'compact primary')
            : withReason(sheet, 'Stop its use', reason, (why) => run(sheet, `fleet/cars/${c.id}/road`, { safe: false, reason: why }, `${c.plate} is off the road`), 'compact danger'))) : null].filter(Boolean);
  }

  // ---- what a driver reported ----
  function reportParts(sheet, r, c) {
    const answer = input('Your answer to the driver', { maxLength: 300, placeholder: '' });
    const safe = yesNo('Is the car safe to drive?');
    const stopped = c?.unsafe?.reportId === r.id;
    return [headline(r.driverName, badge(r.hurt ? 'Someone is hurt' : r.canDrive === false ? 'Car is parked' : 'Open', 'bad')), r.hurt ? p('Call the driver first. Check that help has come and that the police have been told.', 'warn') : null,
      facts(['Told us', day(r.at)], r.happenedAt ? ['When', day(r.happenedAt)] : null, r.place ? ['Where', r.place] : null, ['Odometer', km(r.odometerKm)], c?.driver?.phone ? ['Driver’s phone', c.driver.phone] : null, r.police ? ['Police report', r.police] : null),
      part('What the driver said', p(r.note), r.others ? p(`Other side: ${r.others}`) : null), ...carePhotos(token, r.photos),
      actions(c?.driver?.phone ? el('a', { className: 'button compact', href: `tel:${c.driver.phone}`, textContent: 'Call the driver' }) : null, r.type === 'accident' && c && !r.claimId ? claimForm(sheet, c, r) : null, c?.running && !c.job ? bookForm(sheet, c, r) : null),
      p('Filing a claim or booking the workshop also answers the driver.', 'muted'),
      footbar(step(sheet, 'Only answer', () => [answer, stopped ? safe : null, footbar(back(sheet), sheet.act('Send answer', () => {
        need(answer.value.trim(), 'Write an answer first');
        need(!stopped || safe.value, 'Say whether the car is safe to drive');
        return run(sheet, `fleet/reports/${r.id}`, { answer: answer.value, ...(stopped && { safe: safe.value === 'yes' }) }, 'The driver has your answer');
      }, 'primary'))].filter(Boolean)))].filter(Boolean);
  }

  // ---- the contract: papers, charges and a share of the insurer's money ----
  function contractParts(sheet, c) {
    const s = c.contract;
    const path = `fleet/contracts/${s.contractId}`;
    const paid = (text, to, done) => {
      const ref = input('Bank reference', { maxLength: 40, placeholder: '' });
      return form(sheet, text, () => [p('Record it after the money has moved.', 'muted'), ref], to, () => ({ ref: ref.value }), done);
    };
    return [transferCard(token, s, false, s.transfer && !s.loss && s.transfer.state !== 'done' ? step(sheet, s.transfer.handedAt ? 'Change what we handed over' : 'Hand over the papers', () => transferForm(sheet, token, s, `/v1/admin/${path}`, async () => { sheet.close(); toast('The driver was asked to sign'); await saved(); }), 'compact primary') : null),
      s.paused ? p('The rent clock is stopped while the car is off the road.', 'warn') : null, s.pausedDays ? facts(['Days not charged', s.pausedDays]) : null,
      lossCard(s, s.loss?.amountKobo && !s.loss.ref ? paid('Record it as sent', `${path}/loss/paid`, 'Payment recorded') : null),
      ...chargeCards(s, (x) => paid('Record as paid', `${path}/charges/${x.id}/paid`, 'Charge recorded as paid'))].filter(Boolean);
  }

  return { insuranceTab, careTab, contractParts, reportParts, claimStep };
}
