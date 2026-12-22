// Shared panels: navigation link, SOS, support desk, help assistant.
// They live outside #view so screen refreshes do not wipe what someone is typing.
import { icon } from '/icons.js';
import { $, api, button, card, el, h2, naira, p, row, menu, modal, screenRow } from '/common.js';
import { config, contactLinks, dial, emergencyCall } from '/config.js';
import { SIDE_NAMES } from '/car.js';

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

// A pressed SOS goes out by itself after a few seconds, so nobody in danger has to press twice.
// The pause is only there to take back a press by mistake.
const SOS_WAIT = 5;
const countdown = () => new Promise((done) => {
  let left = SOS_WAIT;
  let sent = true;
  const number = el('strong', { textContent: String(left) });
  const ring = el('div', { className: 'soscount' }, number);
  const now = el('button', { type: 'button', className: 'sos', textContent: 'Send now' });
  const stop = el('button', { type: 'button', textContent: 'I pressed it by mistake' });
  const box = el('dialog', { className: 'ask sosask' }, ring, el('h2', { textContent: 'Sending SOS' }),
    el('p', { className: 'muted', textContent: 'Our safety team gets your trip, your car and where you are.' }), now, stop, emergencyCall());
  box.setAttribute('aria-label', 'Sending SOS');
  const tick = setInterval(() => {
    left -= 1;
    number.textContent = String(Math.max(left, 0));
    navigator.vibrate?.(60);
    if (left <= 0) box.close();
  }, 1000);
  now.onclick = () => box.close();
  stop.onclick = () => { sent = false; box.close(); };
  box.addEventListener('cancel', (e) => e.preventDefault()); // only the button stops it
  box.addEventListener('close', () => { clearInterval(tick); box.remove(); done(sent); });
  document.body.append(box);
  box.showModal();
  now.focus();
  navigator.vibrate?.([80, 60, 80]);
});

// The alert goes first. The phone may stop to ask about location, so that follows when it is known.
export async function raiseSos(token, orderId) {
  const where = position(); // asked for while the seconds count down
  if (!(await countdown())) return;
  const send = (location) => api(orderId ? `/v1/orders/${orderId}/sos` : '/v1/sos', { method: 'POST', token, body: { location } });
  const sheet = modal('Getting help', null, { autofocus: false });
  const note = el('p', { role: 'status', textContent: 'Sending your alert…' });
  const mark = el('span', { className: 'askmark sending' }, icon('alert'));
  sheet.show('Getting help', mark, note, emergencyCall('sos'),
    config.safetyPhone ? el('a', { className: 'button', href: dial(config.safetyPhone), textContent: 'Call our safety team' }) : null, button('Close', sheet.close));
  try {
    await send(null);
  } catch {
    note.className = 'warn';
    note.textContent = `Your alert was NOT sent. Call ${config.emergency} now, or close this and press SOS again.`;
    return;
  }
  mark.className = 'askmark sent';
  mark.replaceChildren(icon('check'));
  navigator.vibrate?.(200);
  note.textContent = `Our safety team has your alert and your trip details. In danger now? Call ${config.emergency}.`;
  const spot = await where;
  if (spot) await send(spot).catch(() => {});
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

export function assistantPanel(token) {
  const question = el('input', { maxLength: 1000, placeholder: 'e.g. Why do I need a PIN?' });
  const log = el('div');
  log.setAttribute('aria-live', 'polite');
  return el('div', {},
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
  const node = el('div', {}, contactLinks(),
    ...field('subject', 'Subject', subject), ...field('message', 'What happened?', message),
    button('Send', async () => {
      await api('/v1/tickets', { method: 'POST', token: token(), body: { subject: subject.value, message: message.value } });
      subject.value = message.value = '';
      await load();
    }), list);
  load().catch((e) => ($('error').textContent = e.message));
  return node;
}

export const WAYS = [
  ['own', 'My own car', 'You bring the car and keep the fare, less fees'],
  ['find_car', 'I need a car', 'Tell us what you want and we match you with one'],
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
    row('Type', t.type.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())),
    t.totalKobo ? row('Total price', naira(t.totalKobo)) : null,
    t.depositKobo ? row('Deposit', naira(t.depositKobo)) : null,
    t.periodKobo ? row(t.type === 'salary' ? 'Salary' : 'Payment', naira(t.periodKobo) + per) : null,
    t.commissionBps ? row('Company share of each fare', `${t.commissionBps / 100}%`) : null,
    // The first rent or instalment falls due on the day the car is handed over.
    ['rent_to_drive', 'drive_to_own'].includes(t.type) ? row('To pay when collecting the car', naira((t.depositKobo || 0) + t.periodKobo)) : null,
    t.type === 'drive_to_own' ? row('Time until it is yours', `about ${Math.ceil((t.totalKobo - (t.depositKobo || 0)) / t.periodKobo)} ${t.period}s`) : null,
  ].filter(Boolean);
}

const NEEDS = [['ac', 'Air conditioning'], ['large_boot', 'Large boot'], ['six_seats', '6 or more seats'], ['child_seat', 'Child seat'], ['ev', 'Electric']];
export const needsText = (list) => NEEDS.filter(([id]) => list.includes(id)).map(([, label]) => label).join(', ');

// A preview with an X on its corner that takes the file off again.
export function removable(media, onRemove, label = 'Remove') {
  const x = el('button', { type: 'button', className: 'x', textContent: '✕', onclick: onRemove });
  x.setAttribute('aria-label', label);
  return el('div', { className: 'removable' }, media, x);
}

// Shows what was picked in a file input. The X clears the input again.
export function filePreview(input, { label = 'Chosen file', limit, onChange } = {}) {
  const shown = el('div', { className: 'gallery' });
  const draw = () => {
    shown.querySelectorAll('img, video').forEach((n) => URL.revokeObjectURL(n.src));
    const file = input.files[0];
    if (!file) shown.replaceChildren();
    else {
      const media = file.type.startsWith('video/') ? el('video', { src: URL.createObjectURL(file), controls: true, playsInline: true })
        : file.type.startsWith('image/') ? el('img', { src: URL.createObjectURL(file), alt: label })
          : el('p', { className: 'filename', textContent: file.name });
      shown.replaceChildren(removable(media, () => {
        input.value = '';
        draw();
      }, `Remove ${label.toLowerCase()}`));
    }
    onChange?.();
  };
  input.addEventListener('change', () => {
    $('error').textContent = '';
    if (limit && input.files[0]?.size > limit * 1024 * 1024) {
      input.value = '';
      $('error').textContent = `That file is too big. The limit is ${limit} MB.`;
    }
    draw();
  });
  return shown;
}

// Photos of the four sides and a short video of a car. Previews show what was picked.
export function carShots() {
  const shot = (key, label, accept, limit) => {
    const input = el('input', { type: 'file', accept });
    return { key, input, nodes: [...field(`shot-${key}`, label, input), filePreview(input, { label, limit })] };
  };
  const photos = Object.entries(SIDE_NAMES).map(([key, name]) => shot(key, `Photo: ${name.toLowerCase()}`, 'image/jpeg,image/png', 5));
  const video = shot('video', 'Short video around the car (optional)', 'video/mp4,video/quicktime,video/webm', 20);
  return {
    nodes: [p('One photo of each side, up to 5 MB each. The video can be up to 20 MB.', 'muted'), ...photos.flatMap((x) => x.nodes), ...video.nodes],
    complete: () => photos.every((x) => x.input.files[0]),
    // [side or 'video', file] for each one picked
    files: () => [...photos, video].filter((x) => x.input.files[0]).map((x) => [x.key, x.input.files[0]]),
  };
}

export const checkbox = (label, checked, onchange) => {
  const box = el('input', { type: 'checkbox', checked, onchange: () => onchange?.(box.checked) });
  return { box, node: el('label', { className: 'check' }, box, ` ${label}`) };
};

// Returns the checkboxes and a function giving the ticked ids.
export function needChecks(selected = [], skip = []) {
  const boxes = NEEDS.filter(([id]) => !skip.includes(id)).map(([id, label]) => ({ id, ...checkbox(label, selected.includes(id)) }));
  return { nodes: boxes.map((b) => b.node), values: () => boxes.filter((b) => b.box.checked).map((b) => b.id) };
}

// The help rows at the foot of an Account page.
export function openSupport(token) {
  modal('Contact support').show('Contact support', supportPanel(token));
}

export const helpMenu = (token, deleteScreen) => menu('Help and account',
  screenRow({ icon: 'inApp', label: 'Contact support', hint: 'Send a problem to our team', build: () => supportPanel(token) }),
  screenRow({ icon: 'chat', label: 'Ask the assistant', hint: 'Quick answers about using Junction', build: () => assistantPanel(token) }),
  screenRow({ icon: 'trash', label: 'Delete my account', tone: 'risk', build: deleteScreen }));

// A car as one insurer or workshop knows it.
export function carRecordCard(v) {
  const when = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' });
  const words = (x) => String(x).toLowerCase().replaceAll('_', ' ');
  return el('details', { className: 'carrecord' },
    el('summary', { textContent: `${v.plate} · ${v.model}${v.current ? '' : ' · past'}` }),
    row('Owner', v.owner), v.driver ? row('Driver', v.driver) : null,
    v.odometerKm === null ? null : row('Odometer', `${v.odometerKm.toLocaleString('en-NG')} km`),
    v.service ? row('Next service', `${v.service.dueKm.toLocaleString('en-NG')} km or ${when(v.service.dueAt)}${v.service.overdue ? ' · DUE' : ''}`) : null,
    v.insuredUntil ? row('Insured until', when(v.insuredUntil)) : null,
    row(v.jobs ? 'Jobs' : 'Claims', String(v.jobs || v.claims)), row('Billed', naira(v.billedKobo)),
    ...v.driverReports.map((r) => row(`Driver reported ${r.type}: ${r.note}`, when(r.at))),
    ...v.history.map((h) => row(`${words(h.what)}${h.note ? ` · ${h.note}` : ''}`, when(h.at))));
}

export function downloadCsv(name, table) {
  // A leading quote stops a spreadsheet reading typed text as a formula.
  const cell = (v) => `"${String(v ?? '').replace(/^([=+\-@])/, "'$1").replaceAll('"', '""')}"`;
  el('a', { href: URL.createObjectURL(new Blob([table.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' })), download: name }).click();
}

const SERVICE_NAMES = { comprehensive: 'Comprehensive cover', third_party: 'Third party cover', servicing: 'Routine servicing', mechanical: 'Mechanical repairs', electrical: 'Electrical', body: 'Body and paint', tyres: 'Tyres', ev: 'Electric vehicles' };

// The business details of an insurer or workshop. save(values) makes the one button that sends them.
export function vendorForm(v, { kind, choices: offered, maxFeeBps, fee = false, bank = false }, save) {
  const boxes = {};
  const text = (key, label, max, type = 'text') => {
    boxes[key] = el('input', { value: v[key] ?? '', maxLength: max, type });
    return field(`v-${key}`, label, boxes[key]);
  };
  const services = offered.map((id) => ({ id, ...checkbox(SERVICE_NAMES[id], v.services?.includes(id)) }));
  const rate = el('input', { type: 'number', min: 0, max: maxFeeBps / 100, step: '0.5', value: (v.feeBps ?? 0) / 100 });
  const account = v.bank ?? {};
  const pay = bank ? ['bankName', 'accountNumber', 'accountName'].map((key) => [key, el('input', { value: account[key] ?? '', maxLength: key === 'accountNumber' ? 10 : 80, inputMode: key === 'accountNumber' ? 'numeric' : 'text' })]) : [];
  const PAY = { bankName: 'Bank', accountNumber: 'Account number (10 digits)', accountName: 'Account name' };
  const values = () => ({
    ...Object.fromEntries(Object.entries(boxes).map(([k, box]) => [k, box.value])),
    services: services.filter((s) => s.box.checked).map((s) => s.id),
    ...(fee && { feeBps: Math.round(Number(rate.value) * 100) }),
    ...Object.fromEntries(pay.map(([k, box]) => [k, box.value])),
  });
  return [
    ...text('regNo', 'CAC registration number', 30), ...(kind === 'insurer' ? text('licenceNo', 'Insurance licence number (NAICOM)', 40) : []),
    ...text('contactName', 'Contact person', 60), ...text('phone', 'Phone', 20, 'tel'), ...text('email', 'Email', 80, 'email'),
    ...text('address', 'Address', 160), ...text('state', 'State', 30),
    el('p', { className: 'muted', textContent: kind === 'insurer' ? 'Cover offered' : 'Work done' }), ...services.map((s) => s.node),
    ...(fee ? field('v-fee', `Junction’s fee, % of each bill (at most ${maxFeeBps / 100})`, rate) : []),
    ...pay.flatMap(([key, box]) => field(`v-${key}`, PAY[key], box)),
    save(values),
  ];
}
