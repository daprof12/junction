// The frame around every desk page: sidebar, header, notification bell and the signed-in person's menu.
import { $, api, el, p } from '/common.js';
import { icon } from '/icons.js';
import { ago, viewSwitch } from '/ops-ui.js';

// Each page with the permissions that open it. The server enforces the same rules.
export const PAGES = [
  { name: 'Dashboard', icon: 'Home', needs: [], note: 'What needs you now, and how today is going.' },
  { name: 'Safety', icon: 'alert', needs: ['safety'], title: 'SOS alerts', note: 'Who needs help, how to reach them, and what was done.' },
  { name: 'Messages', icon: 'chat', needs: ['messages', 'safety'], note: 'Every conversation with every kind of user.' },
  { name: 'Live', icon: 'pin', needs: ['safety', 'fleet'], title: 'Live map', note: 'Drivers and trips as they happen.' },
  { name: 'Trips', icon: 'Trips', needs: ['safety'], note: 'Every booking, whatever became of it.' },
  { group: 'People', name: 'Users', icon: 'people', needs: ['users'], note: 'Passengers, drivers, companies and car owners.' },
  { name: 'Sign-ups', icon: 'flag', needs: ['verify', 'fleet_view'], title: 'Driver sign-ups', note: 'How each driver joined, how far they have got, and whose move it is.' },
  { name: 'Team', icon: 'team', needs: ['staff'], title: 'Team and roles', note: 'Who can sign in here, and what each person may do.' },
  { group: 'Operations', name: 'Fleet', icon: 'car', needs: ['fleet_view'], title: 'Managed fleet', note: 'Cars and drivers our team looks after for their owners.' },
  { name: 'Insurers', icon: 'umbrella', needs: ['fleet_view'], note: 'Insurance companies, their cover, claims and bills.' },
  { name: 'Workshops', icon: 'wrench', needs: ['fleet_view'], note: 'Repair partners, their jobs and bills.' },
  { group: 'Business', name: 'Wallets', icon: 'Wallet', needs: ['money'], note: 'Payments, payouts and balances.' },
  { name: 'Pricing', icon: 'tag', needs: ['pricing'], note: 'Fares and platform fees. Changes apply to new bookings only.' },
  { name: 'Integrations', icon: 'plug', needs: ['partners'], note: 'Partner apps and the systems fleet companies connect.' },
  { name: 'Reports', icon: 'Earnings', needs: ['reports'], note: 'How the business is doing, beside the days before.' },
  { group: 'System', name: 'Settings', icon: 'gear', needs: ['settings', 'money', 'messages', 'staff'], note: 'Payments, trips, sign-ups, safety and the rest of the platform.' },
  { name: 'Audit log', icon: 'doc', needs: ['audit'], note: 'Who did what, and when. Entries cannot be edited.' },
  { name: 'Profile', needs: [], title: 'My profile', note: 'Your details, sign-in key and notifications.', hidden: true },
];
export const slug = (name) => name.toLowerCase().replaceAll(' ', '-');

// A panel that drops from a button. It closes on Escape, on a click elsewhere, or when focus leaves.
function dropdown(trigger, label, build) {
  const panel = el('div', { className: 'dropdown', hidden: true });
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-label', label);
  const box = el('div', { className: 'dropbox' }, trigger, panel);
  const outside = (e) => { if (!box.contains(e.target)) close(); };
  const keys = (e) => {
    if (e.key !== 'Escape') return;
    close();
    trigger.focus();
  };
  const close = () => {
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', outside, true);
    document.removeEventListener('keydown', keys);
  };
  trigger.setAttribute('aria-expanded', 'false');
  trigger.onclick = () => {
    if (!panel.hidden) return close();
    panel.replaceChildren(...build(close).filter(Boolean));
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', keys);
  };
  box.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) close(); });
  return box;
}

export function createShell({ go, signOut }) {
  let token = null;
  let me = null;
  let news = { unread: 0, items: [], pages: {} };
  let photo = null;

  // ---- sidebar: icons and names, or icons only ----
  const fold = $('fold');
  fold.append(icon('collapse'), el('span', { textContent: 'Collapse' }));
  const setFold = (on) => {
    document.body.classList.toggle('folded', on);
    fold.setAttribute('aria-pressed', String(on));
    fold.setAttribute('aria-label', on ? 'Show page names' : 'Show icons only');
    localStorage.setItem('deskFolded', on ? '1' : '');
  };
  fold.onclick = () => setFold(!document.body.classList.contains('folded'));
  setFold(localStorage.getItem('deskFolded') === '1');

  const may = (page) => !page.needs.length || page.needs.some((area) => me.areas.includes(area));
  let links = [];
  function drawNav() {
    links = [];
    $('tabs').replaceChildren(...PAGES.filter((page) => !page.hidden && may(page)).flatMap((page) => {
      const count = el('span', { className: 'navcount', hidden: true });
      const link = el('a', { href: `#${slug(page.name)}`, title: page.title ?? page.name }, icon(page.icon), el('span', { className: 'navname', textContent: page.title ?? page.name }), count);
      links.push({ page, link, count });
      return link;
    }));
    // A heading before the first page of each group that this person can open.
    let group = '';
    for (const page of PAGES) {
      group = page.group ?? group;
      const link = links.find((l) => l.page === page)?.link;
      if (link && group && !$('tabs').querySelector(`[data-group="${group}"]`)) {
        const heading = el('span', { className: 'navgroup', textContent: group });
        heading.dataset.group = group;
        link.before(heading);
      }
    }
  }

  // ---- bell ----
  const bellCount = el('span', { className: 'bellcount', hidden: true });
  const bell = el('button', { type: 'button', className: 'round' }, icon('bell'), bellCount);
  const bellBox = dropdown(bell, 'Notifications', (close) => {
    const read = el('button', { type: 'button', className: 'link', textContent: 'Mark all as read', onclick: async () => {
      await api('/v1/admin/notifications/read', { method: 'POST', token }).catch(() => {});
      close();
      await refresh();
    } });
    return [el('header', {}, el('strong', { textContent: 'Notifications' }), news.unread ? read : null),
      news.items.length ? el('div', { className: 'news' }, ...news.items.map((x) => el('button', { type: 'button', className: x.unread ? 'unread' : '', onclick: () => { close(); go(x.page, x.record); } },
        icon(x.icon), el('span', { className: 'menutext' }, el('strong', { textContent: x.title }), x.hint ? el('span', { className: 'muted', textContent: x.hint }) : null),
        el('small', { textContent: x.at ? ago(x.at) : '' }))))
        : p('You are all caught up.', 'muted'),
      news.total > news.items.length ? p(`Showing ${news.items.length} of ${news.total}.`, 'muted') : null];
  });

  // ---- the signed-in person ----
  const initials = () => me.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const face = () => el('span', { className: 'avatar' }, photo ? el('img', { src: photo, alt: '' }) : initials());
  const who = el('button', { type: 'button', className: 'whobutton' });
  const whoBox = dropdown(who, 'Your account', (close) => {
    const item = (name, text, act, className = '') => el('button', { type: 'button', className: `menuitem ${className}`, onclick: () => { close(); act(); } }, icon(name), text);
    return [el('header', {}, face(), el('span', { className: 'menutext' }, el('strong', { textContent: me.name }), el('span', { className: 'muted', textContent: me.roleLabel }))),
      item('Account', 'My profile', () => go('Profile')),
      me.areas.includes('staff') ? item('team', 'Team and roles', () => go('Team')) : null,
      shell.page('Settings') ? item('gear', 'Settings', () => go('Settings')) : null,
      item('out', 'Sign out', signOut, 'risk')];
  });
  function drawWho() {
    who.replaceChildren(face(), el('span', { className: 'menutext' }, el('strong', { textContent: me.name }), el('span', { className: 'muted', textContent: me.roleLabel })));
    who.setAttribute('aria-label', `Your account, ${me.name}`);
  }
  async function loadPhoto() {
    const res = await fetch('/v1/me/avatar', { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
    if (photo) URL.revokeObjectURL(photo);
    photo = res?.status === 200 ? URL.createObjectURL(await res.blob()) : null;
    if (me) drawWho();
  }

  async function refresh() {
    if (!token) return;
    news = await api('/v1/admin/notifications', { token });
    bellCount.textContent = news.unread > 99 ? '99+' : String(news.unread);
    bellCount.hidden = !news.unread;
    bell.classList.toggle('urgent', news.items.some((x) => x.urgent));
    bell.setAttribute('aria-label', news.unread ? `Notifications, ${news.unread} unread` : 'Notifications');
    document.title = `${news.unread ? `(${news.unread}) ` : ''}Junction operations`;
    for (const { page, link, count } of links) {
      const n = news.pages[page.name] ?? 0;
      count.textContent = String(n);
      count.hidden = !n;
      link.setAttribute('aria-label', `${page.title ?? page.name}${n ? `, ${n} waiting` : ''}`);
    }
  }

  const shell = {
    refresh, loadPhoto,
    pages: () => (me ? PAGES.filter(may) : []),
    page: (name) => PAGES.find((x) => x.name === name && may(x)),
    async start(newToken, person) {
      token = newToken;
      me = person;
      document.body.classList.add('signedin');
      drawNav();
      drawWho();
      $('who').replaceChildren(viewSwitch(), bellBox, whoBox);
      await Promise.all([refresh(), loadPhoto()]);
    },
    stop() {
      token = me = photo = null;
      document.title = 'Junction operations';
      document.body.classList.remove('signedin');
      $('who').replaceChildren();
      $('tabs').replaceChildren();
      $('pagehead').replaceChildren();
    },
    show({ name, title = name, note }) {
      for (const { page, link } of links) {
        const on = page.name === name;
        if (on) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
        // The corner arrow returns to the dashboard first, then to the start page.
        if (page.name === 'Dashboard') link.toggleAttribute('data-back', !on);
        if (on) link.scrollIntoView({ block: 'nearest', inline: 'center' });
      }
      $('pagehead').replaceChildren(el('div', {}, el('h1', { textContent: title }), p(note, 'muted')), el('div', { className: 'actions', id: 'pageactions' }));
      window.scrollTo(0, 0);
    },
  };
  return shell;
}
