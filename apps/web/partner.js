// A partner company's own screens: setup steps, keys, drivers, messages and statement.
import { $, api, board, button, card, el, empty, h2, naira, p, render, row, stats, submitOnEnter } from '/common.js';
import { field } from '/widgets.js';

let token = sessionStorage.getItem('partner');
let newKeys = null; // shown once, until the page is left

const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'short', timeStyle: 'short' });
const owes = (kobo) => (kobo === 0 ? 'Nothing owed' : kobo > 0 ? `Junction owes you ${naira(kobo)}` : `You owe Junction ${naira(-kobo)}`);

function signOut() {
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

async function download() {
  const { csv } = await api('/v1/portal/statement.csv', { token });
  const link = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'junction-statement.csv' });
  link.click();
}

async function load() {
  const d = await api('/v1/portal/overview', { token });
  render(JSON.stringify([d, newKeys]), () => [
    stats([['Your drivers', d.drivers.length], ['Online now', d.drivers.filter((x) => x.online).length], ['Setup steps done', `${d.checklist.filter((x) => x.done).length} of ${d.checklist.length}`], ['Balance', naira(Math.abs(d.statement.balanceKobo))]]),
    board(card(h2(d.name), p(d.suspended ? 'Suspended. Contact Junction.' : d.testing ? 'Testing: your drivers and orders only meet each other.' : 'Live', d.suspended || d.testing ? 'warn' : 'muted'),
      row('Your share when you supply the driver', `${d.supplyBps / 100}%`), row('Your share when you bring the order', `${d.demandBps / 100}%`),
      row('Messages are sent to', d.webhookUrl || 'Not set (you can poll instead)')),
    card(h2('Setup steps'), ...d.checklist.map((x) => row(x.step, x.done ? '✓ Done' : 'Not yet'))),
    card(h2('API keys'),
      newKeys ? el('div', {}, p('Copy these now. They are not shown again.', 'warn'), newKeys.secret ? p(`Signing secret: ${newKeys.secret}`, 'code') : null, p(`Portal key: ${newKeys.portalKey}`, 'code')) : null,
      p('New keys stop the old ones at once, and you sign in again with the new portal key.', 'muted'),
      button('Issue new keys', async () => {
        if (!window.confirm('Your app will stop working until you give it the new secret. Continue?')) return;
        newKeys = await api('/v1/portal/keys', { method: 'POST', token });
        token = (await api('/v1/portal/session', { method: 'POST', body: { id: d.id, key: newKeys.portalKey } })).token;
        sessionStorage.setItem('partner', token);
        await load();
      })),
    card(h2(`Your drivers (${d.drivers.length})`), ...(d.drivers.length ? d.drivers.map((x) =>
      row(`${x.name} · ${x.plate} (${x.ref})`, x.busy ? 'on a Junction job' : !x.verified ? 'waiting for review' : x.online ? 'online' : 'offline')) : [empty('No drivers registered yet.')])),
    card(h2('Statement'), p(owes(d.statement.balanceKobo), 'money'),
      p('A record of fares and shares. No money is moved by Junction.', 'muted'),
      ...d.statement.rows.slice(0, 20).map((r) => row(`${when(r.at)} · ${r.role}${r.partnerRef ? ` · ${r.partnerRef}` : ''} · fare ${naira(r.fareKobo)}`, owes(r.balanceKobo))),
      button('Download as spreadsheet (CSV)', download)),
    card(h2('Messages sent to you'), ...(d.messages.length ? d.messages.map((m) => el('div', { className: 'row' },
      el('span', { textContent: `${when(m.at)} · ${m.type.replaceAll('_', ' ')}` }),
      m.delivered ? el('span', { textContent: 'delivered' }) : button(`Send again (${m.tries} tries)`, async () => {
        await api(`/v1/portal/messages/${m.seq}/resend`, { method: 'POST', token });
        await load();
      }))) : [empty('No messages yet.')]))),
    button('Sign out', signOut),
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
