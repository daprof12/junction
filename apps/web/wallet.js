// The wallet, for riders, drivers and car owners: balance, adding money, withdrawing and history.
import { api, button, card, el, empty, h2, menuRow, modal, naira, p, row, stats } from '/common.js';
import { lengths } from '/charts.js';
import { icon } from '/icons.js';
import { downloadCsv, filePreview } from '/widgets.js';

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' });
const time = (t) => new Date(t).toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', timeStyle: 'short' });
const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const STATUS = { PENDING: 'Waiting for confirmation', REQUESTED: 'Waiting to be paid', SENDING: 'On its way', REJECTED: 'Not accepted', PAID: 'Paid', DONE: 'Successful' };
const QUICK = [1000, 2000, 5000, 10000];
const METHODS = [['card', 'Debit card'], ['bank_transfer', 'Bank transfer'], ['ussd', 'USSD code'], ['bank', 'Pay from bank account']];
const signed = (kobo) => `${kobo < 0 ? '−' : '+'} ${naira(Math.abs(kobo))}`;
const input = (label, props = {}) => {
  const node = el('input', { placeholder: label, ...props });
  node.setAttribute('aria-label', label);
  return node;
};
const select = (label, pairs) => {
  const node = el('select', {}, ...pairs.map(([value, textContent]) => el('option', { value, textContent })));
  node.setAttribute('aria-label', label);
  return node;
};
const toKobo = (node) => Math.round(Number(node.value) * 100);
const pinInput = (label) => input(label, { type: 'password', inputMode: 'numeric', maxLength: 4, autocomplete: 'off' });

// Paystack sends people back with ?reference=… on the address. Read it once and tidy the address.
let returned = new URLSearchParams(location.search).get('reference');
export const cameBack = !!returned?.startsWith('jn-');
if (cameBack) history.replaceState(null, '', location.pathname);

function receipt(box, title, lines, done = 'Done') {
  box.show(title, ...lines.filter(([, value]) => value).map(([label, value]) => row(label, value)), box.act(done, () => box.close(), 'primary'));
}

// ---- add money ----
function addMoney(w, post, redraw) {
  const box = modal('Add money', redraw);
  let value = w.balanceKobo < 0 ? Math.ceil(-w.balanceKobo / 100) : '';

  function amountStep() {
    const amount = input('Amount in naira', { type: 'number', min: w.rules.topUpMinKobo / 100, step: 100, value });
    box.show('How much?', el('div', { className: 'quick' }, ...QUICK.map((n) => box.act(naira(n * 100), () => { amount.value = n; }, 'compact'))), amount,
      box.act('Continue', () => {
        if (!(toKobo(amount) >= w.rules.topUpMinKobo)) throw new Error(`Enter at least ${naira(w.rules.topUpMinKobo)}`);
        value = Number(amount.value);
        methodStep();
      }, 'primary'));
  }

  function methodStep() {
    box.show('How do you want to pay?', p(`Adding ${naira(value * 100)}`, 'muted'),
      ...(w.gateway ? METHODS.map(([id, label]) => box.act(label, () => reviewStep(id, label))) : []),
      box.act(w.gateway ? 'Transfer to our account myself' : 'Bank transfer', transferStep),
      box.act('Back', amountStep, 'link'));
  }

  function reviewStep(channel, label) {
    const email = input('Email for your receipt', { type: 'email', autocomplete: 'email', maxLength: 120, value: localStorage.getItem('receiptEmail') ?? '' });
    box.show('Check and pay', w.gateway.test ? p('Test mode: no real money is charged.', 'warn') : null,
      row('Amount', naira(value * 100)), row('Method', label), row('Fee', 'Free'), email,
      p('You will finish on Paystack’s secure page, then come back here.', 'muted'),
      box.act(`Pay ${naira(value * 100)}`, async () => {
        const { url } = await post('checkout', { amountKobo: value * 100, email: email.value, channel });
        localStorage.setItem('receiptEmail', email.value);
        location.assign(url);
      }, 'primary'), box.act('Back', methodStep, 'link'));
  }

  function transferStep() {
    const ref = input('Reference on your bank transfer', { maxLength: 40 });
    box.show('Bank transfer',
      p(w.payInto ? `1. Send ${naira(value * 100)} to ${w.payInto}.` : `1. Send ${naira(value * 100)} to Junction’s account.`, 'muted'),
      p('2. Enter the reference from your transfer. We add the money once we see it.', 'muted'), ref,
      box.act('I have sent it', async () => {
        await post('topup', { amountKobo: value * 100, ref: ref.value });
        receipt(box, 'Waiting for confirmation', [['Amount', naira(value * 100)], ['Reference', ref.value]]);
      }, 'primary'), box.act('Back', methodStep, 'link'));
  }

  amountStep();
}

// ---- withdraw ----
// Identity, then PIN, then bank account, then amount, then confirm.
// With setUp, the same steps get someone ready to withdraw and stop before the amount.
function withdraw(token, post, redraw, { setUp = false, changeBank = false } = {}) {
  const name = changeBank ? 'Your bank account' : setUp ? 'Get ready to withdraw' : 'Withdraw';
  const box = modal(name, redraw);
  const load = () => api('/v1/wallet', { token });

  async function next() {
    const w = await load();
    if (w.identity.status !== 'APPROVED') return identityStep(w);
    if (!w.hasPin) return pinStep();
    if (!w.bank || changeBank) {
      changeBank = false;
      return bankStep(w);
    }
    if (setUp) return receipt(box, 'You are ready to withdraw', [['Account', w.bank.accountName], ['Bank', `${w.bank.bankName} ····${w.bank.last4}`]]);
    return amountStep(w);
  }

  function identityStep(w) {
    const { identity } = w;
    if (identity.business) return box.show('Business not verified yet', p('Withdrawals open once your company is verified.', 'muted'));
    if (identity.status === 'PENDING') {
      return box.show('Checking your name', p(`We are comparing “${identity.name}” with your NIN slip. This is done by a person, so it is not instant.`, 'muted'), box.act('Close', () => box.close(), 'primary'));
    }
    const name = input('Full name exactly as on your NIN', { maxLength: 80, autocomplete: 'name' });
    const nin = input('NIN (11 digits)', { inputMode: 'numeric', maxLength: 11, autocomplete: 'off' });
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,application/pdf' });
    file.setAttribute('aria-label', 'Photo or PDF of your NIN slip');
    box.show('Confirm your identity',
      identity.status === 'REJECTED' ? p(`Not accepted: ${identity.reason}`, 'warn') : null,
      p('Money is only paid to a bank account in the name on your NIN.', 'muted'), name, nin,
      p(w.identity.hasDocument ? 'Your NIN slip is on file. Add a new one only if it has changed.' : 'Add a photo or PDF of your NIN slip.', 'muted'), file, filePreview(file, { label: 'NIN slip' }),
      box.act('Send for checking', async () => {
        if (file.files[0]) {
          const res = await fetch(`/v1/documents?type=${identity.documentType}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file.files[0] });
          if (!res.ok) throw new Error((await res.json()).error.message);
        }
        await post('identity', { name: name.value, nin: nin.value });
        await next();
      }, 'primary'),
      p('We keep only the last four digits of your NIN.', 'muted'));
  }

  function pinStep() {
    const first = pinInput('New 4-digit PIN');
    const again = pinInput('Type it again');
    box.show('Create your wallet PIN', p('You will enter it every time money leaves your wallet.', 'muted'), first, again,
      box.act('Save PIN', async () => {
        if (first.value !== again.value) throw new Error('The two PINs are different');
        await post('pin', { pin: first.value });
        await next();
      }, 'primary'));
  }

  async function bankStep(w) {
    const number = input('10-digit account number', { inputMode: 'numeric', maxLength: 10, autocomplete: 'off' });
    const pin = pinInput('Wallet PIN');
    const hint = p(`The account must be in the name “${w.identity.name}”.`, 'muted');
    if (!w.gateway) {
      const accountName = input('Name on the account', { maxLength: 60 });
      const bankName = input('Bank', { maxLength: 40 });
      return box.show('Your bank account', hint, bankName, number, accountName, pin, box.act('Save account', async () => {
        await post('bank', { bankName: bankName.value, accountNumber: number.value, accountName: accountName.value, pin: pin.value });
        await next();
      }, 'primary'));
    }
    const banks = await api('/v1/wallet/banks', { token });
    const bank = select('Your bank', [['', 'Choose your bank'], ...banks.map((b) => [b.code, b.name])]);
    box.show('Your bank account', hint, bank, number, box.act('Check account', async () => {
      const found = await post('bank/resolve', { bankCode: bank.value, accountNumber: number.value });
      box.show('Is this your account?', row('Name', found.accountName), row('Bank', bank.selectedOptions[0].textContent), row('Account', number.value), pin,
        box.act('Yes, save it', async () => {
          await post('bank', { bankCode: bank.value, accountNumber: number.value, pin: pin.value });
          await next();
        }, 'primary'), box.act('No, change it', () => bankStep(w), 'link'));
    }, 'primary'));
  }

  function amountStep(w, typed = '') {
    const amount = input('Amount in naira', { type: 'number', min: w.rules.withdrawMinKobo / 100, step: 100, value: typed });
    box.show('How much?', row('Available', naira(Math.max(0, w.availableKobo))), amount,
      box.act('Withdraw all', () => { amount.value = Math.max(0, w.availableKobo) / 100; }, 'link'),
      row(`${w.bank.bankName} ····${w.bank.last4}`, w.bank.accountName), box.act('Use a different account', () => bankStep(w), 'link'),
      box.act('Continue', () => {
        const value = toKobo(amount);
        if (!(value >= w.rules.withdrawMinKobo)) throw new Error(`Enter at least ${naira(w.rules.withdrawMinKobo)}`);
        if (value > w.availableKobo) throw new Error('That is more than you can withdraw');
        confirmStep(w, value, amount.value);
      }, 'primary'));
  }

  function confirmStep(w, value, typed) {
    const pin = pinInput('Wallet PIN');
    box.show('Confirm withdrawal', row('Amount', naira(value)), row('Fee', 'Free'), row('You receive', naira(value)),
      row('To', `${w.bank.accountName}`), row('Bank', `${w.bank.bankName} ····${w.bank.last4}`), pin,
      box.act('Confirm', async () => {
        await post('withdraw', { amountKobo: value, pin: pin.value });
        receipt(box, 'Request received', [['Amount', naira(value)], ['To', `${w.bank.bankName} ····${w.bank.last4}`], ['Status', STATUS.REQUESTED]]);
      }, 'primary'), box.act('Back', () => amountStep(w, typed), 'link'));
  }

  box.show(name, p('Loading…', 'muted'));
  next().catch((e) => box.show(name, p(e.message, 'warn')));
}

function changePin(post, redraw) {
  const box = modal('Change your PIN', redraw);
  const [old, first, again] = [pinInput('Your PIN now'), pinInput('New 4-digit PIN'), pinInput('Type the new PIN again')];
  box.show('Change your PIN', old, first, again, box.act('Save new PIN', async () => {
    if (first.value !== again.value) throw new Error('The two new PINs are different');
    await post('pin/change', { current: old.value, pin: first.value });
    receipt(box, 'PIN changed', [['Use it from', 'Your next withdrawal']]);
  }, 'primary'), p('Forgotten it? Contact support to have it reset.', 'muted'));
}

// What happened to a payment the person has just come back from.
async function showResult(token, reference, redraw) {
  const box = modal('Payment', redraw);
  box.show('Checking your payment', p('One moment…', 'muted'));
  try {
    const r = await api('/v1/wallet/verify', { method: 'POST', token, body: { reference } });
    const title = r.status === 'paid' ? 'Payment successful' : r.status === 'mismatch' ? 'Amount does not match' : 'Payment not completed';
    receipt(box, title, [['Amount', naira(r.amountKobo)], ['Reference', r.reference], ['Status', r.status === 'paid' ? STATUS.DONE : r.status === 'mismatch' ? 'Contact support' : 'Not paid yet']]);
  } catch (e) {
    box.show('Could not check', p(e.message, 'warn'), box.act('Close', () => box.close(), 'primary'));
  }
}

// ---- the page ----
export async function walletCard(token, redraw) {
  const w = await api('/v1/wallet', { token });
  const post = (path, body) => api(`/v1/wallet/${path}`, { method: 'POST', token, body });
  if (cameBack && returned) {
    showResult(token, returned, redraw);
    returned = null;
  }
  const owes = w.balanceKobo < 0;
  // Someone nearby may be able to see the screen, so the balance can be covered.
  const amount = el('div', { className: 'money' });
  const cover = el('button', { type: 'button', className: 'cover' });
  const paint = () => {
    const hidden = localStorage.getItem('hideBalance') === '1';
    amount.textContent = hidden ? '₦ ••••' : naira(Math.abs(w.balanceKobo));
    cover.replaceChildren(icon(hidden ? 'eyeOff' : 'eye'));
    cover.setAttribute('aria-label', hidden ? 'Show the balance' : 'Hide the balance');
  };
  cover.onclick = () => {
    localStorage.setItem('hideBalance', localStorage.getItem('hideBalance') === '1' ? '' : '1');
    paint();
  };
  paint();

  const summary = el('section', { className: 'hero' }, el('div', { className: 'itemhead' }, p(owes ? 'You owe Junction' : 'Wallet balance', 'muted'), cover), amount,
    owes ? p('Add money to clear it. Our fees come out of this wallet.', 'muted') : null,
    w.availableKobo !== w.balanceKobo ? p(`${naira(Math.max(0, w.availableKobo))} free to use. The rest is held for your ride.`, 'muted') : null,
    w.limitKobo ? p(`You can go online while you owe no more than ${naira(w.limitKobo)}.`, 'muted') : null,
    w.canMove ? null : p('Only the owner can add or withdraw money.', 'muted'));

  const views = { Activity: () => historyCard(w, post, redraw), 'Last 30 days': () => monthCard(w), Account: () => accountCard(w, token, post, redraw) };
  const body = el('div');
  const tabs = el('nav', { className: 'tabs' }, ...Object.keys(views).map((name) => el('button', { type: 'button', textContent: name, onclick: () => { tab = name; draw(); } })));
  tabs.setAttribute('aria-label', 'Wallet');
  const draw = () => {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.textContent === tab));
    body.replaceChildren(views[tab]());
  };
  draw();

  return el('div', { className: 'wallet' }, el('div', {}, summary, w.canMove ? el('div', { className: 'heroactions' },
    w.rules.topUpOn ? button('Add money', () => addMoney(w, post, redraw), 'primary') : null, w.rules.withdrawOn ? button('Withdraw', () => withdraw(token, post, redraw)) : null) : null,
    w.canMove && !w.rules.topUpOn ? p('Adding money is switched off right now.', 'muted') : null, w.canMove && !w.rules.withdrawOn ? p('Withdrawals are switched off right now. Your money is safe.', 'muted') : null),
    ...w.unfinished.map((u) => card(row('Payment not finished', naira(u.amountKobo)),
      button('Check payment', () => showResult(token, u.reference, redraw)))),
    el('div', {}, tabs, body));
}

let tab = 'Activity'; // kept while the page is open

const KIND_NAMES = {
  'topup:in': 'Money you added', 'payment:in': 'Payments received', 'payment:out': 'Payments', 'withdrawal:out': 'Withdrawals', 'fare:in': 'Fares paid by wallet', 'fare:out': 'Trip fares',
  'fee:out': 'Junction’s commission', 'share:in': 'Your share of trips', 'share:out': 'Company share', 'adjustment:in': 'Corrections', 'adjustment:out': 'Corrections',
};
function monthCard(w) {
  const { inKobo, outKobo, kinds } = w.month;
  const list = (way) => Object.entries(kinds).filter(([key]) => key.endsWith(`:${way}`)).sort((a, b) => b[1] - a[1])
    .map(([key, kobo]) => [w.kind === 'rider' && key === 'fee:out' ? 'Cancellation fees' : KIND_NAMES[key] ?? key.split(':')[0], kobo, naira(kobo)]);
  if (!inKobo && !outKobo) return card(empty('No money has moved in the last 30 days.'));
  const [came, went] = [list('in'), list('out')];
  return el('div', {}, stats([['Money in', naira(inKobo)], ['Money out', naira(outKobo)]]),
    came.length ? card(h2('Where it came from'), lengths(came)) : null, went.length ? card(h2('Where it went'), lengths(went)) : null,
    p(`Requests still waiting are not counted.${w.lines.some((l) => l.type === 'managed') ? ' Cars we manage for you are under Activity.' : ''}`, 'muted'));
}

// What has to be in place before money can leave the wallet, and where to change it.
function accountCard(w, token, post, redraw) {
  const { identity } = w;
  const [word, tone] = { APPROVED: ['Checked', 'approved'], PENDING: ['Being checked', 'pending'], REJECTED: ['Not accepted', 'bad'], MISSING: ['Needed', 'pending'] }[identity.status];
  const mark = (text, kind) => el('span', { className: `badge ${kind}`, textContent: text });
  const setUp = () => withdraw(token, post, redraw, { setUp: true });
  const ready = identity.status === 'APPROVED' && w.hasPin && w.bank;
  const line = (row) => {
    const node = menuRow(row);
    node.disabled = !row.onclick;
    return node;
  };
  return el('div', { className: 'menu' }, p(ready ? 'You are ready to withdraw.' : 'Three things are needed before you can withdraw.', 'muted'),
    line({ icon: 'Account', label: identity.business ? 'Business name' : 'Name on your NIN', hint: identity.name || 'Money is only paid to an account in your name', end: mark(word, tone), onclick: w.canMove && !identity.business && ['MISSING', 'REJECTED'].includes(identity.status) ? setUp : null }),
    line({ icon: 'lock', label: 'Wallet PIN', hint: w.hasPin ? 'Change your PIN' : 'You enter it when money leaves', end: mark(w.hasPin ? 'Set' : 'Needed', w.hasPin ? 'approved' : 'pending'), onclick: !w.canMove ? null : w.hasPin ? () => changePin(post, redraw) : setUp }),
    line({ icon: 'building', label: 'Bank account', hint: w.bank ? `${w.bank.accountName} · ${w.bank.bankName} ····${w.bank.last4}` : 'Where withdrawals are paid', end: mark(w.bank ? 'Saved' : 'Needed', w.bank ? 'approved' : 'pending'), onclick: !w.canMove ? null : w.bank ? () => withdraw(token, post, redraw, { setUp: true, changeBank: true }) : setUp }),
    w.companyFeeBps ? p(`Junction keeps ${w.companyFeeBps / 100}% of what you earn from drivers. Cars we manage pay the management fee instead.`, 'muted') : null,
    w.canMove && !ready ? button('Get ready to withdraw', setUp, 'primary') : null);
}

const TYPES = [['', 'All types'], ['topup payment', 'Money added'], ['withdrawal', 'Withdrawals'], ['fare', 'Trip fares'], ['fee', 'Commission'], ['share managed', 'Earnings from cars'], ['adjustment', 'Corrections']];
const PERIODS = [['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']];
// Kept while the page is open, so a refresh does not undo what someone typed.
const filter = { text: '', type: '', way: '', days: '' };

function historyCard(w, post, redraw) {
  if (!w.lines.length) return empty('Nothing yet. Money in and out shows here.');
  const search = input('Search by description, amount or reference', { type: 'search', value: filter.text, maxLength: 40 });
  const type = select('Type', TYPES);
  const way = select('Direction', [['', 'In and out'], ['in', 'Money in'], ['out', 'Money out']]);
  const days = select('Period', PERIODS);
  Object.assign(type, { value: filter.type });
  Object.assign(way, { value: filter.way });
  Object.assign(days, { value: filter.days });
  const count = el('p', { className: 'muted', role: 'status' });
  const list = el('div');
  let shown = 10;

  const found = () => {
    const words = filter.text.trim().toLowerCase();
    return w.lines.filter((l) => (!filter.type || filter.type.split(' ').includes(l.type))
      && (!filter.way || (filter.way === 'in') === l.amountKobo > 0)
      && (!filter.days || l.at >= Date.now() - filter.days * 86_400_000)
      && (!words || [l.note, l.ref, String(Math.abs(l.amountKobo) / 100), naira(Math.abs(l.amountKobo)), STATUS[l.status], day(l.at)].join(' ').toLowerCase().includes(words)));
  };

  const open = (l) => {
    const box = modal('Transaction', redraw);
    const waiting = ['PENDING', 'REQUESTED'].includes(l.status);
    box.show(l.note, el('div', { className: 'money', textContent: signed(l.amountKobo) }), row('Date', when(l.at)),
      row('Status', STATUS[l.status] ?? STATUS.DONE), l.ref ? row('Reference', l.ref) : null,
      waiting && w.canMove ? box.act('Cancel request', async () => { await post('cancel', { id: l.id }); box.close(); }, 'danger') : null,
      box.act('Close', () => box.close(), 'primary'));
  };

  const line = (l) => {
    return el('button', { type: 'button', className: 'entry', onclick: () => open(l) },
      row(l.note, signed(l.amountKobo)), el('span', { className: 'muted', textContent: [time(l.at), l.status && !['DONE', 'PAID'].includes(l.status) ? STATUS[l.status] : ''].filter(Boolean).join(' · ') }));
  };

  const more = button('Show more', () => { shown += 10; draw(); });
  function draw() {
    const lines = found();
    count.textContent = `${lines.length} ${lines.length === 1 ? 'transaction' : 'transactions'}${w.lines.length === 200 ? ', from your latest 200' : ''}`;
    let last = '';
    const byDay = (l) => (day(l.at) === last ? [line(l)] : [el('h3', { textContent: (last = day(l.at)) }), line(l)]);
    list.replaceChildren(...(lines.length ? lines.slice(0, shown).flatMap(byDay) : [empty('Nothing matches. Try another search or filter.')]));
    more.hidden = shown >= lines.length;
  }
  const change = () => {
    Object.assign(filter, { text: search.value, type: type.value, way: way.value, days: days.value });
    shown = 10;
    draw();
  };
  search.oninput = change;
  for (const node of [type, way, days]) node.onchange = change;
  draw();
  const save = button('Download these (CSV)', () => downloadCsv('junction-wallet.csv', [['Date', 'What', 'Amount', 'Status', 'Reference'],
    ...found().map((l) => [when(l.at), l.note, l.amountKobo / 100, STATUS[l.status] ?? STATUS.DONE, l.ref ?? ''])]));
  return el('div', { className: 'daylist' }, search, el('div', { className: 'filters' }, type, way, days), count, list, more, save);
}
