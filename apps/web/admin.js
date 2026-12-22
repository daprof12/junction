// The operations desk: signing in, moving between pages, and keeping what is on screen fresh.
import { $, api, button, card, el, h2, p, render, skeleton, submitOnEnter } from '/common.js';
import { field } from '/widgets.js';
import { auditScreen, integrationsScreen, liveScreen, partnersScreen, pricingScreen, tripsScreen } from '/ops.js';
import { fleetScreen } from '/ops-fleet.js';
import { vendorsScreen } from '/ops-vendors.js';
import { teamScreen, usersScreen, walletScreen } from '/ops-team.js';
import { messagesScreen } from '/ops-messages.js';
import { createDashboard } from '/ops-dashboard.js';
import { safetyScreen } from '/ops-safety.js';
import { signUpsScreen } from '/ops-signups.js';
import { profileScreen } from '/ops-profile.js';
import { PAGES, createShell, slug } from '/ops-shell.js';
import { pushOff } from '/messaging.js';

let token = sessionStorage.getItem('admin');
let me = null;
let current = null;
let live = null;
let load = null;
const may = (area) => !!me?.areas.includes(area);
const fail = (e) => ($('error').textContent = e.message);

const shell = createShell({ go: (page, record) => open(page, record).catch(fail), signOut });

// The address names the page, so a refresh, a bookmark and the browser's back button all work.
const pageInAddress = () => PAGES.find((x) => `#${slug(x.name)}` === location.hash)?.name ?? 'Dashboard';
window.addEventListener('hashchange', () => {
  if (token && pageInAddress() !== current) open(pageInAddress()).catch(fail);
});

async function open(name, record) {
  const page = shell.page(name) ?? shell.page('Dashboard');
  const again = () => (current === page.name ? open(page.name) : undefined);
  const fresh = current !== page.name;
  current = page.name;
  if (location.hash !== `#${slug(page.name)}`) history.pushState(null, '', `#${slug(page.name)}`);
  $('error').textContent = '';
  live = null;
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
    const screen = page.name === 'Live' ? liveScreen(token, may('safety')) : safetyScreen(token, may, () => screen.update().then(shell.refresh));
    $('screen').replaceChildren(screen.node);
    await screen.update();
    if (current === page.name) live = screen;
  } else {
    // A page puts its main buttons beside the title.
    const actions = (...buttons) => { if (current === page.name) $('pageactions').replaceChildren(...buttons.filter(Boolean)); };
    const node = await {
      Trips: () => tripsScreen(token, actions), Users: () => usersScreen(token, may), Wallets: () => walletScreen(token, actions), Team: () => teamScreen(token, me, actions),
      'Sign-ups': () => signUpsScreen(token, again, may, (to, id) => open(to, id).catch(fail)),
      Fleet: () => fleetScreen(token, again), Messages: () => messagesScreen(token, again, may, actions),
      Insurers: () => vendorsScreen(token, 'insurer', again, may, actions), Workshops: () => vendorsScreen(token, 'workshop', again, may, actions),
      Pricing: () => pricingScreen(token, again),
      Integrations: async () => el('div', {}, await partnersScreen(token, again, actions), await integrationsScreen(token, again)),
      'Audit log': () => auditScreen(token, actions),
      Profile: () => profileScreen(token, { onPhoto: shell.loadPhoto, onToken: keep }),
    }[page.name]();
    if (current !== page.name) return; // another page was opened meanwhile
    $('screen').replaceChildren(node);
  }
  if (!fresh) shell.refresh().catch(() => {}); // something was just decided
  if (record && current === page.name) document.querySelector(`main > :not([hidden]) [data-record="${CSS.escape(record)}"]`)?.click();
}

const keep = (fresh) => {
  token = fresh;
  sessionStorage.setItem('admin', token);
  shell.start(token, me).catch(fail);
};

async function enter() {
  me = await api('/v1/admin/me', { token });
  load = createDashboard({ token: () => token, may, go: (page) => open(page).catch(fail), refresh: shell.refresh });
  await shell.start(token, me);
  await open(pageInAddress());
}

function forget() {
  token = me = current = live = null;
  sessionStorage.removeItem('admin');
  for (const dialog of document.querySelectorAll('dialog')) dialog.remove();
  shell.stop();
}

async function signOut() {
  await pushOff(token);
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

let turns = 0;
async function poll() {
  // A pop-up holds what is being typed, so nothing is redrawn under it.
  if (token && current && !document.querySelector('dialog.modal')) {
    try {
      if (current === 'Dashboard') await load();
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
