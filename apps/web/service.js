// An insurer's or workshop's own desk: only the cars and work assigned to them.
import { ask as confirm, sure } from '/confirm.js';
import { $, api, board, button, card, el, empty, h2, modal, naira, p, panel, render, row, stats, submitOnEnter } from '/common.js';
import { carRecordCard, choices, downloadCsv, field, vendorForm } from '/widgets.js';
import { photoBox } from '/handover.js';
import { CLAIM, COVER, JOB, POLICY, carePhotos, claimFacts, km, lineForm, lineRows, record } from '/care.js';
import { inboxCard, endSession } from '/messaging.js';

let token = sessionStorage.getItem('service');

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
const kobo = (node) => Math.round(Number(node.value) * 100);
const post = async (path, body) => {
  await api(`/v1/service/${path}`, { method: 'POST', token, body });
  await load();
};

async function signOut() {
  await endSession(token);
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
const naira0 = (value = 0) => el('input', { type: 'number', min: 0, inputMode: 'numeric', value: value ? value / 100 : '' });
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};
const iso = (t) => new Date(t + 3_600_000).toISOString().slice(0, 10); // the day in Lagos

// A button whose form opens in a pop-up. build(box) returns the form; send(body) saves it and closes.
const ask = (text, path, build, className = 'compact') => button(text, () => {
  const box = modal(text, () => load().catch((e) => ($('error').textContent = e.message)));
  const send = async (body, pictures) => {
    // Photos first: once the step is done the record may be closed to them.
    await pictures?.send(token, `/v1/service/${path}`, '');
    await api(`/v1/service/${path}`, { method: 'POST', token, body });
    box.close();
  };
  box.show(text, ...build(box, send));
}, className);
// Steps that cannot be taken back ask once more.
const SURE = {
  decline: () => ({ title: 'Decline this work?', text: 'Junction gives it to someone else and sees your reason.', yes: 'Decline' }),
  reject: () => ({ title: 'Turn this claim down?', text: 'Junction and the driver see your reason. The claim closes.', yes: 'Turn it down' }),
  settle: (ref) => ({ title: 'Has the money been sent?', danger: false, glyph: 'Wallet', text: 'The claim is closed as paid.', facts: [['Reference', ref.trim()]], yes: 'Yes, it is sent', no: 'Not yet' }),
};
// One text box and one button.
const oneNote = (text, path, step, label, { hint, className, long = true, action = 'Send' } = {}) => ask(text, path, (box, send) => {
  const note = long ? el('textarea', { maxLength: 300, rows: 3 }) : el('input', { maxLength: 40 });
  return [hint ? p(hint, 'muted') : null, ...field('snote', label, note), box.act(action, async () => {
    need(note.value.trim(), 'Fill in the box first');
    const check = SURE[step]?.(note.value);
    if (check && !(await confirm(check))) return undefined;
    return send({ step, note: note.value });
  }, 'primary')];
}, className);

// ---- insurer ----
const POLICY_NEXT = { REQUESTED: 'Give your price.', PRICED: 'Junction is looking at your price.', ACCEPTED: 'Price accepted. Issue the policy once the premium is recorded as paid.', PAID: 'The premium is paid. Issue the policy now: cover starts then.' };
function policy(x) {
  const path = `policies/${x.id}`;
  const price = (box, send) => {
    const premium = naira0(x.premiumKobo);
    const excess = naira0(x.excessKobo);
    const months = el('input', { type: 'number', min: 1, max: 12, value: x.months ?? 12 });
    return [row('Cover', COVER[x.cover]), x.valueKobo ? row('Value of the car', naira(x.valueKobo)) : null, ...field('sprem', 'Premium, naira', premium), ...field('sexc', 'Excess on each claim, naira', excess), ...field('smon', 'Months of cover', months),
      box.act('Send the price', () => send({ step: 'price', premiumKobo: kobo(premium), excessKobo: kobo(excess), months: Number(months.value) }), 'primary')];
  };
  const change = x.newHolder && !x.newHolder.doneAt;
  const status = change ? ['Change the name', 'pending'] : x.status === 'ACTIVE' && x.endsAt < Date.now() ? ['Ended', ''] : { PRICED: ['Price sent', ''], REQUESTED: ['Give a price', 'pending'], ACCEPTED: ['Waiting for the premium', ''], PAID: ['Issue the policy', 'pending'] }[x.status] ?? POLICY[x.status];
  return record(head(x), status, row('Cover', COVER[x.cover]), x.valueKobo ? row('Value of the car', naira(x.valueKobo)) : null, x.premiumKobo ? row('Premium', naira(x.premiumKobo)) : null, x.premiumKobo ? row('Excess', naira(x.excessKobo ?? 0)) : null,
    x.policyNo ? row(x.policyNo, `${day(x.startsAt)} to ${day(x.endsAt)}`) : null, POLICY_NEXT[x.status] ? p(POLICY_NEXT[x.status], 'muted') : null, ['REFUSED', 'DECLINED'].includes(x.status) ? p(x.history.at(-1).note, 'muted') : null,
    change ? p(`The car is paid for. Put the policy in the name of ${x.newHolder.name}.`) : null,
    el('div', { className: 'actions' }, ...[['REQUESTED', 'PRICED'].includes(x.status) ? ask(x.status === 'PRICED' ? 'Change the price' : 'Give a price', path, price, 'compact primary') : null,
      ['REQUESTED', 'PRICED'].includes(x.status) ? oneNote('Decline', path, 'decline', 'Reason', { className: 'compact danger' }) : null,
      x.status === 'PAID' ? ask('Issue the policy', path, (box, send) => {
        const number = el('input', { maxLength: 40 });
        return [p(`${x.months} months of cover start now, or when the current policy ends.`, 'muted'), ...field('spol', 'Policy number', number), box.act('Issue it', async () => ((await confirm({ title: 'Start this cover?', danger: false, glyph: 'shield', text: 'The car is insured from now and Junction is told.', facts: [['Policy number', number.value.trim() || 'Missing'], ['Months', x.months]], yes: 'Issue the policy' })) ? send({ step: 'issue', policyNo: number.value }) : undefined), 'primary')];
      }, 'compact primary') : null,
      change ? button('The name is changed', async () => ((await confirm({ title: 'Is the policy in the new name?', danger: false, glyph: 'shield', facts: [['New holder', x.newHolder.name]], yes: 'Yes, it is changed', no: 'Not yet' })) ? post(path, { step: 'change_name' }) : undefined), 'compact primary') : null].filter(Boolean)));
}

function claim(x) {
  const path = `claims/${x.id}`;
  const is = (...list) => list.includes(x.status);
  const offer = (box, send) => {
    const type = choices([['repair', 'It can be repaired'], ['loss', 'It cannot be repaired']]);
    const most = naira0();
    const excess = naira0(d0.policies.find((y) => y.id === x.policyId)?.excessKobo ?? 0);
    const note = el('input', { maxLength: 200 });
    const pictures = photoBox('Your report or photos (optional)', 'cphotos');
    return [...(x.covers === 'own' ? field('stype', 'The car', type) : []), ...field('smost', 'Amount you approve, naira', most), ...field('sless', 'Less the excess, naira', excess), ...field('soffer', 'Note (optional)', note), ...pictures.nodes,
      box.act('Send the offer', async () => {
        const loss = x.covers === 'own' && type.value === 'loss';
        if (!(await confirm({ title: 'Send this offer?', danger: loss, text: loss ? 'You are writing the car off. It leaves the road for good if Junction accepts.' : 'Junction can accept it at once.', facts: [['You approve', naira(kobo(most) || 0)], ['Less the excess', naira(kobo(excess) || 0)], ['You pay', naira(Math.max(0, (kobo(most) || 0) - (kobo(excess) || 0)))]], yes: 'Send the offer' }))) return undefined;
        return send({ step: 'offer', approvedKobo: kobo(most), excessKobo: kobo(excess), totalLoss: loss, note: note.value }, pictures);
      }, 'primary')];
  };
  const status = { SUBMITTED: ['New', 'pending'], ASSESSING: ['Being looked at', 'pending'], INFO_NEEDED: ['Waiting for Junction', ''], OFFERED: ['Offer sent', ''], APPROVED: ['Offer accepted. Pay it', 'pending'], SETTLED: ['Paid', 'approved'] }[x.status] ?? CLAIM[x.status];
  return record(`Claim · ${head(x)}`, status, OPEN.includes(x.status) ? p(`${x.late ? 'This was due by' : 'Settle by'} ${day(x.settleBy)}`, x.late ? 'warn' : 'muted') : null, ...claimFacts(x),
    x.driver ? row('Driver', [x.driver.name, x.driver.phone].filter(Boolean).join(' · ')) : null, x.visitAt ? row('Inspection', day(x.visitAt)) : null, is('ASSESSING', 'WITHDRAWN', 'REJECTED') && x.history.at(-1).note ? p(`Latest: ${x.history.at(-1).note}`, 'muted') : null, ...carePhotos(token, x.photos),
    el('div', { className: 'actions' }, ...[is('SUBMITTED') ? ask('Start', path, (box, send) => {
      const visit = el('input', { type: 'date', min: iso(Date.now()) });
      return [p('The driver is told to keep the car as it is until you have seen it.', 'muted'), ...field('svisit', 'Day you inspect the car (optional)', visit), box.act('Start', () => send({ step: 'assess', visitOn: visit.value || undefined }), 'primary')];
    }, 'compact primary') : null,
    is('ASSESSING') ? ask('Make an offer', path, offer, 'compact primary') : null,
    is('SUBMITTED', 'ASSESSING') ? oneNote('Ask a question', path, 'ask', 'What you need', { hint: 'Such as a police report, licence or repair estimate.' }) : null,
    is('APPROVED') ? oneNote('Record the payment', path, 'settle', 'Payment reference', { action: 'Record it', className: 'compact primary', long: false, hint: x.covers === 'own' && !x.totalLoss ? 'Pay the workshop your part of the repair first.' : 'Send the money first.' }) : null,
    is('SUBMITTED', 'ASSESSING', 'INFO_NEEDED') ? oneNote('Turn it down', path, 'reject', 'Reason, which Junction and the driver see', { className: 'compact danger' }) : null].filter(Boolean)));
}
const OPEN = ['SUBMITTED', 'ASSESSING', 'INFO_NEEDED', 'OFFERED', 'APPROVED'];

// ---- workshop ----
function job(x) {
  const path = `jobs/${x.id}`;
  const is = (...list) => list.includes(x.status);
  const quote = (box, send) => {
    const lines = lineForm(x.lines);
    const visit = el('input', { type: 'date', min: iso(Date.now()), value: iso(Math.max(x.visitAt, Date.now())) });
    const note = el('input', { maxLength: 300 });
    return [p(x.description), ...lines.nodes, ...field('sday', 'Day you can take the car', visit), ...field('sqnote', 'Note (optional)', note), box.act('Send the price', () => send({ step: 'quote', lines: lines.read(), visitOn: visit.value, note: note.value }), 'primary')];
  };
  const extra = (box, send) => {
    const lines = lineForm();
    const why = el('textarea', { maxLength: 300, rows: 2 });
    return [p('Do not start it before Junction answers.', 'muted'), ...field('swhy', 'What you found', why), ...lines.nodes, box.act('Ask Junction', () => {
      need(why.value.trim(), 'Say what you found');
      return send({ step: 'extra', lines: lines.read(), note: why.value });
    }, 'primary')];
  };
  const done = (box, send) => {
    const work = el('textarea', { maxLength: 500, rows: 3 });
    const reading = el('input', { type: 'number', inputMode: 'numeric', min: x.car.odometerKm ?? 0 });
    const days = el('input', { type: 'number', min: 0, max: 730, value: 30 });
    const invoice = el('input', { maxLength: 40 });
    const pictures = photoBox('Photos of the work and the old parts', 'jphotos');
    return [...field('swork', 'What you did', work), ...field('sodo', 'Odometer now, km', reading), ...field('sguar', 'Guarantee, days', days), ...field('sinv', 'Invoice number (optional)', invoice), ...pictures.nodes, box.act('The work is finished', () => {
      need(work.value.trim() && reading.value, 'Say what you did and give the odometer');
      return send({ step: 'done', note: work.value, odometerKm: Number(reading.value), guaranteeDays: Number(days.value), invoiceNo: invoice.value }, pictures);
    }, 'primary')];
  };
  const status = { REQUESTED: ['Give a price', 'pending'], QUOTED: ['Price sent', ''], APPROVED: ['Go ahead', 'pending'], IN_WORKSHOP: ['With you', 'pending'], DONE: ['Junction is checking', ''] }[x.status] ?? JOB[x.status];
  return record(`${x.kind === 'service' ? 'Service' : 'Repair'} · ${head(x)}`, x.extra ? ['Extra work asked for', ''] : status, p(x.description), x.guaranteeOf ? p('This is under your guarantee, so there is no charge.', 'warn') : null, is('REQUESTED', 'QUOTED', 'APPROVED') ? row('Day', day(x.visitAt)) : null,
    x.driver && !is('REQUESTED', 'QUOTED') ? row('Driver', [x.driver.name, x.driver.phone].filter(Boolean).join(' · ')) : null, x.car.odometerKm !== null ? row('Odometer', km(x.car.odometerKm)) : null, ...lineRows(x.lines, x.quoteKobo || null),
    x.extra ? p(`You asked for ${naira(x.extra.amountKobo)} more: ${x.extra.note}`) : null, x.insurerKobo ? row('The insurer pays you', naira(x.insurerKobo)) : null, x.billedKobo ? row('Junction pays you', `${naira(x.billedKobo)} less our fee`) : null, x.guaranteeUntil ? row('Your guarantee ends', day(x.guaranteeUntil)) : null,
    is('IN_WORKSHOP', 'CANCELLED') && x.history.at(-1).status !== 'EXTRA_ASKED' && x.history.at(-1).note ? p(`Junction: ${x.history.at(-1).note}`, 'warn') : null, ...carePhotos(token, x.photos),
    el('div', { className: 'actions' }, ...[is('REQUESTED', 'QUOTED') ? ask(is('QUOTED') ? 'Change the price' : 'Give a price', path, quote, 'compact primary') : null, is('REQUESTED', 'QUOTED') ? oneNote('Decline', path, 'decline', 'Reason', { className: 'compact danger' }) : null,
      is('APPROVED') ? button('The car is here', async () => ((await confirm({ title: `Is ${x.car.plate} with you?`, danger: false, glyph: 'wrench', text: 'The driver’s rent stops while you work on it.', yes: 'Yes, it is here', no: 'Not yet' })) ? post(path, { step: 'start' }) : undefined), 'compact primary') : null,
      is('IN_WORKSHOP') && !x.extra ? ask('Finish the work', path, done, 'compact primary') : null, is('IN_WORKSHOP') && !x.extra ? ask('Ask for extra work', path, extra) : null].filter(Boolean)));
}
let d0 = null; // the last answer from the server, for forms that need more than their own record

// What needs this partner comes first, then what is running, then what is over.
const TURN = ['REQUESTED', 'PAID', 'SUBMITTED', 'ASSESSING', 'APPROVED', 'IN_WORKSHOP'];
const OVER = ['ACTIVE', 'DECLINED', 'REFUSED', 'SETTLED', 'REJECTED', 'WITHDRAWN', 'CONFIRMED', 'CANCELLED'];
const rank = (x) => (TURN.includes(x.status) || (x.newHolder && !x.newHolder.doneAt) ? 0 : OVER.includes(x.status) ? 2 : 1);
const waitingStat = (d) => {
  const n = (d.kind === 'insurer' ? [...d.policies, ...d.claims] : d.jobs).filter((x) => rank(x) === 0).length;
  return ['Waiting for you', n, n > 0];
};
const inOrder = (list) => [...list].sort((m, n) => rank(m) - rank(n));

const TABS = ['Home', 'Work', 'Vehicles', 'Money', 'Report', 'Profile'];
let tab = TABS[0];

const PAGES = {
  Home: (d) => [
    stats([waitingStat(d), ['Cars assigned to you', d.cars.length], ['Junction owes you', naira(d.money.owedKobo)], d.kind === 'insurer' ? ['Claims', d.claims.length] : ['Jobs', d.jobs.length]]),
    d.status === 'PENDING' ? p('Junction has not approved your account yet. Finish the steps below; cars are sent to you once approved.', 'warn') : null,
    board(card(h2('Getting set up'), ...d.checklist.map((x) => row(x.step, x.done ? '✓ Done' : 'Not yet'))), inboxCard(token)),
  ],
  Work: (d) => [board(...(d.kind === 'insurer'
    ? [panel('Cover requests and policies', inOrder(d.policies).map(policy), 'No cover requests yet.'), panel('Claims', inOrder(d.claims).map(claim), 'No claims.')]
    : [panel('Jobs', inOrder(d.jobs).map(job), 'No jobs yet. Work we send you appears here.')]))],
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
  d0 = d;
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
    button('Sign out', sure({ title: 'Sign out?', text: 'You need your portal key to come back.', yes: 'Sign out', no: 'Stay', danger: false, glyph: 'Account' }, signOut)),
  ]);
}

async function poll() {
  // Do not redraw while someone is typing.
  if (token && !document.querySelector('dialog.modal') && !document.activeElement?.matches('input, select, textarea')) {
    try { await load(); } catch (e) {
      if (e.status === 401) { token = null; sessionStorage.removeItem('service'); signIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 4000);
}

if (!token) signIn();
poll();
