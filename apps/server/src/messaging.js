// The one channel for messages between Junction and every kind of user, and their notifications.
// Each user has one conversation with Junction; replies come back into the same place.
import { randomUUID } from 'node:crypto';
import { AppError } from './domain.js';
import { checkSubscription, newVapidKeys, sendPush } from './push.js';

export const KINDS = { rider: 'Passenger', driver: 'Driver', company: 'Company or owner', partner: 'Partner app', vendor: 'Insurer or workshop', staff: 'Team member' };
const PAGES = { rider: '/rider', driver: '/driver', company: '/company', partner: '/partner', vendor: '/service', staff: '/admin' };
const HOUR = 3_600_000;

export function createMessaging({ platform, fleet, accounts, staff, managed, push = sendPush, env = process.env }) {
  const now = () => platform.now();
  const state = {
    messages: [], // { id, kind, to, from: 'junction' | 'user', by, text, at, readAt }
    subs: new Map(), // endpoint -> { kind, to, endpoint, p256dh, auth }
    vapid: null,
  };
  const keys = () => {
    if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
    return (state.vapid ??= newVapidKeys());
  };

  // Everyone who can be written to, as { id, name }.
  const people = {
    rider: () => [...accounts.accounts.values()].filter((a) => a.role === 'rider').map((a) => ({ id: a.id, name: a.name || a.phone })),
    driver: () => [...platform.drivers.values()].filter((d) => !d.bot && d.rejection !== 'Account deleted').map((d) => ({ id: d.id, name: d.name })),
    company: () => [...fleet.companies.values()].map((c) => ({ id: c.id, name: c.name })),
    partner: () => Object.entries(platform.partners).filter(([, p]) => !p.managed).map(([id, p]) => ({ id, name: p.name })),
    vendor: () => [...managed.vendors.values()].map((v) => ({ id: v.id, name: v.name })),
    staff: () => [{ id: 'ops', name: 'Owner key' }, ...[...staff.members.values()].filter((m) => m.active !== false).map((m) => ({ id: m.id, name: m.name, role: m.role }))],
  };
  const person = (kind, id) => {
    const found = Object.hasOwn(people, kind) && people[kind]().find((x) => x.id === id);
    if (!found) throw new AppError(404, 'not_found', 'Account not found');
    return found;
  };
  const clean = (text) => {
    const s = String(text ?? '').trim().slice(0, 500);
    if (!s) throw new AppError(400, 'missing_field', 'Write the message');
    return s;
  };
  const thread = (kind, to) => state.messages.filter((m) => m.kind === kind && m.to === to);

  // A notification to every device the user turned them on for. It never holds up the request.
  // place: the part of the app a tap opens, such as 'car'.
  // type: ride, trip, message, call or news. The person chooses a sound for each.
  function notify(kind, to, title, body, place = '', type = 'news') {
    // A team member who has been switched off is told nothing more.
    if (kind === 'staff' && !people.staff().some((x) => x.id === to)) return Promise.resolve();
    const sends = [...state.subs.values()].filter((s) => s.kind === kind && s.to === to).map(async (s) => {
      // Nor is someone removed from a company's team.
      if (kind === 'company' && s.actor && !accounts.team(to).some((t) => t.phone === s.actor)) return state.subs.delete(s.endpoint);
      try {
        if (!(await push(s, { title, body: body.slice(0, 160), url: `${PAGES[kind]}${place && `#${place}`}`, type }, keys(), now()))) state.subs.delete(s.endpoint);
      } catch (e) {
        console.warn(`Notification not sent: ${e.message}`);
      }
    });
    return Promise.all(sends);
  }

  function add(kind, to, from, by, text) {
    const message = { id: randomUUID(), kind, to, from, by, text, at: now(), readAt: null };
    state.messages.push(message);
    return message;
  }

  function send(kind, id, text, by = 'Operations') {
    person(kind, id);
    const message = add(kind, id, 'junction', by, clean(text));
    notify(kind, id, 'Message from Junction', message.text);
    fleet.audit.push({ action: 'sent a message to', kind, id, reason: '', detail: message.text, at: now() });
    return { ok: true };
  }

  // News from the system itself: a message the person can read again, and a notification.
  function tell(kind, id, text, place) {
    if (!people[kind]().some((x) => x.id === id)) return;
    add(kind, id, 'junction', 'Junction', clean(text)).auto = true;
    notify(kind, id, 'Junction', text, place);
  }

  const view = ({ from, by, text, at, readAt }) => ({ from, by, text, at, read: !!readAt });
  const markRead = (kind, to, from) => {
    for (const m of thread(kind, to)) if (m.from === from) m.readAt ??= now();
  };

  return Object.assign(state, {
    send,
    tell,
    notify,
    broadcast({ kind, text }, by) {
      if (!Object.hasOwn(people, kind)) throw new AppError(400, 'bad_type', 'Choose who to send to');
      const message = clean(text);
      const list = people[kind]();
      for (const x of list) {
        add(kind, x.id, 'junction', by ?? 'Operations', message);
        notify(kind, x.id, 'Message from Junction', message);
      }
      fleet.audit.push({ action: 'sent a message to everyone', kind, id: 'all', reason: '', detail: `${list.length} · ${message}`, at: now() });
      return { sent: list.length };
    },

    // ---- the desk ----
    threads() {
      const names = new Map(Object.keys(KINDS).flatMap((kind) => people[kind]().map((x) => [`${kind}:${x.id}`, x.name])));
      const found = new Map();
      for (const m of state.messages) {
        if (m.auto) continue; // nobody at the desk wrote it, so it is not a conversation
        const key = `${m.kind}:${m.to}`;
        const t = found.get(key) ?? { kind: m.kind, id: m.to, name: names.get(key) ?? 'Deleted account', unread: 0, count: 0 };
        Object.assign(t, { last: m.text, at: m.at, from: m.from, count: t.count + 1, unread: t.unread + (m.from === 'user' && !m.readAt ? 1 : 0) });
        found.set(key, t);
      }
      return { kinds: KINDS, threads: [...found.values()].sort((a, b) => b.at - a.at) };
    },
    directory: (kind) => (Object.hasOwn(people, kind) ? people[kind]() : []),
    conversation(kind, id) {
      const { name } = person(kind, id);
      markRead(kind, id, 'user');
      return { name, messages: thread(kind, id).slice(-100).map(view) };
    },

    // ---- the user's own side ----
    mine(kind, id) {
      const list = thread(kind, id);
      return { messages: list.slice(-50).map(view), unread: list.filter((m) => m.from === 'junction' && !m.readAt).length };
    },
    read(kind, id) {
      markRead(kind, id, 'junction');
      return { ok: true };
    },
    reply(kind, id, text) {
      if (thread(kind, id).filter((m) => m.from === 'user' && now() - m.at < HOUR).length >= 20) {
        throw new AppError(429, 'too_many', 'Too many messages. Try again later.');
      }
      add(kind, id, 'user', person(kind, id).name, clean(text));
      return { ok: true };
    },

    // ---- notifications ----
    publicKey: () => keys().publicKey,
    subscribe(kind, id, body, actor) {
      const sub = checkSubscription(body);
      const own = [...state.subs.values()].filter((s) => s.kind === kind && s.to === id && s.endpoint !== sub.endpoint);
      if (own.length >= 10) state.subs.delete(own[0].endpoint);
      // One device belongs to whoever turned notifications on last.
      state.subs.set(sub.endpoint, { kind, to: id, ...(actor && { actor }), ...sub });
      return { ok: true };
    },
    unsubscribe(kind, id, endpoint) {
      const s = state.subs.get(endpoint);
      if (s?.kind === kind && s.to === id) state.subs.delete(endpoint);
      return { ok: true };
    },
    erase(kind, id) {
      state.messages = state.messages.filter((m) => !(m.kind === kind && m.to === id));
      for (const [endpoint, s] of state.subs) if (s.kind === kind && s.to === id) state.subs.delete(endpoint);
    },

    // Ride events worth waking a phone for. Called on every tick; each is sent once.
    watch(sent) {
      const once = (key, kind, to, title, body, type) => {
        if (sent.has(key)) return;
        sent.add(key);
        notify(kind, to, title, body, '', type);
      };
      for (const o of platform.orders.values()) {
        if (o.offer) once(`offer:${o.id}:${o.offer.driverId}`, 'driver', o.offer.driverId, 'New request', `Pickup: ${o.pickup.label ?? 'see the app'}`, 'ride');
        if (o.state === 'ACCEPTED') once(`accepted:${o.id}:${o.driverId}`, 'rider', o.riderId, 'Your driver is coming', 'Open Junction to follow the car.', 'trip');
        if (o.state === 'ARRIVED') once(`arrived:${o.id}:${o.driverId}`, 'rider', o.riderId, 'Your driver has arrived', 'Meet them at the pickup point.', 'trip');
        if (o.state === 'NO_DRIVER' && now() - o.searchSince < HOUR) once(`none:${o.id}`, 'rider', o.riderId, 'No driver found', 'Open Junction to try again or change your price.', 'trip');
      }
      for (const i of platform.incidents) {
        const safety = people.staff().filter((s) => !s.role || staff.areasOf(s).includes('safety'));
        if (i.status === 'OPEN') for (const s of safety) once(`sos:${i.id}:${i.presses ?? 1}:${s.id}`, 'staff', s.id, 'SOS alert', 'Open the operations desk now.', 'sos');
      }
    },
  });
}
