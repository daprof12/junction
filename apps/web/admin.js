// The operations desk: signing in, moving between pages, and keeping what is on screen fresh.
import { $, api, button, card, el, h2, p, render, skeleton, submitOnEnter } from '/common.js';
import { field } from '/widgets.js';
import { auditScreen, integrationsScreen, liveScreen, partnersScreen, pricingScreen, tripsScreen } from '/ops.js';
import { fleetScreen } from '/ops-fleet.js';
import { vendorsScreen } from '/ops-vendors.js';
import { teamScreen, usersScreen, walletScreen } from '/ops-team.js';
import { messagesScreen } from '/ops-messages.js';
import { createDashboard } from '/ops-dashboard.js';
import { reportsScreen } from '/ops-reports.js';
import { safetyScreen, setPolice } from '/ops-safety.js';
import { createSearch } from '/ops-search.js';
import { settingsScreen } from '/ops-settings.js';
import { signUpsScreen } from '/ops-signups.js';
import { profileScreen } from '/ops-profile.js';
import { PAGES, createShell, slug } from '/ops-shell.js';
import { endSession } from '/messaging.js';

let token = sessionStorage.getItem('admin');
let me = null;
let current = null;
let live = null;
let load = null;
let screen = null; // the page that is open, when it can open a record or has something unsaved
const may = (area) => !!me?.areas.includes(area);
const fail = (e) => ($('error').textContent = e.message);

const go = (page, record) => {
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  return open(page, record).catch(fail);
};
const shell = createShell({ go, signOut });
$('find').append(createSearch({ token: () => token, pages: () => shell.pages(), go }));

// The address names the page, and after a slash the part of it, so a refresh, a bookmark and the
// browser's back button all work.
const address = () => {
  const [page, part] = location.hash.slice(1).split('/');
  return [PAGES.find((x) => slug(x.name) === page)?.name ?? 'Dashboard', part];
};
window.addEventListener('hashchange', () => {
  const [page, part] = address();
  if (!token) return;
  if (page !== current) open(page, part).catch(fail);
  else if (part) screen?.openRecord?.(part);
});
// Closing the window with something unsaved asks first.
window.addEventListener('beforeunload', (e) => { if (token && screen?.dirty?.()) e.preventDefault(); });

async function open(name, record) {
  const page = shell.page(name) ?? shell.page('Dashboard');
  const again = () => (current === page.name ? open(page.name) : undefined);
  const fresh = current !== page.name;
  if (fresh && screen?.leave && !(await screen.leave())) {
    history.pushState(null, '', `#${slug(current)}`);
    return;
  }
  current = page.name;
  if (location.hash.split('/')[0] !== `#${slug(page.name)}`) history.pushState(null, '', `#${slug(page.name)}`);
  $('error').textContent = '';
  live = null;
  screen = null;
  const home = page.name === 'Dashboard';
  if (fresh) {
    shell.show(page);
    $('screen').replaceChildren(skeleton());
  }
  $('view').hidden = !home;
  $('screen').hidden = home;
  if (home) await load();
  else if (['Live', 'Safety'].includes(page.name)) {
    // These two keep themselves up to date while they are open.
    const view = page.name === 'Live' ? liveScreen(token, may('safety'), go) : safetyScreen(token, may, () => view.update().then(shell.refresh));
    $('screen').replaceChildren(view.node);
    await view.update();
    if (current === page.name) {
      live = view;
      if (view.node.openRecord) screen = view.node;
    }
  } else {
    // A page puts its main buttons beside the title.
    const actions = (...buttons) => { if (current === page.name) $('pageactions').replaceChildren(...buttons.filter(Boolean)); };
    const node = await {
      Trips: () => tripsScreen(token, actions, may, go), Users: () => usersScreen(token, may, go), Wallets: () => walletScreen(token, actions, { me, may, go }), Team: () => teamScreen(token, me, actions),
      'Sign-ups': () => signUpsScreen(token, again, may, (to, id) => open(to, id).catch(fail)),
      Fleet: () => fleetScreen(token, again), Messages: () => messagesScreen(token, again, may, actions),
      Insurers: () => vendorsScreen(token, 'insurer', again, may, actions), Workshops: () => vendorsScreen(token, 'workshop', again, may, actions),
      Pricing: () => pricingScreen(token, again),
      Integrations: async () => el('div', {}, await partnersScreen(token, again, actions), await integrationsScreen(token, again)),
      Reports: () => reportsScreen(token, actions),
      Settings: () => settingsScreen(token, { go, onAddress: (part) => { if (current === 'Settings') history.replaceState(null, '', part ? `#settings/${part}` : '#settings'); } }),
      'Audit log': () => auditScreen(token, actions),
      Profile: () => profileScreen(token, { onPhoto: shell.loadPhoto, onToken: keep }),
    }[page.name]();
    if (current !== page.name) return; // another page was opened meanwhile
    $('screen').replaceChildren(node);
    screen = node;
  }
  if (!fresh) shell.refresh().catch(() => {}); // something was just decided
  if (!record || current !== page.name) return;
  if (screen?.openRecord) await screen.openRecord(record);
  else document.querySelector(`main > :not([hidden]) [data-record="${CSS.escape(record)}"]`)?.click();
}

const keep = (fresh) => {
  token = fresh;
  sessionStorage.setItem('admin', token);
  shell.start(token, me).catch(fail);
};

async function enter() {
  me = await api('/v1/admin/me', { token });
  load = createDashboard({ token: () => token, may, go, refresh: shell.refresh });
  setPolice(me.police);
  await shell.start(token, me);
  await open(...address());
}

function forget() {
  token = me = current = live = screen = null;
  sessionStorage.removeItem('admin');
  for (const dialog of document.querySelectorAll('dialog')) dialog.remove();
  shell.stop();
}

async function signOut() {
  await endSession(token);
  forget();
  signIn();
}

function signIn() {
  $('screen').replaceChildren();
  $('screen').hidden = true;
  $('view').hidden = false;
  render('signin', () => {
    const key = el('input', { type: 'password', autocomplete: 'off' });
    const box = submitOnEnter(card(
      h2('Sign in to the operations desk'), p('Use your own access key. The owner key is printed in the server window.', 'muted'), ...field('key', 'Access key', key),
      button('Sign in', async () => {
        token = (await api('/v1/admin/session', { method: 'POST', body: { key: key.value } })).token;
        sessionStorage.setItem('admin', token);
        await enter();
      }, 'primary'),
    ));
    box.classList.add('signin');
    return [box];
  });
}

// A desk that nobody touches signs itself out, when the settings say so.
let touched = Date.now();
for (const kind of ['pointerdown', 'pointermove', 'keydown', 'wheel']) window.addEventListener(kind, () => { touched = Date.now(); }, { passive: true });

let turns = 0;
async function poll() {
  if (token && me?.idleMin && Date.now() - touched > me.idleMin * 60_000) {
    const { idleMin } = me;
    await signOut();
    $('error').textContent = `You were signed out after ${idleMin} minutes without use. Sign in again.`;
  }
  // A pop-up holds what is being typed, so nothing is redrawn under it.
  if (token && current && !document.querySelector('dialog.modal')) {
    try {
      if (current === 'Dashboard') await load(true);
      else if (live) await live.update();
      if (turns++ % 3 === 0) await shell.refresh();
    } catch (e) {
      if (e.status === 401) { forget(); signIn(); } else fail(e);
    }
  }
  setTimeout(poll, 3000);
}

if (token) {
  await enter().catch((e) => {
    if (e.status === 401) forget();
    else fail(e);
  });
}
if (!token) signIn();
poll();
