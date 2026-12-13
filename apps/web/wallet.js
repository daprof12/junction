// The wallet, for riders, drivers and car owners: balance, adding money, withdrawing and history.
import { api, button, card, el, h2, naira, p, row } from '/common.js';

const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' });
const WAITING = { PENDING: ' (waiting for confirmation)', REQUESTED: ' (being paid)', REJECTED: ' (not accepted)' };
const input = (label, props = {}) => {
  const node = el('input', { placeholder: label, ...props });
  node.setAttribute('aria-label', label);
  return node;
};
const kobo = (node) => Math.round(Number(node.value) * 100);

export async function walletCard(token, redraw) {
  const w = await api('/v1/wallet', { token });
  const send = async (path, body) => {
    await api(`/v1/wallet/${path}`, { method: 'POST', token, body });
    await redraw();
  };
  const addAmount = input('Amount in naira', { type: 'number', min: 0, step: 100 });
  const ref = input('Reference on your bank transfer', { maxLength: 40 });
  const outAmount = input('Amount to withdraw in naira', { type: 'number', min: 0, step: 100 });
  const payTo = input('Bank, account number and account name', { maxLength: 80 });
  const owes = w.balanceKobo < 0;

  return card(h2('Wallet'), el('div', { className: 'money', textContent: naira(Math.abs(w.balanceKobo)) }),
    p(owes ? 'You owe Junction. Add money to clear it.' : 'Your balance.', owes ? 'warn' : 'muted'),
    w.availableKobo !== w.balanceKobo ? p(`${naira(Math.max(0, w.availableKobo))} free to use. The rest is held for your ride.`, 'muted') : null,
    w.limitKobo ? p(`You can go online while you owe no more than ${naira(w.limitKobo)}.`, 'muted') : null,
    w.companyFeeBps ? p(`Junction keeps ${w.companyFeeBps / 100}% of what you earn from drivers. Cars we manage pay the management fee instead.`, 'muted') : null,
    w.canMove ? el('details', {}, el('summary', { textContent: 'Add money' }),
      p(w.payInto ? `Send the money by bank transfer to ${w.payInto}, then tell us here.` : 'Send the money to Junction by bank transfer, then tell us here.', 'muted'),
      addAmount, ref, button('I have sent it', () => send('topup', { amountKobo: kobo(addAmount), ref: ref.value }), 'primary')) : null,
    w.canMove && w.availableKobo > 0 ? el('details', {}, el('summary', { textContent: 'Withdraw' }), outAmount, payTo,
      button('Ask to withdraw', () => send('withdraw', { amountKobo: kobo(outAmount), payTo: payTo.value }), 'primary')) : null,
    w.lines.length ? el('details', {}, el('summary', { textContent: 'History' }), ...w.lines.map((l) =>
      row(`${day(l.at)} · ${l.note}${WAITING[l.status] ?? ''}`, `${l.amountKobo < 0 ? '−' : '+'}\u00a0${naira(Math.abs(l.amountKobo))}`))) : null);
}
