// What belongs to the person at the operations desk: their notifications and their own profile.
import { AppError } from './domain.js';
import { OWNER } from './staff.js';

const LIST = 40;

// Everything waiting for this person, newest first. Each role is told only about its own work.
function waitingFor(who, { platform, fleet, accounts, trips, documents, wallet, messaging, safety, managed, settling, nameOf }) {
  const may = (area) => who.areas.includes(area);
  const joined = (role, id) => accounts.forSubject(role, id)?.createdAt ?? 0;
  const out = [];
  // page and record say where a click leads.
  const add = (page, record, icon, title, hint, at, urgent = false) => out.push({ page, record, icon, title, hint, at: at || 0, urgent });
  if (may('safety')) {
    for (const i of safety.list()) {
      if (i.status !== 'OPEN') continue;
      const name = i.raisedBy === 'driver' ? i.driverName : i.passengerName;
      add('Safety', i.id, 'alert', `SOS from ${name ?? `a ${i.raisedBy}`}`, [i.from && `${i.from} → ${i.to}`, i.plate].filter(Boolean).join(' · ') || `Raised by the ${i.raisedBy}`, i.lastAt, true);
    }
    for (const x of trips.disputeQueue()) add('Dashboard', x.id, 'flag', 'Trip report', x.reason.replaceAll('_', ' '), x.at);
    for (const x of settling.queue()) add('Dashboard', x.id, 'Wallet', { deposit: 'Deposit disagreement', papers: 'Papers not handed over', charge: 'Charge disagreement', loss: 'Write-off disagreement' }[x.kind] ?? 'Payment disagreement', `${x.driverName} and ${x.companyName}`, x.at);
    for (const t of fleet.tickets.values()) if (t.status === 'OPEN' && !t.direct) add('Messages', t.id, 'inApp', t.subject, `Support request from a ${t.role}`, t.at);
  }
  if (may('verify')) {
    const queue = fleet.reviewQueue();
    for (const d of documents.queue(nameOf)) add('Dashboard', d.id, 'doc', `${d.label} to review`, d.owner, d.at);
    for (const c of queue.companies) add('Dashboard', c.id, 'building', 'Company to verify', c.name, c.createdAt);
    for (const d of queue.drivers) add('Dashboard', d.id, 'Account', 'Driver to verify', d.name, joined('driver', d.id));
    for (const x of wallet.identityRequests()) add('Dashboard', `${x.kind}:${x.id}`, 'Account', 'Name to confirm', x.name, x.at);
  }
  if (may('fleet')) {
    const board = managed.board();
    for (const a of board.agreements) {
      if (a.status === 'REQUESTED') add('Fleet', a.id, 'building', 'Car owner asks for our service', a.companyName, a.requestedAt);
      if (a.status === 'ACTIVE' && a.service === 'full') for (const x of a.applications) if (x.verified) add('Fleet', a.id, 'Account', 'Driver waiting for a car', `${x.name} · ${a.companyName}`, x.at);
      if (a.status === 'ACTIVE' && a.endAsked) add('Fleet', a.id, 'building', 'Car owner asks to end the agreement', a.companyName, a.endAsked.at);
    }
    for (const x of board.waiting) add('Fleet', x.kind === 'report' ? x.id : x.vehicleId, { report: 'alert', policy: 'umbrella', claim: 'umbrella', job: 'wrench', transfer: 'car', loss: 'Wallet' }[x.kind], `${x.title} · ${x.plate}`, x.from, x.at, x.urgent);
    for (const x of board.closing) add('Fleet', x.contractId, 'Wallet', 'Deposit to return', `${x.driverName} · ${x.plate}`, x.endedAt);
    for (const c of board.cars) {
      for (const x of c.contract?.said ?? []) add('Fleet', c.id, 'Wallet', 'Driver says they have paid', `${c.driver.name} · ${c.plate}`, x.at);
      if (c.contract?.given?.answer?.agreed === false) add('Fleet', c.id, 'car', 'Driver disagrees about the car', `${c.driver.name} · ${c.plate}`, c.contract.given.answer.at);
      if (c.contract?.notice) add('Fleet', c.id, 'Account', 'Driver wants to stop', `${c.driver.name} · ${c.plate}`, c.contract.notice.at);
    }
  }
  if (may('money')) {
    for (const w of wallet.board(() => ({})).waiting) add('Wallets', w.id, 'Wallet', w.first ? 'Second approval needed' : w.type === 'topup' ? 'Payment to confirm' : 'Withdrawal to pay', w.first ? `First approved by ${w.first.name}` : '', w.first?.at ?? w.at);
  }
  if (may('messages')) {
    for (const t of messaging.threads().threads) if (t.unread) add('Messages', `${t.kind}:${t.id}`, 'chat', `Message from ${t.name}`, t.last.slice(0, 80), t.at);
  }
  const mine = messaging.mine('staff', who.id);
  if (mine.unread) add('Profile', 'inbox', 'chat', 'Message for you', mine.messages.at(-1).text.slice(0, 80), mine.messages.at(-1).at);
  return out.sort((a, b) => b.urgent - a.urgent || b.at - a.at);
}

export function deskRoutes({ req, path, query, body, platform, fleet, accounts, trips, documents, wallet, messaging, staff, session, tokenFor, safety, managed, settling, settings }) {
  if (!/^\/v1\/admin\/(me|notifications)(\/|$)/.test(path)) return undefined;
  const who = session(req, 'admin');
  const route = `${req.method} ${path}`;

  if (route === 'GET /v1/admin/me') {
    return { id: who.id, name: who.id === OWNER.id ? 'Owner' : who.name, role: who.role, roleLabel: staff.role(who.memberRole)?.label ?? 'No role', areas: who.areas, owner: who.id === OWNER.id, idleMin: settings.get('idleMin'),
      ...(who.areas.includes('safety') && { police: { name: settings.get('policeName'), phone: settings.get('policePhone') } }) };
  }

  if (route === 'GET /v1/admin/notifications') {
    const nameOf = (role, id) => (role === 'driver' ? platform.drivers.get(id)?.name : role === 'company' ? fleet.companies.get(id)?.name : accounts.byId(id)?.name) || 'Unnamed';
    const seenAt = staff.profile(who.id).seenAt ?? 0;
    // An open SOS stays unread until someone acknowledges it.
    const all = waitingFor(who, { platform, fleet, accounts, trips, documents, wallet, messaging, safety, managed, settling, nameOf }).map((x) => ({ ...x, unread: x.urgent || x.at > seenAt }));
    // The dashboard lists the work that is done on other pages, oldest first.
    if (query.get('for') === 'dashboard') return all.filter((x) => ['Wallets', 'Fleet'].includes(x.page) || (x.page === 'Messages' && x.icon === 'chat')).sort((a, b) => b.urgent - a.urgent || a.at - b.at).slice(0, 200);
    const pages = {};
    for (const x of all) pages[x.page] = (pages[x.page] ?? 0) + 1;
    return { unread: all.filter((x) => x.unread).length, total: all.length, pages, items: all.slice(0, LIST) };
  }
  if (route === 'POST /v1/admin/notifications/read') {
    staff.saveProfile(who.id, { seenAt: platform.now() });
    return { ok: true };
  }

  if (route === 'GET /v1/admin/me/profile') {
    const member = who.id === OWNER.id ? null : staff.member(who.id);
    const { phone = '', email = '' } = staff.profile(who.id);
    const labels = Object.fromEntries(staff.list().areas.map((a) => [a.id, a.label]));
    return {
      name: member ? who.name : 'Owner', phone, email, owner: !member, createdAt: member?.createdAt ?? null, lastSignIn: member?.lastSignIn ?? null,
      roleLabel: staff.role(who.memberRole)?.label ?? 'No role', permissions: who.areas.map((a) => labels[a]),
      activity: fleet.audit.filter((a) => a.by === who.name).slice(-30).reverse()
        .map(({ at, action, kind, detail = '', reason = '' }) => ({ at, action, kind, detail, reason })),
    };
  }
  if (route === 'POST /v1/admin/me/profile') {
    staff.setContact(who.id, body);
    return { ok: true };
  }
  if (route === 'POST /v1/admin/me/key') {
    // The current key is asked for, so a screen left open is not enough to take over an account.
    const { key, version } = staff.replaceOwnKey(who.id, body.key);
    fleet.audit.push({ action: 'replaced the key of', kind: 'staff member', id: who.id, reason: '', detail: who.name, at: platform.now() });
    return { key, token: tokenFor('admin', `${who.id}~${version}`) };
  }
  throw new AppError(404, 'not_found', 'Not found');
}
