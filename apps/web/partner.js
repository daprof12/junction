// A partner company's own screens: setup steps, keys, drivers, messages and statement.
import { ask, sure } from '/confirm.js';
import { $, api, board, button, card, el, empty, h2, naira, p, render, row, stats, submitOnEnter } from '/common.js';
import { brandEditor } from '/livery.js';
import { field } from '/widgets.js';
import { inboxCard, endSession } from '/messaging.js';

let token = sessionStorage.getItem('partner');
let brandCard = null;
let newKeys = null; // shown once, until the page is left
const TABS = ['Home', 'Drivers and cars', 'Trips', 'Your brand', 'Reports', 'Messages', 'API'];
let tab = TABS[0];

const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'short', timeStyle: 'short' });
const owes = (kobo) => (kobo === 0 ? 'Nothing owed' : kobo > 0 ? `Junction owes you ${naira(kobo)}` : `You owe Junction ${naira(-kobo)}`);

async function signOut() {
  await endSession(token);
  sessionStorage.removeItem('partner');
  location.reload();
}

function signIn() {
  render('signin', () => {
    const id = el('input', { autocomplete: 'username' });
    const key = el('input', { type: 'password', autocomplete: 'off' });
    const box = submitOnEnter(card(
      h2('Sign in'), p('Junction operations gives you your short name and portal key when your company is added.', 'muted'),
      ...field('pid', 'Partner short name', id), ...field('pkey', 'Portal key', key),
      button('Sign in', async () => {
        token = (await api('/v1/portal/session', { method: 'POST', body: { id: id.value.trim(), key: key.value.trim() } })).token;
        sessionStorage.setItem('partner', token);
        await load();
      }, 'primary')));
    box.classList.add('narrow');
    return [box];
  });
}

async function sendFile(path, file) {
  const res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
}

async function download() {
  const { csv } = await api('/v1/portal/statement.csv', { token });
  const link = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'junction-statement.csv' });
  link.click();
}

const trip = (t) => card(row(`${t.driver}${t.plate ? ` · ${t.plate}` : ''}`, naira(t.fareKobo)), p(`${t.from} → ${t.to}`),
  p(`${t.ref} · ${t.state.toLowerCase().replaceAll('_', ' ')} · ${when(t.at)}`, 'muted'));
const list = (title, items, whenEmpty) => [h2(`${title} (${items.length})`), items.length ? board(...items) : empty(whenEmpty)];

const PAGES = {
  Home: (d) => [
    stats([['Your drivers', d.drivers.length], ['Online now', d.drivers.filter((x) => x.online).length], ['Live trips', d.live.length], ['Balance', naira(Math.abs(d.statement.balanceKobo))]]),
    board(card(h2(d.name), p(d.suspended ? 'Suspended. Contact Junction.' : d.testing ? 'Testing: your drivers and orders only meet each other.' : 'Live', d.suspended || d.testing ? 'warn' : 'muted'),
      row('Your share when you supply the driver', `${d.supplyBps / 100}%`), row('Your share when you bring the order', `${d.demandBps / 100}%`)),
    card(h2('Setup steps'), ...d.checklist.map((x) => row(x.step, x.done ? '✓ Done' : 'Not yet')))),
    inboxCard(token),
  ],
  'Drivers and cars': (d) => list('Drivers and their cars', d.drivers.map((x) => card(
    row(x.name, !x.verified ? 'waiting for review' : x.busy ? 'on a Junction job' : x.online ? 'online' : 'offline'),
    p(x.hasVehicle ? [x.car, x.plate, x.vehicleClass, x.fuel].filter(Boolean).join(' · ') : 'No car yet'),
    p(`${x.ref ? `Your reference ${x.ref} · ` : ''}${x.trips} trips`, 'muted'))), 'No drivers registered yet.'),
  Trips: (d) => [...list('Live now', d.live.map(trip), 'No trip is running.'), ...list('Finished', d.completed.map(trip), 'Completed and cancelled trips show here.')],
  'Your brand': (d) => {
    // Kept while the page refreshes, so nothing being chosen is lost.
    brandCard ??= brandEditor({
      name: d.name, brand: d.brand, logo: d.brand.logo,
      async save({ color, livery, logo }) {
        if (logo) await sendFile('/v1/portal/brand/logo', logo);
        await api('/v1/portal/brand', { method: 'POST', token, body: { color, livery } });
      },
    });
    return [brandCard];
  },
  Reports: (d) => [
    card(h2('Statement'), p(owes(d.statement.balanceKobo), 'money'), p('A record of fares and shares. No money is moved by Junction.', 'muted'),
      ...d.statement.rows.slice(0, 20).map((r) => row(`${when(r.at)} · ${r.role}${r.partnerRef ? ` · ${r.partnerRef}` : ''} · fare ${naira(r.fareKobo)}`, owes(r.balanceKobo))),
      button('Download as spreadsheet (CSV)', download)),
    card(h2(`Safety alerts and trip reports (${d.reports.length})`), ...(d.reports.length
      ? d.reports.map((r) => row(`${when(r.at)} · ${r.kind.replaceAll('_', ' ').toLowerCase()} · trip ${r.ref}`, r.status.toLowerCase())) : [empty('Nothing reported.')])),
  ],
  Messages: (d) => [
    inboxCard(token),
    card(h2('Messages sent to your app'), ...(d.messages.length ? d.messages.map((m) => el('div', { className: 'row' },
      el('span', { textContent: `${when(m.at)} · ${m.type.replaceAll('_', ' ')}` }),
      m.delivered ? el('span', { textContent: 'delivered' }) : button(`Send again (${m.tries} tries)`, async () => {
        await api(`/v1/portal/messages/${m.seq}/resend`, { method: 'POST', token });
        await load();
      }))) : [empty('No messages yet.')])),
  ],
  API: (d) => [
    card(h2('Connection'), row('Signed API', '/v1/partner/'), row('Register a driver', 'POST /drivers'), row('Online and location', 'POST /drivers/:ref/presence'),
      row('Send an order', 'POST /orders'), row('Answer and progress a job', 'POST /orders/:id/…'), row('Poll messages', 'GET /events'),
      row('Webhook address', d.webhookUrl || 'Not set (ask Junction, or poll)'), row('Last API call', d.lastApiCall ? when(d.lastApiCall) : 'Never')),
    card(h2('API keys'),
      newKeys ? el('div', {}, p('Copy these now. They are not shown again.', 'warn'), newKeys.secret ? p(`Signing secret: ${newKeys.secret}`, 'code') : null, p(`Portal key: ${newKeys.portalKey}`, 'code')) : null,
      p('New keys stop the old ones at once, and you sign in again with the new portal key.', 'muted'),
      button('Issue new keys', async () => {
        if (!(await ask({ title: 'Issue new keys?', text: 'Your app stops working until you give it the new secret.', yes: 'Issue new keys' }))) return;
        newKeys = await api('/v1/portal/keys', { method: 'POST', token });
        token = (await api('/v1/portal/session', { method: 'POST', body: { id: d.id, key: newKeys.portalKey } })).token;
        sessionStorage.setItem('partner', token);
        await load();
      })),
  ],
};

async function load() {
  const d = await api('/v1/portal/overview', { token });
  render(JSON.stringify([d, newKeys, tab]), () => [
    el('nav', { className: 'tabs' }, ...TABS.map((name) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => { tab = name; load(); } });
      b.setAttribute('aria-pressed', String(name === tab));
      return b;
    })),
    ...PAGES[tab](d).filter(Boolean),
    button('Sign out', sure({ title: 'Sign out?', text: 'You need your short name and portal key to come back.', yes: 'Sign out', no: 'Stay', danger: false, glyph: 'Account' }, signOut)),
  ]);
}

async function poll() {
  if (token) {
    try { await load(); } catch (e) {
      if (e.status === 401) { token = null; sessionStorage.removeItem('partner'); signIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 3000);
}

if (!token) signIn();
poll();
