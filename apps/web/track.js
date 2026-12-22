// Opened by someone the passenger trusts. The code stays after "#", so it is never in server logs.
import { $, api, button, card, el, h2, p, render, row, toast } from '/common.js';
import { carBlock } from '/car.js';
import { config, emergencyCall } from '/config.js';
import { createMap } from '/map.js';

const WORDS = {
  SEARCHING: 'Looking for a driver', ACCEPTED: 'The driver is on the way to them', ARRIVED: 'The driver is at the pickup point',
  IN_PROGRESS: 'On the trip', COMPLETED: 'The trip has ended', CANCELLED: 'This trip was cancelled', NO_DRIVER: 'No driver was found',
};
const STEPS = [['SEARCHING', 'Finding'], ['ACCEPTED', 'Accepted'], ['ARRIVED', 'At pickup'], ['IN_PROGRESS', 'On the way'], ['COMPLETED', 'Arrived']];
const clock = (at) => new Date(at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
const code = location.hash.slice(1);
let map = null;
let was = null;

const progress = (state) => {
  const at = STEPS.findIndex(([id]) => id === state);
  return at < 0 ? null : el('ol', { className: 'steps' }, ...STEPS.map(([, text], i) => el('li', { className: i < at || state === 'COMPLETED' ? 'past' : i === at ? 'now' : '', textContent: text })));
};

// The plate and car as one message, ready to read to the police or send on.
const details = (t) => [`${t.driver.plate}: ${[t.driver.color, t.driver.make, t.driver.model].filter(Boolean).join(' ')}`, `Driver: ${t.driver.name}`, `From ${t.from} to ${t.to}`].join('\n');

async function poll() {
  let wait = 3000;
  try {
    const t = await api('/v1/track', { headers: { 'x-track-code': code } });
    $('error').textContent = '';
    $('map').hidden = !t.position;
    if (t.position) {
      const car = { ...t.position, ref: 'car', ...t.driver, role: 'assigned', label: t.driver.plate };
      map?.update({ vehicles: [car], driver: car, pickup: t.pickup, dropoff: t.dropoff, phase: t.state });
    }
    if (was && was !== t.state) { toast(WORDS[t.state]); navigator.vibrate?.(60); }
    was = t.state;
    $('title').textContent = WORDS[t.state];
    render(JSON.stringify([t.state, t.driver, t.endedAt]), () => [
      card(progress(t.state), t.position ? el('p', { id: 'eta', className: 'eta' }) : null,
        el('ol', { className: 'legs' }, el('li', {}, el('strong', { textContent: t.from || 'Pickup' })), el('li', {}, el('strong', { textContent: t.to || 'Destination' }))),
        t.endedAt ? row(t.state === 'COMPLETED' ? 'Ended at' : 'Closed at', clock(t.endedAt)) : null),
      t.driver ? card(row('Driver', t.driver.name), carBlock(t.driver)) : null,
      card(h2('Worried about them?'), p(`Call them first. If you cannot reach them, call ${config.emergency} and give the plate number.`, 'muted'),
        emergencyCall('danger'),
        t.driver ? button('Copy car details', async () => { await navigator.clipboard.writeText(details(t)); toast('Copied'); }) : null)], t.state);
    if ($('eta')) $('eta').textContent = t.etaMin ? `${t.distanceKm} km to go · ${t.state === 'ACCEPTED' ? 'at pickup' : 'arrives'} about ${clock(Date.now() + t.etaMin * 60_000)}` : 'Live location';
    if (['COMPLETED', 'CANCELLED', 'NO_DRIVER'].includes(t.state)) return;
  } catch (e) {
    if (e.status === 404) {
      $('map').hidden = true;
      $('title').textContent = 'This link does not work';
      return render('invalid', () => [card(p(`Ask the passenger to send you a new one. If you are worried about them, call ${config.emergency}.`, 'muted'), emergencyCall('danger'))]);
    }
    $('error').textContent = e.message;
    wait = 6000;
  }
  setTimeout(poll, wait);
}

try {
  map = createMap(await api('/v1/places'));
  $('map').append(map.node);
} catch { /* the words still work without a map */ }
poll();
