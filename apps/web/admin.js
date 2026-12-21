import { $, api, button, card, el, h2, naira, p, render, row, stats, submitOnEnter, backStep } from '/common.js';
import { field, mapsLink, signUpRows, ticketCard } from '/widgets.js';
import { auditScreen, integrationsScreen, liveScreen, partnersScreen, pricingScreen, tripsScreen } from '/ops.js';
import { fleetScreen } from '/ops-fleet.js';
import { vendorsScreen } from '/ops-vendors.js';
import { teamScreen, usersScreen, walletScreen } from '/ops-team.js';
import { badge, fileView, input, popup, section, viewSwitch, when, words, matchForm } from '/ops-ui.js';
import { messagesScreen } from '/ops-messages.js';
import { inboxCard, pushOff, pushSwitch } from '/messaging.js';

let token = sessionStorage.getItem('admin');
let tab = 'Queue';
let live = null;
// Each tab with the permissions that open it. The server enforces the same rules.
const TABS = [['Queue'], ['Messages', 'messages'], ['Live', 'safety', 'fleet'], ['Trips', 'safety'], ['Users', 'users'], ['Fleet', 'fleet_view'], ['Insurers', 'fleet_view'], ['Workshops', 'fleet_view'], ['Wallets', 'money'], ['Pricing', 'pricing'], ['Integrations', 'partners'], ['Team', 'staff'], ['Audit log', 'audit']];
let me = { name: '', areas: [] };
const may = (area) => me.areas.includes(area);
document.body.classList.add('desk');

// The tab bar and each tab's content live outside render(), which only fills the queue.
function tabs() {
  const nav = $('tabs');
  nav.replaceChildren(...TABS.filter(([, ...areas]) => !areas.length || areas.some(may)).map(([name]) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => open(name).catch((e) => ($('error').textContent = e.message)) });
    b.setAttribute('aria-pressed', String(name === tab));
    if (name === 'Queue' && tab !== name) backStep(b);
    return b;
  }));
  $('who').replaceChildren(el('span', { className: 'muted', textContent: `Signed in as ${me.name}` }), viewSwitch(), pushSwitch(token), button('Sign out', async () => { await pushOff(token); forget(); signIn(); }, 'compact'));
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
  const again = () => open(name);
  const build = {
    Trips: () => tripsScreen(token), Users: () => usersScreen(token, may), Wallets: () => walletScreen(token), Team: () => teamScreen(token, me), Fleet: () => fleetScreen(token, again), Messages: () => messagesScreen(token, me, again, may),
    Insurers: () => vendorsScreen(token, 'insurer', again, may), Workshops: () => vendorsScreen(token, 'workshop', again, may),
    Pricing: () => pricingScreen(token, again),
    Integrations: async () => el('div', {}, await integrationsScreen(token, again), await partnersScreen(token, again)),
    'Audit log': () => auditScreen(token),
  }[name];
  const node = await build();
  if (tab === name) $('screen').replaceChildren(node);
}

function forget() {
  token = null;
  sessionStorage.removeItem('admin');
  document.querySelector('dialog.modal')?.remove();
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

// Sends a decision, closes the pop-up and refreshes the queue.
const decide = (sheet, text, path, body, className = '') => sheet.act(text, async () => {
  await api(path, { method: 'POST', token, body: typeof body === 'function' ? body() : body });
  sheet.close();
  await load();
}, className);

const reviewRow = (kind, id, title, hint, lines, extra = () => []) => ({
  icon: kind === 'company' ? 'car' : 'Account', label: title, hint, end: badge('Waiting', 'pending'),
  onclick: () => popup(title, (sheet) => {
    const reason = input(`Reason for rejecting ${title}`, { maxLength: 200, placeholder: 'Reason if rejecting' });
    return [...lines.map((line) => p(line, 'muted')), ...extra(),
      decide(sheet, 'Approve', '/v1/admin/review', { kind, id, approve: true }, 'primary'), reason,
      decide(sheet, 'Reject', '/v1/admin/review', () => ({ kind, id, approve: false, reason: reason.value }), 'danger')];
  }),
});

const documentRow = (doc) => ({
  icon: 'doc', label: `${doc.label} · ${doc.owner}`, hint: `${doc.ownerRole} · ${doc.expiresAt ? `expires ${new Date(doc.expiresAt).toLocaleDateString('en-NG')}` : 'no expiry'}`,
  end: badge('To review', 'pending'),
  onclick: () => popup(`${doc.label} · ${doc.owner}`, (sheet) => {
    const box = el('div');
    const reason = input(`Reason for rejecting ${doc.label} of ${doc.owner}`, { maxLength: 200, placeholder: 'Reason if rejecting' });
    return [button('Open file', () => fileView(token, doc, box)), box,
      decide(sheet, 'Approve document', `/v1/admin/documents/${doc.id}`, { approve: true }, 'primary'), reason,
      decide(sheet, 'Reject document', `/v1/admin/documents/${doc.id}`, () => ({ approve: false, reason: reason.value }), 'danger')];
  }),
});

const identityRow = (x) => ({
  icon: 'Account', label: x.name, hint: `${x.kind} · NIN ends ${x.last4}`, end: badge('Confirm name', 'pending'),
  onclick: () => popup(x.name, (sheet) => {
    const box = el('div');
    const reason = input(`Reason for rejecting the identity of ${x.name}`, { maxLength: 120, placeholder: 'Reason if rejecting' });
    const path = `/v1/admin/identity/${x.kind}/${x.id}`;
    return [p(`${x.kind} · account name “${x.account}” · NIN ends ${x.last4}`, 'muted'), p('Approve only if this name and number are on the NIN slip.', 'muted'),
      x.document ? button('Open NIN slip', () => fileView(token, x.document, box)) : p('No NIN slip on file.', 'warn'), box,
      x.document ? decide(sheet, 'Name matches the slip', path, { approve: true }, 'primary') : null, reason,
      decide(sheet, 'Reject name', path, () => ({ approve: false, reason: reason.value }), 'danger')];
  }),
});

const alertRow = (i) => {
  const title = `SOS · ${i.driverName ?? 'Passenger'}`;
  const path = `/v1/admin/incidents/${i.id}`;
  return {
    icon: 'inApp', label: title, hint: `raised by ${i.raisedBy} · ${when(i.at)}`, tone: 'risk', end: badge(words(i.status), i.status === 'OPEN' ? 'bad' : ''),
    onclick: () => popup(title, (sheet) => [p(`Raised by ${i.raisedBy} · ${when(i.at)}${i.reason ? ` · ${i.reason}` : ''}`, 'warn'),
      i.location ? mapsLink(i.location, 'Open location') : p('No location shared.', 'muted'),
      i.passenger ? row('Passenger', `${i.passenger.name || 'No name'} · ${i.passenger.phone}`) : null,
      i.passenger?.emergencyPhone ? row('Emergency contact', `${i.passenger.emergencyName} · ${i.passenger.emergencyPhone}`) : null,
      i.status === 'OPEN' ? decide(sheet, 'Acknowledge', path, { status: 'ACKNOWLEDGED' }, 'primary') : null,
      decide(sheet, 'Resolve', path, { status: 'RESOLVED' })]),
  };
};

const disputeRow = (x) => {
  const title = `${x.reason.replaceAll('_', ' ')} · from the ${x.raisedBy}`;
  const path = `/v1/admin/disputes/${x.id}`;
  return {
    icon: 'chat', label: title, hint: `${x.trip.from} → ${x.trip.to}`, end: badge('Open', 'pending'),
    onclick: () => popup('Trip report', (sheet) => {
      const note = input('Decision note', { maxLength: 500, placeholder: 'Decision shown to the person who reported' });
      return [h2(title), p(x.details), row('Trip', `${x.trip.from} → ${x.trip.to}`), row('Fare', `${naira(x.trip.fareKobo)} · ${x.trip.payment}`), row('Driver', x.trip.driverName ?? 'none'),
        p(x.trip.timeline.map((e) => `${new Date(e.at).toLocaleTimeString('en-NG')} ${words(e.type)}`).join(' · '), 'muted'), note,
        decide(sheet, 'Uphold', path, () => ({ outcome: 'UPHELD', note: note.value }), 'primary'),
        decide(sheet, 'Reject', path, () => ({ outcome: 'REJECTED', note: note.value }))];
    }),
  };
};

const carRow = (x, cars) => ({
  icon: 'car', label: x.name, hint: [`wants ${x.wants}`, x.address, x.verified ? '' : 'not verified yet'].filter(Boolean).join(' · '),
  end: badge(x.offered ? 'Offer sent' : 'Needs a car', x.offered ? '' : 'pending'),
  onclick: () => popup(x.name, (sheet) => [p(x.yearsDriving === null ? 'Signed up without a car' : `${x.yearsDriving} years driving`, 'muted'),
    ...matchForm(sheet, x, cars, async (body) => {
      await api(`/v1/admin/matching/${x.id}`, { method: 'POST', token, body });
      sheet.close();
      await load();
    })]),
});

const ticketRow = (t) => ({
  icon: 'inApp', label: t.subject, hint: `${t.role} · ${when(t.at)}`, end: badge(words(t.status), t.status === 'OPEN' ? 'pending' : 'approved'),
  onclick: () => popup('Support request', (sheet) => ticketCard(t, () => token, async () => { sheet.close(); await load(); }, true)),
});

async function load() {
  const [d, { counts: c }, identities, matching] = await Promise.all([api('/v1/admin/overview', { token }), api('/v1/admin/live', { token }), may('verify') ? api('/v1/admin/identity', { token }) : [], may('fleet') ? api('/v1/admin/matching', { token }) : null]);
  const alerts = d.incidents.filter((i) => i.status !== 'RESOLVED');
  const usage = { managed: 'Wants Junction to manage everything', recruit: 'Wants Junction to find drivers' };
  const kindOf = (x) => (x.type === 'private_owner' ? 'Private car owner' : `${x.type} · CAC ${x.regNo}`);
  render(JSON.stringify([d, c, identities, matching]), () => [
    el('h2', { className: 'group', textContent: 'Right now' }),
    stats([
      ['Active SOS', alerts.length, alerts.length > 0], ['Drivers online', c.online], ['Free drivers', c.free],
      ['Waiting for a driver', c.searching, c.searching > 0], ['Trips under way', c.underway], ['Completed today', c.completedToday],
      ['Fares today', naira(c.faresTodayKobo)], ['Fees today', naira(c.feesTodayKobo)],
    ]),
    el('h2', { className: 'group', textContent: 'Waiting for you' }),
    ...[
      may('safety') && section('SOS alerts', alerts.map(alertRow), 'No alerts. An SOS from a passenger or driver appears here first.'),
      may('verify') && section('Documents to review', d.documents.map(documentRow), 'Nothing to review. Licences, papers and photos arrive here.'),
      may('verify') && section('Companies to verify', d.companies.map((x) => reviewRow('company', x.id, x.name, kindOf(x),
        [kindOf(x), [x.contactName, x.phone, x.area].filter(Boolean).join(' · '), usage[x.usage] ?? 'Will manage cars and drivers themselves', ...x.cars.map((car) => `Car: ${car}`)])), 'No company is waiting.'),
      may('verify') && section('Drivers to verify', d.drivers.map((x) => reviewRow('driver', x.id, x.name, x.plate ? `Vehicle ${x.plate}` : 'No vehicle yet',
        [`Licence ${x.licenceNo || 'missing'} · NIN ends ${x.ninLast4 || '—'}`, x.plate ? `Vehicle ${x.plate}` : 'No vehicle yet', ...x.offers.map((o) => `Applied for ${o}`)], () => signUpRows(x.signUp))), 'No driver is waiting.'),
      matching && section('Drivers without a car', matching.drivers.map((x) => carRow(x, matching.cars)), 'Every driver has a car.'),
      may('verify') && section('Identity for withdrawals', identities.map(identityRow), 'No one is waiting to confirm a name.'),
      may('safety') && section('Trip reports', d.disputes.map(disputeRow), 'No open reports about fares or behaviour.'),
      may('safety') && section('Support requests', d.tickets.map(ticketRow), 'No support requests.'),
      inboxCard(token),
    ].filter(Boolean),
  ]);
}

async function poll() {
  // A pop-up holds what is being typed, so nothing is redrawn under it.
  if (token && !document.querySelector('dialog.modal')) {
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
