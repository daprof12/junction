import { $, api, button, card, el, h2, naira, p, render, row } from '/common.js';
import { createMap } from '/map.js';
import { documentsCard, driverProfile } from '/profile.js';
import { chatPanel, driverSharedCards } from '/shared.js';
import { accountPage, bottomNav, earningsPage, ratingCard, signInCard, tripsPage } from '/account.js';
import { assistantPanel, checkbox, mapsLink, needChecks, needsText, planTerms, raiseSos, safetyPanel, supportPanel } from '/widgets.js';

let token = localStorage.getItem('driver');
let signup = null; // proven phone, no driver profile yet
let places = [];
let place = 'wuse2';
let map = null;
let chat = null; // kept between redraws so a half-typed message survives

// Shows the driver where they are, and the pickup and drop-off of the job in front of them.
function drawMap(s) {
  $('map').hidden = !s;
  if (!s) return;
  const d = s.driver;
  const job = s.offer ?? s.trip;
  const me = d.lat ? { ref: d.ref, lat: d.lat, lng: d.lng, vehicleClass: d.vehicleClass, ev: d.ev, role: 'assigned', label: 'You' } : null;
  const stops = s.shared.stops.length ? s.shared.stops
    : s.shared.request ? [{ ...s.shared.request.pickup, type: 'pickup' }, { ...s.shared.request.dropoff, type: 'dropoff' }] : null;
  map.update({ vehicles: me ? [me] : [], me, stops, pickup: job?.pickup, dropoff: job?.dropoff, phase: s.offer ? 'OFFER' : s.trip?.state ?? 'IDLE' });
}

const field = (id, text, input) => [el('label', { htmlFor: id, textContent: text }), Object.assign(input, { id })];
const options = (pairs) => el('select', {}, ...pairs.map(([value, textContent]) => el('option', { value, textContent })));
const post = (path, body) => api(path, { method: 'POST', token, body }).then(refresh);

function register() {
  drawMap(null);
  render('register', () => {
    const name = el('input', { autocomplete: 'name', maxLength: 40 });
    const plate = el('input', { maxLength: 12 });
    const cls = options([['economy', 'Economy car'], ['comfort', 'Comfort car'], ['keke', 'Keke'], ['bike', 'Motorbike (deliveries)'], ['van', 'Van (deliveries)']]);
    const extras = needChecks([], ['ev']);
    const parcels = checkbox('I also accept package deliveries', true);
    const fleet = options([['', 'Independent, I have a vehicle'], ['need', 'I need a vehicle (see company plans)'], ['voltfleet', 'VoltFleet EV (demo)'], ['citycab', 'CityCab (demo)']]);
    const licence = el('input', { maxLength: 30 });
    const nin = el('input', { maxLength: 4, inputMode: 'numeric' });
    const range = el('input', { type: 'number', min: 0, placeholder: 'Leave empty for petrol or gas' });
    return [card(
      p('Our team reviews your details before you can drive. Demo: use made-up numbers only.', 'muted'),
      ...field('name', 'Your name', name), ...field('licence', 'Driver’s licence number', licence),
      ...field('nin', 'Last 4 digits of NIN', nin), ...field('plate', 'Plate number (if you have a vehicle)', plate),
      ...field('class', 'Vehicle', cls), ...field('fleet', 'Fleet', fleet),
      ...field('range', 'Electric range left (km)', range),
      el('details', {}, el('summary', { textContent: 'What my vehicle has' }), ...extras.nodes), parcels.node,
      button('Send for review', async () => {
        const res = await api('/v1/auth/register-driver', {
          method: 'POST', token: signup,
          body: { name: name.value, plate: plate.value, vehicleClass: cls.value, partnerId: fleet.value, needsVehicle: fleet.value === 'need', licenceNo: licence.value, ninLast4: nin.value, ev: !!range.value, rangeKm: Number(range.value), features: extras.values(), deliveries: parcels.box.checked },
        });
        localStorage.setItem('driver', res.token);
        location.reload();
      }, 'primary'),
    )];
  });
}

const breakdown = (fare, s) => [
  row('Fare', naira(fare)),
  row('Platform fee', `− ${naira(s.platform)}`),
  s.supplyPartner + s.demandPartner ? row('Partner share', `− ${naira(s.supplyPartner + s.demandPartner)}`) : null,
  s.levy ? row('Government levy', `− ${naira(s.levy)}`) : null,
];

const here = () => places.find((x) => x.id === place);

function offerCard(o) {
  const node = card(
    h2(o.mode === 'delivery' ? 'New delivery request' : 'New ride request'),
    o.parcel ? p(`${o.parcel.description} · ${o.parcel.weightKg} kg · ${o.parcel.payer} pays`) : null,
    o.requirements.length ? p(`Asked for: ${needsText(o.requirements)}`, 'muted') : null,
    el('div', { className: 'money', textContent: naira(o.split.driverNet) }),
    p('You receive', 'muted'),
    p(`Pickup ${o.pickupKm} km away: ${o.pickup.label}`),
    p(`To ${o.dropoff.label} · ${o.km} km trip`),
    p(`From ${o.source} · ${o.payment}`, 'muted'),
    ...breakdown(o.fareKobo, o.split),
    o.planCommissionKobo ? row('Your company’s share (your plan)', `− ${naira(o.planCommissionKobo)}`) : null,
    o.planCommissionKobo ? row('You keep after your plan', naira(o.split.driverNet - o.planCommissionKobo)) : null,
    el('p', { id: 'countdown', className: 'warn' }),
    el('progress', { id: 'timer', max: 15, ariaLabel: 'Time left to answer' }),
    button('Accept', () => post(`/v1/drivers/me/offers/${o.id}`, { accept: true }), 'primary'),
    button('Decline', () => post(`/v1/drivers/me/offers/${o.id}`, { accept: false })),
  );
  node.classList.add('offer');
  return node;
}

function tripCards(t) {
  const pin = el('input', { inputMode: 'numeric', maxLength: 4, autocomplete: 'off' });
  const act = (name, body) => post(`/v1/orders/${t.id}/${name}`, body);
  const sending = t.mode === 'delivery';
  const code = el('input', { inputMode: 'numeric', maxLength: 4, autocomplete: 'off' });
  const title = sending
    ? { ACCEPTED: 'Go to the sender', ARRIVED: 'Collect the package', IN_PROGRESS: 'Deliver the package' }
    : { ACCEPTED: 'Go to pickup', ARRIVED: 'Waiting for rider', IN_PROGRESS: 'Trip in progress' };
  return [
    card(h2(title[t.state]),
      sending ? p(`${t.parcel.description} · ${t.parcel.weightKg} kg · ${t.parcel.payer} pays`) : null,
      sending ? p(`Recipient: ${t.parcel.recipientName}`) : null,
      sending ? el('a', { className: 'button', textContent: 'Call recipient', href: `tel:${t.parcel.recipientPhone.replace(/ /g, '')}` }) : null,
      p(t.state === 'IN_PROGRESS' ? `Drop off: ${t.dropoff.label}` : `Pickup: ${t.pickup.label}`),
      el('div', { className: 'money', textContent: naira(t.fareKobo) }),
      p(`Collect by ${t.payment} · from ${t.source}`, 'muted'),
      t.state === 'IN_PROGRESS' ? mapsLink(t.dropoff, 'Navigate to drop-off') : mapsLink(t.pickup, 'Navigate to pickup'),
      t.state === 'ACCEPTED' ? button('I have arrived', () => act('arrived'), 'primary') : null,
      ...(t.state === 'ARRIVED' ? [...field('pin', sending ? 'Sender’s pickup PIN' : 'Rider’s 4-digit PIN', pin), button(sending ? 'Package collected' : 'Start trip', () => act('start', { pin: pin.value }), 'primary')] : []),
      ...(t.state === 'IN_PROGRESS' && sending ? field('code', 'Recipient’s delivery code', code) : []),
      t.state === 'IN_PROGRESS' ? button(sending ? 'Confirm delivery' : 'Complete trip', () => act('complete', { code: code.value }), 'primary') : null,
    ),
    card(
      button('SOS – I need help', () => raiseSos(token, t.id), 'danger'),
      t.state !== 'IN_PROGRESS' ? button('Cancel trip', () => act('cancel')) : null,
    ),
  ];
}

const shared = {
  answer: (id, accept) => post(`/v1/drivers/me/offers/${id}`, { accept }),
  order: (id, name, body) => post(`/v1/orders/${id}/${name}`, body),
};

function show(s) {
  const d = s.driver;
  const together = s.shared.riders.length || s.shared.request;
  const first = s.shared.riders[0]?.orderId;
  if (first && chat?.id !== first) chat = { id: first, ...chatPanel(token, first) };
  if (!first) chat = null;
  const sharedKey = JSON.stringify([s.shared.accepts, s.shared.request?.orderId, s.shared.stops, s.shared.riders.map((x) => [x.orderId, x.state])]);
  const key = `${sharedKey}:${first}:${d.verified}:${d.hasVehicle}:${d.plate}:${d.online}:${s.offer?.id}:${s.trip?.id}:${s.trip?.state}:${s.unrated?.id}:${s.earningsKobo}:${d.rangeKm}`;
  render(key, () => {
    const summary = card(row(`${d.name} · ${d.plate}`, d.operatorName), row('You have earned', naira(s.earningsKobo)),
      row('Trips', String(s.trips)), d.ev ? row('Range left', `${d.rangeKm} km`) : null);
    if (s.offer) return [offerCard(s.offer), summary];
    if (together) return [...driverSharedCards(s.shared, shared, mapsLink, (id) => raiseSos(token, id)), chat?.node, summary];
    const rate = s.unrated && !s.trip ? ratingCard(token, s.unrated.id, `Rate your passenger to ${s.unrated.to}`) : null;
    if (s.trip) return [...tripCards(s.trip), summary];
    const where = options(places.map((x) => [x.id, x.label]));
    where.value = place;
    where.onchange = () => {
      place = where.value;
      if (d.online) post('/v1/drivers/me/presence', { online: true, location: here() });
    };
    if (!d.verified) {
      return [summary, card(h2(d.rejection ? 'Not approved' : 'Under review'),
        p(d.rejection || 'Upload your documents under Account. We approve you after checking them.', 'warn'),
        button('Upload my documents', () => [...document.querySelectorAll('.bottomnav button')].find((b) => b.textContent === 'Account').click(), 'primary'))];
    }
    if (!d.hasVehicle) return [summary, card(h2('You need a vehicle'), p('Open “Work plans” below and apply to a company.'))];
    return [rate, summary, card(
      h2(d.online ? 'You are online' : 'You are offline'),
      p(d.online ? 'Waiting for requests from every connected source.' : 'Go online to receive requests.', 'muted'),
      ...field('where', 'Your area (stands in for GPS)', where),
      button(d.online ? 'Go offline' : 'Go online', () => post('/v1/drivers/me/presence', { online: !d.online, location: here() }), d.online ? '' : 'primary'),
      ['economy', 'comfort', 'keke'].includes(d.vehicleClass)
        ? checkbox('Accept shared rides (passengers book seats one by one)', s.shared.accepts, (v) => post('/v1/drivers/me/presence', { online: d.online, shared: v, location: here() })).node : null,
      p('This does not switch you off inside apps that are not connected to Junction.', 'muted'),
    )];
  });
  if (s.offer && $('countdown')) {
    $('countdown').textContent = `${s.offer.secondsLeft} seconds to answer`;
    $('timer').value = s.offer.secondsLeft;
  }
  if (s.shared.request && $('countdown')) {
    $('countdown').textContent = `${s.shared.request.secondsLeft} seconds to answer`;
    $('timer').value = s.shared.request.secondsLeft;
  }
  chat?.update();
  drawMap(s);
}

async function loadWork(box) {
  const [plans, work] = await Promise.all([api('/v1/plans', { token }), api('/v1/drivers/me/work', { token })]);
  const statements = work.contracts.map((s) => card(h2(`${s.companyName} · ${s.plate}`), p(s.status.toLowerCase(), 'muted'),
    ...planTerms(s.terms), row('Charged so far', naira(s.chargedKobo)), row('Paid', naira(s.paidKobo)), row('You owe', naira(s.arrearsKobo)),
    s.toOwnKobo !== null ? row('Left before the car is yours', naira(s.toOwnKobo)) : null));
  const active = work.contracts.some((s) => s.status === 'ACTIVE');
  const offers = active ? [] : plans.map((plan) => {
    const agree = el('input', { type: 'checkbox' });
    const mine = work.applications.find((a) => a.planId === plan.id && a.status === 'APPLIED');
    return card(h2(plan.title), p(plan.companyName, 'muted'), p(plan.description), ...planTerms(plan),
      mine ? p('Applied. Waiting for the company.', 'warn') : el('label', { className: 'check' }, agree, ' I have read and accept these terms'),
      mine ? null : button('Apply', async () => {
        await api(`/v1/plans/${plan.id}/apply`, { method: 'POST', token, body: { acceptTerms: agree.checked } });
        await loadWork(box);
      }, 'primary'));
  });
  box.replaceChildren(...statements, ...offers);
}

async function loadBonuses(box) {
  const { campaigns, awards } = await api('/v1/drivers/me/campaigns', { token });
  const earned = awards.reduce((sum, a) => sum + a.amountKobo, 0);
  const unpaid = awards.filter((a) => !a.paidAt).reduce((sum, a) => sum + a.amountKobo, 0);
  const hours = (c) => (c.fromHour === 0 && c.toHour === 24 ? 'all day' : `${c.fromHour}:00 to ${c.toHour}:00`);
  const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
  box.replaceChildren(row('Bonus earned', naira(earned)), row('Not yet paid to you', naira(unpaid)),
    ...(campaigns.length ? campaigns.map((c) => {
      const bar = c.rewardType === 'target' ? el('progress', { max: c.targetTrips, value: Math.min(c.count, c.targetTrips) }) : null;
      bar?.setAttribute('aria-label', `${c.name} progress`);
      return card(h2(c.name),
        p(c.rewardType === 'target' ? `${naira(c.rewardKobo)} when you complete ${c.targetTrips} trips` : `${naira(c.rewardKobo)} on every qualifying trip`),
        bar, c.rewardType === 'target' ? p(c.count >= c.targetTrips ? 'Target reached 🎉' : `${c.count} of ${c.targetTrips}, ${c.targetTrips - c.count} to go`) : p(`${c.count} trips counted`),
        p(`${day(c.startsAt)} to ${day(c.endsAt - 1)} · ${c.days.length ? c.days.map((d) => 'Sun Mon Tue Wed Thu Fri Sat'.split(' ')[d]).join(', ') : 'every day'} · ${hours(c)}`, 'muted'),
        p(`Trips of at least ${c.minKm} km · up to ${c.perRiderCap} per rider counted`, 'muted'),
        c.fundsLeft ? null : p('The budget for this campaign is used up.', 'warn'));
    }) : [p('No campaigns right now. Companies you have a contract with publish them here.', 'muted')]));
}

function signOut() {
  localStorage.removeItem('driver');
  location.reload();
}

function askSignIn() {
  $('nav').replaceChildren();
  $('extra').replaceChildren();
  drawMap(null);
  $('view').replaceChildren(signInCard('driver', (res) => {
    if (res.registered) {
      localStorage.setItem('driver', res.token);
      return location.reload();
    }
    signup = res.token;
    register();
  }));
}

function openTab(name) {
  $('home').hidden = name !== 'Home';
  $('page').hidden = name === 'Home';
  if (name === 'Trips') tripsPage($('page'), token);
  if (name === 'Earnings') earningsPage($('page'), token);
  if (name === 'Account') {
    api('/v1/drivers/me/state', { token }).then((s) => accountPage($('page'), token, signOut,
      [documentsCard(token), driverProfile(token, s.driver, signOut), supportPanel(() => token), assistantPanel(() => token)]))
      .catch((e) => ($('error').textContent = e.message));
  }
}

// Shown only to drivers of cars our fleet team manages.
async function loadCar(section, box) {
  const { car, reports } = await api('/v1/drivers/me/car', { token });
  section.hidden = !car;
  if (!car) return;
  const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
  const type = options([['odometer', 'Update the odometer only'], ['fault', 'Report a fault'], ['accident', 'Report an accident']]);
  const reading = el('input', { type: 'number', min: car.odometerKm, value: car.odometerKm });
  const note = el('input', { maxLength: 500 });
  box.replaceChildren(
    row('Car', `${car.plate} · ${car.model}`), row('Insurance', car.insuredUntil ? `until ${day(car.insuredUntil)} · ${car.policyNo}` : 'not in force yet'),
    row('Next service', `${car.service.dueKm.toLocaleString('en-NG')} km or ${day(car.service.dueAt)}`),
    ...(car.service.overdue ? [p('Service is due. Our team will book it.', 'warn')] : []),
    ...(car.jobStatus ? [row(car.workshop, car.jobStatus.toLowerCase().replaceAll('_', ' '))] : []),
    ...field('rtype', 'Tell the fleet team', type), ...field('rodo', 'Odometer now (km)', reading), ...field('rnote', 'What is wrong', note),
    button('Send', async () => {
      await api('/v1/drivers/me/car/report', { method: 'POST', token, body: { type: type.value, odometerKm: Number(reading.value), note: note.value } });
      await loadCar(section, box);
    }, 'primary'),
    p('If anyone is hurt or in danger, use SOS or call 112 first.', 'muted'),
    ...reports.map((r) => row(`${day(r.at)} · ${r.type}: ${r.note}`, r.status === 'NEW' ? 'sent' : 'handled')));
}

function panels() {
  $('nav').replaceChildren(bottomNav(['Home', 'Trips', 'Earnings', 'Account'], openTab));
  const box = el('div');
  const bonusBox = el('div');
  const bonuses = el('details', { className: 'card' }, el('summary', { textContent: 'Bonuses and campaigns' }), bonusBox);
  bonuses.addEventListener('toggle', () => bonuses.open && loadBonuses(bonusBox).catch((e) => ($('error').textContent = e.message)));
  const work = el('details', { className: 'card' }, el('summary', { textContent: 'Work plans and my statement' }), box);
  work.addEventListener('toggle', () => work.open && loadWork(box).catch((e) => ($('error').textContent = e.message)));
  const carBox = el('div');
  const car = el('details', { className: 'card', hidden: true }, el('summary', { textContent: 'My car: insurance, service and faults' }), carBox);
  loadCar(car, carBox).catch(() => {});
  car.addEventListener('toggle', () => car.open && loadCar(car, carBox).catch((e) => ($('error').textContent = e.message)));
  $('extra').replaceChildren(car, bonuses, work, safetyPanel(() => token));
}

async function refresh() {
  show(await api('/v1/drivers/me/state', { token }));
}

async function poll() {
  if (token) {
    try {
      await refresh();
    } catch (e) {
      if (e.status === 401 || e.status === 404) {
        token = null;
        localStorage.removeItem('driver');
        askSignIn();
      } else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 1000);
}

try {
  places = await api('/v1/places');
  map = createMap(places);
  $('map').append(map.node);
  if (!token) askSignIn();
  else panels();
  poll();
} catch (e) {
  $('error').textContent = e.message;
}
