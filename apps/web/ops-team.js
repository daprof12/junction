// The operations desk's people screens: user accounts and their records, wallets, and the team.
import { sure } from '/confirm.js';
import { api, button, el, menuRow, naira, p, row } from '/common.js';
import { downloadCsv, field } from '/widgets.js';
import { badge, between, confirmed, dateBoxes, day, facts, filePane, filterBar, footbar, headline, input, matchForm, part, placeBoxes, popup, secret, select, step, tabbed, table, tableSection, tick, tiles, toast, when, withReason, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const KIND = { rider: 'Passenger', driver: 'Driver', company: 'Company or owner', staff: 'Team member' };
const ICON = { rider: 'Account', driver: 'car', company: 'building', staff: 'team' };
const signed = (n) => `${n < 0 ? '−' : ''}${naira(Math.abs(n))}`;

// A list inside a record. Left out when the viewer's role does not cover it.
const records = (title, list, line, whenEmpty) => (list ? part(`${title} (${list.length})`, ...(list.length ? list.map(line) : [p(whenEmpty, 'muted')])) : null);
const activityLine = (a) => row(`${a.action} ${a.kind}${a.detail ? ` · ${a.detail}` : ''}${a.reason ? ` · ${a.reason}` : ''}`, `${when(a.at)} · ${a.by}`);

function recordView(sheet, token, u, review, may, go) {
  const file = (d) => step(sheet, 'Open file', () => [filePane(token, d.file), d.status === 'PENDING' && review ? review(d) : null], 'link');
  return tabbed([
    ['Overview', [facts(['Phone', u.phone ?? 'None'], u.email ? ['Email', u.email] : null, u.emergency ? ['Emergency contact', u.emergency] : null, u.joinedAt ? ['Joined', day(u.joinedAt)] : null,
      u.region ? ['Location', [u.area, u.region].filter(Boolean).join(', ')] : null, u.kind === 'driver' ? ['Vehicle', u.plate || 'None yet'] : null,
      u.kind === 'driver' && u.missing?.length ? ['Still needed', u.missing.join(', ')] : null, u.kind === 'company' ? ['Contact', u.contactName] : null,
      u.regNo ? ['CAC number', u.regNo] : null, u.wallet ? ['Wallet balance', signed(u.wallet.balanceKobo)] : null),
    records('Cars', u.vehicles, (v) => row([v.plate, v.make, v.model].filter(Boolean).join(' '), words(v.status)), 'No cars listed.'),
    records('Their team', u.team, (m) => row(`${m.name ?? m.phone} · ${m.staffRole}`, m.phone), 'Only the owner.'),
    records('Driver contracts', u.contracts, (c) => row(`${c.driverName} · ${c.plate} · ${words(c.terms.type)} · ${words(c.status)}`, `paid ${naira(c.paidKobo)} · owes ${naira(c.arrearsKobo)}`), 'No contracts.')]],
    ['Trips', [records(u.kind === 'company' ? 'Trips by their drivers' : 'Trips', u.history, (t) => (t.order && may('safety')
      ? menuRow({ icon: 'Trips', label: `${t.from} → ${t.to}`, hint: `${when(t.at)} · ${words(t.state)}`, end: el('strong', { textContent: naira(t.fareKobo) }), onclick: () => go('Trips', t.order) })
      : row(`${when(t.at)} · ${t.from ? `${t.from} → ${t.to}` : `${t.driverName} · ${t.plate}`} · ${words(t.state)}`, naira(t.fareKobo))), 'No trips yet.')]],
    ['Money', [u.wallet ? el('div', { className: 'actions' }, button('Open wallet', () => go('Wallets', `${u.kind}:${u.id}`))) : null, records('Wallet history', u.wallet?.lines, (l) => row(`${day(l.at)} · ${l.note || words(l.type)}${l.status && l.status !== 'DONE' ? ` (${words(l.status)})` : ''}`, signed(l.amountKobo)), 'No money has moved.')]],
    ['Documents', [records('Documents', u.documents, (d) => el('div', { className: 'docline' }, row(d.label, words(d.status)), d.file ? file(d) : null), 'None.')]],
    ['Support', [records('Support requests', u.tickets, (t) => row(`${day(t.at)} · ${t.subject}`, words(t.status)), 'None.'),
      records('Trip reports', u.disputes, (d) => row(`${day(d.at)} · ${words(d.reason)}`, words(d.status)), 'None.'),
      records('SOS alerts', u.alerts, (a) => row(when(a.at), words(a.status)), 'None.')]],
    ['Activity', [records('What their company team did', u.companyActivity, (a) => row(`${a.by} · ${words(a.action.replaceAll('/', ' '))}`, when(a.at)), 'Nothing yet.'),
      records('Actions on this account', u.activity, activityLine, 'Nothing recorded.'),
      records('What they did', u.records, activityLine, 'Nothing recorded.')]],
  ]);
}

const REJECT_REASONS = ['Documents are missing', 'Details do not match the documents', 'We could not confirm the business'];
const SUSPEND_REASONS = ['Safety complaint under review', 'Suspected fraud', 'Expired documents', 'Unpaid balance'];

export async function usersScreen(token, may, go = () => {}) {
  const list = el('div');
  let page = 0;

  const open = (u) => popup(u.name, async (sheet) => {
    const record = await api(`/v1/admin/users/${u.kind}/${u.id}`, { token });
    const post = async (path, body, done) => {
      await api(path, { method: 'POST', token, body });
      toast(done);
      await search();
      open(u);
    };
    const s = record.suspended;
    const waiting = u.kind === 'company' ? record.status === 'PENDING' : u.kind === 'driver' && !record.verified;
    const state = s ? badge('Suspended', 'bad') : u.kind === 'rider' ? badge('Active', 'approved') : badge(waiting ? 'Waiting for checks' : record.verified ? 'Verified' : 'Not approved', record.verified ? 'approved' : 'pending');
    const review = (approve, reason = '') => post('/v1/admin/review', { kind: u.kind, id: u.id, approve, reason }, `${u.name} ${approve ? 'approved' : 'rejected'}`);
    let match = null;
    let cars = [];
    if (u.kind === 'driver' && record.hasVehicle === false && may('fleet')) {
      const matching = await api('/v1/admin/matching', { token });
      cars = matching.cars;
      match = matching.drivers.find((d) => d.id === u.id);
    }
    const documentReview = may('verify') ? (d) => footbar(
      withReason(sheet, 'Reject', { note: 'They see this reason and are asked to upload it again.', reasons: ['The photo is not clear', 'The document has expired', 'This is the wrong document'] },
        (reason) => post(`/v1/admin/documents/${d.file.id}`, { approve: false, reason }, `${d.label} rejected`)),
      sheet.act('Approve', sure({ title: 'Approve this document?', danger: false, text: `You checked that the ${d.label.toLowerCase()} is real, readable and in date.`, yes: 'Approve' }, () => post(`/v1/admin/documents/${d.file.id}`, { approve: true }, `${d.label} approved`)), 'primary')) : null;
    return [headline(KIND[u.kind], state),
      s ? p(`Suspended ${day(s.at)} by ${s.by}: ${s.reason}`, 'warn') : null,
      el('div', { className: 'actions' }, may('messages') ? sendMessageButton(token, u) : null,
        record.phone ? el('a', { className: 'button compact', href: `tel:${record.phone}`, textContent: 'Call' }) : null,
        match ? step(sheet, match.offered ? 'Change the car offered' : 'Give a car', () => matchForm(sheet, match, cars, (body) => post(`/v1/admin/matching/${u.id}`, body, `Offer sent to ${u.name}`)), 'compact') : null),
      recordView(sheet, token, record, documentReview, may, go),
      footbar(
        may('suspend') && !s ? withReason(sheet, 'Suspend', { note: `${u.name} is signed out and cannot use Junction until you restore the account. They see this reason.`, reasons: SUSPEND_REASONS, yes: 'Suspend account' },
          (reason) => post(`/v1/admin/users/${u.kind}/${u.id}`, { suspend: true, reason }, `${u.name} suspended`)) : null,
        may('suspend') && s ? sheet.act('Restore account', sure({ title: `Restore ${u.name}?`, danger: false, text: 'They can sign in and use Junction again at once.', yes: 'Restore account' }, () => post(`/v1/admin/users/${u.kind}/${u.id}`, { suspend: false, reason: '' }, `${u.name} restored`)), 'primary') : null,
        waiting && may('verify') ? withReason(sheet, 'Reject', { note: 'They see this reason and can send their details again.', reasons: REJECT_REASONS }, (reason) => review(false, reason)) : null,
        waiting && may('verify') ? sheet.act('Approve', sure({ title: `Approve ${u.name}?`, danger: false, text: 'You checked who they are and their papers. They can start at once.', yes: 'Approve' }, () => review(true)), 'primary') : null)];
  });

  let asked = 0;
  async function search() {
    const mine = ++asked;
    const found = await api(`/v1/admin/users?${filters.query({ page })}`, { token });
    if (mine !== asked) return; // a later search has started
    page = found.page;
    filters.states(found.states);
    list.replaceChildren(table('Users', ['Name', 'Account', 'Phone', 'Location', '#Trips or cars', 'Joined', 'Status'], found.users.map((u) => ({
      id: u.id, icon: ICON[u.kind], onclick: () => open(u),
      cells: [{ text: u.name, sub: u.plate }, KIND[u.kind], u.phone ?? '', [u.area, u.region].filter(Boolean).join(', '),
        u.kind === 'company' ? `${u.cars} ${u.cars === 1 ? 'car' : 'cars'}` : `${u.trips} ${u.trips === 1 ? 'trip' : 'trips'}`, u.joinedAt ? day(u.joinedAt) : '',
        u.suspended ? badge('Suspended', 'bad') : u.kind === 'rider' ? badge('Active', 'approved') : badge(u.verified ? 'Verified' : 'Not verified', u.verified ? 'approved' : 'pending')],
    })), filters.any() ? 'No account matches these filters.' : 'No accounts yet.', { page, size: found.size, total: found.total, go: (to) => { page = to; search(); } }));
  }
  const filters = filterBar(() => { page = 0; return search(); }, {
    q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name, phone or plate' }),
    kind: select('Account type', [['', 'All accounts'], ['rider', 'Passengers'], ['driver', 'Drivers'], ['company', 'Companies and car owners']]),
    status: select('Status', [['', 'Any status'], ['verified', 'Verified'], ['unverified', 'Not verified'], ['suspended', 'Suspended']]), ...placeBoxes(),
    from: input('Joined from', { type: 'date' }), to: input('Joined to', { type: 'date' }),
  });
  await search();
  const root = el('div', {}, filters.node, list);
  // Opens any account, named as "driver:id". The bell gives only an id, which the list can answer.
  root.openRecord = async (record) => {
    const [kind, id] = record.split(':');
    if (!id) return document.querySelector(`#screen [data-record="${CSS.escape(record)}"]`)?.click();
    const { name, phone } = await api(`/v1/admin/users/${kind}/${id}`, { token });
    return open({ kind, id, name, phone });
  };
  return root;
}

const kobo = (node) => Math.round(Number(node.value) * 100);
const owes = (n) => (n < 0 ? `Owes ${naira(-n)}` : n > 0 ? `Is owed ${naira(n)}` : 'Settled');

const ENTRY = { topup: 'Money added', withdrawal: 'Withdrawal', payment: 'Payment received', adjustment: 'Correction' };

export async function walletScreen(token, actions, { me, may, go }) {
  const root = el('div');
  const send = async (sheet, path, body, done) => {
    const result = await api(`/v1/admin/wallets/${path}`, { method: 'POST', token, body });
    sheet.close();
    toast(result?.waiting ? 'Approved by you. Someone else must approve it too.' : done);
    await draw();
  };
  const account = (a) => popup(a.name, (sheet) => {
    const path = `${a.kind}/${a.id}`;
    const amount = () => input('Amount (₦)', { type: 'number', min: 0, step: 50, placeholder: '0' });
    return [headline(KIND[a.kind], badge(owes(a.balanceKobo), a.balanceKobo < 0 ? 'bad' : '')), facts(['Phone', a.phone || 'None'], ['Wallet PIN', a.hasPin ? 'Set' : 'Not set']),
      may('users') ? el('div', { className: 'actions' }, button('Open their record', () => go('Users', path))) : null,
      p('Entries here are records. Move the money through your bank first.', 'muted'),
      footbar(
        a.hasPin ? confirmed(sheet, 'Reset PIN', { note: `${a.name} chooses a new wallet PIN before their next withdrawal.`, yes: 'Reset wallet PIN' }, () => send(sheet, `${path}/reset-pin`, {}, 'Wallet PIN reset'), '') : null,
        step(sheet, 'Correct balance', () => {
          const [money, why] = [amount(), input('Reason', { maxLength: 120, placeholder: '' })];
          const way = select('What to do', [['add', 'Add to the balance'], ['take', 'Take from the balance']]);
          return [way, money, why, footbar(button('Go back', sheet.pop), sheet.act('Save correction', sure(() => ({ title: `${way.value === 'add' ? 'Add to' : 'Take from'} this wallet?`, danger: way.value !== 'add', glyph: 'Wallet', text: 'It changes what they can withdraw. Your name is kept with it.', facts: [['Wallet', a.name], ['Amount', naira(kobo(money) || 0)], ['Reason', why.value.trim() || 'Missing']], yes: 'Save correction' }), () => send(sheet, `${path}/adjust`, { amountKobo: kobo(money), direction: way.value, note: why.value }, 'Balance corrected')), 'primary'))];
        }),
        step(sheet, 'Record payment', () => {
          const [money, ref] = [amount(), input('Bank reference', { maxLength: 40, placeholder: '' })];
          return [money, ref, footbar(button('Go back', sheet.pop), sheet.act('Record payment received', sure(() => ({ title: 'Is this money in our account?', danger: false, glyph: 'Wallet', facts: [['From', a.name], ['Amount', naira(kobo(money) || 0)], ['Reference', ref.value.trim() || 'Missing']], yes: 'Yes, record it', no: 'Not yet' }), () => send(sheet, `${path}/payment`, { amountKobo: kobo(money), ref: ref.value }, 'Payment recorded')), 'primary'))];
        }, 'primary'))];
  });
  const waiting = (w, gateway) => popup(w.name, (sheet) => {
    const topUp = w.type === 'topup';
    const ours = w.status === 'REVIEW'; // written down by one of our own team
    const top = [headline(ours ? ENTRY[w.type] : topUp ? 'Payment to confirm' : 'Withdrawal to pay', badge(naira(w.amountKobo), 'pending')),
      facts(['Account', KIND[w.kind]], w.phone ? ['Phone', w.phone] : null, ours && w.type === 'adjustment' ? ['What it does', w.takes ? 'Takes from the balance' : 'Adds to the balance'] : null, ours ? ['Reason', w.note] : null,
        w.ref ? ['Reference', w.ref] : null, w.payTo ? ['Pay to', w.payTo] : null, [ours ? 'Written down' : 'Asked', when(w.at)], w.first ? ['First approval', `${w.first.name}, ${when(w.first.at)}`] : null),
      may('users') ? el('div', { className: 'actions' }, button('Open their record', () => go('Users', `${w.kind}:${w.owner}`))) : null];
    if (w.status === 'SENDING') {
      const otp = input('Code Paystack sent to the business phone', { inputMode: 'numeric', maxLength: 12, autocomplete: 'off', placeholder: '' });
      return [...top, p('Paystack is sending this now.', 'muted'), w.needsOtp ? otp : null,
        footbar(sheet.act('Check status', () => send(sheet, `entries/${w.id}/check`, {}, 'Status checked'), w.needsOtp ? '' : 'primary'),
          w.needsOtp ? sheet.act('Confirm code', () => send(sheet, `entries/${w.id}/otp`, { otp: otp.value }, 'Code confirmed'), 'primary') : null)];
    }
    const viaPaystack = !topUp && !ours && gateway && w.canSend;
    const mine = w.first?.id === me.id;
    const no = confirmed(sheet, topUp ? 'Not received' : 'Turn down', { note: ours ? 'Nothing changes in their wallet, and they are not told.' : topUp ? 'The payment is not added to their wallet.' : `${naira(w.amountKobo)} goes back into their wallet.`, yes: topUp ? 'Mark as not received' : ours ? 'Turn it down' : 'Turn down withdrawal' },
      () => send(sheet, `entries/${w.id}`, { approve: false }, topUp ? 'Marked as not received' : 'Turned down'));
    // Large amounts need two people. The first approval moves nothing.
    if (mine) return [...top, p('You approved this. Someone else on the team must approve it too.', 'warn'), footbar(no)];
    if (w.two && !w.first) {
      return [...top, p('This amount needs two people. Your approval is the first, and no money moves yet.', 'warn'),
        footbar(no, sheet.act('Approve, 1 of 2', sure({ title: 'Give the first approval?', danger: false, glyph: 'Wallet', text: topUp ? 'You checked that the money is in our account.' : 'Do not send the money. The second person does that.', facts: [['Account', w.name], ['Amount', naira(w.amountKobo)]], yes: 'Approve' }, () => send(sheet, `entries/${w.id}`, { approve: true }, 'Approved')), 'primary'))];
    }
    if (ours) {
      return [...top, footbar(no, sheet.act('Approve, 2 of 2', sure({ title: 'Approve this entry?', danger: w.takes, glyph: 'Wallet', text: 'It counts in their wallet at once.', facts: [['Account', w.name], ['Amount', naira(w.amountKobo)], ['Written down by', w.first?.name ?? '']], yes: 'Approve' }, () => send(sheet, `entries/${w.id}`, { approve: true }, 'Approved')), 'primary'))];
    }
    if (topUp) {
      return [...top, p('Check that the money is in your bank account before you confirm.', 'warn'),
        footbar(no, sheet.act('Money received', sure({ title: 'Is this money in our account?', danger: false, glyph: 'Wallet', text: 'It is added to their wallet and they can spend it at once.', facts: [['From', w.name], ['Amount', naira(w.amountKobo)], ['Reference', w.ref]], yes: 'Yes, it is there', no: 'Not yet' }, () => send(sheet, `entries/${w.id}`, { approve: true, ref: '' }, 'Payment confirmed')), 'primary'))];
    }
    const byBank = step(sheet, viaPaystack ? 'I paid from the bank' : 'Mark as paid', () => {
      const ref = input('Bank reference of your payment', { maxLength: 40, placeholder: '' });
      return [ref, footbar(button('Go back', sheet.pop), sheet.act('Mark as paid', sure(() => ({ title: 'Have you sent this money?', danger: false, glyph: 'Wallet', text: `${w.name} is told it was paid.`, facts: [['To', w.payTo], ['Amount', naira(w.amountKobo)], ['Reference', ref.value.trim() || 'Missing']], yes: 'Yes, it is sent', no: 'Not yet' }), () => send(sheet, `entries/${w.id}`, { approve: true, ref: ref.value }, 'Withdrawal marked as paid')), 'primary'))];
    }, viaPaystack ? '' : 'primary');
    return [...top, viaPaystack ? null : p('Pay it from your bank first, then mark it as paid.', 'muted'),
      footbar(no, byBank, viaPaystack ? sheet.act(gateway.test ? 'Pay with Paystack (test)' : 'Pay with Paystack', sure({ title: 'Send this money now?', glyph: 'Wallet', text: 'Paystack sends it from our balance. It cannot be called back.', facts: [['To', w.payTo], ['Amount', naira(w.amountKobo)]], yes: `Send ${naira(w.amountKobo)}` }, () => send(sheet, `entries/${w.id}/send`, {}, 'Sent to Paystack')), 'primary') : null)];
  });
  const balances = el('div');
  let accounts = [];
  const drawBalances = () => {
    const wanted = filters.value('q').toLowerCase();
    const shown = accounts.filter((a) => (!filters.value('kind') || a.kind === filters.value('kind')) && (!wanted || `${a.name} ${a.phone ?? ''}`.toLowerCase().includes(wanted))
      && (!filters.value('balance') || (filters.value('balance') === 'owes' ? a.balanceKobo < 0 : a.balanceKobo > 0)));
    balances.replaceChildren(table('Balances', ['Name', 'Account', 'Phone', '#Balance', 'Status'], shown.map((a) => ({
      id: `${a.kind}:${a.id}`, icon: ICON[a.kind], onclick: () => account(a),
      cells: [a.name, KIND[a.kind] ?? a.kind, a.phone ?? '', { text: signed(a.balanceKobo), sort: a.balanceKobo }, badge(a.balanceKobo < 0 ? 'Owes us' : a.balanceKobo > 0 ? 'We owe them' : 'Settled', a.balanceKobo < 0 ? 'bad' : a.balanceKobo > 0 ? 'pending' : 'approved')],
    })), accounts.length ? 'No wallet matches.' : 'No wallets yet.'));
  };
  const filters = filterBar(drawBalances, { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name or phone' }),
    kind: select('Account type', [['', 'All accounts'], ['rider', 'Passengers'], ['driver', 'Drivers'], ['company', 'Companies and car owners']]),
    balance: select('Balance', [['', 'Any balance'], ['owes', 'Owes us'], ['owed', 'We owe them']]) });

  // ---- everything that was decided ----
  const past = el('div');
  let history = [];
  const pastFilters = filterBar(() => drawPast(), { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name, reference or team member' }),
    type: select('Kind', [['', 'Every kind'], ...Object.entries(ENTRY)]), result: select('Result', [['', 'Any result'], ['yes', 'Went through'], ['no', 'Turned down']]), ...dateBoxes() });
  const chosen = () => history.filter((x) => (!pastFilters.value('type') || x.type === pastFilters.value('type')) && (!pastFilters.value('result') || (x.status === 'REJECTED') === (pastFilters.value('result') === 'no'))
    && between(x.at, pastFilters.value('from'), pastFilters.value('to')) && [x.name, x.ref, x.by, x.first, x.payTo].join(' ').toLowerCase().includes(pastFilters.value('q').toLowerCase()));
  const drawPast = () => past.replaceChildren(table('Money in and out', ['Name', 'What', 'When', 'Decided by', '#Amount', 'Result'], chosen().map((x) => ({
    id: x.id, icon: 'Wallet', onclick: () => popup(x.name, () => [headline(ENTRY[x.type], x.status === 'REJECTED' ? badge('Turned down', 'bad') : badge('Went through', 'approved')),
      facts(['Account', KIND[x.kind]], ['Amount', signed(x.amountKobo)], x.ref ? ['Reference', x.ref] : null, x.payTo ? ['Paid to', x.payTo] : null, x.note ? ['Note', x.note] : null, ['Asked', when(x.askedAt)], ['Decided', when(x.at)], ['By', x.by || 'Automatic'], x.first ? ['First approval', x.first] : null),
      may('users') ? el('div', { className: 'actions' }, button('Open their record', () => go('Users', `${x.kind}:${x.owner}`))) : null]),
    cells: [x.name, ENTRY[x.type] ?? x.type, { text: when(x.at), sort: x.at }, [x.first, x.by || 'Automatic'].filter(Boolean).join(' and '), { text: signed(x.amountKobo), sort: x.amountKobo }, x.status === 'REJECTED' ? badge('Turned down', 'bad') : badge('Went through', 'approved')],
  })), pastFilters.any() ? 'Nothing matches these filters.' : 'Payments and payouts you have dealt with show here.'));

  let tab = 'Waiting for you';
  async function draw() {
    const d = await api('/v1/admin/wallets', { token });
    accounts = d.accounts;
    history = d.history;
    drawBalances();
    drawPast();
    const queue = el('div', {}, p(d.gateway ? `Paystack is on${d.gateway.test ? ' in test mode' : ''}.` : 'Paystack is not set up, so payments are by bank transfer.', 'muted'),
      table('Waiting for you', ['Name', 'Request', 'Asked', '#Amount', 'Status'], d.waiting.map((w) => ({
        id: w.id, icon: 'Wallet', onclick: () => waiting(w, d.gateway),
        cells: [w.name, w.status === 'REVIEW' ? { text: ENTRY[w.type], sub: w.note } : w.type === 'topup' ? 'Says they sent money' : { text: 'Withdrawal', sub: w.payTo }, { text: when(w.at), sort: w.at }, { text: naira(w.amountKobo), sort: w.amountKobo },
          badge(w.status === 'SENDING' ? 'Being sent' : w.first ? 'Second approval' : w.type === 'topup' ? 'To confirm' : 'To pay', 'pending')],
      })), 'Nothing waiting. Payments to confirm and withdrawals to pay show here.'));
    const views = { 'Waiting for you': [queue, d.waiting.length], Balances: [el('div', {}, filters.node, balances), accounts.length], 'Money in and out': [el('div', {}, pastFilters.node, past), 0] };
    const body = el('div');
    const bar = el('nav', { className: 'tabs' }, ...Object.entries(views).map(([name, [, count]]) => {
      const b = el('button', { type: 'button', textContent: count ? `${name} (${count})` : name, onclick: () => pick(name) });
      b.dataset.tab = name;
      return b;
    }));
    bar.setAttribute('aria-label', 'Wallets');
    const pick = (name) => {
      tab = name;
      for (const b of bar.children) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
      body.replaceChildren(views[name][0]);
      actions(name === 'Money in and out' ? button('Download (CSV)', () => downloadCsv('Junction money in and out.csv', [['When', 'Name', 'Account', 'What', 'Amount (naira)', 'Result', 'Reference', 'Paid to', 'First approval', 'Decided by'],
        ...chosen().map((x) => [when(x.at), x.name, KIND[x.kind], ENTRY[x.type], x.amountKobo / 100, x.status === 'REJECTED' ? 'Turned down' : 'Went through', x.ref, x.payTo, x.first, x.by || 'Automatic'])])) : null,
      button('Payment settings', () => go('Settings', 'payments')));
    };
    root.openRecord = (record) => {
      const w = d.waiting.find((x) => x.id === record);
      const a = accounts.find((x) => `${x.kind}:${x.id}` === record);
      pick(a ? 'Balances' : 'Waiting for you');
      if (w) waiting(w, d.gateway);
      else if (a) account(a);
      else toast('No money has moved in this wallet yet', 'Wallet');
    };
    root.replaceChildren(
      tiles([{ label: 'Owed to us', value: naira(d.owedToUsKobo), icon: 'Wallet' }, { label: 'We owe', value: naira(d.weOweKobo), icon: 'Wallet', alert: d.weOweKobo > 0 },
        { label: 'Commission from drivers', value: naira(d.earned.driversKobo), icon: 'Earnings' }, { label: 'From companies and owners', value: naira(d.earned.companiesKobo), icon: 'Earnings' },
        { label: 'Management fees', value: naira(d.earned.managedKobo), icon: 'Earnings' }]), bar, body);
    pick(tab);
  }
  await draw();
  return root;
}

// ---- the desk team and what each role may do ----
export async function teamScreen(token, me, actions) {
  const root = el('div');
  const mine = (areas) => areas.every((a) => me.areas.includes(a));
  const keyView = (name, key) => [p(`Copy it now and give it to ${name} privately. It is not shown again.`, 'warn'), ...secret('Access key', key)];
  const post = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });
  const ticks = (areas, label) => (areas.length ? el('ul', { className: 'ticks' }, ...areas.map((a) => el('li', { textContent: label[a] }))) : p('Nothing.', 'muted'));

  async function draw() {
    const { members, roles, areas } = await api('/v1/admin/staff', { token });
    const label = Object.fromEntries(areas.map((a) => [a.id, a.label]));
    // Only roles you could hand out yourself.
    const rolePicker = (value) => select('Role', roles.filter((r) => mine(r.areas)).map((r) => [r.id, r.label]), value);

    const member = (m) => popup(m.name, async (sheet) => {
      const record = await api(`/v1/admin/users/staff/${m.id}`, { token });
      const change = async (body, done) => {
        const result = await post(`staff/${m.id}`, body);
        await draw();
        if (result.key) return sheet.show(`Access key for ${m.name}`, ...keyView(m.name, result.key));
        sheet.close();
        toast(done);
      };
      const locked = m.id === me.id ? 'This is your own account. Change your details and key under My profile. Another administrator changes your role.' : !mine(m.areas) ? 'This person holds permissions you do not have.' : '';
      return [headline(m.roleLabel, m.active ? badge('Active', 'approved') : badge('Access removed', 'bad')), locked ? p(locked, 'muted') : null,
        el('div', { className: 'actions' }, me.areas.includes('messages') && m.id !== me.id ? sendMessageButton(token, { kind: 'staff', id: m.id, name: m.name }) : null,
          m.phone ? el('a', { className: 'button compact', href: `tel:${m.phone}`, textContent: 'Call' }) : null),
        tabbed([
          ['Overview', [facts(['Phone', m.phone || 'Not given'], ['Email', m.email || 'Not given'], ['Added', day(m.createdAt)], ['Last signed in', when(m.lastSignIn)], m.keyEnds ? ['Access key runs out', day(m.keyEnds)] : null), part('Can do', ticks(m.areas, label))]],
          ['Activity', [records('What they did', record.activity, activityLine, 'Nothing recorded yet.'), records('Changes to their account', record.records, activityLine, 'None.')]]]),
        locked ? null : footbar(
          m.active ? confirmed(sheet, 'Remove access', { note: `${m.name} is signed out at once and their key stops working. Their past actions stay in the audit log.` }, () => change({ active: false }, `${m.name} no longer has access`))
            : sheet.act('Restore access', () => change({ active: true }, `${m.name} has access again`)),
          confirmed(sheet, 'New key', { note: `${m.name}’s old key stops working at once.`, yes: 'Make a new key' }, () => change({ newKey: true }), ''),
          step(sheet, 'Change role', () => {
            const pick = rolePicker(m.role);
            return [pick, footbar(button('Go back', sheet.pop), sheet.act('Save role', sure({ title: `Change what ${m.name} can do?`, text: 'It takes effect on their next click.', yes: 'Change role' }, () => change({ role: pick.value }, `${m.name}’s role is changed`)), 'primary'))];
          }, 'primary'))];
    });

    const addMember = () => popup('Add a team member', (sheet) => {
      const name = el('input', { maxLength: 40, autocomplete: 'off' });
      const role = rolePicker('verifier');
      role.removeAttribute('aria-label');
      const can = el('div');
      role.onchange = () => can.replaceChildren(ticks(roles.find((r) => r.id === role.value)?.areas ?? [], label));
      role.onchange();
      return [p('Each person signs in with their own key, so the audit log shows who did what.', 'muted'),
        ...field('sname', 'Full name', name), ...field('srole', 'Role', role), part('This role can', can),
        footbar(sheet.act('Add and create key', async () => {
          const made = await post('staff', { name: name.value, role: role.value });
          await draw();
          sheet.show(`Access key for ${made.member.name}`, ...keyView(made.member.name, made.key));
        }, 'primary'))];
    }, { small: true });

    const editRole = (role) => popup(role ? role.label : 'Add a role', (sheet) => {
      if (role && (role.builtIn || !mine(role.areas))) {
        return [headline(`${role.people} ${role.people === 1 ? 'person has' : 'people have'} this role`, badge(role.builtIn ? 'Built in' : 'Custom')),
          p(role.builtIn ? 'Built-in roles cannot be changed. Add your own to choose different permissions.' : 'This role holds permissions you do not have.', 'muted'), part('Can do', ticks(role.areas, label))];
      }
      const name = el('input', { maxLength: 40, value: role?.label ?? '' });
      const boxes = areas.filter((a) => mine([a.id])).map((a) => ({ id: a.id, ...tick(a.label, role?.areas.includes(a.id)) }));
      return [...field('rname', 'Role name', name), part('Permissions', ...boxes.map((b) => b.node)),
        footbar(role ? confirmed(sheet, 'Remove role', { note: `“${role.label}” is deleted. A role that someone still has cannot be removed.` }, async () => {
          await post(`roles/${role.id}/remove`);
          sheet.close();
          toast('Role removed');
          await draw();
        }) : null,
        sheet.act('Save role', async () => {
          await post('roles', { id: role?.id, label: name.value, areas: boxes.filter((b) => b.box.checked).map((b) => b.id) });
          sheet.close();
          toast('Role saved');
          await draw();
        }, 'primary'))];
    });

    actions(button('Add a role', () => editRole(null)), button('Add a team member', addMember, 'primary'));
    root.replaceChildren(
      tableSection('Team members', ['Name', 'Role', 'Contact', 'Last signed in', 'Access'], members.map((m) => ({
        id: m.id, icon: 'Account', onclick: () => member(m),
        cells: [m.id === me.id ? `${m.name} (you)` : m.name, m.roleLabel, m.phone || m.email || '', { text: when(m.lastSignIn), sort: m.lastSignIn ?? 0 }, m.active ? badge('Active', 'approved') : badge('Removed', 'bad')],
      })), 'Only the owner key so far. Add yourself first, so the audit log shows your name.'),
      tableSection('Roles and permissions', ['Role', '#Permissions', '#People', 'Type'], roles.map((r) => ({
        id: `role:${r.id}`, icon: 'team', onclick: () => editRole(r), cells: [r.label, `${r.areas.length} of ${areas.length}`, r.people, badge(r.builtIn ? 'Built in' : 'Custom')],
      })), ''));
  }
  await draw();
  return root;
}
