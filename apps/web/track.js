// Opened by someone the passenger trusts. The code stays after "#", so it is never in server logs.
import { $, api, card, h2, p, render, row } from '/common.js';
import { carBlock } from '/car.js';
import { createMap } from '/map.js';

const WORDS = {
  SEARCHING: 'Looking for a driver', ACCEPTED: 'Driver is on the way to them', ARRIVED: 'Driver is at the pickup point',
  IN_PROGRESS: 'On the trip', COMPLETED: 'Arrived', CANCELLED: 'Cancelled', NO_DRIVER: 'No driver found',
};
const code = location.hash.slice(1);
let map = null;

async function poll() {
  try {
    const t = await api('/v1/track', { headers: { 'x-track-code': code } });
    $('error').textContent = '';
    $('map').hidden = !t.position;
    if (t.position) {
      const car = { ...t.position, ref: 'car', vehicleClass: t.driver.vehicleClass, role: 'assigned', label: t.driver.plate };
      map.update({ vehicles: [car], me: car, phase: 'IDLE' });
    }
    render(JSON.stringify([t.state, t.driver]), () => [card(h2(WORDS[t.state]),
      row('From', t.from || 'Pickup'), row('To', t.to || 'Destination'),
      t.driver ? row('Driver', t.driver.name) : null, t.driver ? carBlock(t.driver) : null,
      p('If you are worried and cannot reach them, call 112 and give the plate number.', 'muted'))]);
    if (['COMPLETED', 'CANCELLED', 'NO_DRIVER'].includes(t.state)) return;
  } catch (e) {
    if (e.status === 404) {
      $('map').hidden = true;
      return render('invalid', () => [card(h2('This link does not work'), p('Ask the passenger to send you a new one. If you are worried about them, call 112.', 'muted'))]);
    }
    $('error').textContent = e.message;
  }
  setTimeout(poll, 3000);
}

map = createMap(await api('/v1/places'));
$('map').append(map.node);
poll();
