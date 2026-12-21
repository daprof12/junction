// An insurer's or workshop's own desk: only the cars and work assigned to them.
import { $, api, board, button, card, el, empty, h2, naira, p, panel, render, row, stats, submitOnEnter } from '/common.js';
import { carRecordCard, downloadCsv, field, vendorForm } from '/widgets.js';
import { inboxCard, pushOff } from '/messaging.js';

let token = sessionStorage.getItem('service');

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
const words = (s) => String(s).toLowerCase().replaceAll('_', ' ');
const input = (placeholder, props = {}) => {
  const node = el('input', { placeholder, maxLength: 500, ...props });
  node.setAttribute('aria-label', placeholder);
  return node;
};
const kobo = (node) => Math.round(Number(node.value) * 100);
const post = async (path, body) => {
  await api(`/v1/service/${path}`, { method: 'POST', token, body });
  await load();
};

async function signOut() {
  await pushOff(token);
  sessionStorage.removeItem('service');
  location.reload();
}

function signIn() {
  render('signin', () => {
    const name = el('input', { autocomplete: 'organization' });
    const key = el('input', { type: 'password', autocomplete: 'off' });
    const box = submitOnEnter(card(h2('Sign in'), p('Junction operations gives you a portal key when your company is added.', 'muted'),
      ...field('sname', 'Company name', name), ...field('skey', 'Portal key', key),
      button('Sign in', async () => {
        token = (await api('/v1/service/session', { method: 'POST', body: { name: name.value, key: key.value.trim() } })).token;
        sessionStorage.setItem('service', token);
        await load();
      }, 'primary')));
    box.classList.add('narrow');
    return [box];
  });
}

const head = (x) => `${x.car.plate} · ${x.car.model}`;

function policy(x) {
  const number = input(`Policy number for ${x.car.plate}`, { maxLength: 40 });
  const premium = input(`Premium for ${x.car.plate}, naira`, { type: 'number', min: 0 });
  const months = input(`Months of cover for ${x.car.plate}`, { type: 'number', min: 1, max: 12, value: 12 });
  const reason = input(`Reason for declining ${x.car.plate}`);
  return card(h2(head(x)), p(`${words(x.cover)} cover · ${words(x.status)}`, x.status === 'REQUESTED' ? 'warn' : 'muted'),
    x.status === 'ACTIVE' ? row(x.policyNo, `${day(x.startsAt)} to ${day(x.endsAt)} · ${naira(x.premiumKobo)}`) : null,
    ...(x.status === 'REQUESTED' ? [number, premium, months,
      button('Issue policy', () => post(`policies/${x.id}`, { accept: true, policyNo: number.value, premiumKobo: kobo(premium), months: Number(months.value) }), 'primary'),
      reason, button('Decline', () => post(`policies/${x.id}`, { accept: false, note: reason.value }), 'danger')] : []));
}

function claim(x) {
  const approved = input(`Approved amount for ${x.car.plate}, naira`, { type: 'number', min: 0 });
  const excess = input(`Excess for ${x.car.plate}, naira`, { type: 'number', min: 0 });
  const note = input(x.status === 'APPROVED' ? `Payment reference for ${x.car.plate}` : `Note or reason for ${x.car.plate}`);
  const act = (step) => post(`claims/${x.id}`, { step, note: note.value, approvedKobo: kobo(approved), excessKobo: kobo(excess) });
  const open = !['REJECTED', 'SETTLED'].includes(x.status);
  const assessing = x.status === 'ASSESSING';
  return card(h2(`Claim · ${head(x)}`), p(`${day(x.incidentAt)} · ${x.description}`),
    p(`${words(x.status)}${x.approvedKobo ? ` · ${naira(x.approvedKobo)}, excess ${naira(x.excessKobo)}` : ''}`, open ? 'warn' : 'muted'),
    assessing ? approved : null, assessing ? excess : null, open ? note : null,
    x.status === 'SUBMITTED' ? button('Start assessment', () => act('assess'), 'primary') : null,
    assessing ? button('Approve claim', () => act('approve'), 'primary') : null,
    x.status === 'APPROVED' ? button('Mark settled', () => act('settle'), 'primary') : null,
    x.status === 'SUBMITTED' || assessing ? button('Reject claim', () => act('reject'), 'danger') : null);
}

function job(x) {
  const price = input(`Quote for ${x.car.plate}, naira`, { type: 'number', min: 0 });
  const note = input(`Notes on ${x.car.plate}`);
  const odo = input(`Odometer of ${x.car.plate}, km`, { type: 'number', min: 0 });
  const act = (step) => post(`jobs/${x.id}`, { step, note: note.value, amountKobo: kobo(price), odometerKm: Number(odo.value) });
  const quoting = ['REQUESTED', 'QUOTED'].includes(x.status);
  return card(h2(`${words(x.kind)} · ${head(x)}`), p(x.description), p(words(x.status), 'warn'),
    x.quoteKobo ? row('Your quote', naira(x.quoteKobo)) : null,
    x.driver ? row('Driver', `${x.driver.name}${x.driver.phone ? ` · ${x.driver.phone}` : ''}`) : null,
    ...(quoting ? [price, note, button('Send quote', () => act('quote'), 'primary'), button('Decline job', () => act('decline'), 'danger')] : []),
    x.status === 'APPROVED' ? button('Car received, start work', () => act('start'), 'primary') : null,
    ...(x.status === 'IN_WORKSHOP' ? [odo, note, button('Work finished', () => act('done'), 'primary')] : []),
    x.status === 'DONE' ? p('Waiting for Junction to check the work.', 'muted') : null);
}

const TABS = ['Home', 'Work', 'Vehicles', 'Money', 'Report', 'Profile'];
let tab = TABS[0];

const PAGES = {
  Home: (d) => [
    stats([['Cars assigned to you', d.cars.length], ['Junction owes you', naira(d.money.owedKobo)], d.kind === 'insurer' ? ['Claims', d.claims.length] : ['Jobs', d.jobs.length]]),
    d.status === 'PENDING' ? p('Junction has not approved your account yet. Finish the steps below; cars are sent to you once approved.', 'warn') : null,
    board(card(h2('Getting set up'), ...d.checklist.map((x) => row(x.step, x.done ? '✓ Done' : 'Not yet'))), inboxCard(token)),
  ],
  Work: (d) => [board(...(d.kind === 'insurer'
    ? [panel('Cover requests and policies', d.policies.map(policy), 'No cover requests yet.'), panel('Claims', d.claims.map(claim), 'No claims.')]
    : [panel('Jobs', d.jobs.map(job), 'No jobs yet. Work we send you appears here.')]))],
  Vehicles: (d) => [d.vehicles.length ? card(...d.vehicles.map(carRecordCard)) : empty('No cars assigned yet.')],
  Money: (d) => [
    stats([['Billed', naira(d.money.billedKobo)], ['Junction fee', naira(d.money.feeKobo)], ['Paid to you', naira(d.money.paidKobo)], ['Still owed', naira(d.money.owedKobo)]]),
    p(`Junction keeps ${d.feeBps / 100}% of each bill. No money is moved in this app; payments are recorded here.`, 'muted'),
    board(panel('Bills', d.bills.map((b) => card(row(`${b.plate} · ${b.what}`, naira(b.payableKobo)), p(`Billed ${naira(b.amountKobo)} · fee ${naira(b.commissionKobo ?? 0)}`, 'muted'),
      p(b.paidAt ? `Paid ${day(b.paidAt)} · ${b.ref}` : `Due ${day(b.dueAt)}${b.overdue ? ' · overdue' : ''}`, b.overdue ? 'warn' : 'muted'))), 'No bills yet.')),
  ],
  Report: (d) => [
    card(h2('Performance'), ...d.report.map(([label, n]) => row(label, String(n ?? '—'))),
      button('Download report (CSV)', () => downloadCsv('junction-report.csv', [['Measure', 'Value'], ...d.report, [], ['Plate', 'What', 'Billed', 'Fee', 'Payable', 'Paid on', 'Reference'],
        ...d.bills.map((b) => [b.plate, b.what, b.amountKobo / 100, (b.commissionKobo ?? 0) / 100, b.payableKobo / 100, b.paidAt ? day(b.paidAt) : '', b.ref])]))),
  ],
  Profile: (d) => [card(h2('Your business'), ...vendorForm(d, { kind: d.kind, choices: d.serviceChoices, maxFeeBps: 0, bank: true }, (values) => button('Save changes', async () => {
    await post('profile', values());
    $('error').textContent = '';
  }, 'primary')))],
};

async function load() {
  const d = await api('/v1/service/overview', { token });
  // The form is only rebuilt when what it holds changes, so typing is not lost.
  const key = tab === 'Profile' ? [tab, d.bank, d.regNo, d.licenceNo, d.contactName, d.phone, d.email, d.address, d.state, d.services] : [tab, d];
  render(JSON.stringify(key), () => [
    el('div', { className: 'who' }, el('h2', { textContent: d.name }), el('span', { className: 'badge', textContent: d.kind === 'insurer' ? 'Insurer' : 'Workshop' })),
    el('nav', { className: 'tabs' }, ...TABS.map((name) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => { tab = name; load(); } });
      b.setAttribute('aria-pressed', String(name === tab));
      return b;
    })),
    ...PAGES[tab](d).filter(Boolean),
    button('Sign out', signOut),
  ]);
}

async function poll() {
  // Do not redraw while someone is typing.
  if (token && !document.activeElement?.matches('input, select, textarea')) {
    try { await load(); } catch (e) {
      if (e.status === 401) { token = null; sessionStorage.removeItem('service'); signIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 4000);
}

if (!token) signIn();
poll();
