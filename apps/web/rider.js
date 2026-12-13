import { $, api, button, card, el, h2, naira, p, render, row } from '/common.js';
import { accountPage, bottomNav, ratingCard, signInCard, tripsPage } from '/account.js';
import { addressField } from '/address.js';
import { documentsCard, riderProfile } from '/profile.js';
import { riderSharedPanel, shareTrip } from '/shared.js';
import { createMap, distanceText, minutes, roadKm } from '/map.js';
import { assistantPanel, checkbox, field, needsText, raiseSos, safetyPanel, supportPanel } from '/widgets.js';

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
let mode = 'ride';
let seats = '1';
const prefs = { verifiedOnly: false, quiet: false };
let sharedQuote = null;
let panel = null; // co-passengers, chat and trip link for the current order
let weight = '2';
let saved = { home: '', work: '' };
const filter = { cls: 'all', operator: 'all', needs: new Set() };
const parcel = { description: '', recipientName: '', recipientPhone: '', payer: 'sender', noProhibitedItems: false };
const activity = { id: null, lines: [], asked: 0, declined: 0 };

const CLASS_NAMES = { economy: 'Economy', comfort: 'Comfort', keke: 'Keke', bike: 'Motorbike', van: 'Van' };
const CLASSES_FOR = { ride: ['economy', 'comfort', 'keke'], delivery: ['bike', 'keke', 'economy', 'van'], share: ['economy', 'comfort', 'keke'] };
const NEED_CHIPS = [['ev', '⚡ Electric'], ['ac', 'AC'], ['large_boot', 'Big boot'], ['six_seats', '6+ seats'], ['child_seat', 'Child seat']];

const place = (id) => places.find((x) => x.id === id);
const spot = (p) => `${p.label}@${p.lat},${p.lng}`;

function signOut() {
  localStorage.removeItem('rider');
  sessionStorage.removeItem('order');
  location.reload();
}

function askSignIn() {
  $('home').hidden = true;
  $('page').hidden = false;
  $('nav').replaceChildren();
  $('page').replaceChildren(signInCard('rider', (res) => {
    localStorage.setItem('rider', res.token);
    location.reload();
  }));
}

function openTab(name) {
  $('home').hidden = name !== 'Home';
  $('page').hidden = name === 'Home';
  if (name === 'Trips') tripsPage($('page'), token);
  if (name === 'Account') {
    const profile = riderProfile(token, places, signOut, (body) => { saved = body; });
    const idCheck = el('div', {}, documentsCard(token, true, 'ID check (optional)'),
      p('Once approved, people sharing a car with you see “ID checked”, and you can ask to share only with ID-checked passengers.', 'muted'));
    accountPage($('page'), token, signOut, [profile, idCheck, safetyPanel(() => token), supportPanel(() => token), assistantPanel(() => token)]);
  }
  if (name === 'Home' && !order && !quote) { render('', () => []); home(); }
}

function forget() {
  orderId = null;
  order = null;
  quote = null;
  sharedQuote = null;
  panel = null;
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
  $('summary').textContent = order ? '' : fit.length
    ? `${fit.length} free now · ${near} within 4 km · nearest ${distanceText(fit[0])} (about ${minutes(fit[0])} min)`
    : 'No free vehicle matches these filters right now.';
  const car = !order && cars.find((c) => c.ref === selected);
  const key = car ? `${car.ref}:${spot(pickup)}:${Math.round(roadKm(car, pickup) * 10)}` : '';
  if ($('picked').dataset.key === key) return;
  $('picked').dataset.key = key;
  if (!car) return $('picked').replaceChildren();
  const km = roadKm(car, pickup);
  $('picked').replaceChildren(card(
    el('strong', { textContent: `${CLASS_NAMES[car.vehicleClass]}${car.ev ? ' · Electric' : ''} · ${car.operatorName}` }),
    p(`${distanceText(km)} from pickup · about ${minutes(km)} min away`),
    car.features.length ? p(needsText(car.features), 'muted') : null,
    p('Your request goes to the nearest matching driver, so it may not be this exact vehicle.', 'muted'),
    button('Show only this kind', () => { filter.cls = car.vehicleClass; filter.operator = car.operatorName; selected = null; return filtersChanged(); }),
  ));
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
    p('Drag the map, or tap a spot, until the pin is where you want it.', 'muted'), label, confirm, button('Cancel', () => home()))]);
  map.startPick(trip[kind], kind, async (point) => {
    const mine = ++asked;
    confirm.disabled = true;
    const here = await api(`/v1/places/at?lat=${point.lat}&lng=${point.lng}`).catch(() => null);
    if (mine !== asked) return; // the pin has moved again
    found = here;
    label.textContent = here ? here.label : 'Could not read this spot. Move the pin to try again.';
    confirm.disabled = !here?.inArea;
  });
  setPicking(true);
  window.scrollTo({ top: 0 });
}

const addressBox = (id, text, kind) => addressField(id, text, trip[kind], {
  onPick: (found) => { trip[kind] = found; home(); refreshMap(); },
  onMap: () => setOnMap(kind),
});

const select = (id, value, onchange, items) => {
  const s = el('select', { id }, ...items.map((i) => el('option', { value: i.id, textContent: i.label })));
  s.value = value;
  s.onchange = () => onchange(s.value);
  return s;
};

function home() {
  map.endPick();
  setPicking(false);
  $('title').textContent = 'Where to?';
  render(`home:${mode}:${saved.home}:${saved.work}:${spot(trip.pickup)}:${spot(trip.dropoff)}`, () => {
    const kg = el('input', { type: 'number', min: 0.5, max: 800, step: 0.5, value: weight, onchange: () => (weight = kg.value) });
    const tab = (id, text) => {
      const b = el('button', { type: 'button', textContent: text, onclick: () => { mode = id; filter.cls = 'all'; filter.needs.clear(); refreshMap(); home(); } });
      b.setAttribute('aria-pressed', String(mode === id));
      return b;
    };
    return [card(
      el('div', { className: 'segment three' }, tab('ride', 'Ride'), tab('share', 'Share'), tab('delivery', 'Send')),
      addressBox('from', 'Pickup', 'pickup'),
      addressBox('to', 'Destination', 'dropoff'),
      el('div', { className: 'chips' }, ...[['home', 'Go home'], ['work', 'Go to work']].filter(([k]) => saved[k]).map(([k, text]) =>
        el('button', { type: 'button', className: 'chip', textContent: text, onclick: () => { trip.dropoff = place(saved[k]); home(); refreshMap(); } }))),
      ...(mode === 'delivery' ? field('kg', 'Package weight in kg', kg) : []),
      ...(mode === 'share' ? shareFields() : []),
      button(mode === 'share' ? 'See shared prices' : 'See prices', mode === 'share' ? getSharedQuote : getQuote, 'primary'),
    )];
  });
}

// ---- sharing a car ----
function shareFields() {
  return [
    p('Book your own seat and pay less. No rushing at the junction: your seat is held, and only Junction passengers get in.', 'muted'),
    el('label', { htmlFor: 'seats', textContent: 'Seats' }), select('seats', seats, (v) => (seats = v), [{ id: '1', label: '1 seat' }, { id: '2', label: '2 seats' }]),
    checkbox('Only share with ID-checked passengers', prefs.verifiedOnly, (v) => (prefs.verifiedOnly = v)).node,
    checkbox('I prefer a quiet ride', prefs.quiet, (v) => (prefs.quiet = v)).node,
  ];
}

const sharedBody = () => ({ pickup: trip.pickup, dropoff: trip.dropoff, seats: Number(seats), ...prefs, payment });

async function getSharedQuote() {
  sharedQuote = await api('/v1/shared/quote', { method: 'POST', token, body: sharedBody() });
  chooseShared();
}

function chooseShared() {
  const options = sharedQuote.options.filter((o) => o.available && (filter.cls === 'all' || o.vehicleClass === filter.cls));
  $('title').textContent = 'Share a ride';
  render(`shared:${JSON.stringify(sharedQuote)}:${filter.cls}`, () => [
    card(p(`${trip.pickup.label} to ${trip.dropoff.label} · ${sharedQuote.km} km`, 'muted'),
      el('label', { htmlFor: 'pay', textContent: 'Pay the driver by' }),
      select('pay', payment, (v) => (payment = v), [{ id: 'cash', label: 'Cash' }, { id: 'transfer', label: 'Bank transfer' }]),
      ...(options.length ? options.map((o) => el('button', { type: 'button', className: 'option', onclick: () => bookShared(o.vehicleClass).catch((e) => ($('error').textContent = e.message)) },
        el('span', {}, el('strong', { textContent: `${CLASS_NAMES[o.vehicleClass]} seat` }), el('br'),
          el('span', { className: 'muted', textContent: o.carsGoingYourWay ? `${o.carsGoingYourWay} going your way now` : 'A new car will start your way' })),
        el('span', {}, el('strong', { textContent: naira(o.fareKobo) }), el('br'), el('span', { className: 'muted', textContent: `alone ${naira(o.soloKobo)}` }))))
        : [p('No driver is taking shared rides near you right now.', 'warn')]),
      p('Tap a price to book. The price stays the same even if nobody else joins. Others may be picked up on the way.', 'muted')),
    button('Change trip', () => { sharedQuote = null; home(); }),
  ]);
}

async function bookShared(vehicleClass) {
  const created = await api('/v1/shared/request', {
    method: 'POST', token, headers: { 'idempotency-key': `share:${vehicleClass}:${Date.now()}` }, body: { ...sharedBody(), vehicleClass },
  });
  orderId = created.id;
  sessionStorage.setItem('order', orderId);
  selected = null;
  show(created);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function getQuote() {
  quote = await api('/v1/quotes', { method: 'POST', token, body: { pickup: trip.pickup, dropoff: trip.dropoff, mode, requirements: [...filter.needs], weightKg: Number(weight) } });
  choose();
}

function choose() {
  const options = quote.options.filter((o) => o.available &&
    (filter.cls === 'all' || o.vehicleClass === filter.cls) && (filter.operator === 'all' || o.operatorName === filter.operator));
  if (!options.some((o) => o.optionId === chosen)) chosen = options[0]?.optionId ?? null;
  const option = options.find((o) => o.optionId === chosen);
  $('title').textContent = quote.mode === 'delivery' ? 'Choose a courier' : 'Choose your ride';
  render(`quote:${quote.id}:${chosen}:${filter.cls}:${filter.operator}`, () => {
    const offer = el('input', { id: 'offer', type: 'number', inputMode: 'numeric', step: 50, placeholder: option ? String(option.fareKobo / 100) : '' });
    const list = options.map((o) => {
      const b = el('button', { type: 'button', className: 'option' },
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
      return card(h2('Package'),
        ...field('what', 'What are you sending?', bind('description', { maxLength: 120 })),
        ...field('rname', 'Recipient’s name', bind('recipientName', { maxLength: 40 })),
        ...field('rphone', 'Recipient’s phone', bind('recipientPhone', { type: 'tel', maxLength: 20 })),
        el('label', { htmlFor: 'payer', textContent: 'Who pays?' }),
        select('payer', parcel.payer, (v) => (parcel.payer = v), [{ id: 'sender', label: 'I pay at pickup' }, { id: 'recipient', label: 'Recipient pays on delivery' }]),
        checkbox('It holds nothing illegal or dangerous', parcel.noProhibitedItems, (v) => (parcel.noProhibitedItems = v)).node);
    };
    return [card(
      p(`${quote.pickup.label} to ${quote.dropoff.label} · ${quote.km.toFixed(1)} km · about ${quote.minutes} min`, 'muted'),
      ...(list.length ? list : [p('Nothing matches right now. Loosen the filters above or try again shortly.', 'warn')]),
    ), option && quote.mode === 'delivery' && parcelFields(), option && card(
      el('label', { htmlFor: 'offer', textContent: 'Your price in naira (optional, 85% to 130% of shown price)' }), offer,
      el('label', { htmlFor: 'pay', textContent: 'Pay the driver by' }),
      select('pay', payment, (v) => (payment = v), [{ id: 'cash', label: 'Cash' }, { id: 'transfer', label: 'Bank transfer' }]),
      button(quote.mode === 'delivery' ? 'Send package' : 'Book ride', () => book(offer.value), 'primary'),
    ), button('Change trip', () => { quote = null; home(); })];
  });
}

async function book(offerText) {
  const created = await api('/v1/orders', {
    method: 'POST', token, headers: { 'idempotency-key': `${quote.id}:${chosen}:${offerText}` },
    body: { quoteId: quote.id, optionId: chosen, payment, offerKobo: offerText ? Math.round(Number(offerText) * 100) : null, parcel: quote.mode === 'delivery' ? parcel : undefined },
  });
  orderId = created.id;
  sessionStorage.setItem('order', orderId);
  selected = null;
  show(created);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---- following an order ----
const cancel = () => api(`/v1/orders/${orderId}/cancel`, { method: 'POST', token }).then(show);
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
  return el('ol', { className: 'steps' }, ...STEPS.map(([, text], i) =>
    el('li', { textContent: text, className: i < now || state === 'COMPLETED' ? 'past' : i === now ? 'now' : '' })));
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
  const next = el('input', { type: 'number', step: 50, placeholder: String(o.fareKobo / 100) });
  return el('details', { className: 'card' }, el('summary', { textContent: 'No answer yet? Raise your price' }),
    ...field('raise', `New price (up to ${naira(Math.floor(o.estimateKobo * 1.3))})`, next),
    button('Raise price', () => api(`/v1/orders/${o.id}/price`, { method: 'POST', token, body: { offerKobo: Math.round(Number(next.value) * 100) } }).then(show)));
}

// Updates the changing numbers without rebuilding the screen.
function live(o) {
  const set = (id, text) => { if ($(id) && $(id).textContent !== text) $(id).textContent = text; };
  if (o.search) {
    const { search } = o;
    const c = search.candidate;
    set('counts', `${search.nearby} ${search.nearby === 1 ? 'driver' : 'drivers'} within ${search.radiusKm} km · ${search.asked} asked`);
    set('viewing', c ? `${CLASS_NAMES[c.vehicleClass]} · ${c.operatorName}, ${distanceText(c.distanceKm)} away, is viewing your request` : 'Waiting for a driver to come free nearby');
    if ($('answer')) $('answer').value = c?.secondsLeft ?? 0;
    set('log', activity.lines.slice(-4).join('\n'));
  } else if (o.state === 'ACCEPTED') {
    set('eta', `${distanceText(o.distanceKm)} away · about ${o.etaMin} min`);
  } else if (o.state === 'IN_PROGRESS') {
    set('eta', `${distanceText(o.distanceKm)} to go · about ${o.etaMin} min`);
  }
}

function show(o) {
  order = o;
  const d = o.driver;
  const sending = o.mode === 'delivery';
  const active = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(o.state);
  note(o);
  $('title').textContent = (sending ? DELIVERY_TITLES : TITLES)[o.state];
  if (panel?.id !== o.id) {
    panel = { id: o.id, together: o.shared ? riderSharedPanel(token, o.id) : null, link: shareTrip(token, o.id) };
  }
  const together = o.shared && active ? panel.together : null;
  render(`order:${o.id}:${o.state}:${d?.plate}:${o.fareKobo}`, () => [
    ['CANCELLED', 'NO_DRIVER'].includes(o.state) ? null : stepper(o.state),
    o.state === 'SEARCHING' && card(
      el('div', { className: 'searching' }, el('span', { className: 'spinner' }), el('strong', { id: 'counts' })),
      el('p', { id: 'viewing' }),
      el('progress', { id: 'answer', max: 15, ariaLabel: 'Time left for the driver to answer' }),
      el('p', { id: 'log', className: 'muted log' })),
    d && card(
      el('div', { className: 'driver' },
        el('span', { className: 'avatar', textContent: d.name.slice(0, 1) }),
        el('span', {}, el('strong', { textContent: d.name }), el('br'), el('span', { className: 'muted', textContent: `★ ${d.rating} · ${d.operatorName}${d.ev ? ' · Electric' : ''}` })),
        el('span', { className: 'plate', textContent: d.plate })),
      active && o.state !== 'ARRIVED' ? el('p', { id: 'eta', className: 'eta' }) : null,
      o.pin ? p(sending ? 'Pickup PIN: give it to the courier when you hand over the package.' : 'Give this PIN to your driver only when you are in the car:', 'muted') : null,
      o.pin ? el('div', { className: 'pin', textContent: o.pin }) : null,
      o.dropoffCode ? p(`Delivery code for ${o.parcel.recipientName} only: ${o.dropoffCode}`, 'warn') : null),
    card(
      el('div', { className: 'money', textContent: naira(o.fareKobo) }),
      p(`${o.state === 'SEARCHING' ? 'Your price' : 'Price locked'} · pay by ${o.payment}`, 'muted'),
      p(`${o.pickup.label} to ${o.dropoff.label} · ${o.km} km`, 'muted'),
      o.requirements.length ? p(`You asked for: ${needsText(o.requirements)}`, 'muted') : null,
      sending ? p(`${o.parcel.description} · ${o.parcel.weightKg} kg · to ${o.parcel.recipientName}`) : null),
    o.state === 'SEARCHING' && !o.shared && raisePanel(o),
    together?.node,
    active && panel.link,
    o.state === 'COMPLETED' && card(h2('Receipt'), row(`${o.pickup.label} to ${o.dropoff.label}`, `${o.km} km`), row('Total', naira(o.fareKobo))),
    o.state === 'COMPLETED' && ratingCard(token, o.id, sending ? 'Rate your courier' : 'Rate your driver'),
    o.state === 'NO_DRIVER' && card(p('Nobody accepted in time. You were not charged. Try another ride type.')),
    o.cancelFeeKobo ? card(p(`Cancellation fee: ${naira(o.cancelFeeKobo)}`, 'warn')) : null,
    active && button('SOS – I need help', () => raiseSos(token, orderId), 'danger'),
    ['SEARCHING', 'ACCEPTED', 'ARRIVED'].includes(o.state) && button('Cancel', cancel),
    ['COMPLETED', 'CANCELLED', 'NO_DRIVER'].includes(o.state) && again(),
  ]);
  live(o);
  if (together && o.pool) together.update(o.pool);
  refreshMap();
}

async function poll() {
  try {
    // Every available vehicle from every operator, not one company only.
    cars = await api('/v1/cars', { token });
    if (orderId) show(await api(`/v1/orders/${orderId}`, { token }));
    else refreshMap();
  } catch (e) {
    if (e.status === 401) { localStorage.removeItem('rider'); forget(); return askSignIn(); }
    if (e.status === 404) { forget(); home(); } else $('error').textContent = e.message;
  }
  setTimeout(poll, 1000);
}

try {
  places = await api('/v1/places');
  Object.assign(trip, { pickup: place('wuse2'), dropoff: place('airport') });
  map = createMap(places, { onSelect: (car) => { if (!order && !car.dim) { selected = selected === car.ref ? null : car.ref; refreshMap(); } } });
  $('map').append(map.node);
  if (!token) askSignIn();
  else {
    // A ride started before the tab was closed is picked up again.
    if (!orderId) {
      const trips = await api('/v1/me/trips', { token }).catch(() => []);
      orderId = trips.find((t) => ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(t.state))?.id ?? null;
    }
    saved = await api('/v1/me', { token }).catch(() => saved);
    if (!orderId) home();
    $('nav').replaceChildren(bottomNav(['Home', 'Trips', 'Account'], openTab));
    $('extra').replaceChildren(safetyPanel(() => token));
    poll();
  }
} catch (e) {
  $('error').textContent = e.message;
}
