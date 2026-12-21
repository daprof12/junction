// The operations desk's people screens: user accounts and their records, wallets, and the team.
import { api, button, el, empty, h2, naira, p, row, stats } from '/common.js';
import { field } from '/widgets.js';
import { badge, day, fileView, input, items, popup, section, select, tick, when, words, placeAndDate, matchForm, tabbed } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const KIND = { rider: 'passenger', driver: 'driver', company: 'company or owner' };
const ICON = { rider: 'Account', driver: 'car', company: 'car', staff: 'Account' };
const signed = (n) => `${n < 0 ? '−' : ''}${naira(Math.abs(n))}`;

// A titled block inside a record pop-up. Left out when the viewer's role does not cover it.
const part = (title, list, line, whenEmpty) => (list
  ? el('section', { className: 'part' }, el('h3', { textContent: `${title} (${list.length})` }), ...(list.length ? list.map(line) : [p(whenEmpty, 'muted')]))
  : null);
const activityLine = (a) => row(`${a.action} ${a.kind}${a.detail ? ` · ${a.detail}` : ''}${a.reason ? ` · ${a.reason}` : ''}`, `${when(a.at)} · ${a.by}`);

function recordView(token, u, act = {}) {
  const file = el('div');
  const about = [
    row('Account', KIND[u.kind] ?? u.kind), row('Phone', u.phone ?? 'None'), u.email ? row('Email', u.email) : null, u.emergency ? row('Emergency contact', u.emergency) : null, u.joinedAt ? row('Joined', day(u.joinedAt)) : null,
    u.region ? row('Location', [u.area, u.region].filter(Boolean).join(', ')) : null,
    u.kind === 'driver' ? row('Vehicle', u.plate || 'None yet') : null,
    u.kind === 'driver' && u.missing?.length ? row('Still needed', u.missing.join(', ')) : null,
    u.kind === 'company' ? row('Contact', u.contactName) : null, u.regNo ? row('CAC number', u.regNo) : null,
    u.wallet ? row('Wallet balance', signed(u.wallet.balanceKobo)) : null,
  ];
  const documents = part('Documents', u.documents, (d) => el('div', { className: 'docline' }, row(d.label, words(d.status)),
    d.file ? button('Open file', () => fileView(token, d.file, file), 'link') : null,
    d.file && d.status === 'PENDING' && act.document ? act.document(d) : null), 'None.');
  return tabbed([
    ['Overview', [...about,
      part('Cars', u.vehicles, (v) => row([v.plate, v.make, v.model].filter(Boolean).join(' '), words(v.status)), 'No cars listed.'),
      part('Their team', u.team, (m) => row(`${m.name ?? m.phone} · ${m.staffRole}`, m.phone), 'Only the owner.'),
      part('Driver contracts', u.contracts, (c) => row(`${c.driverName} · ${c.plate} · ${words(c.terms.type)} · ${words(c.status)}`, `paid ${naira(c.paidKobo)} · owes ${naira(c.arrearsKobo)}`), 'No contracts.')]],
    ['Trips', [part(u.kind === 'company' ? 'Trips by their drivers' : 'Trips', u.history, (t) => row(
      `${when(t.at)} · ${t.from ? `${t.from} → ${t.to}` : `${t.driverName} · ${t.plate}`} · ${words(t.state)}`, naira(t.fareKobo)), 'No trips yet.')]],
    ['Money', [part('Wallet history', u.wallet?.lines, (l) => row(`${day(l.at)} · ${l.note || words(l.type)}${l.status && l.status !== 'DONE' ? ` (${words(l.status)})` : ''}`, signed(l.amountKobo)), 'No money has moved.')]],
    ['Documents', [documents, documents ? file : null]],
    ['Support', [part('Support requests', u.tickets, (t) => row(`${day(t.at)} · ${t.subject}`, words(t.status)), 'None.'),
      part('Trip reports', u.disputes, (d) => row(`${day(d.at)} · ${words(d.reason)}`, words(d.status)), 'None.'),
      part('SOS alerts', u.alerts, (a) => row(when(a.at), words(a.status)), 'None.')]],
    ['Activity', [part('What their company team did', u.companyActivity, (a) => row(`${a.by} · ${words(a.action.replaceAll('/', ' '))}`, when(a.at)), 'Nothing yet.'),
      part('Actions on this account', u.activity, activityLine, 'Nothing recorded.'),
      part('What they did', u.records, activityLine, 'Nothing recorded.')]],
  ]);
}

export async function usersScreen(token, may) {
  const q = input('Search accounts by name, phone or plate', { type: 'search', maxLength: 40, placeholder: 'Name, phone or plate' });
  const kind = select('Kind of account', [['', 'All accounts'], ['rider', 'Passengers'], ['driver', 'Drivers'], ['company', 'Companies and car owners']]);
  const list = el('div');
  const count = el('p', { className: 'muted', role: 'status' });

  // The pop-up: state, then what needs doing, then the records.
  const open = (u) => popup(u.name, async (sheet) => {
    const record = await api(`/v1/admin/users/${u.kind}/${u.id}`, { token });
    const again = async () => {
      await search();
      open(u);
    };
    const post = async (path, body) => {
      await api(path, { method: 'POST', token, body });
      await again();
    };
    const s = record.suspended;
    const waiting = u.kind === 'company' ? record.status === 'PENDING' : u.kind === 'driver' && !record.verified;
    const state = s ? badge('Suspended', 'bad') : u.kind === 'rider' ? badge('Active', 'approved') : badge(waiting ? 'Waiting for checks' : record.verified ? 'Verified' : 'Not approved', record.verified ? 'approved' : 'pending');
    const actions = [];
    if (waiting && may('verify')) {
      const why = input(`Reason for rejecting ${u.name}`, { maxLength: 200, placeholder: 'Reason if rejecting' });
      const review = (approve) => post('/v1/admin/review', { kind: u.kind, id: u.id, approve, reason: why.value });
      actions.push(['Approve or reject', [sheet.act('Approve', () => review(true), 'primary'), why, sheet.act('Reject', () => review(false), 'danger')]]);
    }
    if (u.kind === 'driver' && record.hasVehicle === false && may('fleet')) {
      const { drivers, cars } = await api('/v1/admin/matching', { token });
      const match = drivers.find((d) => d.id === u.id);
      if (match) actions.push([match.offered ? 'Offer sent — change it' : 'Give a car', matchForm(sheet, match, cars, (body) => post(`/v1/admin/matching/${u.id}`, body))]);
    }
    if (may('suspend')) {
      const reason = input(`Reason for suspending ${u.name}`, { maxLength: 200, placeholder: 'Reason (the person sees it)' });
      const set = (suspend) => post(`/v1/admin/users/${u.kind}/${u.id}`, { suspend, reason: reason.value });
      actions.push([s ? 'Restore account' : 'Suspend account', s ? [sheet.act('Restore account', () => set(false), 'primary')] : [reason, sheet.act('Suspend account', () => set(true), 'danger')]]);
    }
    // One action is open at a time, so the pop-up is not a wall of buttons.
    const panel = el('div', { className: 'actionpanel' });
    let open_ = null;
    const choices = actions.map(([name, nodes]) => {
      const b = button(name, () => {
        open_ = open_ === name ? null : name;
        for (const other of choices) other.setAttribute('aria-pressed', String(other === b && !!open_));
        panel.replaceChildren(...(open_ ? nodes : []));
      }, 'compact');
      return b;
    });
    const documentAction = may('verify') ? (d) => el('div', { className: 'actions' },
      sheet.act('Approve', () => post(`/v1/admin/documents/${d.file.id}`, { approve: true }), 'compact'),
      sheet.act('Reject', () => post(`/v1/admin/documents/${d.file.id}`, { approve: false, reason: 'Not clear enough. Please upload it again.' }), 'compact')) : null;
    return [el('div', { className: 'who' }, el('strong', { textContent: KIND[u.kind] }), state),
      s ? p(`Suspended ${day(s.at)} by ${s.by}: ${s.reason}`, 'warn') : null,
      el('div', { className: 'actions' }, may('messages') ? sendMessageButton(token, u) : null, ...choices), panel,
      recordView(token, record, { document: documentAction })];
  });

  const filters = placeAndDate(() => run());
  let asked = 0;
  async function search() {
    const mine = ++asked;
    const found = await api(`/v1/admin/users?q=${encodeURIComponent(q.value)}&kind=${kind.value}&${filters.query()}`, { token });
    filters.states(found.states);
    if (mine !== asked) return; // a later search has started
    count.textContent = found.total > found.users.length ? `Showing ${found.users.length} of ${found.total}. Search to narrow it down.` : `${found.total} found`;
    list.replaceChildren(items(found.users.map((u) => ({
      icon: ICON[u.kind], label: u.name,
      hint: [KIND[u.kind], u.phone, u.plate, u.region, u.area, u.kind === 'company' ? `${u.cars} cars` : `${u.trips} trips`].filter(Boolean).join(' · '),
      end: u.suspended ? badge('Suspended', 'bad') : u.kind === 'rider' ? null : badge(u.verified ? 'Verified' : 'Not verified', u.verified ? 'approved' : 'pending'),
      onclick: () => open(u),
    })), 'No account matches.'));
  }
  const run = () => search().catch((e) => (count.textContent = e.message));
  q.oninput = run;
  kind.onchange = run;
  await search();
  return el('div', {}, el('div', { className: 'filters' }, q, kind), filters.node, count, list);
}

const kobo = (node) => Math.round(Number(node.value) * 100);
const owes = (n) => (n < 0 ? `owes ${naira(-n)}` : n > 0 ? `is owed ${naira(n)}` : 'settled');

export async function walletScreen(token) {
  const root = el('div');
  const send = async (sheet, path, body) => {
    await api(`/v1/admin/wallets/${path}`, { method: 'POST', token, body });
    sheet.close();
    await draw();
  };
  const who = (a) => `${a.name} · ${KIND[a.kind]}`;
  const account = (a) => popup(a.name, (sheet) => {
    const money = input(`Amount in naira for ${a.name}`, { type: 'number', min: 0, step: 50 });
    const ref = input('Bank reference (for a payment)', { maxLength: 40 });
    const why = input('Reason (for a correction)', { maxLength: 120 });
    const path = `${a.kind}/${a.id}`;
    return [p(`${KIND[a.kind]} · ${owes(a.balanceKobo)}${a.phone ? ` · ${a.phone}` : ''}`, 'muted'),
      p('Entries are records. Move the money through your bank first.', 'muted'), money, ref,
      sheet.act('Record payment received', () => send(sheet, `${path}/payment`, { amountKobo: kobo(money), ref: ref.value }), 'primary'), why,
      sheet.act('Add to balance', () => send(sheet, `${path}/adjust`, { amountKobo: kobo(money), direction: 'add', note: why.value })),
      sheet.act('Take from balance', () => send(sheet, `${path}/adjust`, { amountKobo: kobo(money), direction: 'take', note: why.value })),
      a.hasPin ? sheet.act('Reset wallet PIN', () => send(sheet, `${path}/reset-pin`, {})) : null];
  });
  const waiting = (w, gateway) => popup(who(w), (sheet) => {
    const topUp = w.type === 'topup';
    const ref = input('Bank reference of your payment', { maxLength: 40 });
    if (w.status === 'SENDING') {
      const otp = input('Code Paystack sent to the business phone', { inputMode: 'numeric', maxLength: 12, autocomplete: 'off' });
      return [row('Amount', naira(w.amountKobo)), p(`Being sent to ${w.payTo}.`, 'muted'),
        ...(w.needsOtp ? [otp, sheet.act('Confirm code', () => send(sheet, `entries/${w.id}/otp`, { otp: otp.value }))] : []),
        sheet.act('Check status', () => send(sheet, `entries/${w.id}/check`, {}), 'primary')];
    }
    const viaPaystack = !topUp && gateway && w.canSend;
    return [row('Amount', naira(w.amountKobo)),
      p(topUp ? `Says they sent this. Reference ${w.ref}. Check your bank before confirming.` : `Wants to withdraw to ${w.payTo}.${viaPaystack ? '' : ' Pay it from your bank first.'}`, 'muted'),
      viaPaystack ? sheet.act(gateway.test ? 'Pay with Paystack (test)' : 'Pay with Paystack', () => send(sheet, `entries/${w.id}/send`, {}), 'primary') : null,
      viaPaystack ? p('Or, if you paid from your bank:', 'muted') : null,
      topUp ? null : ref,
      sheet.act(topUp ? 'Money received' : 'Mark as paid', () => send(sheet, `entries/${w.id}`, { approve: true, ref: ref.value }), viaPaystack ? '' : 'primary'),
      sheet.act(topUp ? 'Not received' : 'Turn down', () => send(sheet, `entries/${w.id}`, { approve: false }), 'danger')];
  });
  const settings = (d) => popup('Commission and limits', (sheet) => {
    const limit = input('Most a driver may owe, in naira (0 for no limit)', { type: 'number', min: 0, step: 500, value: d.limitKobo / 100 });
    const fee = input('Our commission from companies and car owners, %', { type: 'number', min: 0, max: 30, step: 0.5, value: d.companyFeeBps / 100 });
    const payInto = input('Bank account people pay into (bank, number, name)', { maxLength: 120, value: d.payInto });
    return [p('Commission from drivers is set under Pricing.', 'muted'),
      ...field('wfee', 'Commission from companies and car owners (%)', fee), ...field('wlimit', 'Debt limit for drivers (₦, 0 for none)', limit), ...field('wbank', 'Account people pay into', payInto),
      sheet.act('Save', () => send(sheet, 'settings', { limitKobo: kobo(limit), companyFeeBps: Math.round(Number(fee.value) * 100), payInto: payInto.value }), 'primary')];
  });

  async function draw() {
    const d = await api('/v1/admin/wallets', { token });
    root.replaceChildren(
      stats([['Owed to us', naira(d.owedToUsKobo)], ['We owe', naira(d.weOweKobo), d.weOweKobo > 0],
        ['Commission from drivers', naira(d.earned.driversKobo)], ['From companies and owners', naira(d.earned.companiesKobo)], ['Management fees', naira(d.earned.managedKobo)]]),
      p(d.gateway ? `Paystack is on${d.gateway.test ? ' in test mode' : ''}.` : 'Paystack is not set up: payments are by bank transfer.', 'muted'),
      section('Waiting for you', d.waiting.map((w) => ({
        icon: 'Wallet', label: who(w), hint: w.type === 'topup' ? 'Says they sent money' : `Withdrawal to ${w.payTo}`, end: badge(naira(w.amountKobo), 'pending'),
        onclick: () => waiting(w, d.gateway),
      })), 'Nothing waiting.'),
      section('Balances', d.accounts.slice(0, 100).map((a) => ({
        icon: ICON[a.kind], label: a.name, hint: `${KIND[a.kind]}${a.phone ? ` · ${a.phone}` : ''}`, end: badge(owes(a.balanceKobo), a.balanceKobo < 0 ? 'bad' : ''),
        onclick: () => account(a),
      })), 'No wallets yet.'),
      section('Settings', [{ icon: 'Wallet', label: 'Commission and limits', hint: `${d.companyFeeBps / 100}% from companies and owners`, onclick: () => settings(d) }], ''));
  }
  await draw();
  return root;
}

// ---- the desk team and what each role may do ----
export async function teamScreen(token, me) {
  const root = el('div');
  const mine = (areas) => areas.every((a) => me.areas.includes(a));
  const keyView = (name, key) => [
    p(`Copy it now and give it to ${name} privately. It is not shown again.`, 'warn'),
    el('input', { value: key, readOnly: true, ariaLabel: 'Access key', onfocus: (e) => e.target.select() })];
  const post = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });

  async function draw() {
    const { members, roles, areas } = await api('/v1/admin/staff', { token });
    const label = Object.fromEntries(areas.map((a) => [a.id, a.label]));
    // Only roles you could hand out yourself.
    const rolePicker = (value) => select('Role', roles.filter((r) => mine(r.areas)).map((r) => [r.id, r.label]), value);

    const member = (m) => popup(m.name, async (sheet) => {
      const record = await api(`/v1/admin/users/staff/${m.id}`, { token });
      const change = async (body) => {
        const result = await post(`staff/${m.id}`, body);
        await draw();
        if (result.key) sheet.show(`Access key for ${m.name}`, ...keyView(m.name, result.key));
        else sheet.close();
      };
      const pick = rolePicker(m.role);
      const locked = m.name === me.name ? 'Another administrator changes your own account.' : !mine(m.areas) ? 'This person holds permissions you do not have.' : '';
      return [row('Role', m.roleLabel), row('Access', m.active ? 'On' : 'Removed'), row('Added', day(m.createdAt)), row('Last signed in', when(m.lastSignIn)),
        part('Can do', m.areas, (a) => p(label[a]), 'Nothing.'),
        ...(locked ? [p(locked, 'muted')] : [pick, sheet.act('Change role', () => change({ role: pick.value }), 'primary'),
          sheet.act('Give a new key', () => change({ newKey: true })),
          sheet.act(m.active ? 'Remove access' : 'Restore access', () => change({ active: !m.active }), m.active ? 'danger' : '')]),
        part('What they did', record.activity, activityLine, 'Nothing recorded yet.'),
        part('Changes to their account', record.records, activityLine, 'None.')];
    });

    const addMember = () => popup('Add a team member', (sheet) => {
      const name = el('input', { maxLength: 40 });
      const role = rolePicker('verifier');
      return [p('Each person signs in with their own key, so the audit log shows who did what.', 'muted'),
        ...field('sname', 'Full name', name), ...field('srole', 'Role', role),
        sheet.act('Add and create key', async () => {
          const made = await post('staff', { name: name.value, role: role.value });
          await draw();
          sheet.show(`Access key for ${made.member.name}`, ...keyView(made.member.name, made.key));
        }, 'primary')];
    });

    const editRole = (role) => popup(role ? role.label : 'Add a role', (sheet) => {
      if (role && (role.builtIn || !mine(role.areas))) {
        return [p(role.builtIn ? 'A built-in role. Add your own to choose different permissions.' : 'This role holds permissions you do not have.', 'muted'),
          part('Can do', role.areas, (a) => p(label[a]), 'Nothing.')];
      }
      const name = el('input', { maxLength: 40, value: role?.label ?? '' });
      const boxes = areas.filter((a) => mine([a.id])).map((a) => ({ id: a.id, ...tick(a.label, role?.areas.includes(a.id)) }));
      return [...field('rname', 'Role name', name), ...boxes.map((b) => b.node),
        sheet.act('Save role', async () => {
          await post('roles', { id: role?.id, label: name.value, areas: boxes.filter((b) => b.box.checked).map((b) => b.id) });
          sheet.close();
          await draw();
        }, 'primary'),
        role ? sheet.act('Remove role', async () => {
          await post(`roles/${role.id}/remove`);
          sheet.close();
          await draw();
        }, 'danger') : null];
    });

    root.replaceChildren(
      section('Team members', members.map((m) => ({
        icon: 'Account', label: m.name, hint: `${m.roleLabel} · last signed in ${day(m.lastSignIn)}`,
        end: m.active ? badge('Active', 'approved') : badge('Access removed', 'bad'), onclick: () => member(m),
      })), 'Only the owner key so far.', button('Add a team member', addMember, 'compact')),
      section('Roles and permissions', roles.map((r) => ({
        icon: 'doc', label: r.label, hint: `${r.areas.length} of ${areas.length} permissions · ${r.people} ${r.people === 1 ? 'person' : 'people'}`,
        end: badge(r.builtIn ? 'Built in' : 'Custom'), onclick: () => editRole(r),
      })), '', button('Add a role', () => editRole(null), 'compact')));
  }
  await draw();
  return root;
}
