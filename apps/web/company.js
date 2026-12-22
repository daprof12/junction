// The dashboard for car owners and companies: the frame around every page, Home, trips, our service, support and settings.
// Cars, drivers, offers and earnings have files of their own. Every action opens a short pop-up;
// the pages underneath show where things stand.
import { $, board, button, card, el, empty, h2, menu, menuRow, modal, naira, p, render, row, screenRow, skeleton, stats, backStep } from '/common.js';
import { icon } from '/icons.js';
import { cameBack, walletCard } from '/wallet.js';
import { car3dPicture } from '/car3d.js';
import { signInCard } from '/account.js';
import { addStaffForm, companyDetails, documentsCard, teamCard } from '/profile.js';
import { connectionScreen } from '/connect.js';
import { assistantPanel, downloadCsv, field, filePreview, ticketCard } from '/widgets.js';
import { TYPES, USAGES, nameOf, pick, signUpCompany } from '/company-signup.js';
import { bar } from '/plans.js';
import { documentNotices, headerTools, pushOff } from '/messaging.js';
import { table } from '/ops-ui.js';
import { CLAIM, JOB, carePhotos, lineRows, record, scheduleRows } from '/care.js';
import { activeDrivers, app, badge, chips, count, day, get, go, heading, justStarted, liveCars, monthReport, need, nowDoing, pageHead, passing, refresh, runByUs, send, sendFile, todoList, when, words } from '/company-core.js';
import { addCar, carBoard, carFlags, cars, faultStep, openCar, showCars } from '/company-cars.js';
import { drivers, openDriver, payStep, review, talkTo } from '/company-drivers.js';
import { newPlan } from '/company-offers.js';
import { change, earningsPage, moneyChart } from '/company-money.js';

if (cameBack) app.tab = 'Wallet';
let tools = null; // messages and notifications in the header
let side = { docs: [], managed: null }; // what the bell needs beyond the dashboard

async function signOut() {
  await pushOff(app.token);
  tools?.stop();
  localStorage.removeItem('company');
  location.reload();
}

// ---- sign in and register ----
function askSignIn() {
  tools?.stop();
  tools = null;
  document.body.classList.remove('owner');
  $('view').replaceChildren(p('Manage your vehicles, drivers and earnings in one place.'),
    signInCard('company', (res) => {
      if (res.registered) {
        localStorage.setItem('company', res.token);
        return location.reload();
      }
      $('view').replaceChildren(signUpCompany(res.token));
    }));
}

// ---- what needs the owner now ----
// One list feeds Home and the bell. A key changes when there is something new to say.
function waitingFor(d) {
  const { can } = app;
  const to = (name, sub) => () => go(name, sub);
  const list = [];
  const add = (key, name, title, hint, open, tone = '') => list.push({ key, icon: name, title, hint, open, tone });
  if (d.company.status === 'REJECTED') add(`rejected:${d.company.reason}`, 'alert', 'We could not approve you yet', d.company.reason, to('Home'), 'risk');
  for (const i of d.incidents.filter((x) => x.status === 'OPEN')) add(`sos:${i.id}`, 'alert', `SOS: ${i.driverName}`, `Raised by the ${i.raisedBy === 'rider' ? 'passenger' : i.raisedBy}. Our safety team is on it.`, to('Support'), 'risk');
  for (const f of d.faults.filter((x) => x.status === 'NEW')) add(`fault:${f.id}`, 'wrench', `${f.type === 'accident' ? 'Accident' : 'Fault'} on ${f.plate}`, `${f.driverName}: ${f.note}`, () => (can.edit ? answerFault(f) : openCar(f.vehicleId)), f.type === 'accident' ? 'risk' : '');
  const agreement = side.managed?.agreement;
  if (agreement?.status === 'OFFERED') add(`service:${agreement.id}:${agreement.offeredAt}`, 'doc', 'Our terms are ready for you', 'Read them, then accept or turn them down', to('Junction service'));
  if (agreement?.status === 'DECLINED') add(`service:${agreement.id}:declined`, 'flag', 'Our team could not take your request', agreement.reason, to('Junction service'));
  const active = activeDrivers(d).filter((x) => !runByUs(d, x));
  for (const x of active) for (const s of x.contract.said) add(`said:${x.contract.contractId}:${s.ref}`, 'Wallet', `${x.name} says they paid ${naira(s.amountKobo)}`, 'Check your account, then confirm it', () => openDriver(x.contract.contractId));
  for (const a of d.applications) add(`application:${a.id}`, 'people', `${a.driver.name} wants to drive for you`, a.answerBy ? `Answer by ${day(a.answerBy)} · ${a.terms.title}` : a.terms.title, () => review(a));
  for (const x of d.drivers.filter((y) => !runByUs(d, y))) {
    const c = x.contract;
    const open = () => openDriver(c.contractId);
    for (const y of c.asked) if (y.status === 'OPEN' && !y.answer) add(`asked:${y.id}`, 'flag', `${x.name} asked Junction to look at ${{ papers: 'the papers', charge: 'a charge', loss: 'their share' }[y.kind] ?? `a ${y.kind}`}`, 'Give your side before we decide', open);
    for (const side of ['given', 'returned']) if (c[side]?.answer && !c[side].answer.agreed) add(`record:${c.contractId}:${side}:${c[side].answer.at}`, 'car', `${x.name} disagrees about ${c.plate}`, c[side].answer.note, open);
    if (passing(x) && c.transfer.state !== 'check') add(`papers:${c.contractId}:${c.transfer.state}:${c.transfer.late}`, 'doc', c.transfer.state === 'missing' ? `${x.name} is missing papers for ${c.plate}` : `Hand over the papers of ${c.plate}`, c.transfer.state === 'missing' ? c.transfer.answer.note : `${x.name} has paid in full · by ${day(c.transfer.dueAt)}`, open, c.transfer.late ? 'risk' : '');
    else if (c.status === 'ACTIVE' && c.toOwnKobo && c.toOwnKobo <= 4 * c.terms.periodKobo) add(`nearly:${c.contractId}`, 'car', `${x.name} is close to owning ${c.plate}`, `${naira(c.toOwnKobo)} left. Get the papers ready`, open);
    if (c.deposit?.state === 'owed') add(`deposit:${c.contractId}:owed`, 'Wallet', `Send ${naira(c.deposit.toReturnKobo)} back to ${x.name}`, 'Junction decided this', open);
    if (c.deposit?.state === 'due') add(`deposit:${c.contractId}`, 'Wallet', `Settle ${x.name}’s deposit`, `${naira(c.deposit.amountKobo)} · ${c.plate}`, open);
  }
  for (const t of d.tickets) {
    const last = t.messages.at(-1);
    if (t.status === 'OPEN' && last.from === t.role) {
      const x = t.direct && active.find((y) => y.driverId === t.userId);
      add(`ticket:${t.id}:${t.messages.length}`, 'inApp', t.direct ? `New message from ${x?.name ?? 'a driver'}` : 'A driver needs help', t.direct ? last.text : t.subject, x && can.edit ? () => talkTo(x) : to('Support'));
    }
  }
  for (const x of active) if (x.contract.notice) add(`notice:${x.contract.contractId}`, 'out', `${x.name} wants to stop driving ${x.contract.plate}`, x.contract.notice.reason, () => openDriver(x.contract.contractId));
  for (const x of active) if (x.contract.arrearsKobo > 0) add(`owed:${x.contract.contractId}`, 'Wallet', justStarted(x) ? `First ${naira(x.contract.arrearsKobo)} due from ${x.name}` : `${x.name} is behind by ${naira(x.contract.arrearsKobo)}`, x.contract.plate, () => openDriver(x.contract.contractId));
  const unpaid = d.awards.filter((a) => !a.paidAt);
  if (unpaid.length) add(`awards:${unpaid.map((a) => a.id)}`, 'flag', `${count(unpaid.length, 'bonus', 'bonuses')} to pay`, naira(unpaid.reduce((n, a) => n + a.amountKobo, 0)), to('Drivers', 'Bonuses'));
  list.push(...documentNotices(side.docs, to(d.company.status === 'VERIFIED' ? 'Settings' : 'Home')));
  for (const v of liveCars(d)) for (const flag of carFlags(d, v).filter((x) => !/reported$/.test(x))) add(`care:${v.id}:${flag}`, 'car', `${v.plate}: ${flag.replace(/^./, (c) => c.toLowerCase())}`, 'Renew it, then update the date', () => openCar(v.id));
  for (const c of side.managed?.cars ?? []) for (const x of c.claims) if (['OFFERED', 'APPROVED'].includes(x.status) && x.totalLoss) add(`loss:${c.plate}:${x.status}`, 'alert', `${c.plate} cannot be repaired`, 'See what the insurer pays', to('Junction service'));
  return list;
}

function answerFault(f) {
  const box = modal(`${f.plate} · ${f.type}`, refresh);
  box.show(`${f.plate} · ${f.type}`, row('From', `${f.driverName}, ${when(f.at)}`), ...faultStep(box, f, async () => box.close()));
}

// Pick a driver first, then the same steps as from their own page.
function recordPayment() {
  const box = modal('Record a payment', refresh);
  const list = activeDrivers(app.data).filter((x) => !runByUs(app.data, x));
  box.show('Who paid you?', ...list.map((x) => menuRow({ icon: 'Account', label: x.name, hint: x.contract.arrearsKobo ? `${justStarted(x) ? 'First payment' : 'Behind by'} ${naira(x.contract.arrearsKobo)}` : `${x.contract.plate} · up to date`,
    onclick: () => box.push('Record a payment', ...payStep(box, x, async () => box.close())) })));
}

// ---- home ----
function setUp(d) {
  const { can } = app;
  const c = d.company;
  const list = liveCars(d);
  const agreement = app.extra.managed.agreement;
  const served = ['managed', 'recruit'].includes(c.usage) || ['REQUESTED', 'OFFERED', 'ACTIVE'].includes(agreement?.status);
  return [
    { title: 'Registered and verified', hint: 'Your documents were checked.', done: true },
    { title: 'Add your cars', hint: list.length ? `${list.length} added` : 'Nothing can happen without a car.', done: list.length > 0, label: 'Add a car', action: can.edit && addCar },
    { title: 'Add photos of each car', hint: 'Drivers choose with their eyes.', done: list.length > 0 && list.every((v) => v.media?.length), label: 'Go to cars', action: () => go('Cars') },
    served
      ? { title: 'Agree terms with our team', hint: agreement?.status === 'ACTIVE' ? 'Agreed.' : agreement?.status === 'OFFERED' ? 'Our terms are ready for you.' : agreement?.status === 'DECLINED' ? `Declined: ${agreement.reason}` : 'Our team is preparing the terms.', done: agreement?.status === 'ACTIVE', label: agreement?.status === 'OFFERED' ? 'Read the terms' : 'See the request', action: () => go('Junction service') }
      : { title: 'Publish your offer to drivers', hint: 'The terms drivers accept when they apply.', done: d.plans.length > 0, label: 'Create an offer', action: can.edit && (() => newPlan()) },
    { title: served && c.usage !== 'recruit' ? 'We place your first driver' : 'Approve your first driver', hint: d.applications.length ? `${d.applications.length} waiting` : 'Applications show here as drivers apply.', done: d.drivers.length > 0, label: 'See applications', action: d.applications.length ? () => go('Drivers', 'Applications') : null },
    { title: 'Add your bank account', hint: 'So you can withdraw your money.', done: !!app.extra.wallet.bank, label: 'Open wallet', action: () => go('Wallet') },
  ];
}

function setUpCard(d) {
  const steps = setUp(d);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done);
  return card(el('div', { className: 'itemhead' }, h2('Finish setting up'), el('span', { className: 'muted', textContent: `${done} of ${steps.length}` })), bar(done, steps.length, 'Set up'),
    el('div', { className: 'nextstep' }, el('div', { className: 'menutext' }, el('strong', { textContent: next.title }), el('span', { className: 'muted', textContent: next.hint })),
      next.action ? button(next.label, next.action, 'compact primary') : null),
    el('details', {}, el('summary', { textContent: 'See every step' }), todoList(steps)));
}

let allShown = false;
function home(d) {
  const { can, extra } = app;
  const r = extra.report;
  const list = liveCars(d);
  const on = activeDrivers(d);
  const todo = waitingFor(d);
  const shown = allShown ? todo : todo.slice(0, 5);
  const open = (which) => () => { showCars(which); go('Cars'); };
  const tile = (label, value, onclick, alert) => el('button', { type: 'button', className: `tile ${alert ? 'alert' : ''}`, onclick }, el('span', { className: 'muted', textContent: label }), el('strong', { textContent: String(value) }));
  const flagged = list.filter((v) => v.offRoad || carFlags(d, v).length).length;
  const payers = on.filter((x) => !runByUs(d, x));
  return [
    pageHead(d.company.name, nameOf(TYPES, d.company.type), badge('Verified', 'approved')),
    el('div', { className: 'homegrid' },
      el('div', {},
        el('section', { className: 'hero' }, p('Received in the last 30 days', 'muted'), el('div', { className: 'money', textContent: naira(r.total.receivedKobo) }), change(r),
          el('p', { className: 'muted', textContent: `${naira(Math.abs(r.total.leftKobo))} ${r.total.leftKobo < 0 ? 'short' : 'left for you'} after fees and costs · ${extra.wallet.balanceKobo < 0 ? `you owe Junction ${naira(-extra.wallet.balanceKobo)}` : `wallet ${naira(extra.wallet.balanceKobo)}`}` })),
        el('div', { className: 'heroactions' }, can.pay && payers.length ? button('Record payment', recordPayment, 'primary') : button('Open wallet', () => go('Wallet'), 'primary'), button('See earnings', () => go('Earnings'))),
        el('section', { className: 'group-box' }, el('header', {}, h2('Needs you now'), el('span', { className: 'count', textContent: String(todo.length) })),
          todo.length ? el('div', { className: 'items' }, ...shown.map((x) => menuRow({ icon: x.icon, label: x.title, hint: x.hint, tone: x.tone, onclick: x.open }))) : empty('Nothing needs you now.'),
          todo.length > 5 ? button(allShown ? 'Show fewer' : `Show all ${todo.length}`, () => { allShown = !allShown; return refresh(); }, 'link') : null)),
      el('div', {},
        setUpCard(d),
        el('section', { className: 'group-box' }, el('header', {}, h2('Your cars now')),
          el('div', { className: 'tiles' }, tile('With a driver', list.filter((v) => v.status === 'ASSIGNED').length, open('out')), tile('Online now', on.filter((x) => x.online).length, () => go('Drivers', 'On contract')),
            tile('Free', list.filter((v) => v.status === 'AVAILABLE' && !v.offRoad).length, open('free')), tile('Need attention', flagged, open('attention'), flagged > 0)),
          on.length ? el('div', { className: 'items' }, ...[...on].sort((a, b) => b.onTrip - a.onTrip || b.online - a.online).slice(0, 4).map((x) => menuRow({ icon: 'car', label: x.name, hint: `${x.contract.plate} · ${nowDoing(x)}`, onclick: () => openDriver(x.contract.contractId) }))) : null),
        r.total.receivedKobo ? card(h2('Received each day'), moneyChart(r)) : null)),
  ];
}

// Built once and kept, so a refresh does not rebuild it under the person's hands.
const kept = {};
function wallet() {
  if (!kept.Wallet) {
    const box = kept.Wallet = el('div', {}, skeleton());
    const draw = () => walletCard(app.token, draw).then((node) => box.replaceChildren(node)).catch((e) => box.replaceChildren(p(e.message, 'error')));
    draw();
  }
  return [moneyTabs('Wallet'), kept.Wallet];
}
const earnings = () => [moneyTabs('Earnings'), kept.Earnings ??= earningsPage()];
// On a phone both live under Money. On a wide screen the side menu lists them.
function moneyTabs(open) {
  const nav = el('nav', { className: 'tabs phoneonly' }, ...['Earnings', 'Wallet'].map((name) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => go(name) });
    b.setAttribute('aria-pressed', String(name === open));
    return b;
  }));
  nav.setAttribute('aria-label', 'Money');
  return nav;
}

// ---- trips ----
const LIVE = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];
const TRIP_STATE = { ACCEPTED: 'Going to pickup', ARRIVED: 'At pickup', IN_PROGRESS: 'On the way', COMPLETED: 'Completed', CANCELLED: 'Cancelled' };
const tripSearch = el('input', { type: 'search', maxLength: 40, placeholder: 'Driver, plate or area' });
tripSearch.setAttribute('aria-label', 'Search trips');
let tripShow = 'all';
function trips() {
  const all = app.extra.orders;
  const is = { all: () => true, live: (o) => LIVE.includes(o.state), done: (o) => o.state === 'COMPLETED', cancelled: (o) => o.state === 'CANCELLED' };
  const names = { all: 'All', live: 'Now', done: 'Completed', cancelled: 'Cancelled' };
  const list = el('div');
  const found = () => {
    const wanted = tripSearch.value.trim().toLowerCase();
    return all.filter((o) => is[tripShow](o) && (!wanted || `${o.driverName} ${o.plate} ${o.from} ${o.to} ${o.id}`.toLowerCase().includes(wanted)));
  };
  const draw = () => {
    list.replaceChildren(table('Trips', ['Trip', 'Driver', 'When', '#Fare', 'Status'], found().map((o) => ({
      id: o.id, icon: o.mode === 'delivery' ? 'doc' : 'car', onclick: () => tripDetail(o),
      cells: [{ text: `${o.from} → ${o.to}`, sub: `${o.km} km` }, { text: o.driverName, sub: o.plate }, { text: when(o.at), sort: o.at }, { text: naira(o.fareKobo), sort: o.fareKobo },
        badge(TRIP_STATE[o.state] ?? words(o.state), is.live(o) ? 'approved' : o.state === 'CANCELLED' ? 'bad' : '')],
    })), all.length ? 'No trip matches.' : 'No trips yet. They appear once your drivers hold your cars and take work.'));
  };
  tripSearch.oninput = draw;
  draw();
  const save = () => downloadCsv('trips.csv', [['Trip', 'Date', 'Driver', 'Plate', 'From', 'To', 'State', 'Km', 'Fare', 'Your share'],
    ...found().map((o) => [o.id, when(o.at), o.driverName, o.plate, o.from, o.to, o.state, o.km, o.fareKobo / 100, o.commissionKobo / 100])]);
  return [pageHead('Trips', 'What your drivers did while they held your cars. Passengers and exact addresses are never shown.', all.length ? button('Download (CSV)', save) : null),
    all.length ? el('div', { className: 'listtools' }, tripSearch, chips('Show', Object.entries(names).map(([id, text]) => [id, `${text} (${all.filter(is[id]).length})`]), tripShow, (id) => { tripShow = id; draw(); })) : null, list,
    all.length >= 200 ? p('These are the latest 200 trips. Earnings counts every trip.', 'muted') : null];
}
function tripDetail(o) {
  modal('Trip', undefined).show(`Trip ${o.id}`, row('From near', o.from), row('To near', o.to), row('Driver', o.driverName), row('Car', o.plate), row('Status', TRIP_STATE[o.state] ?? words(o.state)), row('Booked', when(o.at)),
    row('Distance', `${o.km} km`), row('Fare', naira(o.fareKobo)), o.commissionKobo ? row('Your share', naira(o.commissionKobo)) : null);
}

// ---- Junction service ----
function askService() {
  const box = modal('Junction service', refresh);
  let service = '';
  const note = el('input', { maxLength: 500 });
  box.show('What do you need?', pick('Choose a service', 'service', [['full', USAGES[1][1], USAGES[1][2]], ['recruitment', USAGES[2][1], USAGES[2][2]]], service, (v) => (service = v)),
    ...field('mnote', 'Anything we should know (optional)', note),
    box.act('Send request', async () => {
      need(service, 'Choose a service');
      await send('/v1/company/managed', { service, note: note.value });
      box.show('Request sent', p('Our team will send you the fees and who pays for insurance and repairs. Nothing starts until you accept them.'), box.act('Done', () => box.close(), 'primary'));
    }, 'primary'));
}

const termsOf = (a) => (a.service === 'full'
  ? [row('Service', 'We run your cars: drivers, insurance, repairs and payments'), row('Our fee', `${a.feeBps / 100}% of the money we collect`), row('Insurance and repairs', a.costsBy === 'owner' ? 'You pay them, from what we collect' : 'Junction pays them')]
  : [row('Service', 'We find and screen drivers. You choose and manage them'), row('Our fee', `${naira(a.placementFeeKobo)} for each driver placed`)]);
const answerTerms = (accept, offeredAt) => send('/v1/company/managed', { accept, offeredAt });

function offerCard(a) {
  const no = () => {
    const box = modal('Turn down these terms?', refresh);
    box.show('Turn down these terms?', p('Nothing starts and nothing is owed. You can ask again at any time.'), box.act('Turn down', async () => { await answerTerms(false); box.close(); }, 'danger'), box.act('Cancel', () => box.close(), 'link'));
  };
  const yes = () => {
    const box = modal('Accept these terms?', refresh);
    box.show('Accept these terms?', ...termsOf(a), p(a.service === 'full' ? 'Our team then arranges to collect each car. While we run them, you watch and we act.' : 'We start looking for drivers today.', 'muted'),
      box.act('Accept the terms', async () => { await answerTerms(true, a.offeredAt); box.close(); }, 'primary'), box.act('Cancel', () => box.close(), 'link'));
  };
  return card(h2('Our terms for you'), p(`Sent ${day(a.offeredAt)}`, 'muted'), ...termsOf(a),
    app.can.owner ? el('div', { className: 'actions' }, button('Accept', yes, 'primary'), button('Turn down', no)) : p('Only the owner can answer.', 'muted'));
}

function askToEnd() {
  const box = modal('Ask to end the agreement', refresh);
  const reason = el('input', { maxLength: 200 });
  box.show('Ask to end the agreement', p('Our team finishes any open workshop job, settles the balance and hands your cars back.', 'muted'), ...field('endwhy', 'Why', reason),
    box.act('Send', async () => {
      need(reason.value.trim(), 'Tell us why');
      await send('/v1/company/managed', { end: true, reason: reason.value });
      box.close();
    }, 'danger'));
}

// One car our team runs: its cover, what is due, and every repair with what it cost.
function openManaged(c) {
  const pays = { driver: 'the driver', owner: 'you', junction: 'Junction' };
  modal(c.plate).show(`${c.plate} · ${c.model}`,
    record('Insurance', c.insured ? ['In force', 'approved'] : ['Being arranged', 'pending'], c.insured ? row('Until', day(c.insuredUntil)) : null),
    c.stopped ? p({ unsafe: 'Off the road: not safe to drive.', workshop: 'Off the road: in the workshop.', insurance: 'Off the road until it is insured.' }[c.stopped], 'warn') : null,
    c.stopped && c.driver ? p('The driver is not charged for this time.', 'muted') : null,
    c.claims.length ? h2('Accidents and claims') : null,
    ...c.claims.toReversed().map((x) => record(day(x.at), CLAIM[x.status], p(x.description), x.totalLoss ? p('The insurer says the car cannot be repaired.', 'warn') : null, x.approvedKobo ? row('Insurer pays for', naira(x.approvedKobo)) : null, x.excessKobo ? row(x.excessBy ? `Excess, paid by ${pays[x.excessBy]}` : 'Excess', naira(x.excessKobo)) : null)),
    c.jobs.length ? h2('Service and repairs') : null,
    ...c.jobs.map((j) => record(j.kind === 'service' ? 'Service' : 'Repair', JOB[j.status], p(`${day(j.at)}: ${j.description}`), ...lineRows(j.lines, j.lines.length ? j.quoteKobo : null), j.insurerKobo ? row('Insurer pays', naira(j.insurerKobo)) : null, j.guaranteeUntil > Date.now() ? row('Guaranteed until', day(j.guaranteeUntil)) : null, ...carePhotos(app.token, j.photos))),
    h2('Service plan'), ...scheduleRows(c.service.items));
}
function service() {
  const { agreement: a, statement: s, cars: list, costs = [] } = app.extra.managed;
  const current = ['REQUESTED', 'OFFERED', 'ACTIVE'].includes(a?.status);
  const running = a?.status === 'ACTIVE';
  const head = pageHead('Junction service', 'Let our team run your cars, or find drivers for you.', !current && app.can.owner ? button('Ask for this service', askService, 'primary') : null);
  const steps = [['Ask', 'Tell us what you need.', current], ['Agree the terms', 'We send you the fees and who pays for insurance and repairs.', running], [a?.service === 'recruitment' ? 'We find drivers' : 'We run your cars', a?.service === 'recruitment' ? 'You approve each one.' : 'Drivers, insurance and repairs.', running && (list.length > 0 || s?.driversPlaced > 0)]];
  const money = () => {
    if (a.service !== 'full') return [stats([['Drivers placed', s.driversPlaced], ['You have paid', naira(s.receivedKobo)], ['You owe Junction', naira(s.owedToJunctionKobo), s.owedToJunctionKobo > 0]])];
    return [el('section', { className: 'hero' }, p(s.owedToOwnerKobo < 0 ? 'You owe Junction' : 'Junction owes you', 'muted'), el('div', { className: 'money', textContent: naira(Math.abs(s.owedToOwnerKobo)) })),
      card(h2('How we got there'), row('Collected from drivers', naira(s.collectedKobo)), row(`Our fee, ${a.feeBps / 100}%`, `− ${naira(s.feeKobo)}`), row('Insurance and repairs', a.costsBy === 'owner' ? `− ${naira(s.costsKobo)}` : 'Junction pays'),
        row('Already paid to you', `− ${naira(s.paidKobo)}`), s.receivedKobo ? row('Paid by you', naira(s.receivedKobo)) : null)];
  };
  const moves = s ? [...(s.payments ?? []).map((x) => [x.at, 'Paid to you', x]), ...s.receipts.map((x) => [x.at, 'You paid', x])].sort((x, y) => y[0] - x[0]) : [];
  return [head,
    !a || ['REQUESTED', 'DECLINED', 'WITHDRAWN'].includes(a.status) ? card(h2('How it works'), todoList(steps.map(([title, hint, done]) => ({ title, hint, done })))) : null,
    a?.status === 'DECLINED' ? card(p(`We could not take your last request: ${a.reason}`, 'warn')) : null,
    a?.status === 'REQUESTED' ? card(h2('Your request is with our team'), p('We send you the terms next. Nothing starts until you accept them.', 'muted'),
      app.can.owner ? button('Cancel my request', async () => { await answerTerms(false); await refresh(); }) : null) : null,
    a?.status === 'OFFERED' ? offerCard(a) : null,
    a?.endAsked && running ? p(`You asked to end this agreement on ${day(a.endAsked.at)}. Our team will contact you.`, 'warn') : null,
    a?.status === 'ENDED' ? p(`This agreement ended on ${day(a.endedAt)}: ${a.reason}`, 'warn') : null,
    running && a.service === 'full' && !list.length ? card(h2('Next: hand over your cars'), p('Our team will contact you to collect each car. Money shows here once they start working.', 'muted')) : null,
    ...(s && (a.service !== 'full' || list.length || s.collectedKobo) ? money() : []),
    list.length ? h2(`Cars with our team (${list.length})`) : null,
    list.length ? board(...list.map((c) => card(el('div', { className: 'itemhead' }, el('strong', { textContent: `${c.plate} · ${c.model}` }), badge(...(c.status === 'WRITTEN_OFF' ? ['Written off', 'bad'] : c.status === 'OWNED_BY_DRIVER' ? ['Sold to the driver', 'approved'] : c.stopped ? ['Off the road', 'bad'] : c.driver ? ['Working', 'approved'] : ['Finding a driver', 'pending']))),
      row('Driver', c.driver ?? 'Being recruited'), row('Insurance', c.insured ? `Until ${day(c.insuredUntil)}` : 'Being arranged'), row('Odometer', `${c.odometerKm.toLocaleString('en-NG')} km`),
      row('Next service', `${c.service.dueKm.toLocaleString('en-NG')} km or ${day(c.service.dueAt)}`), button('Insurance, service and repairs', () => openManaged(c), 'compact')))) : null,
    costs.length ? h2('Costs charged to you') : null,
    costs.length ? table('Costs', ['What', 'Car', 'From', 'When', '#Amount'], costs.map((b) => ({ id: b.id, icon: b.kind === 'premium' ? 'umbrella' : 'wrench', onclick: () => modal('Cost').show(b.what, row('Car', b.plate), row('From', b.vendorName), row('Date', day(b.at)), row('Amount', naira(b.amountKobo))),
      cells: [b.what, b.plate, b.vendorName, { text: day(b.at), sort: b.at }, { text: naira(b.amountKobo), sort: b.amountKobo }] })), '') : null,
    moves.length ? card(h2('Payments between us'), ...moves.map(([at, name, x]) => row(`${day(at)} · ${name} · ${x.ref}`, naira(x.amountKobo)))) : null,
    running ? card(h2('What we agreed'), ...termsOf(a), a.acceptedAt ? row('Accepted by you', day(a.acceptedAt)) : null, app.can.owner && !a.endAsked ? button('Ask to end the agreement', askToEnd, 'danger') : null) : null,
  ];
}

// ---- support ----
function support(d) {
  const sos = d.incidents.toReversed();
  const reports = d.disputes.toReversed();
  const tickets = d.tickets.filter((t) => !t.direct);
  const chat = d.tickets.filter((t) => t.direct);
  return [pageHead('Help and safety', 'Alerts, reports and questions from the time your drivers held your cars.'),
    sos.length ? h2('SOS alerts') : null,
    sos.length ? table('SOS alerts', ['Driver', 'Raised by', 'When', 'Status'], sos.map((i) => ({ id: i.id, icon: 'alert', onclick: () => modal('SOS alert').show('SOS alert', row('Driver', i.driverName), row('Raised by', i.raisedBy === 'rider' ? 'The passenger' : `The ${i.raisedBy}`), row('When', when(i.at)), row('Status', words(i.status)), p('Our safety team handles every alert and contacts the people involved. Call 112 if you know someone is in danger.', 'muted')),
      cells: [i.driverName, i.raisedBy === 'rider' ? 'Passenger' : words(i.raisedBy), { text: when(i.at), sort: i.at }, badge(words(i.status), i.status === 'OPEN' ? 'bad' : '')] })), '') : null,
    h2('Questions from drivers'),
    tickets.length ? board(...tickets.map((t) => ticketCard(t, () => app.token, app.load, app.can.edit, app.can.edit))) : empty('No questions. When a driver asks for help it shows here.'),
    chat.length ? h2('Messages with drivers') : null,
    chat.length ? el('div', { className: 'items' }, ...chat.map((t) => {
      const x = d.drivers.find((y) => y.driverId === t.userId);
      return menuRow({ icon: 'chat', label: x?.name ?? 'Driver', hint: t.messages.at(-1).text, onclick: () => (x?.contract.status === 'ACTIVE' && app.can.edit ? talkTo(x) : modal('Messages').show(x?.name ?? 'Messages', ...t.messages.map((m) => p(`${m.from === 'company' ? 'You' : x?.name ?? 'Driver'}: ${m.text}`)))) });
    })) : null,
    reports.length ? h2('Trip reports') : null,
    reports.length ? table('Trip reports', ['Report', 'Driver', 'When', 'Status'], reports.map((x, i) => ({ id: String(i), icon: 'flag', onclick: () => modal('Trip report').show('Trip report', row('About', words(x.reason)), row('Driver', x.driverName), row('From', x.raisedBy === 'rider' ? 'The passenger' : 'The driver'), row('When', when(x.at)), row('Status', words(x.status)), p('Junction decides trip reports and tells both sides.', 'muted')),
      cells: [words(x.reason).replace(/^./, (c) => c.toUpperCase()), x.driverName, { text: when(x.at), sort: x.at }, badge(words(x.status), x.status === 'OPEN' ? 'pending' : '')] })), '') : null,
    menu('Ask us', screenRow({ icon: 'chat', label: 'Ask the assistant', hint: 'Quick answers about using Junction', build: () => assistantPanel(() => app.token) }))];
}

// ---- settings ----
// How this company's cars look on the rider's map.
function brandCard(company) {
  if (company.type === 'dealer' || company.type === 'private_owner') return card(h2('Brand on the map'), p('Your cars are looked after under the Junction brand, so riders see Junction colours.', 'muted'));
  const colour = el('input', { type: 'color', value: company.brand?.color ?? '#1f5fbf' });
  colour.setAttribute('aria-label', 'Brand colour');
  const logo = el('input', { type: 'file', accept: 'image/png,image/jpeg' });
  logo.setAttribute('aria-label', 'Logo');
  const initials = company.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const stage = el('div', { className: 'carstage' });
  let picture = company.brand?.logo ? `/v1/brands/${company.id}/logo?v=${company.brand.logo.id}` : undefined;
  const draw = () => stage.replaceChildren(car3dPicture({ vehicleClass: 'economy', brand: { name: company.name, color: colour.value, letters: initials, logo: picture } }));
  colour.oninput = draw;
  draw();
  return card(h2('Brand on the map'), p('Riders see your cars in this colour with your logo. Use a square logo you own, up to 1 MB.', 'muted'), stage,
    ...(app.can.owner ? [el('p', { className: 'muted', textContent: 'Colour' }), colour, el('p', { className: 'muted', textContent: 'Logo' }), logo, filePreview(logo, { label: 'Logo' }),
      button('Save brand', async () => {
        await send('/v1/company/brand', { color: colour.value });
        if (logo.files[0]) {
          await sendFile('/v1/company/brand/logo', logo.files[0]);
          picture = URL.createObjectURL(logo.files[0]);
          draw();
        }
      }, 'primary')] : [p('Only the owner can change this.', 'muted')]));
}

function settings(d) {
  const c = d.company;
  const mine = c.type === 'private_owner' ? 'Your details' : 'Company details';
  kept.Settings ??= el('div', {},
    menu('Account',
      screenRow({ icon: 'Account', label: mine, hint: c.contactName, build: () => companyDetails(app.token, c, app.can.owner) }),
      screenRow({ icon: 'car', label: 'Brand on the map', hint: 'Colour and logo riders see', build: () => brandCard(c) }),
      screenRow({ icon: 'inApp', label: 'Team and activity', hint: 'Who can sign in, and what they did', build: () => teamCard(app.token) }),
      app.can.owner ? screenRow({ icon: 'Account', label: 'Add a staff member', hint: 'Give someone their own sign-in', build: () => addStaffForm(app.token, () => document.querySelector('dialog.modal')?.close()) }) : null,
      app.can.owner ? screenRow({ icon: 'doc', label: 'System connection', hint: 'API key and webhooks for your fleet software', build: () => connectionScreen(app.token) }) : null),
    documentsCard(app.token, app.can.edit), button('Sign out', signOut));
  return [kept.Settings];
}

// ---- waiting for verification ----
let waitingDocs = null;
function waiting(d, docs) {
  const c = d.company;
  if (c.status === 'REJECTED') {
    return [card(h2('We could not approve you yet'), p(c.reason, 'warn'), p('Fix what is described, replace any document below, then send it again.', 'muted'),
      button('Send for review again', async () => {
        await send('/v1/company/resubmit');
        await app.load();
      }, 'primary')), ...shared()];
  }
  const sent = docs.filter((x) => x.required).every((x) => !['MISSING', 'REJECTED', 'EXPIRED'].includes(x.status));
  return [card(h2('Your registration'), todoList([
    { title: 'Registered', hint: `${nameOf(TYPES, c.type)} · ${nameOf(USAGES, c.usage || 'self')}`, done: true },
    { title: 'Upload your documents', hint: sent ? 'All sent.' : 'See the list below.', done: sent },
    { title: 'Junction checks them', hint: sent ? 'A person is reviewing your details.' : 'Starts once your documents are in.', done: false },
    { title: 'Start earning', hint: c.usage === 'self' ? 'Publish your offer and choose drivers.' : 'We agree the terms with you.', done: false },
  ])), ...shared()];

  function shared() {
    waitingDocs ??= documentsCard(app.token, app.can.edit, 'Your documents');
    const list = liveCars(d);
    return [waitingDocs,
      heading(`Your cars (${list.length})`, app.can.edit && c.status === 'PENDING' ? button('Add a car', addCar) : null),
      list.length ? carBoard(d) : empty('No cars added yet.'),
      button('Sign out', signOut)];
  }
}

// ---- the frame: a side menu on a wide screen, a bar at the bottom of a phone ----
const NAV = [['Home', 'Home'], ['Cars', 'car'], ['Drivers', 'people'], ['Trips', 'Trips'], ['Earnings', 'Earnings', 'Money'], ['Wallet', 'Wallet'], ['Junction service', 'umbrella', 'Help'], ['Support', 'chat'], ['Settings', 'team']];
const TITLES = { Support: 'Help and safety' };
const PHONE = [['Home', 'Home'], ['Cars', 'car'], ['Drivers', 'people'], ['Money', 'Wallet'], ['More', 'list']];
const phoneOf = (tab) => (['Home', 'Cars', 'Drivers'].includes(tab) ? tab : ['Earnings', 'Wallet'].includes(tab) ? 'Money' : 'More');
const openPage = (name) => {
  // These are kept while open, and fresh each time they are opened again.
  delete kept[name];
  return go(name);
};
const more = (d) => [pageHead('More'), menu('', ...NAV.filter(([name]) => phoneOf(name) === 'More').map(([name, pic]) => menuRow({ icon: pic, label: TITLES[name] ?? name, hint: MORE[name](d), onclick: () => openPage(name) })))];
const MORE = { Trips: () => 'What your drivers did', 'Junction service': () => 'Let our team run your cars', Support: (d) => (d.tickets.some((t) => t.status === 'OPEN' && t.messages.at(-1).from === t.role) ? 'Something is waiting for you' : 'Alerts, reports and questions'), Settings: () => 'Details, team, documents and sign out' };

let navKey = '';
function drawNav(d) {
  const waiting = { Drivers: d.applications.length + activeDrivers(d).filter((x) => x.contract.said.length || x.contract.notice).length + d.drivers.filter((x) => passing(x) && !runByUs(d, x) && x.contract.transfer.state !== 'check').length, Cars: liveCars(d).filter((v) => carFlags(d, v).length).length,
    'Junction service': side.managed?.agreement?.status === 'OFFERED' ? 1 : 0, Support: d.incidents.filter((i) => i.status === 'OPEN').length + d.tickets.filter((t) => t.status === 'OPEN' && t.messages.at(-1).from === t.role).length };
  const key = JSON.stringify([app.tab, waiting]);
  if (key === navKey) return;
  navKey = key;
  const pill = (n) => (n ? el('span', { className: 'navcount', textContent: String(n) }) : null);
  $('side').replaceChildren(el('nav', { className: 'navlist', ariaLabel: 'Pages' }, ...NAV.flatMap(([name, pic, group]) => {
    const link = el('a', { href: `#${name.toLowerCase().replaceAll(' ', '-')}`, onclick: (e) => { e.preventDefault(); openPage(name); } }, icon(pic), el('span', { className: 'navname', textContent: TITLES[name] ?? name }), pill(waiting[name]));
    if (name === app.tab) link.setAttribute('aria-current', 'page');
    return [group ? el('span', { className: 'navgroup', textContent: group }) : null, link].filter(Boolean);
  })));
  const here = phoneOf(app.tab);
  $('nav').replaceChildren(el('nav', { className: 'bottomnav', ariaLabel: 'Pages' }, ...PHONE.map(([name, pic]) => {
    const n = name === 'More' ? waiting['Junction service'] + waiting.Support : waiting[name];
    const b = el('button', { type: 'button', onclick: () => openPage(name === 'Money' ? 'Earnings' : name) }, icon(pic), name, pill(n));
    if (name === here) b.setAttribute('aria-current', 'page');
    // The corner arrow goes back to Home, or to More from a page opened there.
    if (app.tab !== 'Home' && name === (here === 'More' && app.tab !== 'More' ? 'More' : 'Home')) backStep(b);
    return b;
  })));
}

const PAGES = { Home: home, Cars: cars, Drivers: drivers, Trips: trips, Earnings: earnings, Wallet: wallet, 'Junction service': service, Support: support, Settings: (d) => [pageHead('Settings'), ...settings(d)], More: more };

// What a page needs beyond the dashboard itself.
async function extras() {
  if (app.tab === 'Home') {
    const [managed, money, report] = await Promise.all([get('/v1/company/managed'), get('/v1/wallet'), monthReport()]);
    return { managed, wallet: { bank: money.bank, balanceKobo: money.balanceKobo }, report };
  }
  if (['Cars', 'Drivers'].includes(app.tab)) return { report: await monthReport() };
  if (app.tab === 'Junction service') return { managed: await get('/v1/company/managed') };
  if (app.tab === 'Trips') return { orders: await get('/v1/company/orders') };
  return {};
}

// These change rarely, so they are not asked for on every refresh.
async function loadSide() {
  if (!app.token) return;
  const ask = (path, old) => get(path).catch(() => old);
  const [docs, managed] = await Promise.all([ask('/v1/documents', side.docs), ask('/v1/company/managed', side.managed)]);
  side = { docs, managed };
  if (app.data) tools?.update(waitingFor(app.data));
}

app.load = async () => {
  const d = await get('/v1/company/dashboard');
  const verified = d.company.status === 'VERIFIED';
  const opened = app.tab;
  const extra = verified ? await extras() : { docs: await get('/v1/documents') };
  if (opened !== app.tab) return; // another page was opened while this one was loading
  Object.assign(app, { data: d, extra });
  if (extra.managed) side.managed = extra.managed;
  Object.assign(app.can, { owner: d.you === 'owner', edit: ['owner', 'manager'].includes(d.you), pay: ['owner', 'finance'].includes(d.you) });
  const news = waitingFor(d);
  tools?.update(news);
  document.body.classList.toggle('owner', verified);
  if (verified) drawNav(d);
  const key = !verified ? `wait:${JSON.stringify([d.company, d.vehicles, extra.docs.map((x) => x.status)])}`
    : ['Settings', 'Wallet', 'Earnings'].includes(app.tab) ? app.tab : `${app.tab}:${app.view}:${allShown}:${JSON.stringify([d, extra, news.map((x) => x.key)])}`;
  render(key, () => {
    if (verified) return PAGES[app.tab](d);
    const c = d.company;
    return [el('div', { className: 'who' }, h2(c.name), badge(c.status === 'PENDING' ? 'Being checked' : 'Not approved', c.status === 'PENDING' ? 'pending' : 'bad')), ...waiting(d, extra.docs)];
  }, verified ? app.tab : 'wait');
};

async function poll() {
  // Do not redraw while someone is filling in a form.
  const typing = document.activeElement?.matches('input, select, textarea');
  if (app.token && !typing) {
    try { await app.load(); } catch (e) {
      if (e.status === 401 || e.status === 404) { app.token = null; localStorage.removeItem('company'); askSignIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 4000);
}

document.body.dataset.view = 'list'; // tables line up on a wide screen and become cards on a phone
$('error').textContent = sessionStorage.getItem('signupNote') ?? '';
sessionStorage.removeItem('signupNote');
if (app.token) {
  tools = headerTools(app.token);
  document.querySelector('.appbar').append(tools.node);
  loadSide();
  setInterval(loadSide, 60_000);
} else askSignIn();
poll();
