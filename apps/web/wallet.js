// The wallet, for riders, drivers and car owners: balance, adding money, withdrawing and history.
import { api, button, card, el, empty, h2, naira, p, row } from '/common.js';

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' });
const STATUS = { PENDING: 'waiting for confirmation', REQUESTED: 'waiting to be paid', SENDING: 'on its way', REJECTED: 'not accepted', PAID: 'paid' };
const QUICK = [1000, 2000, 5000, 10000];
const input = (label, props = {}) => {
  const node = el('input', { placeholder: label, ...props });
  node.setAttribute('aria-label', label);
  return node;
};
const kobo = (node) => Math.round(Number(node.value) * 100);
const fold = (title, ...children) => el('details', { className: 'card' }, el('summary', { textContent: title }), ...children.filter(Boolean));

// Paystack sends people back with ?reference=… on the address. Read it once and tidy the address.
let returned = new URLSearchParams(location.search).get('reference');
export const cameBack = !!returned?.startsWith('jn-');
if (cameBack) history.replaceState(null, '', location.pathname);
let notice = '';

async function checkPayment(token, reference) {
  const { status } = await api('/v1/wallet/verify', { method: 'POST', token, body: { reference } });
  notice = status === 'paid' ? 'Payment received. Your wallet is updated.'
    : status === 'mismatch' ? 'The amount paid does not match. Contact support.' : 'That payment has not gone through.';
}

export async function walletCard(token, redraw) {
  if (cameBack && returned) {
    const reference = returned;
    returned = null;
    await checkPayment(token, reference).catch((e) => (notice = e.message));
  }
  const w = await api('/v1/wallet', { token });
  const post = (path, body) => api(`/v1/wallet/${path}`, { method: 'POST', token, body });
  const send = async (path, body) => {
    await post(path, body);
    await redraw();
  };
  const owes = w.balanceKobo < 0;
  const message = notice;
  notice = '';

  const summary = card(h2('Wallet'), el('div', { className: 'money', textContent: naira(Math.abs(w.balanceKobo)) }),
    p(owes ? 'You owe Junction. Add money to clear it.' : 'Your balance.', owes ? 'warn' : 'muted'),
    message ? Object.assign(p(message), { role: 'status' }) : null,
    w.availableKobo !== w.balanceKobo ? p(`${naira(Math.max(0, w.availableKobo))} free to use. The rest is held for your ride.`, 'muted') : null,
    w.limitKobo ? p(`You can go online while you owe no more than ${naira(w.limitKobo)}.`, 'muted') : null,
    w.companyFeeBps ? p(`Junction keeps ${w.companyFeeBps / 100}% of what you earn from drivers. Cars we manage pay the management fee instead.`, 'muted') : null);

  return el('div', { className: 'wallet' }, summary,
    ...w.unfinished.map((u) => card(row('Payment not finished', naira(u.amountKobo)),
      button('Check payment', async () => { await checkPayment(token, u.reference); await redraw(); }))),
    w.canMove ? addMoney(w, post, send, owes) : null,
    w.canMove && w.availableKobo > 0 ? withdraw(w, token, post, send) : null,
    historyCard(w, send));
}

function addMoney(w, post, send, owes) {
  const amount = input('Amount in naira', { type: 'number', min: 100, step: 100, value: owes ? Math.ceil(-w.balanceKobo / 100) : '' });
  const ref = input('Reference on your bank transfer', { maxLength: 40 });
  const byTransfer = [
    p(w.payInto ? `Send the money by bank transfer to ${w.payInto}, then tell us here.` : 'Send the money to Junction by bank transfer, then tell us here.', 'muted'),
    ref, button('I have sent it', () => send('topup', { amountKobo: kobo(amount), ref: ref.value }), w.gateway ? '' : 'primary')];
  if (!w.gateway) return fold('Add money', amount, ...byTransfer);

  const email = input('Email for your receipt', { type: 'email', autocomplete: 'email', maxLength: 120, value: localStorage.getItem('receiptEmail') ?? '' });
  return fold('Add money',
    w.gateway.test ? p('Test mode: no real money is charged.', 'warn') : null,
    el('div', { className: 'quick' }, ...QUICK.map((n) => button(naira(n * 100), () => { amount.value = n; }, 'compact'))),
    amount, email,
    button('Pay with Paystack', async () => {
      const { url } = await post('checkout', { amountKobo: kobo(amount), email: email.value });
      localStorage.setItem('receiptEmail', email.value);
      location.assign(url);
    }, 'primary'),
    el('details', {}, el('summary', { textContent: 'Pay by bank transfer instead' }), ...byTransfer));
}

function withdraw(w, token, post, send) {
  const amount = input('Amount to withdraw in naira', { type: 'number', min: 0, step: 100 });
  if (!w.gateway) {
    const payTo = input('Bank, account number and account name', { maxLength: 80 });
    return fold('Withdraw', amount, payTo, button('Ask to withdraw', () => send('withdraw', { amountKobo: kobo(amount), payTo: payTo.value }), 'primary'));
  }

  const bankBox = el('div');
  const chooseBank = async () => {
    const banks = await api('/v1/wallet/banks', { token });
    const bank = el('select', {}, el('option', { value: '', textContent: 'Choose your bank' }), ...banks.map((b) => el('option', { value: b.code, textContent: b.name })));
    bank.setAttribute('aria-label', 'Your bank');
    const number = input('10-digit account number', { inputMode: 'numeric', maxLength: 10, autocomplete: 'off' });
    bankBox.replaceChildren(bank, number, button('Confirm account', () => send('bank', { bankCode: bank.value, accountNumber: number.value })));
  };
  if (w.bank) {
    bankBox.replaceChildren(row(`${w.bank.bankName} ····${w.bank.last4}`, w.bank.accountName), button('Use a different account', chooseBank));
  }
  const node = fold('Withdraw', amount, bankBox,
    w.bank ? button('Ask to withdraw', () => send('withdraw', { amountKobo: kobo(amount) }), 'primary') : null);
  // The bank list is only fetched once someone opens this.
  if (!w.bank) node.addEventListener('toggle', () => node.open && !bankBox.firstChild && chooseBank().catch((e) => bankBox.replaceChildren(p(e.message, 'error'))));
  return node;
}

function historyCard(w, send) {
  const list = el('div');
  let shown = 0;
  const line = (l) => {
    const waiting = ['PENDING', 'REQUESTED'].includes(l.status);
    return el('div', { className: 'entry' },
      row(l.note, `${l.amountKobo < 0 ? '−' : '+'}\u00a0${naira(Math.abs(l.amountKobo))}`),
      p([day(l.at), STATUS[l.status], l.type === 'topup' || l.type === 'withdrawal' ? l.ref : ''].filter(Boolean).join(' · '), 'muted'),
      waiting && w.canMove ? button('Cancel request', () => send('cancel', { id: l.id }), 'compact') : null);
  };
  const more = button('Show more', () => {
    list.append(...w.lines.slice(shown, shown + 10).map(line));
    shown += 10;
    more.hidden = shown >= w.lines.length;
  });
  more.click();
  return card(h2('History'), ...(w.lines.length ? [list, more] : [empty('Nothing yet. Money in and out shows here.')]));
}
