import { $, api, button, card, el, h2, naira, p, render, row, backStep, skeleton, menu, screenRow, modal } from '/common.js';
import { installMenu } from '/install.js';
import { ask, sure } from '/confirm.js';
import { carBlock, carPicture } from '/car.js';
import { carViewer, modeArt } from '/car3d.js';
import { icon } from '/icons.js';
import { callKit } from '/call.js';
import { accountPage, bottomNav, ratingCard, signInCard, walletPage } from '/account.js';
import { tripsPage } from '/trips.js';
import { cameBack } from '/wallet.js';
import { addressField, forgetRecent, remember } from '/address.js';
import { allowed, whereAmI } from '/gps.js';
import { registrationComplete } from '/complete.js';
import { deleteAccount, documentsCard, finishProfile, riderProfile } from '/profile.js';
import { chatPanel, riderSharedPanel, seatRow, shareTrip } from '/shared.js';
import { createMap, distanceText, minutes, roadKm } from '/map.js';
import { checkbox, field, mediaView, needsText, parcelMedia, raiseSos, helpMenu, openSupport, removable } from '/widgets.js';
import { config, noticeBar, onConfig } from '/config.js';
import { alertOnce } from '/alert.js';
import { soundsMenu } from '/sounds.js';
import { documentNotices, headerTools, endSession, supportNotices } from '/messaging.js';

let token = localStorage.getItem('rider'); // stays signed in until sign-out or 30 days
let orderId = sessionStorage.getItem('order');
let places = [];
let map = null;
let cars = [];
let order = null;
let quote = null;
let chosen = null;
let selected = null;
const trip = { pickup: null, dropoff: null }; // { label, lat, lng }
let payment = 'cash';
const ALL_WAYS = [{ id: 'cash', label: 'Cash' }, { id: 'transfer', label: 'Bank transfer' }, { id: 'wallet', label: 'Wallet' }];
// Only the ways to pay that are switched on. A choice that was switched off falls back to the first.
const payWays = () => {
  const ways = ALL_WAYS.filter((x) => config.pay.includes(x.id));
  if (!ways.some((x) => x.id === payment)) payment = ways[0]?.id ?? 'cash';
  return ways;
};
let mode = 'ride';
let seats = '1';
const prefs = { verifiedOnly: false };
let sharedQuote = null;
let panel = null; // co-passengers, chat and trip link for the current order
let saved = { home: '', work: '' };
let tools = null; // messages and notifications at the top
let side = { docs: [], tickets: [], trips: [] }; // what the bell tells them about
const filter = { cls: 'all', operator: 'all', needs: new Set() };
const blankParcel = () => ({ description: '', recipientName: '', recipientPhone: '', payer: 'sender', weightKg: 5, noProhibitedItems: false, file: null, preview: '', mediaId: null });
const parcel = blankParcel();
const activity = { id: null, lines: [], asked: 0, declined: 0 };

const CLASS_NAMES = { economy: 'Economy', comfort: 'Comfort', keke: 'Keke', bike: 'Motorbike', van: 'Van', truck: 'Truck' };
const CLASSES_FOR = { ride: ['economy', 'comfort', 'keke'], delivery: ['bike', 'keke', 'economy', 'van', 'truck'], share: ['economy', 'comfort', 'keke'] };
// The weight decides which vehicles can take the job.
const WEIGHTS = [
  { id: '5', label: 'Small parcel, up to 25 kg' }, { id: '100', label: 'Medium, up to 100 kg' },
  { id: '800', label: 'Large goods, up to 800 kg' }, { id: '3000', label: 'Heavy load or moving house (truck)' },
];
const NEED_CHIPS = [['ev', 'Electric'], ['ac', 'AC'], ['large_boot', 'Big boot'], ['six_seats', '6+ seats'], ['child_seat', 'Child seat']];

const place = (id) => places.find((x) => x.id === id);
const spot = (p) => (p ? `${p.label}@${p.lat},${p.lng}` : '');
const needTo = () => { if (!trip.dropoff) { $('to')?.focus(); throw new Error('Choose where you are going first'); } };

async function signOut(everywhere = false) {
  await endSession(token, everywhere);
  forgetRecent();
  tools?.stop();
  localStorage.removeItem('rider');
  sessionStorage.removeItem('order');
  location.reload();
}

function askSignIn() {
  tools?.stop();
  tools = null;
  $('home').hidden = true;
  $('page').hidden = false;
  $('nav').replaceChildren();
  $('page').replaceChildren(signInCard('rider', (res) => {
    localStorage.setItem('rider', res.token);
    location.reload();
  }));
}

const tabTo = (name) => [...$('nav').querySelectorAll('button')].find((b) => b.textContent === name).click();

// These change rarely, so they are not asked for every second. One failing leaves the others.
async function loadSide() {
  if (!token || !tools) return;
  const get = (path, old) => api(path, { token }).catch(() => old);
  const [docs, tickets, trips] = await Promise.all([get('/v1/documents', side.docs), get('/v1/tickets', side.tickets), get('/v1/me/trips', side.trips)]);
  side = { docs, tickets, trips };
}

function notices() {
  const DAY = 86_400_000;
  const trips = () => tabTo('Trips');
  const recent = side.trips.filter((t) => Date.now() - t.at < 14 * DAY);
  // The trip on screen has its own rating card.
  const unrated = recent.find((t) => t.state === 'COMPLETED' && !t.myStars && t.id !== orderId && Date.now() - t.at < DAY);
  return [
    ...supportNotices(side.tickets, () => openSupport(() => token)),
    ...recent.filter((t) => t.disputeStatus && t.disputeStatus !== 'OPEN').map((t) => ({ key: `report:${t.id}`, icon: 'flag', title: 'We answered your trip report', hint: `Trip to ${t.to}`, open: trips })),
    ...documentNotices(side.docs, () => tabTo('Account'), false), // the ID check is optional
    ...(unrated ? [{ key: `rate:${unrated.id}`, icon: 'car', title: 'Rate your trip', hint: `To ${unrated.to}${unrated.driverName ? ` with ${unrated.driverName}` : ''}`, open: trips }] : []),
  ];
}

function openTab(name) {
  loadSide(); // a trip may just have been rated or a document sent
  $('home').hidden = name !== 'Home';
  $('page').hidden = name === 'Home';
  if (name === 'Trips') tripsPage($('page'), token);
  if (name === 'Wallet') walletPage($('page'), token);
  if (name === 'Account') {
    const profile = menu('Your details', screenRow({
      icon: 'Account', label: 'Personal details', hint: 'Name, email, home and work',
      build: () => riderProfile(token, places, (body) => { saved = body; }), onClose: () => openTab('Account'),
    }));
    const idCheck = el('div', {}, documentsCard(token, true, 'ID check (optional)'),
      p('Once approved, people sharing a car with you see “ID checked”, and you can ask to share only with ID-checked passengers.', 'muted'));
    accountPage($('page'), token, signOut, [profile, soundsMenu(token), installMenu(), idCheck, helpMenu(() => token, () => deleteAccount(token, signOut))]);
  }
  // Home is the way to a new request once a trip has ended.
  if (name === 'Home' && order && FINISHED.includes(order.state)) { forget(); refreshMap(); }
  if (name === 'Home' && !order && !quote) { render('', () => []); home(); }
}

function stopPanel() {
  panel?.call?.stop();
  panel?.chat?.stop();
  panel?.together?.stop();
}

function forget() {
  orderId = null;
  order = null;
  quote = null;
  sharedQuote = null;
  stopPanel();
  panel = null;
  if (parcel.preview) URL.revokeObjectURL(parcel.preview);
  Object.assign(parcel, blankParcel());
  sessionStorage.removeItem('order');
}

// ---- map and filters ----
const matches = (car) =>
  CLASSES_FOR[mode].includes(car.vehicleClass) &&
  (mode !== 'delivery' || car.deliveries) &&
  (filter.cls === 'all' || car.vehicleClass === filter.cls) &&
  (filter.operator === 'all' || car.operatorName === filter.operator) &&
  [...filter.needs].every((n) => (n === 'ev' ? car.ev : car.features.includes(n)));

function drawMap() {
  const pickup = order?.pickup ?? trip.pickup;
  const dropoff = order?.dropoff ?? trip.dropoff;
  const busy = !!order && ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(order.state);
  const vehicles = cars.map((c) => ({
    ...c, dim: busy || (!order && !matches(c)),
    label: `${CLASS_NAMES[c.vehicleClass]}, ${c.operatorName}, ${distanceText(roadKm(c, pickup))} from pickup`,
  }));
  const candidate = order?.search?.candidate;
  const driver = order?.driver?.lat ? order.driver : null;
  if (candidate) vehicles.push({ ...candidate, role: 'candidate' });
  if (driver) vehicles.push({ ...driver, role: 'assigned', label: `Your driver, ${driver.plate}` });
  map.update({
    vehicles, pickup, dropoff, candidate, driver, selected,
    phase: order?.state ?? (quote ? 'QUOTE' : 'BROWSE'), radiusKm: order?.search?.radiusKm,
  });
}

function drawSummary() {
  const { pickup } = trip;
  const fit = cars.filter(matches).map((c) => roadKm(c, pickup)).sort((a, b) => a - b);
  const near = fit.filter((km) => km <= 4).length;
  $('summary').textContent = order || (mode === 'share' && !fit.length) ? '' : fit.length
    ? `${fit.length} free now · ${near} within 4 km · nearest ${distanceText(fit[0])} (about ${minutes(fit[0])} min)`
    : 'No free vehicle matches these filters right now.';
  drawCarSheet();
}

// The card for a car tapped on the map, with a button to book it.
function drawCarSheet() {
  const { pickup, dropoff } = trip;
  const car = !order && cars.find((c) => c.ref === selected);
  if (car && $('away')) $('away').textContent = `${distanceText(roadKm(car, pickup))} from pickup · about ${minutes(roadKm(car, pickup))} min away`;
  const key = car ? `${car.ref}:${mode}:${spot(pickup)}:${spot(dropoff)}` : '';
  if ($('picked').dataset.key === key) return;
  $('picked').dataset.key = key;
  if (!car) return $('picked').replaceChildren();
  const close = el('button', { type: 'button', className: 'sheet-close', textContent: '×', onclick: closeSheet });
  close.setAttribute('aria-label', 'Close');
  const name = CLASS_NAMES[car.vehicleClass];
  const action = el('div');
  $('picked').replaceChildren(el('section', { className: 'card sheet', role: 'dialog', ariaLabel: 'Car details' },
    el('div', { className: 'sheet-head' }, el('strong', { textContent: car.brand?.name ?? 'Independent driver' }), close),
    el('div', { className: 'carstage' }, carViewer(car)),
    el('h2', { textContent: [car.make, car.model].filter(Boolean).join(' ') || name }),
    car.color ? p(`Body colour: ${car.color}`, 'muted') : null,
    p([name, car.ev ? 'Electric' : ''].filter(Boolean).join(' · '), 'muted'),
    el('p', { id: 'away', textContent: `${distanceText(roadKm(car, pickup))} from pickup · about ${minutes(roadKm(car, pickup))} min away` }),
    car.features.length ? p(needsText(car.features), 'muted') : null,
    action));
  fillSheet(car, action);
}

function closeSheet() {
  selected = null;
  refreshMap();
}
document.addEventListener('keydown', (e) => e.key === 'Escape' && selected && closeSheet());

const dropoffKnown = () => !!trip.dropoff;
// What the card offers depends on what the rider is doing: a ride can be booked straight away.
async function fillSheet(car, action) {
  if (mode === 'share') {
    return action.replaceChildren(p('A shared seat is matched to a car on your route, so it cannot be picked from the map.', 'muted'),
      button('See shared prices', () => { closeSheet(); return getSharedQuote(); }, 'primary'));
  }
  if (mode === 'delivery') {
    return action.replaceChildren(p('Describe your package and add its photo first, then choose a courier.', 'muted'),
      button('Use this vehicle type', () => { filter.cls = car.vehicleClass; closeSheet(); }, 'primary'));
  }
  if (!dropoffKnown()) return action.replaceChildren(p('Choose where you are going to see the price.', 'muted'), button('Choose destination', () => { closeSheet(); $('to')?.focus(); }, 'primary'));
  action.replaceChildren(skeleton('Getting the price'));
  try {
    const priced = await api('/v1/quotes', { method: 'POST', token, body: { pickup: trip.pickup, dropoff: trip.dropoff, mode, requirements: [], weightKg: mode === 'delivery' ? parcel.weightKg : undefined } });
    const option = priced.options.find((o) => o.optionId === `${car.vehicleClass}:any` && o.available);
    if (!option) return action.replaceChildren(p('This kind of vehicle cannot take this trip. Change the destination or tap another car.', 'warn'));
    action.replaceChildren(
      row(`To ${trip.dropoff.label}`, naira(option.fareKobo)),
      el('label', { htmlFor: 'sheetpay', textContent: 'Pay the driver by' }),
      payPicker('sheetpay'),
      button(`Book this car · ${naira(option.fareKobo)}`, async () => {
        if (!(await confirmBooking({ name: [car.make, car.model].filter(Boolean).join(' ') || CLASS_NAMES[car.vehicleClass], who: car.brand?.name, priceKobo: option.fareKobo, minutes: priced.minutes }))) return;
        const created = await api('/v1/orders', {
          method: 'POST', token, headers: { 'idempotency-key': `${priced.id}:${car.ref}` },
          body: { quoteId: priced.id, optionId: option.optionId, payment, carRef: car.ref },
        });
        quote = null;
        orderId = created.id;
        sessionStorage.setItem('order', orderId);
        selected = null;
        show(created);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }, 'primary'),
      p('If this driver does not accept, we ask the next nearest one.', 'muted'));
  } catch (e) {
    action.replaceChildren(p(e.message, 'warn'));
  }
}

let chipKey = '';
function drawFilters() {
  const operators = [...new Set(cars.map((c) => c.operatorName))].sort();
  if (filter.operator !== 'all' && !operators.includes(filter.operator)) operators.push(filter.operator);
  const key = `${mode}:${filter.cls}:${filter.operator}:${[...filter.needs]}:${operators}:${!!order}`;
  if (key === chipKey) return;
  chipKey = key;
  if (order) return $('filters').replaceChildren();
  const chip = (text, on, action) => {
    const b = el('button', { type: 'button', className: 'chip', textContent: text, onclick: action });
    b.setAttribute('aria-pressed', String(on));
    return b;
  };
  const company = el('select', { className: 'chip' }, el('option', { value: 'all', textContent: 'All companies' }),
    ...operators.map((name) => el('option', { value: name, textContent: name })));
  company.value = filter.operator;
  company.setAttribute('aria-label', 'Company');
  company.onchange = () => { filter.operator = company.value; filtersChanged(); };
  const needs = NEED_CHIPS.filter(([id]) => mode === 'ride' || (mode === 'delivery' && id === 'ev'));
  $('filters').replaceChildren(
    el('div', { className: 'chips' },
      ...['all', ...CLASSES_FOR[mode]].map((c) => chip(c === 'all' ? 'All' : CLASS_NAMES[c], filter.cls === c, () => { filter.cls = c; filtersChanged(); }))),
    el('div', { className: 'chips' }, company,
      ...needs.map(([id, text]) => chip(text, filter.needs.has(id), () => {
        filter.needs.has(id) ? filter.needs.delete(id) : filter.needs.add(id);
        filtersChanged();
      }))));
}

function refreshMap() {
  drawFilters();
  drawMap();
  drawSummary();
}

async function filtersChanged() {
  refreshMap();
  if (quote && !order) await getQuote().catch((e) => ($('error').textContent = e.message));
}

// ---- booking ----
// Puts the booking card above the map, so its button is on screen without scrolling.
const focusCard = (on, riding = false) => {
  $('home').classList.toggle('focus', on);
  $('home').classList.toggle('riding', riding);
};

// Only the map and the confirm button are needed while the pin is being moved.
const setPicking = (on) => { for (const id of ['filters', 'summary', 'picked', 'extra']) $(id).hidden = on; };

// The map picker: drag the map until the pin is on the right spot.
function setOnMap(kind) {
  const word = kind === 'pickup' ? 'pickup' : 'destination';
  let found = null;
  let asked = 0;
  const label = el('p', { className: 'eta', textContent: 'Finding the address…' });
  label.setAttribute('aria-live', 'polite');
  const confirm = button(`Confirm ${word}`, () => {
    trip[kind] = { label: found.label, lat: found.lat, lng: found.lng };
    home();
    refreshMap();
  }, 'primary');
  confirm.disabled = true;
  $('title').textContent = `Set your ${word}`;
  render(`pick:${kind}:${Date.now()}`, () => [card(
    p('Drag the map, or tap a spot, until the pin is where you want it.', 'muted'), label, confirm, backStep(button('Cancel', () => home())))]);
  map.startPick(trip[kind] ?? trip.pickup, kind, async (point) => {
    const mine = ++asked;
    confirm.disabled = true;
    const here = await api(`/v1/places/at?lat=${point.lat}&lng=${point.lng}`).catch(() => null);
    if (mine !== asked) return; // the pin has moved again
    found = here;
    label.textContent = here ? here.label : 'Could not read this spot. Move the pin to try again.';
    confirm.disabled = !here?.inArea;
  });
  focusCard(false);
  setPicking(true);
  window.scrollTo({ top: 0 });
}

const addressBox = (id, text, kind) => addressField(id, text, trip[kind], {
  onPick: (found) => { trip[kind] = found; home(); refreshMap(); },
  onMap: () => setOnMap(kind),
  here: kind === 'pickup',
  saved: () => ['home', 'work'].filter((k) => saved[k]).map((k) => ({ ...place(saved[k]), kind: k, name: k === 'home' ? 'Home' : 'Work' })),
});

const select = (id, value, onchange, items) => {
  const s = el('select', { id }, ...items.map((i) => el('option', { value: i.id, textContent: i.label })));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
};

const payPicker = (id) => {
  const ways = payWays();
  return select(id, payment, (v) => (payment = v), ways);
};

function home() {
  map.endPick();
  setPicking(false);
  focusCard(true);
  $('title').textContent = 'Where to?';
  const tabs = [['ride', 'Ride'], ['share', 'Share'], ['delivery', 'Send']].filter(([id]) => config.services[id]);
  if (tabs.length && !tabs.some(([id]) => id === mode)) mode = tabs[0][0];
  render(`home:${mode}:${tabs.length}:${config.paused}:${saved.home}:${saved.work}:${spot(trip.pickup)}:${spot(trip.dropoff)}`, () => {
    const tab = (id, text) => {
      const b = el('button', { type: 'button', onclick: () => { mode = id; filter.cls = 'all'; filter.needs.clear(); refreshMap(); home(); } });
      b.append(modeArt(id), el('span', { textContent: text }));
      b.setAttribute('aria-pressed', String(mode === id));
      return b;
    };
    return [card(
      config.paused ? p(config.paused, 'warn') : null,
      tabs.length > 1 ? el('div', { className: `segment ${tabs.length > 2 ? 'three' : ''} modes` }, ...tabs.map(([id, text]) => tab(id, text))) : null,
      addressBox('from', 'Pickup', 'pickup'),
      addressBox('to', 'Destination', 'dropoff'),
      el('div', { className: 'chips' }, ...[['home', 'Go home'], ['work', 'Go to work']].filter(([k]) => saved[k]).map(([k, text]) =>
        el('button', { type: 'button', className: 'chip', textContent: text, onclick: () => { trip.dropoff = place(saved[k]); home(); refreshMap(); } }))),
      ...(mode === 'delivery' ? packageFields() : []),
      ...(mode === 'share' ? shareFields() : []),
      button(mode === 'share' ? 'See shared prices' : 'See prices', mode === 'share' ? getSharedQuote : getQuote, 'primary'),
    )];
  }, `home:${mode}`);
}

// The approved photo of the driver's car, fetched once per order.
const carPhotos = new Map();
function carPhoto(orderId) {
  if (carPhotos.has(orderId)) return carPhotos.get(orderId);
  const node = el('img', { className: 'carphoto', alt: 'The car coming for you' });
  carPhotos.set(orderId, node);
  fetch(`/v1/orders/${orderId}/car-photo`, { headers: { authorization: `Bearer ${token}` } })
    .then(async (res) => { if (res.ok) node.src = URL.createObjectURL(await res.blob()); else carPhotos.delete(orderId); })
    .catch(() => carPhotos.delete(orderId));
  return node;
}

// ---- sending a package ----
const packagePreview = () => (parcel.file ? el('div', { className: 'parcelmedia' }, mediaView(parcel.preview, parcel.file.type)) : null);

// What is being sent comes first: a description and a photo or video, so the courier knows what to expect.
function packageFields() {
  const what = el('textarea', { maxLength: 120, rows: 2, value: parcel.description, placeholder: 'e.g. A sealed brown box of documents', oninput: () => (parcel.description = what.value) });
  const shown = el('div', { className: 'gallery' });
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,video/mp4,video/quicktime,video/webm' });
  file.onchange = () => {
    const picked = file.files[0];
    if (!picked) return;
    const limit = picked.type.startsWith('video/') ? 20 : 5;
    if (picked.size > limit * 1024 * 1024) {
      file.value = '';
      $('error').textContent = `That file is too big. The limit is ${limit} MB.`;
      return;
    }
    if (parcel.preview) URL.revokeObjectURL(parcel.preview);
    Object.assign(parcel, { file: picked, preview: URL.createObjectURL(picked), mediaId: null });
    draw();
  };
  const draw = () => shown.replaceChildren(...(parcel.preview ? [removable(packagePreview(), () => {
    URL.revokeObjectURL(parcel.preview);
    Object.assign(parcel, { file: null, preview: null, mediaId: null });
    file.value = '';
    draw();
  }, 'Remove the package file')] : []));
  draw();
  const size = select('weight', String(parcel.weightKg), (v) => (parcel.weightKg = Number(v)), WEIGHTS);
  return [...field('what', 'What are you sending?', what), el('label', { htmlFor: 'weight', textContent: 'How big is the load?' }), size, ...field('media', 'Photo or video of the package', file), shown];
}

async function uploadPackage() {
  if (!parcel.description.trim()) throw new Error('Describe what you are sending');
  if (!parcel.file) throw new Error('Add a photo or video of the package');
  if (parcel.mediaId) return;
  const res = await fetch('/v1/parcels/media', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: parcel.file });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
  parcel.mediaId = data.id;
}

// ---- sharing a car ----
function shareFields() {
  return [
    p('Book your own seat and pay less. No rushing at the junction: your seat is held, and only Junction passengers get in.', 'muted'),
    el('label', { htmlFor: 'seats', textContent: 'Seats' }), select('seats', seats, (v) => (seats = v), [{ id: '1', label: '1 seat' }, { id: '2', label: '2 seats' }]),
    checkbox('Only share with ID-checked passengers', prefs.verifiedOnly, (v) => (prefs.verifiedOnly = v)).node,
  ];
}

const sharedBody = () => ({ pickup: trip.pickup, dropoff: trip.dropoff, seats: Number(seats), ...prefs, payment });

async function getSharedQuote() {
  needTo();
  sharedQuote = await api('/v1/shared/quote', { method: 'POST', token, body: sharedBody() });
  chooseShared();
}

function chooseShared() {
  const options = sharedQuote.options.filter((o) => o.available && (filter.cls === 'all' || o.vehicleClass === filter.cls));
  focusCard(false);
  $('title').textContent = 'Share a ride';
  render(`shared:${JSON.stringify(sharedQuote)}:${filter.cls}`, () => [
    card(p(`${trip.pickup.label} to ${trip.dropoff.label} · ${sharedQuote.km} km`, 'muted'),
      el('label', { htmlFor: 'pay', textContent: 'Pay the driver by' }),
      payPicker('pay'),
      ...(options.length ? options.map((o) => el('button', { type: 'button', className: 'option', onclick: () => bookShared(o.vehicleClass, o.fareKobo).catch((e) => ($('error').textContent = e.message)) },
        el('span', {}, el('strong', { textContent: `${CLASS_NAMES[o.vehicleClass]} seat` }), el('br'),
          el('span', { className: 'muted', textContent: `${o.carsGoingYourWay ? 'Joins a car on your route' : 'A new car starts your route'}${o.pickupKm == null ? '' : o.pickupKm < 0.5 ? ' · very near you' : ` · ${o.pickupKm} km away, about ${o.pickupMinutes} min`}` }), seatRow({ total: o.seatsTotal, free: o.seatsFree })),
        el('span', {}, el('strong', { textContent: naira(o.fareKobo) }), el('br'), el('span', { className: 'muted', textContent: `alone ${naira(o.soloKobo)}` }))))
        : [p('No driver is taking shared rides near you right now.', 'warn')]),
      p('Free seats can change until you book. Tap a price to book; it stays the same even if nobody else joins. Others may be picked up on the way.', 'muted')),
    backStep(button('Change trip', () => { sharedQuote = null; home(); })),
  ]);
}

// Seats fill up while someone is deciding, so the list keeps itself current.
let seatsAt = 0;
async function refreshSeats() {
  if (!sharedQuote || orderId || $('home').hidden || Date.now() - seatsAt < 8000) return;
  seatsAt = Date.now();
  const was = sharedQuote;
  const fresh = await api('/v1/shared/quote', { method: 'POST', token, body: sharedBody() });
  if (sharedQuote !== was || orderId) return; // they moved on meanwhile
  sharedQuote = fresh;
  chooseShared();
}

async function bookShared(vehicleClass, priceKobo) {
  if (!(await confirmBooking({ name: `Shared ${CLASS_NAMES[vehicleClass].toLowerCase()}`, priceKobo, shared: true }))) return;
  const created = await api('/v1/shared/request', {
    method: 'POST', token, headers: { 'idempotency-key': `share:${vehicleClass}:${Date.now()}` }, body: { ...sharedBody(), vehicleClass },
  });
  begin(created);
}

// The last look before a booking: where, how much and how it is paid.
const confirmBooking = ({ sending = false, name, priceKobo, minutes: mins, who, offered = false, shared = false }) => ask({
  title: sending ? 'Send this package?' : shared ? 'Book your seat?' : 'Book this ride?', danger: false, glyph: 'pin', yes: 'Confirm', no: 'Change',
  text: offered ? 'You are offering your own price. Drivers can say no to it.' : config.cancelFreeMin ? `Free to cancel until ${config.cancelFreeMin === 1 ? 'one minute' : `${config.cancelFreeMin} minutes`} after a driver accepts.` : 'Free to cancel until a driver accepts.',
  facts: [['From', trip.pickup.label], ['To', trip.dropoff.label], [sending ? 'Courier' : 'Vehicle', name], who ? ['Asked first', who] : null, mins ? ['Trip', `about ${mins} min`] : null,
    ['Pay', `${naira(priceKobo)} by ${(ALL_WAYS.find((x) => x.id === payment)?.label ?? payment).toLowerCase()}`]],
});

async function getQuote() {
  needTo();
  if (mode === 'delivery') await uploadPackage();
  quote = await api('/v1/quotes', { method: 'POST', token, body: { pickup: trip.pickup, dropoff: trip.dropoff, mode, requirements: [...filter.needs], weightKg: mode === 'delivery' ? parcel.weightKg : undefined } });
  choose();
}

function choose() {
  const options = quote.options.filter((o) => o.available &&
    (filter.cls === 'all' || o.vehicleClass === filter.cls) && (filter.operator === 'all' || o.operatorName === filter.operator));
  if (!options.some((o) => o.optionId === chosen)) chosen = options[0]?.optionId ?? null;
  const option = options.find((o) => o.optionId === chosen);
  focusCard(false);
  $('title').textContent = quote.mode === 'delivery' ? 'Choose a courier' : 'Choose your ride';
  render(`quote:${quote.id}:${chosen}:${filter.cls}:${filter.operator}`, () => {
    const offer = el('input', { id: 'offer', type: 'number', inputMode: 'numeric', step: 50, placeholder: option ? String(option.fareKobo / 100) : '' });
    const list = options.map((o) => {
      const b = el('button', { type: 'button', className: 'option' },
        carPicture(o.vehicleClass, o.color ?? 'Silver', o.brand, o.model),
        el('span', {}, el('strong', { textContent: o.label }), el('br'),
          el('span', { className: 'muted', textContent: `${o.operatorName} · ${o.etaMin} min ` }),
          o.ev && el('span', { className: 'tag', textContent: 'EV' })),
        el('strong', { textContent: naira(o.fareKobo) }));
      b.setAttribute('aria-pressed', String(o.optionId === chosen));
      b.onclick = () => { chosen = o.optionId; choose(); };
      return b;
    });
    const parcelFields = () => {
      const bind = (key, props) => el('input', { ...props, value: parcel[key], oninput: (e) => (parcel[key] = e.target.value) });
      return card(h2('Who receives it?'), p(parcel.description), packagePreview(),
        ...field('rname', 'Recipient’s name', bind('recipientName', { maxLength: 40 })),
        ...field('rphone', 'Recipient’s phone', bind('recipientPhone', { type: 'tel', maxLength: 20 })),
        el('label', { htmlFor: 'payer', textContent: 'Who pays?' }),
        select('payer', parcel.payer, (v) => (parcel.payer = v), [{ id: 'sender', label: 'I pay at pickup' }, { id: 'recipient', label: 'Recipient pays on delivery' }]),
        checkbox('It holds nothing illegal or dangerous', parcel.noProhibitedItems, (v) => (parcel.noProhibitedItems = v)).node);
    };
    return [option && quote.mode === 'delivery' && parcelFields(), card(
      p(`${quote.pickup.label} to ${quote.dropoff.label} · ${quote.km.toFixed(1)} km · about ${quote.minutes} min`, 'muted'),
      ...(list.length ? list : [p('Nothing matches right now. Loosen the filters above or try again shortly.', 'warn')]),
    ), option && card(
      el('label', { htmlFor: 'offer', textContent: `Your price in naira (optional, ${config.offer.minPct}% to ${config.offer.maxPct}% of shown price)` }), offer,
      el('label', { htmlFor: 'pay', textContent: 'Pay the driver by' }),
      payPicker('pay'),
    ), backStep(button('Change trip', () => { quote = null; parcel.mediaId = null; home(); })),
    // Stays at the bottom of the screen while you compare the options.
    option && el('div', { className: 'actionbar' },
      button(`${quote.mode === 'delivery' ? 'Send package' : 'Book ride'} · ${naira(option.fareKobo)}`, () => book(offer.value), 'primary'))];
  });
}

async function book(offerText) {
  const option = quote.options.find((o) => o.optionId === chosen);
  const priceKobo = offerText ? Math.round(Number(offerText) * 100) : option.fareKobo;
  const sending = quote.mode === 'delivery';
  if (!(await confirmBooking({ sending, name: option.label, priceKobo, minutes: quote.minutes, who: option.operatorName, offered: priceKobo !== option.fareKobo }))) return;
  const created = await api('/v1/orders', {
    method: 'POST', token, headers: { 'idempotency-key': `${quote.id}:${chosen}:${offerText}` },
    body: { quoteId: quote.id, optionId: chosen, payment, offerKobo: offerText ? Math.round(Number(offerText) * 100) : null, parcel: quote.mode === 'delivery' ? {
      description: parcel.description, recipientName: parcel.recipientName, recipientPhone: parcel.recipientPhone,
      payer: parcel.payer, noProhibitedItems: parcel.noProhibitedItems, mediaId: parcel.mediaId,
    } : undefined },
  });
  begin(created);
}
// A booking was taken: remember where they went, and start following it.
function begin(created) {
  if (trip.dropoff) remember(trip.dropoff);
  orderId = created.id;
  sessionStorage.setItem('order', orderId);
  selected = null;
  show(created);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---- following an order ----
let own = false; // the passenger cancelled it themselves, so there is nothing to announce
const cancel = async () => {
  const o = order;
  const looking = o.state === 'SEARCHING';
  const free = o.freeCancelUntil ? Math.ceil((o.freeCancelUntil - Date.now()) / 1000) : 0;
  const reason = await ask({
    title: looking ? 'Stop looking?' : o.mode === 'delivery' ? 'Cancel this delivery?' : 'Cancel this ride?', yes: o.cancelCostKobo ? `Cancel and pay ${naira(o.cancelCostKobo)}` : 'Yes, cancel', no: looking ? 'Keep looking' : 'Keep my ride',
    text: looking ? 'It is free. You can also raise your price to get an answer sooner.' : o.cancelCostKobo ? `Your driver is already on the way, so the fee is ${naira(o.cancelCostKobo)}. It goes to the driver.` : free > 0 ? `Free for the next ${free} seconds. After that there is a fee.` : 'It is free now.',
    reasons: looking ? ['I am waiting too long', 'The price is too high', 'I made a mistake in the trip', 'I do not need it any more'] : ['The driver is too far away', 'The driver asked me to cancel', 'The car or driver is not the same', 'I do not need it any more'],
  });
  if (!reason) return;
  own = true;
  show(await api(`/v1/orders/${orderId}/cancel`, { method: 'POST', token, body: { reason } }));
};
const FINISHED = ['COMPLETED', 'CANCELLED', 'NO_DRIVER'];
// Back to booking a few seconds after rating, so the thank-you can be read.
const rated = (id) => () => setTimeout(() => { if (order?.id === id) { forget(); refreshMap(); home(); } }, 1500);
const again = () => button('New request', async () => { forget(); refreshMap(); home(); }, 'primary');

const TITLES = {
  SEARCHING: 'Finding you a driver', ACCEPTED: 'Your driver is on the way', ARRIVED: 'Your driver is here',
  IN_PROGRESS: 'On your trip', COMPLETED: 'You have arrived', CANCELLED: 'Ride cancelled', NO_DRIVER: 'No driver found',
};
const DELIVERY_TITLES = {
  SEARCHING: 'Finding a courier', ACCEPTED: 'Courier is coming for your package', ARRIVED: 'Courier is at pickup',
  IN_PROGRESS: 'Package on the way', COMPLETED: 'Delivered', CANCELLED: 'Delivery cancelled', NO_DRIVER: 'No courier found',
};
const STEPS = [['SEARCHING', 'Finding'], ['ACCEPTED', 'Accepted'], ['ARRIVED', 'At pickup'], ['IN_PROGRESS', 'On the way'], ['COMPLETED', 'Done']];

function stepper(state) {
  const now = STEPS.findIndex(([id]) => id === state);
  const done = state === 'COMPLETED';
  // The stage just finished fills up; the current one keeps loading until the next.
  return el('ol', { className: 'steps' }, ...STEPS.map(([, text], i) =>
    el('li', { textContent: text, className: i < now || done ? `past${i === (done ? now : now - 1) ? ' fresh' : ''}` : i === now ? 'now' : '' })));
}

// Tells the rider what is happening while we look, one line per change.
function note(o) {
  if (activity.id !== o.id) Object.assign(activity, { id: o.id, lines: [`Looking for drivers near ${o.pickup.label ?? 'you'}`], asked: 0, declined: 0 });
  const { search } = o;
  if (!search) return;
  if (search.declined > activity.declined) activity.lines.push('That driver passed. Trying the next one.');
  if (search.asked > activity.asked && search.candidate) activity.lines.push(`Asking a driver ${distanceText(search.candidate.distanceKm)} away`);
  Object.assign(activity, { asked: search.asked, declined: search.declined });
}

function raisePanel(o) {
  const title = 'No answer yet? Raise your price';
  return button(title, () => {
    const next = el('input', { type: 'number', step: 50, placeholder: String(o.fareKobo / 100) });
    const sheet = modal(title);
    sheet.show(title, ...field('raise', `New price (up to ${naira(Math.floor(o.estimateKobo * 1.3))})`, next),
      sheet.act('Raise price', async () => {
        show(await api(`/v1/orders/${o.id}/price`, { method: 'POST', token, body: { offerKobo: Math.round(Number(next.value) * 100) } }));
        sheet.close();
      }, 'primary'));
  });
}

const clock = (mins) => new Date(Date.now() + mins * 60_000).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
// Updates the changing numbers without rebuilding the screen.
function live(o) {
  const set = (id, text) => { if ($(id) && $(id).textContent !== text) $(id).textContent = text; };
  if (o.search) {
    const { search } = o;
    const c = search.candidate;
    set('counts', `${search.nearby} ${search.nearby === 1 ? 'driver' : 'drivers'} within ${search.radiusKm} km · ${search.asked} asked`);
    set('viewing', c ? `${CLASS_NAMES[c.vehicleClass]} · ${c.operatorName}, ${distanceText(c.distanceKm)} away, is viewing your request` : 'Waiting for a driver to come free nearby');
    const { pool } = o;
    if (pool) set('seatsleft', pool.seatsFree == null ? '' : `${pool.seats === 1 ? 'Your seat is' : 'Your 2 seats are'} held while the driver answers · ${pool.seatsFree} of ${pool.seatsTotal} left for others`);
    if ($('answer')) $('answer').value = c?.secondsLeft ?? 0;
    set('log', activity.lines.slice(-4).join('\n'));
  } else if (o.state === 'ACCEPTED') {
    set('eta', `${distanceText(o.distanceKm)} away · here about ${clock(o.etaMin)}`);
  } else if (o.state === 'IN_PROGRESS') {
    set('eta', `${distanceText(o.distanceKm)} to go · you arrive about ${clock(o.etaMin)}`);
  }
}

function show(o) {
  // Someone else moved the ride on: a driver accepted, arrived, finished or dropped out.
  if (order?.id === o.id && order.state !== o.state && o.state !== 'IN_PROGRESS' && !(own && o.state === 'CANCELLED')) alertOnce('trip');
  own = false;
  order = o;
  const d = o.driver;
  const sending = o.mode === 'delivery';
  const active = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(o.state);
  note(o);
  $('title').textContent = (sending ? DELIVERY_TITLES : TITLES)[o.state];
  if (panel?.id !== o.id) {
    stopPanel();
    panel = { id: o.id, together: o.shared ? riderSharedPanel(token, o.id, () => tabTo('Home')) : null, link: shareTrip(token, o.id) };
  }
  if (o.chat) panel.chat ??= chatPanel(token, o.id, { title: `Message your ${sending ? 'courier' : 'driver'}`, hint: `Message to your ${sending ? 'courier' : 'driver'}`, quick: ['I am coming out', 'I am at the pickup point', 'Please wait 2 minutes'], home: () => tabTo('Home') });
  else if (panel.chat) {
    panel.chat.stop();
    panel.chat = null;
  }
  if (FINISHED.includes(o.state)) panel.together?.stop();
  else if (!active) panel.together?.hide(); // looking for a driver again: the last one's message no longer matters
  const other = sending ? 'courier' : 'driver';
  if (o.call && !panel.call) {
    panel.call = callKit(token, o.id, `your ${other}`);
    panel.call.add((panel.chat ?? panel.together).opener);
  } else if (!o.call && panel.call) {
    panel.call.stop();
    panel.call = null;
  }
  focusCard(false, active);
  const together = o.shared && active ? panel.together : null;
  render(`order:${o.id}:${o.state}:${d?.plate}:${o.fareKobo}`, () => [
    ['CANCELLED', 'NO_DRIVER'].includes(o.state) ? null : stepper(o.state),
    o.state === 'SEARCHING' && card(
      el('div', { className: 'searching' }, el('span', { className: 'spinner' }), el('strong', { id: 'counts' })),
      el('p', { id: 'viewing' }),
      o.shared ? el('p', { id: 'seatsleft', className: 'muted' }) : null,
      el('progress', { id: 'answer', max: 15, ariaLabel: 'Time left for the driver to answer' }),
      el('p', { id: 'log', className: 'muted log' })),
    d && card(
      el('div', { className: 'driver' },
        el('span', { className: 'avatar', textContent: d.name.slice(0, 1) }),
        el('span', {}, el('strong', { textContent: d.name }), el('br'), el('span', { className: 'muted', textContent: `★ ${d.rating} · ${d.operatorName}` }))),
      carBlock(d, d.photo && active ? carPhoto(o.id) : null),
      o.call ? panel.call?.node : null,
      active && o.state !== 'ARRIVED' ? el('p', { id: 'eta', className: 'eta' }) : null,
      o.pin ? p(sending ? 'Pickup PIN: give it to the courier when you hand over the package.' : 'Give this PIN to your driver only when you are in the car:', 'muted') : null,
      o.pin ? el('div', { className: 'pin', textContent: o.pin }) : null,
      o.dropoffCode ? p(`Delivery code for ${o.parcel.recipientName} only: ${o.dropoffCode}`, 'warn') : null),
    // The receipt replaces this once the trip is done.
    o.state !== 'COMPLETED' && card(
      el('div', { className: 'money', textContent: naira(o.fareKobo) }),
      p(`${o.state === 'SEARCHING' ? 'Your price' : 'Price locked'} · pay by ${o.payment}`, 'muted'),
      p(`${o.pickup.label} to ${o.dropoff.label} · ${o.km} km`, 'muted'),
      o.requirements.length ? p(`You asked for: ${needsText(o.requirements)}`, 'muted') : null,
      sending ? p(`${o.parcel.description} · to ${o.parcel.recipientName}`) : null,
      sending ? parcelMedia(token, o.id, o.parcel.media) : null),
    o.state === 'SEARCHING' && !o.shared && raisePanel(o),
    together?.node,
    o.chat && panel.chat.node,
    active && panel.link,
    o.state === 'COMPLETED' && card(h2('Receipt'), row(`${o.pickup.label} to ${o.dropoff.label}`, `${o.km} km`), row('Total', naira(o.fareKobo)), row('Paid by', o.payment)),
    o.state === 'COMPLETED' && ratingCard(token, o.id, sending ? 'Rate your courier' : 'Rate your driver', rated(o.id)),
    o.state === 'NO_DRIVER' && card(p('Nobody accepted in time. You were not charged. Try another ride type.')),
    o.cancelFeeKobo ? card(p(`Cancellation fee: ${naira(o.cancelFeeKobo)}`, 'warn')) : null,
    active && button('SOS – I need help', () => raiseSos(token, orderId), 'sos'),
    ['SEARCHING', 'ACCEPTED', 'ARRIVED'].includes(o.state) && button('Cancel', cancel),
    ['CANCELLED', 'NO_DRIVER'].includes(o.state) && again(),
  ], `order:${o.state}`);
  live(o);
  if (together && o.pool) together.update(o.pool);
  if (o.chat) panel.chat.update();
  panel.call?.update();
  refreshMap();
}

async function poll() {
  tools?.update(notices());
  try {
    // Every available vehicle from every operator, not one company only.
    cars = await api('/v1/cars', { token });
    if (orderId) show(await api(`/v1/orders/${orderId}`, { token }));
    else {
      refreshMap();
      await refreshSeats();
    }
  } catch (e) {
    if (e.status === 401) { localStorage.removeItem('rider'); forget(); return askSignIn(); }
    if (e.status === 404) { forget(); home(); } else $('error').textContent = e.message;
  }
  setTimeout(poll, 1000);
}

try {
  places = await api('/v1/places');
  trip.pickup = place('wuse2'); // until their own location is known
  map = createMap(places, { onSelect: (car) => { if (!order && !car.dim) { selected = selected === car.ref ? null : car.ref; refreshMap(); } } });
  $('map').append(map.node);
  if (!token) askSignIn();
  else if ((await api('/v1/me', { token }).catch(() => null))?.incomplete) {
    $('home').hidden = true;
    $('page').hidden = false;
    $('page').replaceChildren(finishProfile(token, await api('/v1/me', { token }), () => registrationComplete({
      text: 'Your account is ready. Book a ride, share a seat or send a package.',
      action: 'Go to my home screen',
      onGo: () => location.reload(),
    })));
  } else {
    // A ride started before the tab was closed is picked up again.
    if (!orderId) {
      const trips = await api('/v1/me/trips', { token }).catch(() => []);
      orderId = trips.find((t) => ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(t.state))?.id ?? null;
    }
    saved = await api('/v1/me', { token }).catch(() => saved);
    if (!orderId) home();
    // Someone who already said yes to location starts from where they stand.
    if (!orderId && await allowed()) whereAmI().then((spotNow) => { if (!orderId && !quote && trip.pickup?.id === 'wuse2' && !document.activeElement?.closest?.('.address')) { trip.pickup = spotNow; home(); refreshMap(); } }).catch(() => {});
    $('nav').replaceChildren(bottomNav(['Home', 'Trips', 'Wallet', 'Account'], openTab));
    tools = headerTools(token);
    document.querySelector('main').append(tools.node);
    noticeBar('rider');
    // Switched-off services and ways to pay leave the form without a reload.
    onConfig(() => { if ($('from') && !$('home').hidden && !quote && !orderId) home(); });
    loadSide();
    setInterval(loadSide, 60_000);
    if (cameBack) tabTo('Wallet');
    poll();
  }
} catch (e) {
  $('error').textContent = e.message;
}
