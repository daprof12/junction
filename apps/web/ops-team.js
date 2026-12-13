// The operations desk's people screens: riders and drivers, and the team itself.
import { api, button, card, el, empty, h2, naira, p, row, stats } from '/common.js';
import { field } from '/widgets.js';

const day = (t) => (t ? new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' }) : 'never');
const options = (list) => list.map(([value, text]) => el('option', { value, textContent: text }));

export async function usersScreen(token, mayAct) {
  const q = el('input', { type: 'search', placeholder: 'Name, phone or plate', maxLength: 40 });
  q.setAttribute('aria-label', 'Search riders and drivers');
  const kind = el('select', {}, ...options([['', 'Riders and drivers'], ['rider', 'Riders'], ['driver', 'Drivers']]));
  kind.setAttribute('aria-label', 'Kind of account');
  const list = el('div', { className: 'board' });
  const count = el('p', { className: 'muted', role: 'status' });

  const userCard = (u) => {
    const reason = el('input', { maxLength: 200, placeholder: 'Reason (the person sees it)' });
    reason.setAttribute('aria-label', `Reason for suspending ${u.name}`);
    const set = async (suspend) => {
      await api(`/v1/admin/users/${u.kind}/${u.id}`, { method: 'POST', token, body: { suspend, reason: reason.value } });
      await search();
    };
    const facts = [u.kind === 'driver' ? 'Driver' : 'Rider', u.plate, `${u.trips} trips`, u.joinedAt && `joined ${day(u.joinedAt)}`].filter(Boolean).join(' · ');
    return card(h2(u.name), p(u.phone ?? 'No phone (added by a partner or demo)', 'muted'), p(facts, 'muted'),
      u.kind === 'driver' ? p(u.verified ? `Verified · ${u.online ? 'online' : 'offline'}` : `Not verified${u.missing.length ? ` · needs ${u.missing.join(', ')}` : ''}`, 'muted') : null,
      u.suspended ? p(`Suspended ${day(u.suspended.at)} by ${u.suspended.by}: ${u.suspended.reason}`, 'warn') : null,
      ...(!mayAct ? [] : u.suspended ? [button('Restore account', () => set(false))] : [reason, button('Suspend account', () => set(true), 'danger')]));
  };

  let asked = 0;
  async function search() {
    const mine = ++asked;
    const found = await api(`/v1/admin/users?q=${encodeURIComponent(q.value)}&kind=${kind.value}`, { token });
    if (mine !== asked) return; // a later search has started
    count.textContent = found.total > found.users.length ? `Showing ${found.users.length} of ${found.total}. Search to narrow it down.` : `${found.total} found`;
    list.replaceChildren(...(found.users.length ? found.users.map(userCard) : [empty('No account matches.')]));
  }
  const run = () => search().catch((e) => (count.textContent = e.message));
  q.oninput = run;
  kind.onchange = run;
  await search();
  return el('div', {}, card(q, kind, count), list);
}

const kobo = (input) => Math.round(Number(input.value) * 100);
const owes = (n) => (n < 0 ? `owes ${naira(-n)}` : n > 0 ? `is owed ${naira(n)}` : 'settled');
const KIND = { rider: 'passenger', driver: 'driver', company: 'company or owner' };
const input = (label, props = {}) => {
  const node = el('input', { placeholder: label, ...props });
  node.setAttribute('aria-label', label);
  return node;
};

export async function walletScreen(token) {
  const root = el('div');
  const send = async (path, body) => {
    await api(`/v1/admin/wallets/${path}`, { method: 'POST', token, body });
    await draw();
  };
  const who = (a) => `${a.name} · ${KIND[a.kind]}`;
  const accountCard = (a) => {
    const money = input(`Amount in naira for ${a.name}`, { type: 'number', min: 0, step: 50 });
    const ref = input('Bank reference (for a payment)', { maxLength: 40 });
    const why = input('Reason (for a correction)', { maxLength: 120 });
    const path = `${a.kind}/${a.id}`;
    return el('details', { className: 'card' }, el('summary', { textContent: `${who(a)} ${owes(a.balanceKobo)}` }),
      a.phone ? p(a.phone, 'muted') : null, money, ref,
      button('Record payment received', () => send(`${path}/payment`, { amountKobo: kobo(money), ref: ref.value }), 'primary'), why,
      button('Add to balance', () => send(`${path}/adjust`, { amountKobo: kobo(money), direction: 'add', note: why.value })),
      button('Take from balance', () => send(`${path}/adjust`, { amountKobo: kobo(money), direction: 'take', note: why.value })),
      a.hasPin ? button('Reset wallet PIN', () => send(`${path}/reset-pin`, {})) : null);
  };
  const waiting = (w, gateway) => {
    const topUp = w.type === 'topup';
    const ref = input('Bank reference of your payment', { maxLength: 40 });
    if (w.status === 'SENDING') {
      const otp = input('Code Paystack sent to the business phone', { inputMode: 'numeric', maxLength: 12, autocomplete: 'off' });
      return card(row(who(w), naira(w.amountKobo)), p(`Being sent to ${w.payTo}.`, 'muted'),
        ...(w.needsOtp ? [otp, button('Confirm code', () => send(`entries/${w.id}/otp`, { otp: otp.value }))] : []),
        button('Check status', () => send(`entries/${w.id}/check`, {}), 'primary'));
    }
    const viaPaystack = !topUp && gateway && w.canSend;
    return card(row(who(w), naira(w.amountKobo)),
      p(topUp ? `Says they sent this. Reference ${w.ref}. Check your bank before confirming.` : `Wants to withdraw to ${w.payTo}.${viaPaystack ? '' : ' Pay it from your bank first.'}`, 'muted'),
      viaPaystack ? button(gateway.test ? 'Pay with Paystack (test)' : 'Pay with Paystack', () => send(`entries/${w.id}/send`, {}), 'primary') : null,
      viaPaystack ? p('Or, if you paid from your bank:', 'muted') : null,
      topUp ? null : ref,
      button(topUp ? 'Money received' : 'Mark as paid', () => send(`entries/${w.id}`, { approve: true, ref: ref.value }), viaPaystack ? '' : 'primary'),
      button(topUp ? 'Not received' : 'Turn down', () => send(`entries/${w.id}`, { approve: false }), 'danger'));
  };
  async function draw() {
    const d = await api('/v1/admin/wallets', { token });
    const limit = input('Most a driver may owe, in naira (0 for no limit)', { type: 'number', min: 0, step: 500, value: d.limitKobo / 100 });
    const fee = input('Our commission from companies and car owners, %', { type: 'number', min: 0, max: 30, step: 0.5, value: d.companyFeeBps / 100 });
    const payInto = input('Bank account people pay into (bank, number, name)', { maxLength: 120, value: d.payInto });
    root.replaceChildren(
      stats([['Owed to us', naira(d.owedToUsKobo)], ['We owe', naira(d.weOweKobo), d.weOweKobo > 0],
        ['Commission from drivers', naira(d.earned.driversKobo)], ['From companies and owners', naira(d.earned.companiesKobo)], ['Management fees', naira(d.earned.managedKobo)]]),
      card(h2('Waiting for you'), ...(d.waiting.length ? d.waiting.map((w) => waiting(w, d.gateway)) : [empty('Nothing waiting.')])),
      p(d.gateway ? `Paystack is on${d.gateway.test ? ' in test mode' : ''}.` : 'Paystack is not set up: payments are by bank transfer.', 'muted'),
      card(h2('Balances'), p('Entries are records. Move the money through your bank first.', 'muted'),
        ...(d.accounts.length ? d.accounts.slice(0, 100).map(accountCard) : [empty('No wallets yet.')])),
      el('details', { className: 'card' }, el('summary', { textContent: 'Commission and limits' }),
        p('Commission from drivers is set under Pricing.', 'muted'),
        ...field('wfee', 'Commission from companies and car owners (%)', fee), ...field('wlimit', 'Debt limit for drivers (₦, 0 for none)', limit), ...field('wbank', 'Account people pay into', payInto),
        button('Save', () => send('settings', { limitKobo: kobo(limit), companyFeeBps: Math.round(Number(fee.value) * 100), payInto: payInto.value }), 'primary')));
  }
  await draw();
  return root;
}

export async function staffScreen(token, myName) {
  const root = el('div');
  const issued = el('div');
  const showKey = (name, key) => issued.replaceChildren(card(h2(`Access key for ${name}`),
    p('Copy it now and give it to them privately. It is not shown again.', 'warn'),
    el('input', { value: key, readOnly: true, ariaLabel: 'Access key', onfocus: (e) => e.target.select() })));

  async function draw() {
    const { members, roles } = await api('/v1/admin/staff', { token });
    const rolePicker = (value) => Object.assign(el('select', {}, ...options(roles.map((r) => [r.id, r.label]))), { value });
    const change = async (m, body) => {
      const result = await api(`/v1/admin/staff/${m.id}`, { method: 'POST', token, body });
      if (result.key) showKey(m.name, result.key);
      await draw();
    };
    const name = el('input', { maxLength: 40 });
    const role = rolePicker('verifier');
    const member = (m) => {
      const pick = rolePicker(m.role);
      pick.setAttribute('aria-label', `Role of ${m.name}`);
      pick.onchange = () => change(m, { role: pick.value }).catch((e) => { pick.value = m.role; issued.replaceChildren(p(e.message, 'error')); });
      return card(h2(m.name), p(`${m.active ? m.roleLabel : 'Access removed'} · last signed in ${day(m.lastSignIn)}`, m.active ? 'muted' : 'warn'),
        ...(m.name === myName ? [p('Another administrator changes your own account.', 'muted')] : [
          pick,
          button('Give a new key', () => change(m, { newKey: true })),
          button(m.active ? 'Remove access' : 'Restore access', () => change(m, { active: !m.active }), m.active ? 'danger' : ''),
        ]));
    };
    root.replaceChildren(
      card(h2('Add a team member'), p('Each person signs in with their own key, so the audit log shows who did what.', 'muted'),
        ...field('sname', 'Full name', name), ...field('srole', 'Role', role),
        button('Add and create key', async () => {
          const made = await api('/v1/admin/staff', { method: 'POST', token, body: { name: name.value, role: role.value } });
          showKey(made.member.name, made.key);
          await draw();
        }, 'primary')),
      issued,
      el('div', { className: 'board' }, ...(members.length ? members.map(member) : [empty('Only the owner key so far.')])));
  }
  await draw();
  return root;
}
