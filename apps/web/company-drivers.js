// The people who drive the owner's cars: who is applying, who is paying, and what to do about each one.
import { ask } from '/confirm.js';
import { button, el, empty, h2, modal, naira, p, row } from '/common.js';
import { agreedText, bar } from '/plans.js';
import { choices, field, planTerms, signUpRows } from '/widgets.js';
import { SIDES, chargeCards, depositCard, depositForm, disagreementCard, lossCard, photoBox, recordCard, recordForm, transferCard, transferForm } from '/handover.js';
import { carTitle } from '/company-signup.js';
import { openConversation } from '/messaging.js';
import { table } from '/ops-ui.js';
import { bonuses, offers } from '/company-offers.js';
import { activeDrivers, amount, app, badge, chips, count, day, get, go, justStarted, kobo, need, nowDoing, pageHead, passing, refresh, runByUs, send, when, words } from '/company-core.js';

const paysUs = (c) => ['rent_to_drive', 'drive_to_own', 'commission'].includes(c.terms.type);
const NAMES = { rent_to_drive: 'Rent to drive', drive_to_own: 'Drive to own', commission: 'Share of fares', salary: 'Salary', other: 'Other' };

const base = (contractId) => `/v1/company/contracts/${contractId}`;
// The contract is already made or ended by now, so a photo that fails must not look like a failure of that.
async function sendPhotos(box, form, contractId, side, done) {
  try {
    await form.pictures.send(app.token, base(contractId), side);
  } catch (e) {
    await app.load();
    return box.show('Some photos were not sent', p(`Everything else is saved. The reason: ${e.message}`), box.act('Try the photos again', () => sendPhotos(box, form, contractId, side, done), 'primary'), box.act('Go on without them', done));
  }
  return done();
}

// ---- applications ----
export function review(a) {
  const { data, can } = app;
  const box = modal(a.driver.name, refresh);
  const free = data.vehicles.filter((v) => v.status === 'AVAILABLE' && !v.offRoad);
  const vehicle = choices(free.map((v) => [v.id, `${v.plate} · ${carTitle(v)}`]));
  const wanted = free.find((v) => v.id === a.vehicleId);
  if (wanted) vehicle.value = wanted.id;
  const ready = can.edit && a.driver.verified && free.length;
  const decide = async (body) => {
    await send(`/v1/company/applications/${a.id}`, body);
    box.close();
  };
  const give = () => {
    const handover = recordForm('The car today');
    return [...field('gcar', 'Car to give', vehicle), ...handover.nodes, a.terms.depositKobo ? p(`Approving records the ${naira(a.terms.depositKobo)} deposit as received.`, 'muted') : null,
      box.act('Approve and give the car', async () => {
        const car = free.find((c) => c.id === vehicle.value);
        if (!(await ask({ title: `Give ${car?.plate ?? 'this car'} to ${a.driver.name}?`, danger: false, glyph: 'car', text: 'A contract starts now on the terms they accepted.', facts: [['Offer', a.terms.title], a.terms.periodKobo ? ['Each payment', naira(a.terms.periodKobo)] : null, a.terms.depositKobo ? ['Deposit received', naira(a.terms.depositKobo)] : null], yes: 'Give the car' }))) return;
        const made = await send(`/v1/company/applications/${a.id}`, { approve: true, vehicleId: vehicle.value, handover: handover.read() });
        await sendPhotos(box, handover, made.id, 'given', () => box.close());
      }, 'primary')].filter(Boolean);
  };
  box.show(a.driver.name, a.answerBy ? p(`Answer by ${when(a.answerBy)}. After that the application closes, so the driver is not kept waiting.`, 'warn') : null, row('Applied for', a.terms.title), ...planTerms(a.terms), row('Terms accepted', agreedText(a.agreed, a.terms.type)), ...signUpRows(a.driver.signUp),
    row('Rating', a.driver.trips ? `${a.driver.rating} · ${count(a.driver.trips, 'trip')} on Junction` : 'New to Junction'),
    wanted ? row('Car they chose', `${wanted.plate} · ${wanted.model}`) : null,
    p(a.driver.verified ? 'Identity checked by Junction.' : 'Junction is still checking their identity. You can approve once that is done.', a.driver.verified ? 'muted' : 'warn'),
    a.screening ? p(`Junction screening: ${words(a.screening.verdict)}. ${a.screening.note}`, a.screening.verdict === 'recommended' ? 'muted' : 'warn') : null,
    can.edit && !free.length ? p('You have no free car. Add one first.', 'warn') : null,
    ready ? box.act('Choose the car', () => box.push('Give the car', ...give()), 'primary') : null,
    can.edit ? box.act('Decline', () => box.push('Decline this driver?', p(`${a.driver.name} is told, and can apply for another car.`), box.act('Decline', () => decide({ approve: false }), 'danger')), 'danger') : null);
}

const applications = (d) => (d.applications.length ? [table('Applications', ['Driver', 'Applied for', 'Sent', 'Answer by', 'Identity'], d.applications.map((a) => ({
  id: a.id, icon: 'Account', onclick: () => review(a),
  cells: [a.driver.name, a.terms.title, { text: day(a.at), sort: a.at }, a.answerBy ? { text: day(a.answerBy), sort: a.answerBy } : { text: 'After the check', sort: 0 }, badge(a.driver.verified ? 'Ready to decide' : 'Being checked', a.driver.verified ? 'approved' : 'pending')],
})), '')] : [empty('No applications waiting. Drivers apply to your open offers.')]);

// ---- one driver ----
const driverName = (x) => x.name.split(' ')[0];
export function talkTo(x) {
  openConversation({
    title: x.name, mine: 'company', onClose: refresh,
    load: async () => {
      const d = await get('/v1/company/dashboard');
      const own = d.tickets.filter((t) => t.direct && t.userId === x.driverId);
      return { messages: own.flatMap((t) => t.messages).sort((a, b) => a.at - b.at).map((m) => ({ ...m, by: m.from === 'driver' ? driverName(x) : 'Junction' })) };
    },
    send: (message) => send(`/v1/company/drivers/${x.driverId}/message`, { message }),
  });
}

export const openDriver = (contractId) => showDriver(modal('Driver', refresh), contractId);

function showDriver(box, contractId) {
  const { can } = app;
  const x = app.data.drivers.find((y) => y.contract.contractId === contractId);
  if (!x) return box.close();
  const c = x.contract;
  const on = c.status === 'ACTIVE';
  const ours = runByUs(app.data, x);
  const pays = paysUs(c);
  const again = async () => {
    await app.load();
    showDriver(box, contractId);
  };
  const step = (text, build, className) => box.act(text, () => box.push(text, ...build().filter(Boolean)), className);
  const acts = can.edit && !ours;
  const signed = (side) => c[side]?.answer?.agreed;
  // A record can be added or corrected until the driver signs it.
  const recordButton = (side) => (acts && !signed(side) ? step(c[side] ? 'Correct or add photos' : `Record the ${SIDES[side].toLowerCase()}`, () => recordStep(box, x, side, again), 'compact') : null);
  const records = [on || c.given ? [recordCard(app.token, c, 'given', recordButton('given')) ?? recordButton('given')] : [], c.status === 'ENDED' ? [recordCard(app.token, c, 'returned', recordButton('returned')) ?? recordButton('returned')] : []].flat().filter(Boolean);
  const deposit = depositCard(c, can.pay && !ours && ['due', 'owed'].includes(c.deposit?.state) ? step(c.deposit.state === 'owed' ? 'Record it as sent back' : 'Settle the deposit', () => depositForm(box, c, (body) => send(`${base(contractId)}/deposit`, body), again), 'compact primary') : null);
  box.show(x.name,
    el('div', { className: 'itemhead' }, el('strong', { textContent: `${NAMES[c.terms.type]} · ${c.plate}` }), payBadge(x)),
    c.toOwnKobo !== null ? el('div', {}, bar(c.paidKobo, c.terms.totalKobo, 'Paid towards owning the car'),
      el('p', { className: 'under' }, el('span', { textContent: `${naira(c.paidKobo)} paid` }), el('span', { textContent: c.toOwnKobo ? `${naira(c.toOwnKobo)} left` : 'The car is theirs' }))) : null,
    (on || passing(x)) && !ours ? el('div', { className: 'actions' }, x.phone ? el('a', { className: 'button compact', href: `tel:${x.phone}`, textContent: `Call ${driverName(x)}` }) : null, can.edit ? button('Message', () => talkTo(x), 'compact') : null) : null,
    ours ? p('Our team looks after this driver for you.', 'muted') : null,
    transferCard(app.token, c, false, acts && ['preparing', 'missing', 'check'].includes(c.transfer?.state) ? step(c.transfer.handedAt ? 'Change the list' : 'Hand over the papers', () => transferForm(box, app.token, c, base(contractId), again), 'compact primary') : null),
    lossCard(c), ...chargeCards(c),
    ...c.asked.toReversed().map((y) => disagreementCard(app.token, y, y.status === 'OPEN' && !ours && (can.pay || can.edit) ? step(y.answer ? 'Change your side' : 'Give your side', () => sideStep(box, x, y, again), 'compact primary') : null)),
    c.notice ? p(`Wants to stop driving this car: ${c.notice.reason}`, 'warn') : null,
    ...(ours ? [] : c.said.map((s) => el('div', { className: 'said' }, row(`Says they paid · ${s.ref}`, naira(s.amountKobo)),
      can.pay ? el('div', { className: 'actions' }, box.act('I have it', async () => {
        if (!(await ask({ title: 'Is this money in your account?', danger: false, glyph: 'Wallet', text: `It is taken off what ${driverName(x)} owes. This cannot be undone.`, facts: [['Amount', naira(s.amountKobo)], ['Reference', s.ref]], yes: 'Yes, I have it', no: 'Not yet' }))) return;
        await send(`/v1/company/contracts/${contractId}/payments`, { amountKobo: s.amountKobo, ref: s.ref });
        await again();
      }, 'compact primary'), box.act('I cannot find it', () => box.push('Not received?', ...refuseStep(box, x, s, again)), 'compact')) : null))),
    c.paused ? p('The car is off the road, so no rent is added until it is back.', 'warn') : null, row('Now', nowDoing(x)), x.blocked && on ? p(x.rejection ? 'Junction is reviewing this driver’s account.' : 'Something stops this driver going online, such as an expired paper or unpaid fees. They can see what it is in their app.', 'warn') : null,
    row('Trips in this car', String(x.trips)), pays ? row('Owed to you', naira(c.arrearsKobo)) : null,
    on && c.nextDueAt ? row(c.terms.type === 'salary' ? 'Next salary' : 'Next payment', `${naira(c.terms.periodKobo)} on ${day(c.nextDueAt)}`) : null,
    row(c.terms.type === 'salary' ? 'Salary paid so far' : 'Received so far', naira(c.paidKobo)),
    can.pay && !ours && c.status !== 'COMPLETED' ? step(c.terms.type === 'salary' ? 'Record salary paid' : 'Record a payment', () => payStep(box, x, again), 'primary') : null,
    deposit, ...records,
    c.payments.length ? h2('Payments') : null,
    ...c.payments.toReversed().slice(0, 6).map((y) => row(`${day(y.at)} · ${y.ref}`, naira(y.amountKobo))),
    h2('The agreement'), row('Started', day(c.startedAt)), c.endedAt ? row('Ended', day(c.endedAt)) : null, ...planTerms(c.terms), row('Terms accepted', agreedText(c.agreed, c.terms.type)),
    x.notes.length ? h2('Your private notes') : null, ...x.notes.map((n) => p(n.text, 'muted')),
    can.edit ? step('Add a private note', () => noteStep(box, x, again)) : null,
    can.edit && on && !ours ? step('End contract and take back the car', () => endStep(box, x, again), 'danger') : null);
}

export function payStep(box, x, done) {
  const salary = x.contract.terms.type === 'salary';
  const pay = amount(!salary && x.contract.arrearsKobo ? x.contract.arrearsKobo / 100 : x.contract.terms.periodKobo ? x.contract.terms.periodKobo / 100 : '');
  const ref = el('input', { maxLength: 40 });
  return [p(`Record money that has already changed hands. This does not move money. ${driverName(x)} is told.`, 'muted'),
    ...field('pay', 'Amount in naira', pay), ...field('pref', 'Payment reference', ref),
    box.act('Continue', () => {
      need(kobo(pay) > 0 && ref.value.trim(), 'Give the amount and the reference');
      box.push('Check the payment', row('Driver', x.name), row('Amount', naira(kobo(pay))), row('Reference', ref.value.trim()),
        box.act('Record payment', async () => {
          await send(`/v1/company/contracts/${x.contract.contractId}/payments`, { amountKobo: kobo(pay), ref: ref.value.trim() });
          await done();
        }, 'primary'));
    }, 'primary')];
}

function refuseStep(box, x, s, done) {
  const reason = el('input', { maxLength: 200, value: 'Not in our account yet' });
  return [row(s.ref, naira(s.amountKobo)), p('The driver can ask Junction to look at it if they do not agree.', 'muted'), ...field('nowhy', `What to tell ${driverName(x)}`, reason), box.act('Tell them', async () => {
    need(reason.value.trim(), 'Say what to tell them');
    await send(`/v1/company/contracts/${x.contract.contractId}/payments`, { refuse: true, ref: s.ref, reason: reason.value });
    await done();
  }, 'primary')];
}

function recordStep(box, x, side, done) {
  const { contractId } = x.contract;
  const old = x.contract[side];
  const form = recordForm('', old, true);
  return [...form.nodes, box.act('Save and ask the driver to sign', async () => {
    const said = form.read();
    // Saving it again asks a driver who disagreed to look once more.
    if (!old || old.answer || said.odometerKm !== old.odometerKm || said.condition !== old.condition) await send(`${base(contractId)}/handover`, { when: side, ...said });
    await sendPhotos(box, form, contractId, side, done);
  }, 'primary')];
}

// What the owner says about a payment or deposit the driver has asked our team to look at.
function sideStep(box, x, y, done) {
  const words = el('textarea', { maxLength: 500, rows: 3, value: y.answer?.text ?? '' });
  const pictures = photoBox('Photos, such as your bank statement (optional)', 'sphotos');
  return [p(`Our team reads both sides, decides, and tells you both why. ${driverName(x)} can see what you write.`, 'muted'), ...field('side', 'Your side', words), ...pictures.nodes, box.act('Send to Junction', async () => {
    need(words.value.trim(), 'Write your side first');
    await pictures.send(app.token, base(x.contract.contractId), y.id);
    await send(`/v1/company/disagreements/${y.id}`, { note: words.value });
    await done();
  }, 'primary')];
}

function noteStep(box, x, done) {
  const note = el('input', { maxLength: 500 });
  return [p('Only your team sees this.', 'muted'), ...field('note', `Note about ${x.name}`, note), box.act('Save note', async () => {
    need(note.value.trim(), 'Write the note first');
    await send('/v1/company/notes', { driverId: x.driverId, text: note.value });
    await done();
  }, 'primary')];
}

function endStep(box, x, done) {
  const back = recordForm('The car today');
  return [p(`${x.name} goes offline and the car becomes free. This cannot be undone.`), x.contract.arrearsKobo ? p(`${naira(x.contract.arrearsKobo)} is still owed to you. It stays on their record.`, 'warn') : null,
    x.contract.deposit ? p(`Next you settle their deposit of ${naira(x.contract.deposit.amountKobo)}.`, 'muted') : null,
    ...back.nodes, box.act('End contract', async () => {
      const { contractId } = x.contract;
      await send(`${base(contractId)}/end`, { returned: back.read() });
      await sendPhotos(box, back, contractId, 'returned', done);
    }, 'danger')];
}

// ---- the list ----
function payBadge(x) {
  const c = x.contract;
  if (c.asked.some((y) => y.status === 'OPEN')) return badge('Junction is looking', 'pending');
  if (['due', 'owed'].includes(c.deposit?.state)) return badge('Deposit to settle', 'pending');
  if (passing(x)) return badge(...(c.transfer.late ? ['Papers are late', 'bad'] : { preparing: ['Hand over the papers', 'pending'], missing: ['Papers missing', 'bad'], check: ['Driver to sign', 'pending'] }[c.transfer.state]));
  if (c.status !== 'ACTIVE') return badge(c.loss ? 'Written off' : c.status === 'COMPLETED' ? 'Paid off' : 'Ended');
  if (c.said.length) return badge('Says they paid', 'pending');
  if (!paysUs(c)) return badge(NAMES[c.terms.type]);
  if (c.arrearsKobo && justStarted(x)) return badge('First payment due', 'pending');
  return c.arrearsKobo ? badge(`Behind ${naira(c.arrearsKobo)}`, 'bad') : badge('Up to date', 'approved');
}
// Whoever needs the owner comes first.
const pressing = (x) => (passing(x) && x.contract.transfer.state !== 'check' ? 2e15 : 0) + (x.contract.said.length ? 1e15 : 0) + (x.contract.notice ? 5e14 : 0) + x.contract.arrearsKobo;

function onContract(d) {
  const active = d.drivers.filter((x) => x.contract.status === 'ACTIVE' || passing(x)).sort((a, b) => pressing(b) - pressing(a) || a.name.localeCompare(b.name));
  const past = d.drivers.filter((x) => x.contract.status !== 'ACTIVE' && !passing(x)).sort((a, b) => b.contract.endedAt - a.contract.endedAt);
  const due = (c) => (c.nextDueAt && c.terms.periodKobo ? { text: day(c.nextDueAt), sub: naira(c.terms.periodKobo), sort: c.nextDueAt } : '');
  if (!active.length && !past.length) return [empty('No drivers yet. Publish an offer and approve an application.')];
  return [
    active.length ? table('Drivers', ['Driver', 'Payments', 'Now', 'Next due', '#Trips'], active.map((x) => ({
      id: x.contract.contractId, icon: 'Account', onclick: () => openDriver(x.contract.contractId),
      cells: [{ text: x.name, sub: `${x.contract.plate} · ${NAMES[x.contract.terms.type]}` }, payBadge(x), nowDoing(x), due(x.contract), x.trips],
    })), '') : empty('No one is driving for you right now.'),
    past.length ? h2(`Earlier drivers (${past.length})`) : null,
    past.length ? table('Earlier drivers', ['Driver', 'Contract', 'Ended', '#Still owed'], past.map((x) => ({
      id: x.contract.contractId, icon: 'Account', onclick: () => openDriver(x.contract.contractId),
      cells: [{ text: x.name, sub: x.contract.plate }, payBadge(x), { text: day(x.contract.endedAt), sort: x.contract.endedAt }, { text: naira(x.contract.arrearsKobo), sort: x.contract.arrearsKobo }],
    })), '') : null].filter(Boolean);
}

const PAGES = { 'On contract': onContract, Applications: applications, Offers: offers, Bonuses: bonuses };
export function drivers(d) {
  const unpaid = d.awards.filter((a) => !a.paidAt).length;
  const counts = { 'On contract': activeDrivers(d).length, Applications: d.applications.length, Offers: d.plans.filter((x) => x.open).length, Bonuses: unpaid };
  return [pageHead('Drivers', 'Who has your cars, who is paying, and who wants to join.'),
    chips('Show', Object.keys(PAGES).map((name) => [name, counts[name] ? `${name} (${counts[name]})` : name]), app.view, (name) => go('Drivers', name)), ...PAGES[app.view](d)];
}
