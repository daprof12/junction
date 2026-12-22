// Messages and notifications, shared by every screen: one composer, one conversation window, one inbox.
import { api, button, card, el, h2, p } from '/common.js';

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

// Signing out stops this device being told about that account.
export async function pushOff(token) {
  try {
    const sub = supported() && await current();
    if (!sub) return;
    await api('/v1/push/unsubscribe', { method: 'POST', token, body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  } catch { /* signing out must still work */ }
}

// ---- the user's inbox ----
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
  const open = () => openConversation({
    title: 'Messages from Junction', mine: 'user',
    load: async () => {
      const inbox = await api('/v1/inbox', { token });
      if (inbox.unread) await api('/v1/inbox/read', { method: 'POST', token });
      return inbox;
    },
    send: (text) => api('/v1/inbox', { method: 'POST', token, body: { text } }),
    onClose: () => refresh().catch(() => {}),
  });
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
