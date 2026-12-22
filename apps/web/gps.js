// Where this phone is. Nothing is asked for until the person starts something that needs it.
import { api } from '/common.js';

const has = () => 'geolocation' in navigator;
const read = (pos) => ({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
const OPTIONS = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 5000 };

export const WHY = {
  off: 'Location is switched off for Junction. Turn it on in your phone’s settings, then try again.',
  none: 'We could not find where you are. Go near a window or outside, and try again.',
  outside: 'You are outside the area Junction covers today, which is Abuja.',
};

const problem = (e) => Object.assign(new Error(e?.code === 1 ? WHY.off : WHY.none), { kind: e?.code === 1 ? 'off' : 'none' });

// The address of this phone right now, or an error that says what to do.
export async function whereAmI() {
  if (!has()) throw problem({ code: 1 });
  const point = await new Promise((done, fail) => { navigator.geolocation.getCurrentPosition((pos) => done(read(pos)), (e) => fail(problem(e)), OPTIONS); });
  const here = await api(`/v1/places/at?lat=${point.lat}&lng=${point.lng}`);
  if (!here.inArea) throw Object.assign(new Error(WHY.outside), { kind: 'outside' });
  return here;
}

// True if they already said yes, so asking shows no question.
export const allowed = async () => {
  try { return has() && (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted'; } catch { return false; }
};

const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111_320, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

// Follows the phone. onMove gets a point when it has moved, and at least every 15 seconds.
export function follow(onMove, onLost) {
  if (!has()) { onLost(problem({ code: 1 })); return () => {}; }
  let sent = null;
  let at = 0;
  let later = null;
  const send = (point) => { clearTimeout(later); later = null; sent = point; at = Date.now(); onMove(point); };
  const id = navigator.geolocation.watchPosition((pos) => {
    const point = read(pos);
    if (point.accuracy > 250) return; // a guess from a mast, not a place on a street
    if (sent && metres(sent, point) < 12 && Date.now() - at < 15_000) return;
    // Not more often than every two seconds, but the newest place always goes out.
    clearTimeout(later);
    const wait = sent ? 2000 - (Date.now() - at) : 0;
    if (wait > 0) later = setTimeout(() => send(point), wait);
    else send(point);
  }, (e) => { if (e.code !== 3) onLost(problem(e)); }, OPTIONS);
  return () => { clearTimeout(later); navigator.geolocation.clearWatch(id); };
}

// Keeps the screen lit while someone is driving to a passenger or on a trip.
let lock = null;
let wanted = false;
async function hold() {
  if (!wanted || lock || document.hidden || !navigator.wakeLock) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
  } catch { lock = null; }
}
document.addEventListener('visibilitychange', hold);
export function keepAwake(on) {
  wanted = on;
  if (on) hold();
  else { lock?.release(); lock = null; }
}
