// Messages and notifications, shared by every screen: one composer, one conversation window, one inbox.
import { api, button, card, el, h2, menu, menuRow, modal, p } from '/common.js';
import { install, installed, isApple } from '/install.js';
import { icon } from '/icons.js';
import { alertOnce } from '/alert.js';

const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

// The only place a message is typed.
export function composer(send, { label = 'Write a message', action = 'Send message' } = {}) {
  const box = el('textarea', { rows: 3, maxLength: 500, placeholder: label });
  box.setAttribute('aria-label', label);
  const error = el('p', { className: 'error', role: 'alert' });
  const go = button(action, async () => {
    // button() already blocks a second press while this one is being sent.
    if (!box.value.trim()) return box.focus();
    error.textContent = '';
    try {
      await send(box.value.trim());
      box.value = '';
    } catch (e) {
      error.textContent = e.message;
    }
  }, 'primary');
  return el('div', { className: 'composer' }, box, go, error);
}

// A conversation in its own window, so it can open over any page or pop-up without closing it.
export function openConversation({ title, load, send, mine, onClose }) {
  const list = el('div', { className: 'bubbles', role: 'log' });
  const close = el('button', { type: 'button', className: 'x', textContent: '✕' });
  close.setAttribute('aria-label', 'Close');
  const dialog = el('dialog', { className: 'modal chatbox' }, el('div', { className: 'head' }, el('h2', { textContent: title }), close), list);
  dialog.setAttribute('aria-label', title);
  const draw = async () => {
    const { messages } = await load();
    list.replaceChildren(...(messages.length ? messages.map((m) => el('div', { className: `bubble ${m.from === mine ? 'me' : ''}` },
      el('span', { textContent: m.text }), el('small', { textContent: `${m.from === mine ? 'You' : m.by} · ${when(m.at)}` }))) : [p('No messages yet.', 'muted')]));
    list.scrollTop = list.scrollHeight;
  };
  const failed = (e) => list.replaceChildren(p(e.message, 'error'));
  dialog.append(composer(async (text) => {
    await send(text);
    await draw();
  }));
  // New replies appear while the window is open.
  const timer = setInterval(() => draw().catch(() => {}), 5000);
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    clearInterval(timer);
    dialog.remove();
    onClose?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  draw().catch(failed);
}

// ---- the desk: the same "Send message" button wherever there is someone to write to ----
export const sendMessageButton = (token, { kind, id, name }, className = 'compact', onSent) => button('Send message', () => openConversation({
  title: name, mine: 'junction',
  load: () => api(`/v1/admin/messages/${kind}/${id}`, { token }),
  send: async (text) => {
    await api('/v1/admin/messages', { method: 'POST', token, body: { kind, id, text } });
    onSent?.();
  },
}), className);

// ---- notifications on this device ----
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => (await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription()) ?? null;

export function pushSwitch(token) {
  // An iPhone allows notifications only for an app on the home screen.
  if (!supported() && isApple() && !installed()) return el('div', {}, p('On an iPhone, install Junction first. Then turn on notifications there.', 'muted'), button('How to install', install, 'compact'));
  if (!supported()) return p('This browser cannot show notifications.', 'muted');
  const note = el('p', { className: 'muted', role: 'status' });
  const toggle = button('Turn on notifications', async () => {
    note.textContent = '';
    try {
      const on = await current();
      if (on) await pushOff(token);
      else {
        if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser settings.');
        await navigator.serviceWorker.register('/sw.js');
        const registration = await navigator.serviceWorker.ready;
        const { publicKey } = await api('/v1/push/key', { token });
        const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
        await api('/v1/push/subscribe', { method: 'POST', token, body: sub.toJSON() });
      }
      await label();
    } catch (e) {
      note.textContent = e.message;
    }
  }, 'compact');
  const label = async () => (toggle.textContent = (await current()) ? 'Turn off notifications' : 'Turn on notifications');
  label().catch(() => {});
  return el('div', {}, toggle, note);
}

// Signing out stops notifications here and ends the sign-in on our side, so a copy of it is no use.
export async function endSession(token, everywhere = false) {
  await pushOff(token);
  await api('/v1/session/end', { method: 'POST', token, body: { everywhere } }).catch(() => {});
}

async function pushOff(token) {
  try {
    const sub = supported() && await current();
    if (!sub) return;
    await api('/v1/push/unsubscribe', { method: 'POST', token, body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* signing out must still work */ }
}

// ---- the user's inbox ----
const openInbox = (token, onClose) => openConversation({
  title: 'Messages from Junction', mine: 'user',
  load: async () => {
    const inbox = await api('/v1/inbox', { token });
    if (inbox.unread) await api('/v1/inbox/read', { method: 'POST', token });
    return inbox;
  },
  send: (text) => api('/v1/inbox', { method: 'POST', token, body: { text } }),
  onClose,
});

const lastSeen = new Map(); // token -> unread, so a redrawn screen does not flicker

export function inboxCard(token) {
  const count = el('p', { className: 'muted' });
  const show = (unread) => {
    count.textContent = unread ? `${unread} new from Junction` : 'No new messages';
    count.className = unread ? 'warn' : 'muted';
  };
  show(lastSeen.get(token) ?? 0);
  const refresh = async () => {
    const { unread } = await api('/v1/inbox', { token });
    lastSeen.set(token, unread);
    show(unread);
  };
  const open = () => openInbox(token, () => refresh().catch(() => {}));
  const node = card(h2('Messages'), count, button('Open messages', open), pushSwitch(token));
  refresh().catch(() => {});
  let shown = false;
  const timer = setInterval(() => {
    // Stops once the screen it was on has gone.
    if (node.isConnected) shown = true;
    else if (shown) return clearInterval(timer);
    refresh().catch(() => {});
  }, 10_000);
  return node;
}

// ---- messages and notifications in an app's header ----
const WEEK = 7 * 86_400_000;

// Papers that were refused, ran out, will soon run out or were never sent. `missing` is off where another item already says so.
export function documentNotices(docs, open, missing = true) {
  const list = docs.flatMap((x) => {
    const say = (what, title, hint) => [{ key: `doc:${x.type}:${what}`, icon: 'doc', title: `${x.label} ${title}`, hint, open }];
    if (x.status === 'REJECTED') return say(`rejected:${x.reason}`, 'was not accepted', x.reason || 'Send it again');
    if (x.status === 'EXPIRED') return say(`expired:${x.expiresAt}`, 'has expired', 'Send the renewed one');
    return x.expiringSoon ? say(`soon:${x.expiresAt}`, 'expires soon', 'Send the renewed one now') : [];
  });
  const none = docs.filter((x) => x.required && x.status === 'MISSING');
  if (missing && none.length) {
    const one = none.length === 1;
    list.push({ key: `missing:${none.map((x) => x.type)}`, icon: 'doc', title: one ? `Send your ${none[0].label}` : `${none.length} documents to send`, hint: one ? '' : none.map((x) => x.label).join(', '), open });
  }
  return list;
}

// Our team's answers to requests this person sent, for a week.
export const supportNotices = (tickets, open) => tickets.flatMap((t) => {
  const last = t.messages.at(-1);
  return last.from === t.role || Date.now() - last.at > WEEK ? []
    : [{ key: `ticket:${t.id}:${t.messages.length}`, icon: 'inApp', title: t.direct ? `${t.subject.replace('Messages with ', '')} sent you a message` : 'Support answered you', hint: t.direct ? last.text : t.subject, open: () => open(t) }];
});

// `notices` are { key, icon, title, hint, open }. A key changes when there is something new to say.
export function headerTools(token) {
  // Two kinds of account can be signed in on one device, so each keeps its own list.
  const SEEN = `noticesSeen:${token.split('.')[0]}`;
  const round = (name, label) => {
    const count = el('span', { className: 'bellcount', hidden: true });
    const node = el('button', { type: 'button', className: 'round' }, icon(name), count);
    const show = (n) => {
      count.hidden = !n;
      count.textContent = n > 99 ? '99+' : String(n);
      node.setAttribute('aria-label', n ? `${label}, ${n} new` : label);
    };
    show(0);
    return { node, show };
  };
  const chat = round('chat', 'Messages');
  const bell = round('bell', 'Notifications');
  let notices = [];
  let seen = new Set(JSON.parse(localStorage.getItem(SEEN) ?? '[]'));

  let unread = null;
  const count = async () => {
    const now = (await api('/v1/inbox', { token })).unread;
    if (unread != null && now > unread) alertOnce('news');
    unread = now;
    chat.show(now);
  };
  const refresh = () => count().catch(() => {});
  chat.node.onclick = () => openInbox(token, refresh);
  bell.node.onclick = () => {
    const sheet = modal('Notifications', undefined, { autofocus: false });
    const rows = notices.map((x) => menuRow({
      icon: x.icon, label: x.title, hint: x.hint, end: seen.has(x.key) ? null : el('span', { className: 'navcount', textContent: 'New' }),
      onclick: () => { sheet.close(); x.open(); },
    }));
    sheet.show('Notifications', rows.length ? menu('', ...rows) : p('You are all caught up.', 'muted'), pushSwitch(token));
    // Only what is still listed is remembered, so this does not grow.
    seen = new Set(notices.map((x) => x.key));
    localStorage.setItem(SEEN, JSON.stringify([...seen]));
    bell.show(0);
  };
  refresh();
  const timer = setInterval(refresh, 10_000);
  const node = el('div', { className: 'tools' }, chat.node, bell.node);
  return {
    node,
    update(list) {
      notices = list;
      bell.show(list.filter((x) => !seen.has(x.key)).length);
    },
    // The person has signed out.
    stop() {
      clearInterval(timer);
      localStorage.removeItem(SEEN);
      node.remove();
    },
  };
}
