// The operations desk's people screens: user accounts and their records, wallets, and the team.
import { api, button, el, naira, p, row } from '/common.js';
import { field } from '/widgets.js';
import { badge, confirmed, day, facts, filePane, filterBar, footbar, headline, input, matchForm, part, placeBoxes, popup, secret, select, step, tabbed, table, tableSection, tick, tiles, toast, when, withReason, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const KIND = { rider: 'Passenger', driver: 'Driver', company: 'Company or owner', staff: 'Team member' };
const ICON = { rider: 'Account', driver: 'car', company: 'building', staff: 'team' };
const signed = (n) => `${n < 0 ? '−' : ''}${naira(Math.abs(n))}`;

// A list inside a record. Left out when the viewer's role does not cover it.
const records = (title, list, line, whenEmpty) => (list ? part(`${title} (${list.length})`, ...(list.length ? list.map(line) : [p(whenEmpty, 'muted')])) : null);
const activityLine = (a) => row(`${a.action} ${a.kind}${a.detail ? ` · ${a.detail}` : ''}${a.reason ? ` · ${a.reason}` : ''}`, `${when(a.at)} · ${a.by}`);

function recordView(sheet, token, u, review) {
  const file = (d) => step(sheet, 'Open file', () => [filePane(token, d.file), d.status === 'PENDING' && review ? review(d) : null], 'link');
  return tabbed([
    ['Overview', [facts(['Phone', u.phone ?? 'None'], u.email ? ['Email', u.email] : null, u.emergency ? ['Emergency contact', u.emergency] : null, u.joinedAt ? ['Joined', day(u.joinedAt)] : null,
      u.region ? ['Location', [u.area, u.region].filter(Boolean).join(', ')] : null, u.kind === 'driver' ? ['Vehicle', u.plate || 'None yet'] : null,
      u.kind === 'driver' && u.missing?.length ? ['Still needed', u.missing.join(', ')] : null, u.kind === 'company' ? ['Contact', u.contactName] : null,
      u.regNo ? ['CAC number', u.regNo] : null, u.wallet ? ['Wallet balance', signed(u.wallet.balanceKobo)] : null),
    records('Cars', u.vehicles, (v) => row([v.plate, v.make, v.model].filter(Boolean).join(' '), words(v.status)), 'No cars listed.'),
    records('Their team', u.team, (m) => row(`${m.name ?? m.phone} · ${m.staffRole}`, m.phone), 'Only the owner.'),
    records('Driver contracts', u.contracts, (c) => row(`${c.driverName} · ${c.plate} · ${words(c.terms.type)} · ${words(c.status)}`, `paid ${naira(c.paidKobo)} · owes ${naira(c.arrearsKobo)}`), 'No contracts.')]],
    ['Trips', [records(u.kind === 'company' ? 'Trips by their drivers' : 'Trips', u.history, (t) => row(
      `${when(t.at)} · ${t.from ? `${t.from} → ${t.to}` : `${t.driverName} · ${t.plate}`} · ${words(t.state)}`, naira(t.fareKobo)), 'No trips yet.')]],
    ['Money', [records('Wallet history', u.wallet?.lines, (l) => row(`${day(l.at)} · ${l.note || words(l.type)}${l.status && l.status !== 'DONE' ? ` (${words(l.status)})` : ''}`, signed(l.amountKobo)), 'No money has moved.')]],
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

export async function usersScreen(token, may) {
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
      sheet.act('Approve', () => post(`/v1/admin/documents/${d.file.id}`, { approve: true }, `${d.label} approved`), 'primary')) : null;
    return [headline(KIND[u.kind], state),
      s ? p(`Suspended ${day(s.at)} by ${s.by}: ${s.reason}`, 'warn') : null,
      el('div', { className: 'actions' }, may('messages') ? sendMessageButton(token, u) : null,
        record.phone ? el('a', { className: 'button compact', href: `tel:${record.phone}`, textContent: 'Call' }) : null,
        match ? step(sheet, match.offered ? 'Change the car offered' : 'Give a car', () => matchForm(sheet, match, cars, (body) => post(`/v1/admin/matching/${u.id}`, body, `Offer sent to ${u.name}`)), 'compact') : null),
      recordView(sheet, token, record, documentReview),
      footbar(
        may('suspend') && !s ? withReason(sheet, 'Suspend', { note: `${u.name} is signed out and cannot use Junction until you restore the account. They see this reason.`, reasons: SUSPEND_REASONS, yes: 'Suspend account' },
          (reason) => post(`/v1/admin/users/${u.kind}/${u.id}`, { suspend: true, reason }, `${u.name} suspended`)) : null,
        may('suspend') && s ? sheet.act('Restore account', () => post(`/v1/admin/users/${u.kind}/${u.id}`, { suspend: false, reason: '' }, `${u.name} restored`), 'primary') : null,
        waiting && may('verify') ? withReason(sheet, 'Reject', { note: 'They see this reason and can send their details again.', reasons: REJECT_REASONS }, (reason) => review(false, reason)) : null,
        waiting && may('verify') ? sheet.act('Approve', () => review(true), 'primary') : null)];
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
  return el('div', {}, filters.node, list);
}

const kobo = (node) => Math.round(Number(node.value) * 100);
const owes = (n) => (n < 0 ? `Owes ${naira(-n)}` : n > 0 ? `Is owed ${naira(n)}` : 'Settled');

export async function walletScreen(token, actions) {
  const root = el('div');
  const send = async (sheet, path, body, done) => {
    await api(`/v1/admin/wallets/${path}`, { method: 'POST', token, body });
    sheet.close();
    toast(done);
    await draw();
  };
  const account = (a) => popup(a.name, (sheet) => {
    const path = `${a.kind}/${a.id}`;
    const amount = () => input('Amount (₦)', { type: 'number', min: 0, step: 50, placeholder: '0' });
    return [headline(KIND[a.kind], badge(owes(a.balanceKobo), a.balanceKobo < 0 ? 'bad' : '')), facts(['Phone', a.phone || 'None'], ['Wallet PIN', a.hasPin ? 'Set' : 'Not set']),
      p('Entries here are records. Move the money through your bank first.', 'muted'),
      footbar(
        a.hasPin ? confirmed(sheet, 'Reset PIN', { note: `${a.name} chooses a new wallet PIN before their next withdrawal.`, yes: 'Reset wallet PIN' }, () => send(sheet, `${path}/reset-pin`, {}, 'Wallet PIN reset'), '') : null,
        step(sheet, 'Correct balance', () => {
          const [money, why] = [amount(), input('Reason', { maxLength: 120, placeholder: '' })];
          const way = select('What to do', [['add', 'Add to the balance'], ['take', 'Take from the balance']]);
          return [way, money, why, footbar(button('Go back', sheet.pop), sheet.act('Save correction', () => send(sheet, `${path}/adjust`, { amountKobo: kobo(money), direction: way.value, note: why.value }, 'Balance corrected'), 'primary'))];
        }),
        step(sheet, 'Record payment', () => {
          const [money, ref] = [amount(), input('Bank reference', { maxLength: 40, placeholder: '' })];
          return [money, ref, footbar(button('Go back', sheet.pop), sheet.act('Record payment received', () => send(sheet, `${path}/payment`, { amountKobo: kobo(money), ref: ref.value }, 'Payment recorded'), 'primary'))];
        }, 'primary'))];
  });
  const waiting = (w, gateway) => popup(w.name, (sheet) => {
    const topUp = w.type === 'topup';
    const top = [headline(topUp ? 'Payment to confirm' : 'Withdrawal to pay', badge(naira(w.amountKobo), 'pending')),
      facts(['Account', KIND[w.kind]], w.phone ? ['Phone', w.phone] : null, topUp ? ['Reference', w.ref] : ['Pay to', w.payTo], ['Asked', when(w.at)])];
    if (w.status === 'SENDING') {
      const otp = input('Code Paystack sent to the business phone', { inputMode: 'numeric', maxLength: 12, autocomplete: 'off', placeholder: '' });
      return [...top, p('Paystack is sending this now.', 'muted'), w.needsOtp ? otp : null,
        footbar(sheet.act('Check status', () => send(sheet, `entries/${w.id}/check`, {}, 'Status checked'), w.needsOtp ? '' : 'primary'),
          w.needsOtp ? sheet.act('Confirm code', () => send(sheet, `entries/${w.id}/otp`, { otp: otp.value }, 'Code confirmed'), 'primary') : null)];
    }
    const viaPaystack = !topUp && gateway && w.canSend;
    const no = confirmed(sheet, topUp ? 'Not received' : 'Turn down', { note: topUp ? 'The payment is not added to their wallet.' : `${naira(w.amountKobo)} goes back into their wallet.`, yes: topUp ? 'Mark as not received' : 'Turn down withdrawal' },
      () => send(sheet, `entries/${w.id}`, { approve: false }, topUp ? 'Marked as not received' : 'Withdrawal turned down'));
    if (topUp) {
      return [...top, p('Check that the money is in your bank account before you confirm.', 'warn'),
        footbar(no, sheet.act('Money received', () => send(sheet, `entries/${w.id}`, { approve: true, ref: '' }, 'Payment confirmed'), 'primary'))];
    }
    const byBank = step(sheet, viaPaystack ? 'I paid from the bank' : 'Mark as paid', () => {
      const ref = input('Bank reference of your payment', { maxLength: 40, placeholder: '' });
      return [ref, footbar(button('Go back', sheet.pop), sheet.act('Mark as paid', () => send(sheet, `entries/${w.id}`, { approve: true, ref: ref.value }, 'Withdrawal marked as paid'), 'primary'))];
    }, viaPaystack ? '' : 'primary');
    return [...top, viaPaystack ? null : p('Pay it from your bank first, then mark it as paid.', 'muted'),
      footbar(no, byBank, viaPaystack ? sheet.act(gateway.test ? 'Pay with Paystack (test)' : 'Pay with Paystack', () => send(sheet, `entries/${w.id}/send`, {}, 'Sent to Paystack'), 'primary') : null)];
  });
  const settings = (d) => popup('Commission and limits', (sheet) => {
    const limit = input('Most a driver may owe', { type: 'number', min: 0, step: 500, value: d.limitKobo / 100 });
    const fee = input('Commission from companies', { type: 'number', min: 0, max: 30, step: 0.5, value: d.companyFeeBps / 100 });
    const payInto = input('Account people pay into', { maxLength: 120, value: d.payInto });
    for (const box of [limit, fee, payInto]) box.removeAttribute('aria-label');
    return [p('Commission from drivers is set under Pricing.', 'muted'),
      ...field('wfee', 'Commission from companies and car owners (%)', fee), ...field('wlimit', 'Debt limit for drivers (₦, 0 for none)', limit), ...field('wbank', 'Account people pay into (bank, number, name)', payInto),
      footbar(sheet.act('Save changes', () => send(sheet, 'settings', { limitKobo: kobo(limit), companyFeeBps: Math.round(Number(fee.value) * 100), payInto: payInto.value }, 'Wallet settings saved'), 'primary'))];
  }, { small: true });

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

  async function draw() {
    const d = await api('/v1/admin/wallets', { token });
    accounts = d.accounts;
    actions(button('Commission and limits', () => settings(d)));
    drawBalances();
    root.replaceChildren(
      tiles([{ label: 'Owed to us', value: naira(d.owedToUsKobo), icon: 'Wallet' }, { label: 'We owe', value: naira(d.weOweKobo), icon: 'Wallet', alert: d.weOweKobo > 0 },
        { label: 'Commission from drivers', value: naira(d.earned.driversKobo), icon: 'Earnings' }, { label: 'From companies and owners', value: naira(d.earned.companiesKobo), icon: 'Earnings' },
        { label: 'Management fees', value: naira(d.earned.managedKobo), icon: 'Earnings' }]),
      tableSection('Waiting for you', ['Name', 'Request', 'Asked', '#Amount', 'Status'], d.waiting.map((w) => ({
        id: w.id, icon: 'Wallet', onclick: () => waiting(w, d.gateway),
        cells: [w.name, w.type === 'topup' ? 'Says they sent money' : { text: 'Withdrawal', sub: w.payTo }, { text: when(w.at), sort: w.at }, { text: naira(w.amountKobo), sort: w.amountKobo }, badge(w.status === 'SENDING' ? 'Being sent' : w.type === 'topup' ? 'To confirm' : 'To pay', 'pending')],
      })), 'Nothing waiting. Payments to confirm and withdrawals to pay show here.',
      { note: d.gateway ? `Paystack is on${d.gateway.test ? ' in test mode' : ''}.` : 'Paystack is not set up, so payments are by bank transfer.' }),
      el('section', { className: 'group-box' }, el('header', {}, el('h2', { textContent: 'Balances' }), el('span', { className: 'count', textContent: String(accounts.length) })), filters.node, balances));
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
          ['Overview', [facts(['Phone', m.phone || 'Not given'], ['Email', m.email || 'Not given'], ['Added', day(m.createdAt)], ['Last signed in', when(m.lastSignIn)]), part('Can do', ticks(m.areas, label))]],
          ['Activity', [records('What they did', record.activity, activityLine, 'Nothing recorded yet.'), records('Changes to their account', record.records, activityLine, 'None.')]]]),
        locked ? null : footbar(
          m.active ? confirmed(sheet, 'Remove access', { note: `${m.name} is signed out at once and their key stops working. Their past actions stay in the audit log.` }, () => change({ active: false }, `${m.name} no longer has access`))
            : sheet.act('Restore access', () => change({ active: true }, `${m.name} has access again`)),
          confirmed(sheet, 'New key', { note: `${m.name}’s old key stops working at once.`, yes: 'Make a new key' }, () => change({ newKey: true }), ''),
          step(sheet, 'Change role', () => {
            const pick = rolePicker(m.role);
            return [pick, footbar(button('Go back', sheet.pop), sheet.act('Save role', () => change({ role: pick.value }, `${m.name}’s role is changed`), 'primary'))];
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
