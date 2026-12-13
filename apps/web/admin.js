import { $, api, button, card, el, h2, p, render } from '/common.js';
import { field, mapsLink, ticketCard } from '/widgets.js';
import { auditScreen, liveScreen, partnersScreen, pricingScreen } from '/ops.js';
import { fleetScreen } from '/ops-fleet.js';

let token = sessionStorage.getItem('admin');
let tab = 'Queue';
let live = null;
const TABS = ['Queue', 'Live', 'Fleet', 'Pricing', 'Partners', 'Audit log'];
const post = (path, body) => api(path, { method: 'POST', token, body }).then(load);

// The tab bar and each tab's content live outside render(), which only fills the queue.
function tabs() {
  const nav = $('tabs');
  nav.replaceChildren(...TABS.map((name) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => open(name).catch((e) => ($('error').textContent = e.message)) });
    b.setAttribute('aria-pressed', String(name === tab));
    return b;
  }));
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
    live = liveScreen(token);
    $('screen').append(live.node);
    return live.update();
  }
  const build = { Fleet: fleetScreen, Pricing: pricingScreen, Partners: partnersScreen, 'Audit log': auditScreen }[name];
  const node = await build(token, () => open(name));
  if (tab === name) $('screen').replaceChildren(node);
}

function signIn() {
  $('tabs').hidden = true;
  $('screen').replaceChildren();
  $('view').hidden = false;
  live = null;
  tab = 'Queue';
  render('signin', () => {
    const key = el('input', { type: 'password', autocomplete: 'off' });
    return [card(
      p('The admin key is printed in the server window.', 'muted'), ...field('key', 'Admin key', key),
      button('Sign in', async () => {
        token = (await api('/v1/admin/session', { method: 'POST', body: { key: key.value } })).token;
        sessionStorage.setItem('admin', token);
        await open('Queue');
      }, 'primary'),
    )];
  });
}

function reviewCard(kind, id, title, lines) {
  const reason = el('input', { maxLength: 200, placeholder: 'Reason if rejecting' });
  reason.setAttribute('aria-label', `Reason for rejecting ${title}`);
  const decide = (approve) => post('/v1/admin/review', { kind, id, approve, reason: reason.value });
  return card(h2(title), ...lines.map((line) => p(line, 'muted')),
    button('Approve', () => decide(true), 'primary'), reason, button('Reject', () => decide(false), 'danger'));
}

// Files need the admin token, so they are fetched and then shown from memory.
async function view(doc, box) {
  const res = await fetch(`/v1/documents/${doc.id}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Could not open the file');
  const url = URL.createObjectURL(await res.blob());
  box.replaceChildren(doc.mime === 'application/pdf'
    ? el('a', { className: 'button', textContent: 'Download PDF', href: url, download: `${doc.type}.pdf` })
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

async function load() {
  const d = await api('/v1/admin/overview', { token });
  render(JSON.stringify(d), () => [
    h2(`SOS alerts (${d.incidents.filter((i) => i.status !== 'RESOLVED').length} active)`),
    ...d.incidents.filter((i) => i.status !== 'RESOLVED').map((i) => card(
      p(`${i.driverName ?? 'Rider'} · raised by ${i.raisedBy} · ${new Date(i.at).toLocaleString('en-NG')} · ${i.reason ? `${i.reason} · ` : ''}${i.status.toLowerCase()}`, 'warn'),
      i.location ? mapsLink(i.location, 'Open location') : p('No location shared.', 'muted'),
      i.status === 'OPEN' ? button('Acknowledge', () => post(`/v1/admin/incidents/${i.id}`, { status: 'ACKNOWLEDGED' }), 'primary') : null,
      button('Resolve', () => post(`/v1/admin/incidents/${i.id}`, { status: 'RESOLVED' })))),
    h2(`Documents to review (${d.documents.length})`),
    ...d.documents.map(documentCard),
    h2(`Companies to verify (${d.companies.length})`),
    ...d.companies.map((c) => reviewCard('company', c.id, c.name, [`${c.type} · CAC ${c.regNo}`, `${c.contactName} · ${c.phone}`])),
    h2(`Drivers to verify (${d.drivers.length})`),
    ...d.drivers.map((x) => reviewCard('driver', x.id, x.name, [`Licence ${x.licenceNo || 'missing'} · NIN ends ${x.ninLast4 || '—'}`, x.plate ? `Vehicle ${x.plate}` : 'Needs a vehicle'])),
    h2(`Trip reports (${d.disputes.length})`),
    ...d.disputes.map((x) => {
      const note = el('input', { maxLength: 500, placeholder: 'Decision shown to the person who reported' });
      note.setAttribute('aria-label', 'Decision note');
      const decide = (outcome) => post(`/v1/admin/disputes/${x.id}`, { outcome, note: note.value });
      return card(h2(`${x.reason.replaceAll('_', ' ')} · from the ${x.raisedBy}`), p(x.details),
        p(`${x.trip.from} → ${x.trip.to} · ₦${x.trip.fareKobo / 100} · ${x.trip.payment} · driver ${x.trip.driverName ?? 'none'}`, 'muted'),
        p(x.trip.timeline.map((e) => `${new Date(e.at).toLocaleTimeString('en-NG')} ${e.type.toLowerCase().replaceAll('_', ' ')}`).join(' · '), 'muted'),
        note, button('Uphold', () => decide('UPHELD'), 'primary'), button('Reject', () => decide('REJECTED')));
    }),
    h2('Support requests'),
    ...d.tickets.map((t) => ticketCard(t, () => token, load, true)),
  ]);
}

async function poll() {
  const typing = tab === 'Queue' && document.activeElement?.matches('input');
  if (token && !typing) {
    try {
      if (tab === 'Queue') await load();
      else if (live) await live.update();
    } catch (e) {
      if (e.status === 401) { token = null; sessionStorage.removeItem('admin'); signIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 3000);
}

if (!token) signIn();
else tabs();
poll();
