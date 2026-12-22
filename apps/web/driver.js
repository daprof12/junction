import { ask } from '/confirm.js';
import { allowed, follow, keepAwake, whereAmI } from '/gps.js';
import { $, api, button, card, el, empty, h2, naira, p, render, row, menu, screenRow, stats, modal } from '/common.js';
import { installMenu } from '/install.js';
import { config, noticeBar } from '/config.js';
import { carName } from '/car.js';
import { callKit } from '/call.js';
import { RIDE_WORDS, alertChoice, alertOnce, alertReady, ringFor } from '/alert.js';
import { openSounds, soundsMenu } from '/sounds.js';
import { createMap, distanceText, straightKm } from '/map.js';
import { deleteAccount, documentsCard, driverContact, driverProfile } from '/profile.js';
import { chatPanel, driverSharedCards } from '/shared.js';
import { signUpForm } from '/signup.js';
import { accountPage, bottomNav, ratingCard, signInCard, walletPage } from '/account.js';
import { tripsPage } from '/trips.js';
import { earningsPage } from '/earnings.js';
import { agreedText, agreeTo, loadTerms, paidProof, planCard, termsLink } from '/plans.js';
import { driverCar } from '/care.js';
import { cameBack } from '/wallet.js';
import { ANSWER_DAYS, SIDES, askForm, canAsk, chargeCards, depositCard, disagreementCard, lossCard, recordCard, signForm, takeForm, transferCard } from '/handover.js';
import { checkbox, mapsLink, needsText, parcelMedia, planTerms, raiseSos, WAYS, helpMenu, openSupport } from '/widgets.js';
import { documentNotices, headerTools, openConversation, endSession, supportNotices } from '/messaging.js';

let token = localStorage.getItem('driver');
let signup = null; // proven phone, no driver profile yet
let places = [];
let place = 'wuse2';
let lastAt = ''; // where the driver was when the area picker was last matched to them
let map = null;
let chat = null; // kept between redraws so a half-typed message survives
let call = null;
const riderCalls = new Map(); // one per passenger on a shared ride
let terms = null; // the standard terms for rented and drive-to-own cars
let skipped = null; // a passenger the driver chose not to rate
let tools = null; // messages and notifications in the header
let myName = ''; // as on the account, for signing
let data = null; // the latest state, for the buttons that ask first
let extra = { docs: [], tickets: [], car: null, campaigns: [], work: [] }; // what the bell needs beyond the driver's own state
const rows = {}; // menu rows the bell can open

// Shows the driver where they are, and the pickup and drop-off of the job in front of them.
function drawMap(s) {
  // With nobody to drive to, a map would only push the next step off screen.
  $('map').hidden = !s || !(s.driver.online || s.trip || s.offer);
  if (!s) return;
  const d = s.driver;
  const job = s.offer ?? s.trip;
  const me = d.lat ? { ref: d.ref, lat: d.lat, lng: d.lng, vehicleClass: d.vehicleClass, ev: d.ev, model: d.model, color: d.color, brand: d.brand, role: 'assigned', label: 'You' } : null;
  $('map').classList.toggle('low', s.trip?.state === 'ARRIVED'); // room for the PIN
  const stops = s.shared.stops.length ? s.shared.stops
    : s.shared.request ? [{ ...s.shared.request.pickup, type: 'pickup' }, { ...s.shared.request.dropoff, type: 'dropoff' }] : null;
  map.update({ vehicles: me ? [me] : [], me, stops, pickup: job?.pickup, dropoff: job?.dropoff, phase: s.offer ? 'OFFER' : s.trip?.state ?? 'IDLE' });
}

const field = (id, text, input) => [el('label', { htmlFor: id, textContent: text }), Object.assign(input, { id })];
const options = (pairs) => el('select', {}, ...pairs.map(([value, textContent]) => el('option', { value, textContent })));
const post = (path, body) => api(path, { method: 'POST', token, body }).then(refresh);

async function register() {
  drawMap(null);
  const form = await signUpForm(signup);
  render('register', () => [form]);
}

const tabTo = (name) => [...document.querySelectorAll('.bottomnav button')].find((b) => b.textContent === name).click();

// What is left before a new driver can take rides.
function signUpCard(signUp) {
  const next = signUp.steps.findIndex((x) => !x.done);
  return card(h2('Finish signing up'), p(WAYS.find(([id]) => id === signUp.kind)[1], 'muted'),
    el('ol', { className: 'todo' }, ...signUp.steps.map((x, i) => el('li', { className: x.done ? 'done' : i === next ? 'now' : '' },
      el('strong', { textContent: x.label }), x.done ? el('span', { className: 'muted', textContent: 'Done' }) : x.note ? el('span', { className: 'muted', textContent: x.note }) : null))),
    button('My documents', () => tabTo('Account'), 'primary'));
}

// A car the operations team has found. Accepting applies to the company that owns it.
function proposalCard({ car, plate, companyName, plan }) {
  const agree = agreeTo(plan.type, terms);
  return card(h2('A car for you'), row('Car', `${car} · ${plate}`), row('Company', companyName), row('Offer', plan.title), p(plan.description, 'muted'), ...planTerms(plan), agree.node,
    button('Accept and apply', () => {
      if (!agree.box.checked) throw new Error('Tick the box to say you accept the terms');
      return post('/v1/me/proposal', { accept: true, termsVersion: agree.value().termsVersion });
    }, 'primary'),
    button('No thanks', () => post('/v1/me/proposal', { accept: false })));
}

const breakdown = (fare, s) => [
  row('Fare', naira(fare)),
  row('Platform fee', `− ${naira(s.platform)}`),
  s.supplyPartner + s.demandPartner ? row('Partner share', `− ${naira(s.supplyPartner + s.demandPartner)}`) : null,
  s.levy ? row('Government levy', `− ${naira(s.levy)}`) : null,
];

// The phone's own location while it is known. Without it, the area they picked.
let gps = null;
let unfollow = null;
let gpsNote = '';
const here = () => gps ?? places.find((x) => x.id === place);
const report = (point) => api('/v1/drivers/me/presence', { method: 'POST', token, body: { online: true, location: { lat: point.lat, lng: point.lng } } }).catch(() => {});
function trackMe() {
  if (unfollow) return;
  unfollow = follow((point) => { gps = point; gpsNote = ''; report(point); }, (e) => { gps = null; gpsNote = e.message; stopTracking(); });
}
function stopTracking() { unfollow?.(); unfollow = null; gps = null; }
async function goOnline() {
  gpsNote = '';
  try {
    gps = await whereAmI();
    trackMe();
  } catch (e) {
    gps = null;
    gpsNote = e.message;
  }
  await post('/v1/drivers/me/presence', { online: true, location: here() });
}

function offerCard(o) {
  const node = card(
    h2(o.mode === 'delivery' ? 'New delivery request' : 'New ride request'),
    o.passenger ? el('p', { className: 'asker' }, el('strong', { textContent: o.passenger.name }), ` · ${o.passenger.rating ? `★ ${o.passenger.rating}` : 'New passenger'}`) : null,
    o.parcel ? p(`${o.parcel.description} · ${o.parcel.payer} pays`) : null,
    o.requirements.length ? p(`Asked for: ${needsText(o.requirements)}`, 'muted') : null,
    el('div', { className: 'money', textContent: naira(o.split.driverNet) }),
    p('You receive', 'muted'),
    el('ol', { className: 'legs' }, el('li', {}, el('strong', { textContent: o.pickup.label }), el('span', { className: 'muted', textContent: o.pickupKm < 0.1 ? 'Right here' : `${o.pickupKm} km away${o.pickupMinutes ? ` · about ${o.pickupMinutes} min` : ''}` })),
      el('li', {}, el('strong', { textContent: o.dropoff.label }), el('span', { className: 'muted', textContent: `${o.km} km trip` }))),
    // The answer comes first: there are only seconds to give it.
    el('p', { id: 'countdown', className: 'warn' }),
    el('progress', { id: 'timer', max: 15, ariaLabel: 'Time left to answer' }),
    button('Accept', () => post(`/v1/drivers/me/offers/${o.id}`, { accept: true }), 'primary'),
    button('Decline', () => post(`/v1/drivers/me/offers/${o.id}`, { accept: false })),
    o.parcel ? parcelMedia(token, o.id, o.parcel.media) : null,
    p(`From ${o.source} · ${o.payment}`, 'muted'),
    ...breakdown(o.fareKobo, o.split),
    o.planCommissionKobo ? row('Your company’s share (your plan)', `− ${naira(o.planCommissionKobo)}`) : null,
    o.planCommissionKobo ? row('You keep after your plan', naira(o.split.driverNet - o.planCommissionKobo)) : null,
  );
  node.classList.add('offer');
  return node;
}

// A ride that goes away without the driver ending it was cancelled by someone else.
const ENDS = ['complete', 'cancel'];
const ended = new Set();
let had = [];
function step(id, name, body) {
  if (ENDS.includes(name)) ended.add(id);
  return post(`/v1/orders/${id}/${name}`, body).catch((e) => {
    ended.delete(id); // a wrong code, for example: the ride goes on
    throw e;
  });
}
function cancelled(ids) {
  if (had.some((id) => !ids.includes(id) && !ended.has(id))) {
    alertOnce('trip');
    $('error').textContent = 'A ride was cancelled. You are free for the next request.';
  }
  had = ids;
}

// A driver who is not yet there is asked, because the passenger is told or charged at once.
const FAR_KM = 0.4;
async function near(spot, what, go, t) {
  const km = gps ? straightKm(gps, spot) : 0; // only the phone's own location can tell
  const far = km > FAR_KM;
  const sending = t?.mode === 'delivery';
  if (what === 'arrived' && !far) return go();
  const ok = await ask(what === 'arrived'
    ? { title: 'Are you at the pickup point?', glyph: 'pin', text: `You look about ${distanceText(km)} away. The passenger is told to come out as soon as you say yes.`, yes: 'Yes, I am here', no: 'Not yet' }
    : { title: far ? 'End the trip here?' : sending ? 'Package delivered?' : 'End the trip?', danger: far, glyph: far ? 'alert' : 'flag',
      text: far ? `You look about ${distanceText(km)} from ${spot.label}. End it here only if the passenger asked to get out.` : t.payment === 'wallet' ? 'It is paid from their wallet. Collect nothing.' : 'Collect the money before they go.',
      facts: [[t.payment === 'wallet' ? 'Paid from wallet' : `Collect by ${t.payment}`, naira(t.fareKobo)]], yes: far ? 'End it here' : sending ? 'Delivered' : 'End trip', no: 'Not yet' });
  return ok ? go() : undefined;
}
const dropTrip = (name) => ask({
  title: 'Cancel this trip?', text: `${name || 'The passenger'} is matched with another driver. Cancelling often lowers how soon you are asked.`, yes: 'Cancel trip', no: 'Keep the trip',
  reasons: ['The passenger is not here', 'The passenger asked me to cancel', 'My car has a problem', 'I cannot reach the pickup point', 'I do not feel safe'],
});

function tripCards(t) {
  const pin = el('input', { inputMode: 'numeric', maxLength: 4, autocomplete: 'off' });
  const act = (name, body) => step(t.id, name, body);
  const sending = t.mode === 'delivery';
  const code = el('input', { inputMode: 'numeric', maxLength: 4, autocomplete: 'off' });
  // The next step stays at the bottom of the screen, beside the help button, so neither covers the other.
  const next = t.state === 'ACCEPTED' ? button('I have arrived', () => near(t.pickup, 'arrived', () => act('arrived')), 'primary')
    : t.state === 'ARRIVED' ? button(sending ? 'Package collected' : 'Start trip', () => { if (!/^\d{4}$/.test(pin.value.trim())) { pin.focus(); throw new Error(sending ? 'Ask the sender for the 4-digit PIN' : 'Ask the passenger for their 4-digit PIN'); } return act('start', { pin: pin.value.trim() }); }, 'primary')
      : button(sending ? 'Confirm delivery' : 'Complete trip', () => near(t.dropoff, 'complete', () => act('complete', { code: code.value }), t), 'primary');
  const title = sending
    ? { ACCEPTED: 'Go to the sender', ARRIVED: 'Collect the package', IN_PROGRESS: 'Deliver the package' }
    : { ACCEPTED: 'Go to pickup', ARRIVED: 'Waiting for your passenger', IN_PROGRESS: 'Trip in progress' };
  return [
    card(h2(title[t.state]),
      ...(t.state === 'ARRIVED' ? field('pin', sending ? 'Sender’s pickup PIN' : 'Passenger’s 4-digit PIN', pin) : []),
      sending ? p(`${t.parcel.description} · ${t.parcel.payer} pays`) : null,
      sending ? p(`Recipient: ${t.parcel.recipientName}`) : null,
      p(t.state === 'IN_PROGRESS' ? `Drop off: ${t.dropoff.label}` : t.passenger ? `${sending ? 'Collect from' : 'Pick up'} ${t.passenger.name} at ${t.pickup.label}` : `Pickup: ${t.pickup.label}`),
      el('div', { className: 'money', textContent: naira(t.fareKobo) }),
      p(`${t.payment === 'wallet' ? 'Paid from wallet, collect nothing' : `Collect by ${t.payment}`} · from ${t.source}`, 'muted'),
      ...(t.state === 'IN_PROGRESS' && sending ? field('code', 'Recipient’s delivery code', code) : []),
      t.state === 'IN_PROGRESS' ? mapsLink(t.dropoff, 'Navigate to drop-off') : mapsLink(t.pickup, 'Navigate to pickup'),
      call?.node,
      sending ? el('a', { className: 'button', textContent: 'Call recipient', href: `tel:${t.parcel.recipientPhone.replace(/ /g, '')}` }) : null,
      sending ? parcelMedia(token, t.id, t.parcel.media) : null,
    ),
    chat?.node,
    t.state !== 'IN_PROGRESS' ? card(button('Cancel trip', async () => {
      const reason = await dropTrip(t.passenger?.name);
      if (reason) await act('cancel', { reason });
    })) : null,
    el('div', { className: 'actionbar trip' }, button('SOS', () => raiseSos(token, t.id), 'sos'), next),
  ];
}

const shared = {
  answer: (id, accept) => post(`/v1/drivers/me/offers/${id}`, { accept }),
  // Ending or cancelling one passenger's ride asks first, as it does for a ride alone.
  async order(id, name, body) {
    const x = (data?.shared?.riders ?? []).find((r) => r.orderId === id);
    if (name === 'cancel') {
      const reason = await dropTrip(x?.name);
      return reason ? step(id, name, { reason }) : undefined;
    }
    if (x && ['arrived', 'complete'].includes(name)) return near(name === 'arrived' ? x.pickup : x.dropoff, name, () => step(id, name, body), x);
    return step(id, name, body);
  },
};

function show(s) {
  data = s;
  myName = s.driver.name;
  const d = s.driver;
  // The area picker follows the driver: a finished trip leaves them somewhere new.
  if (d.lat != null && places.length && lastAt !== `${d.lat},${d.lng}`) {
    const away = (x) => Math.hypot(x.lat - d.lat, x.lng - d.lng);
    place = places.reduce((a, b) => (away(b) < away(a) ? b : a)).id;
    lastAt = `${d.lat},${d.lng}`;
  }
  const together = s.shared.riders.length || s.shared.request;
  const first = s.shared.riders[0]?.orderId ?? (s.trip?.chat ? s.trip.id : undefined);
  const other = s.trip?.mode === 'delivery' ? 'sender' : 'passenger';
  const own = !s.shared.riders.length && { title: `Message your ${other}`, hint: `Message to your ${other}`, quick: ['I am on my way', 'I am outside', 'I am stuck in traffic'] };
  if (chat && chat.id !== first) {
    chat.stop();
    chat = null;
  }
  if (first && !chat) chat = { id: first, ...chatPanel(token, first, { ...own, home: () => tabTo('Home') }) };
  const callId = s.trip?.chat && !s.shared.riders.length ? s.trip.id : null;
  if (call && call.id !== callId) {
    call.stop();
    call = null;
  }
  if (callId && !call) {
    call = { id: callId, ...callKit(token, callId, s.trip.mode === 'delivery' ? 'your sender' : 'your passenger') };
    call.add(chat.opener);
  }
  const aboard = new Set(s.shared.riders.map((x) => x.orderId));
  for (const [id, kit] of riderCalls) {
    if (aboard.has(id)) continue;
    kit.stop();
    riderCalls.delete(id);
  }
  for (const x of s.shared.riders) {
    if (!riderCalls.has(x.orderId)) riderCalls.set(x.orderId, callKit(token, x.orderId, x.name));
  }
  const sharedKey = JSON.stringify([s.shared.accepts, s.shared.request?.orderId, s.shared.stops, s.shared.riders.map((x) => [x.orderId, x.state])]);
  const key = `${!!gps}:${gpsNote}:${s.needsContact}:${JSON.stringify(s.signUp)}:${sharedKey}:${first}:${d.verified}:${d.hasVehicle}:${d.plate}:${d.online}:${s.offer?.id}:${s.trip?.id}:${s.trip?.state}:${s.unrated?.id}:${skipped}:${JSON.stringify([s.money, d.rating, d.offered, d.accepted, s.plan && [s.plan.contractId, s.plan.chargedKobo, s.plan.paidKobo]])}:${d.rangeKm}:${d.online && place}`;
  $('home').classList.toggle('focus', !!(s.offer || s.shared.request));
  $('home').classList.toggle('riding', !!(s.trip || s.shared.riders.length));
  render(key, () => {
    const { today, week } = s.money;
    const summary = (...more) => el('section', { className: 'hero' }, ...more,
      p('Kept today', 'muted'), el('div', { className: 'money', textContent: naira(today.netKobo) }),
      p(`${today.trips} ${today.trips === 1 ? 'trip' : 'trips'} today · ${naira(week.netKobo)} this week`, 'muted'));
    if (s.offer) return [offerCard(s.offer)];
    if (together) return [...driverSharedCards(s.shared, shared, mapsLink, (id) => raiseSos(token, id), (id) => riderCalls.get(id)?.node, chat?.node), summary()];
    const rate = s.unrated && !s.trip && s.unrated.id !== skipped
      ? el('div', {}, ratingCard(token, s.unrated.id, `Rate your passenger to ${s.unrated.to}`), button('Not now', () => { skipped = s.unrated.id; return refresh(); }))
      : null;
    if (s.trip) return [...tripCards(s.trip), summary()];
    const where = options(places.map((x) => [x.id, x.label]));
    where.value = place;
    where.onchange = () => {
      place = where.value;
      if (d.online) post('/v1/drivers/me/presence', { online: true, location: here() });
    };
    const addContact = s.needsContact ? card(h2('Add an emergency contact'), p('Someone our safety team can call if there is an SOS on one of your trips.', 'muted'), button('Add contact', () => driverContact(token, refresh))) : null;
    if (s.signUp) return [s.signUp.proposal ? proposalCard(s.signUp.proposal) : null, signUpCard(s.signUp), s.plan ? planCard(s.plan) : null, addContact];
    if (!d.verified) {
      return [card(h2(d.rejection ? 'Not approved' : 'Under review'),
        p(d.rejection || 'We check your documents before you can drive. Upload any that are still missing.', 'warn'),
        button('My documents', () => tabTo('Account'), 'primary'))];
    }
    if (!d.hasVehicle) return [card(h2('You need a car'), p('Open “My car plan” below to see what companies are offering.'))];
    const status = el('div', { className: 'whereabouts' }, el('strong', { className: `status ${d.online ? 'on' : ''}`, textContent: d.online ? `Online in ${here()?.label ?? places.find((x) => x.id === place)?.label ?? 'your area'}` : 'You are offline' }),
      el('span', { className: 'muted', textContent: [d.plate, carName(d)].filter(Boolean).join(' · ') }));
    return [el('div', {}, summary(status), el('p', { id: 'soundhint', className: 'warn', hidden: true, textContent: 'Tap anywhere on this page so new requests can ring.' }), el('div', { className: 'heroactions' },
      button(d.online ? 'Go offline' : 'Go online', () => (d.online ? (stopTracking(), post('/v1/drivers/me/presence', { online: false })) : goOnline()), d.online ? '' : 'primary'),
      button('See earnings', () => tabTo('Earnings')))),
    addContact, rate, s.plan ? planCard(s.plan) : null,
    stats([['Your rating', `★ ${d.rating}`], ['Requests accepted', d.offered ? `${Math.round((d.accepted / d.offered) * 100)}%` : 'None yet'], ['Trips completed', s.trips], d.ev ? ['Range left', `${d.rangeKm} km`] : ['Trips this week', s.money.week.trips]]),
    card(h2('How you work'),
      gps ? row('Location', 'From this phone') : null,
      ...(gps ? [] : [gpsNote ? p(gpsNote, 'warn') : null, ...field('where', 'Your area, while location is off', where), button('Use my phone’s location', goOnline)]),
      ['economy', 'comfort', 'keke'].includes(d.vehicleClass)
        ? checkbox('Accept shared rides (passengers book seats one by one)', s.shared.accepts, (v) => post('/v1/drivers/me/presence', { online: d.online, shared: v, location: here() })).node : null,
      button('Sounds and vibration', () => openSounds(token)),
      p('Going offline here does not switch you off inside apps that are not connected to Junction.', 'muted'),
    )];
  });
  ringFor('ride', s.offer?.id ?? s.shared.request?.orderId, s.offer?.mode === 'delivery' ? 'You have a new delivery' : RIDE_WORDS);
  if ($('soundhint')) $('soundhint').hidden = !d.online || alertChoice('ride').tone === 'off' || alertReady();
  cancelled([s.trip?.id, ...s.shared.riders.map((x) => x.orderId)].filter(Boolean));
  if (s.offer && $('countdown')) {
    $('countdown').textContent = `${s.offer.secondsLeft} seconds to answer`;
    $('timer').value = s.offer.secondsLeft;
  }
  if (s.shared.request && $('countdown')) {
    $('countdown').textContent = `${s.shared.request.secondsLeft} seconds to answer`;
    $('timer').value = s.shared.request.secondsLeft;
  }
  chat?.update();
  call?.update();
  for (const kit of riderCalls.values()) kit.update();
  // A new step of the trip starts at the top, where the map and the directions are.
  const step = `${s.trip?.id}:${s.trip?.state}`;
  if (stepShown !== null && stepShown !== step && s.trip) window.scrollTo({ top: 0, behavior: 'smooth' });
  stepShown = step;
  drawMap(s);
  tools?.update(notices(s));
  // Opened again while online: carry on from the phone's location, if it was allowed before.
  if (d.online && !unfollow && !resumed) { resumed = true; allowed().then((yes) => yes && goOnline()).catch(() => {}); }
  if (!d.online && unfollow) stopTracking();
  keepAwake(!!(s.trip || s.shared.riders.length));
}
let resumed = false;
let stepShown = null;

// Everything waiting for this driver, most pressing first.
function notices(s) {
  const list = [];
  const add = (key, name, title, hint, open) => list.push({ key, icon: name, title, hint, open });
  const account = () => tabTo('Account');
  const home = () => { tabTo('Home'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const next = s.signUp?.steps.find((x) => !x.done);
  if (s.signUp?.proposal) add(`offer:${s.signUp.proposal.plate}`, 'car', 'We found a car for you', `${s.signUp.proposal.car} from ${s.signUp.proposal.companyName}`, home);
  else if (next) add(`step:${next.label}:${next.note}`, 'doc', 'Finish signing up', next.label, home);
  if (s.driver.rejection) add(`rejected:${s.driver.rejection}`, 'alert', 'Your account was not approved', s.driver.rejection, account);
  list.push(...documentNotices(extra.docs, account, !next), ...supportNotices(extra.tickets, (t) => (t.direct ? talkToCompany(t) : openSupport(() => token))));
  if (s.needsContact) add('contact', 'phone', 'Add an emergency contact', 'Someone our safety team can call if there is an SOS', () => driverContact(token, refresh).catch((e) => ($('error').textContent = e.message)));
  const mine = extra.car && !extra.car.runBy ? extra.car : null;
  if (mine?.stopped) add(`stopped:${mine.plate}:${mine.stopped.kind}`, 'wrench', `Do not drive ${mine.plate} now`, mine.stopped.why ? `The reason: ${mine.stopped.why}` : mine.stopped.text, () => rows.car.click());
  if (mine?.job?.status === 'APPROVED') add(`visit:${mine.plate}:${mine.job.visitAt}`, 'wrench', `Workshop on ${shortDay(mine.job.visitAt)}`, `Take ${mine.plate} to ${mine.job.workshop}`, () => rows.car.click());
  if (extra.car?.offRoad) add(`offroad:${extra.car.offRoad.at}`, 'wrench', `${extra.car.plate} is off the road`, extra.car.offRoad.reason, () => rows.car.click());
  for (const c of extra.work) {
    const plan = () => rows.plan.click();
    for (const side of ['given', 'returned']) if (c[side] && !c[side].answer) add(`sign:${c.contractId}:${side}:${c[side].version ?? 1}`, 'car', `Check how ${c.plate} was recorded`, side === 'given' ? 'When you got the car. Sign it or say what is wrong' : 'When you returned the car. Sign it or say what is wrong', plan);
    if (c.transfer?.state === 'check') add(`papers:${c.contractId}:${c.transfer.handedAt}`, 'doc', `Check the papers of ${c.plate}`, 'Sign for them, or say what is missing', plan);
    else if (c.transfer && !c.loss && c.transfer.state !== 'done') add(`papers:${c.contractId}:${c.transfer.late}`, 'car', c.transfer.late ? `The papers of ${c.plate} are late` : `${c.plate} is paid for`, c.transfer.late ? 'You can ask our team to step in' : `The papers must reach you by ${shortDay(c.transfer.dueAt)}`, plan);
    for (const x of c.charges.filter((y) => !y.paidAt && !y.cancelledAt)) add(`charge:${x.id}`, 'Wallet', `${naira(x.amountKobo)} to pay`, `${x.what}. See why`, plan);
    for (const x of canAsk.refused(c)) add(`refused:${c.contractId}:${x.ref}`, 'Wallet', `${naira(x.amountKobo)} was not received`, `${x.reason}. If you did pay, ask us to look`, plan);
  }
  if (s.unrated && s.unrated.id !== skipped) add(`rate:${s.unrated.id}`, 'Account', 'Rate your passenger', `Trip to ${s.unrated.to}`, home);
  for (const c of extra.campaigns) {
    const reached = c.rewardType === 'target' && c.count >= c.targetTrips;
    if (reached || c.fundsLeft) add(`bonus:${c.id}:${reached}`, 'Wallet', reached ? `Target reached: ${c.name}` : `Bonus: ${c.name}`, c.rewardType === 'target' ? `${naira(c.rewardKobo)} for ${c.targetTrips} trips` : `${naira(c.rewardKobo)} on every qualifying trip`, () => rows.bonus.click());
  }
  return list;
}

const shortDay = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short' });

// These change rarely, so they are not asked for every second. One failing leaves the others.
async function loadExtra() {
  if (!token) return;
  const get = (path, pick, old) => api(path, { token }).then(pick).catch(() => old);
  const [docs, tickets, car, campaigns, work] = await Promise.all([
    get('/v1/documents', (x) => x, extra.docs), get('/v1/tickets', (x) => x, extra.tickets), get('/v1/drivers/me/car', (x) => x.car, extra.car), get('/v1/drivers/me/campaigns', (x) => x.campaigns, extra.campaigns), get('/v1/drivers/me/work', (x) => x.contracts, extra.work)]);
  extra = { docs, tickets, car, campaigns, work };
}

// The company's own messages, answered in the same place.
function talkToCompany(t) {
  const company = t.subject.replace('Messages with ', '');
  openConversation({
    title: company, mine: 'driver', onClose: refresh,
    load: async () => {
      const now = (await api('/v1/tickets', { token })).find((x) => x.id === t.id) ?? t;
      return { messages: now.messages.map((m) => ({ ...m, by: m.from === 'company' ? company : 'Junction' })) };
    },
    send: (message) => api(`/v1/tickets/${t.id}`, { method: 'POST', token, body: { message } }),
  });
}

// What a driver can do about a running contract: call, say they paid, or ask to stop.
function contractActions(s, again) {
  const post = (path, body) => api(path, { method: 'POST', token, body });
  const pays = s.terms.type !== 'salary' && s.status !== 'COMPLETED';
  const paid = (kobo = s.arrearsKobo || s.terms.periodKobo || 0) => {
    const box = modal('I have paid', again);
    const amount = el('input', { type: 'number', min: 0, inputMode: 'numeric', value: kobo / 100 || '' });
    const ref = el('input', { maxLength: 40 });
    box.show('I have paid', p(`Tell ${s.managed ? 'our fleet team' : s.companyName} about money you already sent. It counts once they confirm it.`, 'muted'),
      ...field('paidhow', 'Amount in naira', amount), ...field('paidref', 'Bank or transfer reference', ref),
      box.act('Send', async () => {
        if (!(await ask({ title: 'Did you send this money?', danger: false, glyph: 'Wallet', text: 'They check their account before it counts.', facts: [['Amount', naira(Math.round(Number(amount.value) * 100))], ['Reference', ref.value.trim() || 'None']], yes: 'Yes, I sent it', no: 'Change it' }))) return;
        await post(`/v1/drivers/me/contracts/${s.contractId}/paid`, { amountKobo: Math.round(Number(amount.value) * 100), ref: ref.value });
        box.close();
      }, 'primary'));
  };
  const stop = () => {
    const box = modal('Ask to stop', again);
    const reason = el('input', { maxLength: 200 });
    box.show('Ask to stop', p('Your contract goes on until the car is handed back. Check the notice period in what you agreed.', 'muted'), ...field('stopwhy', 'Why', reason),
      box.act('Send', async () => {
        if (!(await ask({ title: 'Ask to hand the car back?', text: `${s.managed ? 'Our fleet team' : s.companyName} is told now. Rent still counts until the car is back.`, yes: 'Send it' }))) return;
        await post('/v1/drivers/me/notice', { reason: reason.value });
        box.close();
      }, 'danger'));
  };
  const active = s.status === 'ACTIVE';
  const team = s.managed ? 'Our fleet team' : s.companyName;
  // Opens a pop-up whose form comes from handover.js, and draws the page again when it is done.
  const open = (title, build) => {
    const box = modal(title, again);
    box.show(title, ...build(box, () => box.close()));
  };
  const askUs = (about, className = 'compact') => button('Ask Junction to look', () => open('Ask Junction to look', (box, done) => askForm(box, token, s, about, done)), className);
  const sign = (side) => recordCard(token, s, side, s[side].answer?.agreed ? null : button(s[side].answer ? 'Look again' : 'Check and sign', () => open(SIDES[side], (box, done) => signForm(box, token, s, side, myName, done)), 'compact primary'));
  const silent = canAsk.unanswered(s);
  return [
    ...s.said.map((x) => el('div', {}, row(`You said you paid · ${x.ref}`, `${naira(x.amountKobo)}, waiting`), silent.includes(x) ? p(`${team} has not answered for ${ANSWER_DAYS} days.`, 'muted') : null, silent.includes(x) ? askUs({ kind: 'payment', ref: x.ref }) : null)),
    ...canAsk.refused(s).map((x) => el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: `${naira(x.amountKobo)} · ${x.ref}` }), el('span', { className: 'badge bad', textContent: 'Not received' })),
      p(`${team} said: ${x.reason}`), askUs({ kind: 'payment', ref: x.ref }))),
    transferCard(token, s, true, s.transfer?.state === 'check' ? button('Check and sign', () => open('Your papers', (box, done) => takeForm(box, token, s, myName, done)), 'compact primary') : null, canAsk.papers(s) ? askUs({ kind: 'papers' }) : null),
    s.status === 'COMPLETED' ? button('Proof of payment', () => { const box = modal('Proof of payment', again); paidProof(box, s, myName); }) : null,
    lossCard(s, canAsk.loss(s) ? askUs({ kind: 'loss' }) : null),
    ...chargeCards(s, (x) => (canAsk.charge(s, x.id) ? askUs({ kind: 'charge', ref: x.id }) : null)),
    ...s.asked.toReversed().map((x) => disagreementCard(token, x)),
    depositCard(s, canAsk.deposit(s) ? askUs({ kind: 'deposit' }) : null),
    s.notice ? p(`You asked to stop: ${s.notice.reason}. Arrange a time to hand the car back.`, 'warn') : null,
    s.returned ? sign('returned') : null, s.given ? sign('given') : null,
    pays && (active || s.arrearsKobo) ? button('I have paid', () => paid(), 'primary') : null,
    active && s.toOwnKobo && s.toOwnKobo > (s.arrearsKobo || s.terms.periodKobo) ? button(`Pay it off early: ${naira(s.toOwnKobo)}`, () => paid(s.toOwnKobo)) : null,
    s.companyPhone ? el('a', { className: 'button', href: `tel:${s.companyPhone}`, textContent: `Call ${s.companyName}` }) : null,
    active ? (s.notice ? button('I changed my mind, keep driving', async () => { await post('/v1/drivers/me/notice', { cancel: true }); await again(); }) : button('Ask to stop driving this car', stop, 'link')) : null];
}

async function loadWork(box) {
  const [plans, work, tickets] = await Promise.all([api('/v1/plans', { token }), api('/v1/drivers/me/work', { token }), api('/v1/tickets', { token })]);
  const date = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' });
  const salary = (s) => s.terms.type === 'salary';
  const statements = work.contracts.sort((a, b) => b.startedAt - a.startedAt).map((s) => el('div', {}, planCard(s,
    s.status === 'COMPLETED' ? null : row(salary(s) ? 'Salary paid to you' : 'Charged so far', naira(salary(s) ? s.paidKobo : s.chargedKobo)), salary(s) || s.status === 'COMPLETED' ? null : row('Paid so far', naira(s.paidKobo)), row('Started', date(s.startedAt)), s.endedAt ? row(s.status === 'COMPLETED' ? 'Paid in full' : 'Ended', date(s.endedAt)) : null, ...contractActions(s, () => {
      // A pop-up takes the place of this one, so the page is opened again behind it.
      loadExtra();
      rows.plan.click();
    }),
      s.status === 'ACTIVE' ? tickets.filter((t) => t.direct && t.subject.endsWith(s.companyName)).slice(-1).map((t) => button(`Messages with ${s.companyName}`, () => talkToCompany(t)))[0] : null),
  el('details', { className: 'card' }, el('summary', { textContent: 'Payments recorded' }),
    ...(s.payments.length ? s.payments.toReversed().map((x) => row(`${date(x.at)} · ${x.ref}`, naira(x.amountKobo))) : [p(s.terms.depositKobo ? 'Only the deposit so far.' : 'None yet.', 'muted')])),
  el('details', { className: 'card' }, el('summary', { textContent: 'What you agreed' }), p(s.terms.description), ...planTerms(s.terms), row('Accepted', agreedText(s.agreed, s.terms.type)),
    terms.types[s.terms.type] ? termsLink(s.terms.type, 'Read the full terms') : null)));
  const active = work.contracts.some((s) => s.status === 'ACTIVE');
  const offers = active ? [] : plans.map((plan) => {
    const agree = agreeTo(plan.type, terms);
    const mine = work.applications.find((a) => a.planId === plan.id && a.status === 'APPLIED');
    return card(h2(plan.title), p(plan.companyName, 'muted'), p(plan.description), ...planTerms(plan),
      mine ? p(mine.answerBy ? `Applied. ${plan.companyName} must answer by ${date(mine.answerBy)}. If they do not, you can apply elsewhere.` : 'Applied. The company can answer once Junction has checked you.', 'warn') : agree.node,
      !mine && work.applications.some((a) => a.planId === plan.id && a.status === 'EXPIRED') ? p('They did not answer in time when you applied before.', 'muted') : null,
      mine ? button('Withdraw my application', async () => {
        if (!(await ask({ title: 'Withdraw your application?', text: `${plan.companyName} can no longer give you this car.`, yes: 'Withdraw it' }))) return;
        await api(`/v1/drivers/me/applications/${mine.id}/withdraw`, { method: 'POST', token });
        await loadWork(box);
      }) : null,
      mine ? null : button('Apply', async () => {
        const agreed = agree.value();
        if (!(await ask({ title: `Apply for ${plan.title}?`, danger: false, text: `${plan.companyName} sees your details and answers you. Their terms start if they give you a car.`, yes: 'Apply' }))) return;
        await api(`/v1/plans/${plan.id}/apply`, { method: 'POST', token, body: agreed });
        await loadWork(box);
      }, 'primary'));
  });
  box.replaceChildren(...statements, ...(active || offers.length ? offers : [empty('No company is offering work right now.')]));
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

async function signOut(everywhere = false) {
  await endSession(token, everywhere);
  tools?.stop();
  localStorage.removeItem('driver');
  location.reload();
}

function askSignIn() {
  ringFor('ride', null);
  tools?.stop();
  tools = null;
  $('nav').replaceChildren();
  $('extra').replaceChildren();
  drawMap(null);
  $('view').replaceChildren(signInCard('driver', (res) => {
    if (res.registered) {
      localStorage.setItem('driver', res.token);
      return location.reload();
    }
    signup = res.token;
    register().catch((e) => ($('error').textContent = e.message));
  }));
}

function openTab(name) {
  loadExtra(); // a document may just have been sent
  $('home').hidden = name !== 'Home';
  $('page').hidden = name === 'Home';
  if (name === 'Trips') tripsPage($('page'), token);
  if (name === 'Earnings') earningsPage($('page'), token);
  if (name === 'Wallet') walletPage($('page'), token);
  if (name === 'Account') {
    api('/v1/drivers/me/state', { token }).then((s) => accountPage($('page'), token, signOut,
      [driverProfile(token, s.driver), soundsMenu(token), installMenu(), documentsCard(token), helpMenu(() => token, () => deleteAccount(token, signOut))]))
      .catch((e) => ($('error').textContent = e.message));
  }
}

function ownerCar(car, reports, section, box) {
  const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' });
  const type = options([['fault', 'Something is not working'], ['accident', 'There was an accident']]);
  const note = el('textarea', { maxLength: 500, rows: 3 });
  box.replaceChildren(...[
    row('Car', `${car.plate} · ${car.model}`), row('Looked after by', car.runBy),
    car.offRoad ? p(`Off the road: ${car.offRoad.reason}. You can go online when it is back.`, 'warn') : null,
    ...car.care.filter((c) => c.until).map((c) => row(c.label, `${day(c.until)}${c.state === 'late' ? ' · late' : ''}`)),
    ...field('rtype', 'Report a problem', type), ...field('rnote', 'What happened, or what is wrong', note),
    button('Send', async () => {
      await api('/v1/drivers/me/car/report', { method: 'POST', token, body: { type: type.value, note: note.value } });
      await loadCar(section, box);
    }, 'primary'),
    p(`If anyone is hurt or in danger, call ${config.emergency} first.`, 'muted'),
    ...reports.map((r) => el('div', {}, row(`${day(r.at)} · ${r.note}`, r.status === 'NEW' ? 'Sent' : 'Handled'), r.answer ? p(`${car.runBy}: ${r.answer}`, 'muted') : null))].filter(Boolean));
}

// For drivers of someone else's car: its papers, its care, and telling whoever looks after it that something is wrong.
async function loadCar(section, box) {
  const { car, reports } = await api('/v1/drivers/me/car', { token });
  section.hidden = !car;
  if (!car) return;
  if (car.runBy) return ownerCar(car, reports, section, box);
  // A form takes the place of this pop-up, so the page is opened again behind it.
  box.replaceChildren(...driverCar(token, car, reports, () => {
    loadExtra();
    rows.car.click();
  }));
}

function panels() {
  tools = headerTools(token);
  noticeBar('driver');
  document.querySelector('.appbar').append(tools.node);
  loadExtra();
  setInterval(loadExtra, 60_000);
  $('nav').replaceChildren(bottomNav(['Home', 'Trips', 'Earnings', 'Wallet', 'Account'], openTab));
  if (cameBack) tabTo('Wallet');
  // Each screen is filled as it opens.
  const screen = (load) => () => {
    const box = el('div');
    load(box).catch((e) => ($('error').textContent = e.message));
    return box;
  };
  const car = screenRow({ icon: 'car', label: 'My car', hint: 'Insurance, service, faults and accidents', build: screen((box) => loadCar(car, box)) });
  car.hidden = true;
  loadCar(car, el('div')).catch(() => {});
  rows.car = car;
  rows.bonus = screenRow({ icon: 'Wallet', label: 'Bonuses and campaigns', hint: 'Extra money you can earn', build: screen(loadBonuses) });
  rows.plan = screenRow({ icon: 'doc', label: 'My car plan', hint: 'Company cars on offer, your payments and terms', build: screen(loadWork) });
  $('extra').replaceChildren(menu('More', car, rows.bonus, rows.plan));
  // A tapped notification says which page it is about: /driver#car, or a message when the app is already open.
  const goTo = (place) => ['car', 'plan'].includes(place) && rows[place].click();
  navigator.serviceWorker?.addEventListener('message', (e) => goTo(e.data?.place));
  navigator.serviceWorker?.startMessages?.();
  goTo(location.hash.slice(1));
  if (location.hash) history.replaceState(null, '', location.pathname);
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
  [places, terms] = await Promise.all([api('/v1/places'), loadTerms()]);
  map = createMap(places, { guide: true });
  $('map').append(map.node);
  if (!token) askSignIn();
  else panels();
  $('error').textContent = sessionStorage.getItem('signupNote') ?? '';
  sessionStorage.removeItem('signupNote');
  poll();
} catch (e) {
  $('error').textContent = e.message;
}
