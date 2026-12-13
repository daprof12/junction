// Shared panels: navigation link, SOS, support desk, help assistant.
// They live outside #view so screen refreshes do not wipe what someone is typing.
import { $, api, button, card, el, h2, naira, p, row } from '/common.js';

export const field = (id, label, input) => [el('label', { htmlFor: id, textContent: label }), Object.assign(input, { id })];
export const choices = (pairs) => el('select', {}, ...pairs.map(([value, textContent]) => el('option', { value, textContent })));

export const mapsLink = (point, text) => el('a', {
  className: 'button', textContent: text, target: '_blank', rel: 'noopener noreferrer',
  href: `https://www.google.com/maps/dir/?api=1&destination=${point.lat},${point.lng}`,
});

const position = () => new Promise((done) => {
  if (!navigator.geolocation) return done(null);
  navigator.geolocation.getCurrentPosition(
    (pos) => done({ lat: pos.coords.latitude, lng: pos.coords.longitude }), () => done(null), { timeout: 4000 },
  );
});

export async function raiseSos(token, orderId) {
  const location = await position();
  await api(orderId ? `/v1/orders/${orderId}/sos` : '/v1/sos', { method: 'POST', token, body: { location } });
  $('error').textContent = 'Alert sent to the safety desk. In danger now? Call 112.';
}

// The package photo or video. Fetched once per order, then reused as the screen redraws.
const media = new Map();
export function parcelMedia(token, orderId, mime) {
  if (!mime) return null;
  let node = media.get(orderId);
  if (node) return node;
  node = el('div', { className: 'parcelmedia' }, p('Loading the package photo or video…', 'muted'));
  media.set(orderId, node);
  fetch(`/v1/orders/${orderId}/media`, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
    if (!res.ok) throw new Error('not available');
    node.replaceChildren(mediaView(URL.createObjectURL(await res.blob()), mime));
  }).catch(() => {
    media.delete(orderId);
    node.replaceChildren(p('Could not load the package photo or video.', 'muted'));
  });
  return node;
}
export const mediaView = (src, mime) => (mime.startsWith('video/')
  ? el('video', { src, controls: true, playsInline: true, preload: 'metadata' })
  : el('img', { src, alt: 'The package' }));

const panel = (title, ...children) => el('details', { className: 'card' }, el('summary', { textContent: title }), ...children);

// Always open: nobody should have to find a fold in an emergency.
export function safetyPanel(token) {
  return el('div', { className: 'safety' }, button('SOS – I need help', () => raiseSos(token()), 'sos'));
}

export function assistantPanel(token) {
  const question = el('input', { maxLength: 1000, placeholder: 'e.g. Why do I need a PIN?' });
  const log = el('div');
  log.setAttribute('aria-live', 'polite');
  return panel('Ask the assistant',
    ...field('question', 'Your question', question),
    button('Ask', async () => {
      const asked = question.value;
      const res = await api('/v1/assistant', { method: 'POST', token: token(), body: { question: asked } });
      question.value = '';
      log.prepend(card(p(asked, 'muted'), p(res.text), p(res.source === 'ai' ? 'AI answer: it can be wrong.' : 'Built-in help', 'muted')));
    }), log);
}

export const ticketCard = (t, token, after, canResolve, canReply = true) => {
  const reply = el('input', { maxLength: 1000, placeholder: 'Reply' });
  reply.setAttribute('aria-label', `Reply to ${t.subject}`);
  const send = (body) => api(`/v1/tickets/${t.id}`, { method: 'POST', token: token(), body }).then(after);
  return card(h2(t.subject), p(`From ${t.role} · ${t.status}`, 'muted'),
    ...t.messages.map((m) => p(`${m.from}: ${m.text}`)),
    t.status === 'OPEN' && canReply ? reply : null,
    t.status === 'OPEN' && canReply ? button('Send reply', () => send({ message: reply.value })) : null,
    t.status === 'OPEN' && canResolve ? button('Mark resolved', () => send({ resolve: true })) : null);
};

export function supportPanel(token) {
  const subject = el('input', { maxLength: 80 });
  const message = el('input', { maxLength: 1000 });
  const list = el('div');
  const load = async () => {
    const tickets = await api('/v1/tickets', { token: token() });
    list.replaceChildren(...tickets.map((t) => ticketCard(t, token, load, false)));
  };
  const node = panel('Contact support',
    ...field('subject', 'Subject', subject), ...field('message', 'What happened?', message),
    button('Send', async () => {
      await api('/v1/tickets', { method: 'POST', token: token(), body: { subject: subject.value, message: message.value } });
      subject.value = message.value = '';
      await load();
    }), list);
  node.addEventListener('toggle', () => node.open && load().catch((e) => ($('error').textContent = e.message)));
  return node;
}

export const WAYS = [
  ['own', 'My own car', 'You bring the car and keep the fare, less fees'],
  ['company_car', 'A company car', 'Drive a company’s car on salary or a share of fares'],
  ['drive_to_own', 'Drive to own', 'Pay over time and the car becomes yours'],
  ['rent_to_drive', 'Rent to drive', 'Rent a car and keep what you earn above the rent'],
];

// A company car's photo or video. Each file is fetched once; every place that shows it gets its own element.
const carUrls = new Map();
export function carFile(token, vehicleId, item) {
  const video = item.mime.startsWith('video/');
  const node = el(video ? 'video' : 'img', video ? { controls: true, playsInline: true, preload: 'metadata' } : { alt: 'Photo of the car' });
  let url = carUrls.get(item.id);
  if (!url) {
    url = fetch(`/v1/vehicles/${vehicleId}/media/${item.id}`, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
      if (!res.ok) throw new Error('not available');
      return URL.createObjectURL(await res.blob());
    });
    carUrls.set(item.id, url);
  }
  url.then((src) => (node.src = src)).catch(() => carUrls.delete(item.id));
  return node;
}

// What a new driver said about themselves, for the people deciding on their application.
export function signUpRows(s) {
  if (!s) return [];
  return [
    row('Joining with', WAYS.find(([id]) => id === s.kind)?.[1] ?? s.kind),
    ...(s.kind === 'own' ? [] : [row('Years driving', String(s.yearsDriving)), row('Home address', s.address),
      row('Guarantor', `${s.guarantorName} · ${s.guarantorPhone}`), s.staffNo ? row('Staff number', s.staffNo) : null]),
  ].filter(Boolean);
}

export function planTerms(t) {
  const per = t.period ? ` per ${t.period}` : '';
  return [
    row('Type', t.type.replaceAll('_', ' ')),
    t.totalKobo ? row('Total price', naira(t.totalKobo)) : null,
    t.depositKobo ? row('Deposit', naira(t.depositKobo)) : null,
    t.periodKobo ? row(t.type === 'salary' ? 'Salary' : 'Payment', naira(t.periodKobo) + per) : null,
    t.commissionBps ? row('Company share of each fare', `${t.commissionBps / 100}%`) : null,
  ].filter(Boolean);
}

const NEEDS = [['ac', 'Air conditioning'], ['large_boot', 'Large boot'], ['six_seats', '6 or more seats'], ['child_seat', 'Child seat'], ['ev', 'Electric']];
export const needsText = (list) => NEEDS.filter(([id]) => list.includes(id)).map(([, label]) => label).join(', ');

export const checkbox = (label, checked, onchange) => {
  const box = el('input', { type: 'checkbox', checked, onchange: () => onchange?.(box.checked) });
  return { box, node: el('label', { className: 'check' }, box, ` ${label}`) };
};

// Returns the checkboxes and a function giving the ticked ids.
export function needChecks(selected = [], skip = []) {
  const boxes = NEEDS.filter(([id]) => !skip.includes(id)).map(([id, label]) => ({ id, ...checkbox(label, selected.includes(id)) }));
  return { nodes: boxes.map((b) => b.node), values: () => boxes.filter((b) => b.box.checked).map((b) => b.id) };
}
