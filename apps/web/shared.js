// Shared-ride screens: who is in the car, chat, trip link, and the driver's stop list.
// Panels are built once and then updated, so polling never wipes a half-typed message.
import { $, api, button, card, el, h2, naira, p, row } from '/common.js';
import { config } from '/config.js';
import { alertOnce } from '/alert.js';
import { icon } from '/icons.js';

const person = (x) => `${x.name} · ★ ${x.rating}${x.seats > 1 ? ` · ${x.seats} seats` : ''}`;
const badge = (x) => el('span', { className: `badge ${x.idVerified ? 'approved' : ''}`, textContent: x.idVerified ? 'ID checked' : 'Phone checked' });

const QUICK = ['Good day', 'I am at the pickup point', 'Please wait 2 minutes'];

// How far this person has read. Kept per app, so a passenger and a driver in one browser do not share it.
const READ = `chatRead:${location.pathname}`;

// `home` brings the ride screen back when the person is on another tab.
export function chatPanel(token, orderId, { title = 'Car chat', hint = 'Message everyone in the car', quick = QUICK, home = () => {} } = {}) {
  const list = el('div', { className: 'chat', role: 'log' });
  const text = el('input', { maxLength: 200, placeholder: hint });
  text.setAttribute('aria-label', hint);
  let seen = '';
  let latest = 0; // the newest message from someone else
  let waiting = 0;
  let told = 0; // the newest one already announced
  let inView = false;
  let stopped = false;
  let banner = null;
  const count = el('span', { className: 'navcount', hidden: true });
  const open = (write) => {
    if (!node.offsetParent) home();
    requestAnimationFrame(() => {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (write) text.focus({ preventScroll: true });
    });
  };
  const opener = el('button', { type: 'button', className: 'action', ariaLabel: 'Message', onclick: () => open(false) }, icon('chat'), 'Message', count);
  const hide = () => { banner?.remove(); banner = null; };
  const mark = () => {
    count.hidden = !waiting;
    count.textContent = waiting;
    opener.ariaLabel = waiting ? `Message, ${waiting} new` : 'Message';
  };
  const read = () => {
    if (!inView || document.hidden || stopped) return;
    if (latest) localStorage.setItem(READ, latest);
    waiting = 0;
    mark();
    hide();
  };
  // A message must be noticed without scrolling: it stays on top of the screen until it is read or closed.
  const announce = (messages) => {
    const last = Number(localStorage.getItem(READ) ?? 0);
    const fresh = messages.filter((m) => !m.mine && m.at > last);
    latest = messages.findLast((m) => !m.mine)?.at ?? 0;
    waiting = fresh.length;
    mark();
    if (inView && !document.hidden) return read();
    if (!waiting || latest <= told) return;
    told = latest;
    hide();
    const m = fresh.at(-1);
    banner = el('div', { className: 'chatalert', role: 'alert' },
      el('span', { className: 'chatalerttext' }, el('strong', { textContent: m.name }), el('span', { textContent: m.text })),
      button('Reply', () => { hide(); open(true); }, 'primary'),
      el('button', { type: 'button', className: 'x', ariaLabel: 'Close message', textContent: '✕', onclick: hide }));
    document.body.append(banner);
    alertOnce('message');
  };
  const show = (messages) => {
    if (stopped) return;
    const key = messages.map((m) => m.at).join();
    if (key === seen) return;
    seen = key;
    list.replaceChildren(...(messages.length ? messages.map((m) => el('div', { className: m.mine ? 'bubble mine' : 'bubble' },
      el('span', { textContent: m.text }),
      el('small', { textContent: `${m.mine ? 'You' : m.name} · ${new Date(m.at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}` }))) : [p('No messages yet. Say hello.', 'muted')]));
    list.scrollTop = list.scrollHeight;
    announce(messages);
  };
  const send = async (words) => {
    show(await api(`/v1/orders/${orderId}/chat`, { method: 'POST', token, body: { text: words } }));
    text.value = '';
  };
  text.onkeydown = (e) => { if (e.key === 'Enter') send(text.value).catch((err) => ($('error').textContent = err.message)); };
  const node = card(h2(title), list,
    el('div', { className: 'chips' }, ...quick.map((words) =>
      el('button', { type: 'button', className: 'chip', textContent: words, onclick: () => send(words).catch((e) => ($('error').textContent = e.message)) }))),
    el('div', { className: 'compose' }, text, button('Send', () => send(text.value), 'primary')));
  node.classList.add('chatcard');
  // The bottom of the screen is covered by the SOS button and the menu, so it does not count as seen.
  const watch = new IntersectionObserver(([x]) => { inView = x.isIntersecting; read(); }, { rootMargin: '0px 0px -140px 0px', threshold: 0.5 });
  watch.observe(list);
  document.addEventListener('visibilitychange', read);
  return {
    node,
    opener,
    hide,
    update: () => api(`/v1/orders/${orderId}/chat`, { token }).then(show).catch(() => {}),
    stop() {
      stopped = true;
      watch.disconnect();
      document.removeEventListener('visibilitychange', read);
      hide();
    },
  };
}

// A link someone you trust can open to follow this trip.
export function shareTrip(token, orderId) {
  const out = el('div');
  return card(h2('Let someone follow your trip'),
    p('They see the car, plate, driver’s first name and where you are. The position stops when the trip ends.', 'muted'),
    button('Create link', async () => {
      const { code } = await api(`/v1/orders/${orderId}/share`, { method: 'POST', token });
      const link = el('input', { value: `${location.origin}/track#${code}`, readOnly: true });
      link.setAttribute('aria-label', 'Trip link');
      out.replaceChildren(link, button('Copy link', async () => {
        await navigator.clipboard.writeText(link.value);
        out.append(p('Copied. Send it to someone you trust.', 'muted'));
      }));
    }), out);
}

// The seats in a shared car: yours, taken and still free, with the count in words.
export function seatRow({ total, free, mine = 0, text = `${free} of ${total} seats free` }) {
  const kinds = Array.from({ length: total }, (_, i) => (i < mine ? 'mine' : i < total - free ? 'taken' : ''));
  return el('span', { className: 'seatrow' }, el('span', { className: 'seats', ariaHidden: 'true' }, ...kinds.map((k) => el('i', { className: k }))), el('span', { textContent: text }));
}

export function riderSharedPanel(token, orderId, home) {
  const people = el('div');
  const chat = chatPanel(token, orderId, { home });
  let key = '';
  const node = el('div', {}, card(people,
    button('Someone here is not on this list', async () => {
      await api(`/v1/orders/${orderId}/stranger`, { method: 'POST', token, body: {} });
      $('error').textContent = `Alert sent to our safety team. If you feel unsafe, call ${config.emergency} and get out somewhere public.`;
    }, 'danger')), chat.node);
  return {
    node,
    opener: chat.opener,
    hide: chat.hide,
    stop: chat.stop,
    update(pool) {
      chat.update();
      const next = JSON.stringify([pool.others, pool.seatsFree, pool.stopsBeforeYou]);
      if (next === key) return;
      key = next;
      people.replaceChildren(h2(`In this car: you and ${pool.others.length} other${pool.others.length === 1 ? '' : 's'}`),
        pool.seatsFree == null ? '' : seatRow({ total: pool.seatsTotal, free: pool.seatsFree, mine: pool.seats, text: `${pool.seats === 1 ? 'Your seat' : 'Your 2 seats'} · ${pool.seatsFree ? `${pool.seatsFree} of ${pool.seatsTotal} still free` : 'the car is full'}` }),
        p('Everyone here is on the same route, but may get in or out at a different junction. Only passengers booked through Junction belong in this car.', 'muted'),
        ...pool.others.map((x) => el('div', { className: 'passenger' },
          el('span', {}, el('strong', { textContent: person(x) }), el('br'), el('span', { className: 'muted', textContent: x.inCar ? 'In the car' : 'To be picked up ' }), badge(x)),
          button(`Don’t match me with ${x.name} again`, async () => {
            await api(`/v1/orders/${orderId}/block`, { method: 'POST', token, body: { other: x.orderId } });
            $('error').textContent = `You will not be matched with ${x.name} again.`;
          }))),
        pool.stopsBeforeYou ? row('Stops before yours', String(pool.stopsBeforeYou)) : null ?? '');
    },
  };
}

// The driver's car: a new request on top, then each passenger in the order to reach them.
export function driverSharedCards(shared, act, mapsLink, sos, callNode, chatNode) {
  const r = shared.request;
  const request = r && card(h2('Add a passenger?'),
    p(person(r)), badge(r),
    el('div', { className: 'money', textContent: naira(r.net) }), p('You receive', 'muted'),
    p(`Pickup ${r.pickupKm} km away: ${r.pickup.label}`), p(`To ${r.dropoff.label}`),
    p(`${shared.riders.length ? `On your route · adds about ${r.addedKm} km` : `Trip of about ${r.addedKm} km`} · fare ${naira(r.fareKobo)} · ${r.payment}`, 'muted'),
    el('p', { id: 'countdown', className: 'warn' }), el('progress', { id: 'timer', max: 15, ariaLabel: 'Time left to answer' }),
    button('Accept', () => act.answer(r.orderId, true), 'primary'), button('Decline', () => act.answer(r.orderId, false)));
  request?.classList.add('offer');
  const order = [...new Set(shared.stops.map((s) => s.orderId))];
  const riders = [...shared.riders].sort((a, b) => order.indexOf(a.orderId) - order.indexOf(b.orderId));
  const stops = shared.stops.length ? card(h2('Your stops'), seatRow({ total: shared.seatsTotal, free: shared.seatsFree }), el('ol', { className: 'stops' }, ...shared.stops.map((s) =>
    el('li', { textContent: `${s.type === 'pickup' ? 'Pick up' : 'Drop'} ${s.name} at ${s.label}` }))),
    mapsLink(shared.stops[0], 'Navigate to next stop')) : null;
  return [request, stops, ...riders.map((x) => {
    const pin = el('input', { inputMode: 'numeric', maxLength: 4, autocomplete: 'off', id: `pin-${x.orderId}` });
    return card(h2(person(x)), badge(x),
      p(x.state === 'IN_PROGRESS' ? `Drop off: ${x.dropoff.label}` : `Pick up: ${x.pickup.label}`),
      row(x.payment === 'wallet' ? 'Paid from wallet, collect nothing' : `Collect by ${x.payment}`, naira(x.fareKobo)),
      callNode(x.orderId),
      x.state === 'ACCEPTED' ? button(`I have arrived for ${x.name}`, () => act.order(x.orderId, 'arrived'), 'primary') : null,
      ...(x.state === 'ARRIVED' ? [el('label', { htmlFor: pin.id, textContent: `${x.name}’s 4-digit PIN` }), pin, button(`${x.name} is in the car`, () => act.order(x.orderId, 'start', { pin: pin.value }), 'primary')] : []),
      x.state === 'IN_PROGRESS' ? button(`Drop off ${x.name}`, () => act.order(x.orderId, 'complete', {}), 'primary') : null,
      x.state !== 'IN_PROGRESS' ? button(`Cancel ${x.name}’s pickup`, () => act.order(x.orderId, 'cancel')) : null);
  }), chatNode, shared.riders.length ? button('SOS – I need help', () => sos(shared.riders[0].orderId), 'sos') : null];
}
