import { $, api, board, button, card, el, h2, naira, p, panel, render, stats, submitOnEnter, backStep } from '/common.js';
import { field, mapsLink, signUpRows, ticketCard } from '/widgets.js';
import { auditScreen, liveScreen, partnersScreen, pricingScreen } from '/ops.js';
import { fleetScreen } from '/ops-fleet.js';
import { staffScreen, usersScreen, walletScreen } from '/ops-team.js';

let token = sessionStorage.getItem('admin');
let tab = 'Queue';
let live = null;
// Each tab with the permissions that open it. The server enforces the same rules.
const TABS = [['Queue'], ['Live', 'safety', 'fleet'], ['Users', 'users'], ['Fleet', 'fleet_view'], ['Wallets', 'money'], ['Pricing', 'pricing'], ['Partners', 'partners'], ['Staff', 'staff'], ['Audit log', 'audit']];
let me = { name: '', areas: [] };
const may = (area) => me.areas.includes(area);
const post = (path, body) => api(path, { method: 'POST', token, body }).then(load);

// The tab bar and each tab's content live outside render(), which only fills the queue.
function tabs() {
  const nav = $('tabs');
  nav.replaceChildren(...TABS.filter(([, ...areas]) => !areas.length || areas.some(may)).map(([name]) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => open(name).catch((e) => ($('error').textContent = e.message)) });
    b.setAttribute('aria-pressed', String(name === tab));
    if (name === 'Queue' && tab !== name) backStep(b);
    return b;
  }));
  $('who').replaceChildren(el('span', { className: 'muted', textContent: `Signed in as ${me.name}` }), button('Sign out', () => { forget(); signIn(); }, 'compact'));
  $('who').hidden = false;
  nav.hidden = false;
}

async function open(name) {
  tab = name;
  $('error').textContent = '';
  live = null;
  tabs();
  $('view').hidden = name !== 'Queue';
  $('screen').hidden = name === 'Queue';
  $('screen').replaceChildren();
  if (name === 'Queue') return load();
  if (name === 'Live') {
    live = liveScreen(token, may('safety'));
    $('screen').append(live.node);
    return live.update();
  }
  const build = {
    Users: () => usersScreen(token, may('suspend')), Wallets: () => walletScreen(token), Staff: () => staffScreen(token, me.name), Fleet: () => fleetScreen(token, () => open(name)),
    Pricing: () => pricingScreen(token, () => open(name)), Partners: () => partnersScreen(token, () => open(name)), 'Audit log': () => auditScreen(token, () => open(name)),
  }[name];
  const node = await build();
  if (tab === name) $('screen').replaceChildren(node);
}

function forget() {
  token = null;
  sessionStorage.removeItem('admin');
}

function signIn() {
  $('who').hidden = true;
  $('tabs').hidden = true;
  $('tabs').replaceChildren();
  $('screen').replaceChildren();
  $('view').hidden = false;
  live = null;
  tab = 'Queue';
  render('signin', () => {
    const key = el('input', { type: 'password', autocomplete: 'off' });
    const box = submitOnEnter(card(
      h2('Sign in'), p('Use your own access key. The owner key is printed in the server window.', 'muted'), ...field('key', 'Access key', key),
      button('Sign in', async () => {
        token = (await api('/v1/admin/session', { method: 'POST', body: { key: key.value } })).token;
        sessionStorage.setItem('admin', token);
        me = await api('/v1/admin/me', { token });
        await open('Queue');
      }, 'primary'),
    ));
    box.classList.add('narrow');
    return [box];
  });
}

function reviewCard(kind, id, title, lines, extra = []) {
  const reason = el('input', { maxLength: 200, placeholder: 'Reason if rejecting' });
  reason.setAttribute('aria-label', `Reason for rejecting ${title}`);
  const decide = (approve) => post('/v1/admin/review', { kind, id, approve, reason: reason.value });
  return card(h2(title), ...lines.map((line) => p(line, 'muted')), ...extra,
    button('Approve', () => decide(true), 'primary'), reason, button('Reject', () => decide(false), 'danger'));
}

// Files need the admin token, so they are fetched and then shown from memory.
async function view(doc, box) {
  const res = await fetch(`/v1/documents/${doc.id}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Could not open the file');
  const url = URL.createObjectURL(await res.blob());
  box.replaceChildren(doc.mime === 'application/pdf'
    ? el('a', { className: 'button', textContent: 'Download PDF', href: url, download: `${doc.type}.pdf` })
    : doc.mime.startsWith('video/') ? el('video', { src: url, controls: true, playsInline: true, className: 'docview' })
    : el('img', { src: url, alt: `${doc.label} of ${doc.owner}`, className: 'docview' }));
}

function documentCard(doc) {
  const box = el('div');
  const reason = el('input', { maxLength: 200, placeholder: 'Reason if rejecting' });
  reason.setAttribute('aria-label', `Reason for rejecting ${doc.label} of ${doc.owner}`);
  const decide = (approve) => post(`/v1/admin/documents/${doc.id}`, { approve, reason: reason.value });
  return card(h2(`${doc.label} · ${doc.owner}`),
    p(`${doc.ownerRole} · ${doc.expiresAt ? `expires ${new Date(doc.expiresAt).toLocaleDateString('en-NG')}` : 'no expiry'}`, 'muted'),
    button('Open file', () => view(doc, box)), box,
    button('Approve document', () => decide(true), 'primary'), reason, button('Reject document', () => decide(false), 'danger'));
}

function identityCard(x) {
  const box = el('div');
  const reason = el('input', { maxLength: 120, placeholder: 'Reason if rejecting' });
  reason.setAttribute('aria-label', `Reason for rejecting the identity of ${x.name}`);
  const decide = (approve) => post(`/v1/admin/identity/${x.kind}/${x.id}`, { approve, reason: reason.value });
  return card(h2(x.name), p(`${x.kind} · account name “${x.account}” · NIN ends ${x.last4}`, 'muted'),
    p('Approve only if this name and number are on the NIN slip.', 'muted'),
    x.document ? button('Open NIN slip', () => view({ ...x.document, owner: x.name }, box)) : p('No NIN slip on file.', 'warn'), box,
    x.document ? button('Name matches the slip', () => decide(true), 'primary') : null, reason, button('Reject name', () => decide(false), 'danger'));
}

function alertCard(i) {
  return card(
    p(`${i.driverName ?? 'Rider'} · raised by ${i.raisedBy} · ${new Date(i.at).toLocaleString('en-NG')} · ${i.reason ? `${i.reason} · ` : ''}${i.status.toLowerCase()}`, 'warn'),
    i.location ? mapsLink(i.location, 'Open location') : p('No location shared.', 'muted'),
    i.status === 'OPEN' ? button('Acknowledge', () => post(`/v1/admin/incidents/${i.id}`, { status: 'ACKNOWLEDGED' }), 'primary') : null,
    button('Resolve', () => post(`/v1/admin/incidents/${i.id}`, { status: 'RESOLVED' })));
}

function disputeCard(x) {
  const note = el('input', { maxLength: 500, placeholder: 'Decision shown to the person who reported' });
  note.setAttribute('aria-label', 'Decision note');
  const decide = (outcome) => post(`/v1/admin/disputes/${x.id}`, { outcome, note: note.value });
  return card(h2(`${x.reason.replaceAll('_', ' ')} · from the ${x.raisedBy}`), p(x.details),
    p(`${x.trip.from} → ${x.trip.to} · ₦${x.trip.fareKobo / 100} · ${x.trip.payment} · driver ${x.trip.driverName ?? 'none'}`, 'muted'),
    p(x.trip.timeline.map((e) => `${new Date(e.at).toLocaleTimeString('en-NG')} ${e.type.toLowerCase().replaceAll('_', ' ')}`).join(' · '), 'muted'),
    note, button('Uphold', () => decide('UPHELD'), 'primary'), button('Reject', () => decide('REJECTED')));
}

async function load() {
  const [d, { counts: c }, identities] = await Promise.all([api('/v1/admin/overview', { token }), api('/v1/admin/live', { token }), may('verify') ? api('/v1/admin/identity', { token }) : []]);
  const alerts = d.incidents.filter((i) => i.status !== 'RESOLVED');
  render(JSON.stringify([d, c, identities]), () => [
    el('h2', { className: 'group', textContent: 'Right now' }),
    stats([
      ['Active SOS', alerts.length, alerts.length > 0], ['Drivers online', c.online], ['Free drivers', c.free],
      ['Waiting for a driver', c.searching, c.searching > 0], ['Trips under way', c.underway], ['Completed today', c.completedToday],
      ['Fares today', naira(c.faresTodayKobo)], ['Fees today', naira(c.feesTodayKobo)],
    ]),
    el('h2', { className: 'group', textContent: 'Waiting for you' }),
    board(
      may('safety') && panel('SOS alerts', alerts.map(alertCard), 'No alerts. An SOS from a rider or driver appears here first.'),
      may('verify') && panel('Documents to review', d.documents.map(documentCard), 'Nothing to review. Licences, papers and photos arrive here.'),
      may('verify') && panel('Companies to verify', d.companies.map((x) => reviewCard('company', x.id, x.name, [x.type === 'private_owner' ? 'Private car owner' : `${x.type} · CAC ${x.regNo}`, [x.contactName, x.phone, x.area].filter(Boolean).join(' · '),
        { managed: 'Wants Junction to manage everything', recruit: 'Wants Junction to find drivers' }[x.usage] ?? 'Will manage cars and drivers themselves', ...x.cars.map((car) => `Car: ${car}`)])), 'No company is waiting.'),
      may('verify') && panel('Drivers to verify', d.drivers.map((x) => reviewCard('driver', x.id, x.name, [`Licence ${x.licenceNo || 'missing'} · NIN ends ${x.ninLast4 || '—'}`, x.plate ? `Vehicle ${x.plate}` : 'No vehicle yet', ...x.offers.map((o) => `Applied for ${o}`)], signUpRows(x.signUp))), 'No driver is waiting.'),
      may('verify') && panel('Identity for withdrawals', identities.map(identityCard), 'No one is waiting to confirm a name.'),
      may('safety') && panel('Trip reports', d.disputes.map(disputeCard), 'No open reports about fares or behaviour.'),
      may('safety') && panel('Support requests', d.tickets.map((t) => ticketCard(t, () => token, load, true)), 'No support requests.')),
  ]);
}

async function poll() {
  const typing = tab === 'Queue' && document.activeElement?.matches('input');
  if (token && !typing) {
    try {
      if (tab === 'Queue') await load();
      else if (live) await live.update();
    } catch (e) {
      if (e.status === 401) { forget(); signIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 3000);
}

if (token) me = await api('/v1/admin/me', { token }).catch(() => { forget(); return me; });
if (!token) signIn();
else tabs();
poll();
