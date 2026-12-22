// Sounds, vibration and the spoken new-ride alert. Everything is made on the device: no sound files.
// Each person chooses per kind of alert; the choice stays on this device, apart for the passenger and driver apps.
export const TONES = { sunrise: 'Sunrise', marimba: 'Marimba', bells: 'Bells', classic: 'Classic', ping: 'Ping', pop: 'Pop', off: 'Off' };
export const LEVELS = { soft: 'Soft', normal: 'Normal', loud: 'Loud' };
export const BUZZES = { off: 'Off', short: 'Short', long: 'Long', pulse: 'Pulsing' };
const TYPES = {
  '/driver': {
    ride: { label: 'New ride requests', tone: 'sunrise', level: 'loud', buzz: 'long', voice: true },
    message: { label: 'Messages from passengers', tone: 'ping', level: 'normal', buzz: 'short' },
    call: { label: 'Incoming calls', tone: 'bells', level: 'loud', buzz: 'long' },
    trip: { label: 'Cancelled rides', tone: 'marimba', level: 'normal', buzz: 'pulse' },
    news: { label: 'News from Junction', tone: 'pop', level: 'soft', buzz: 'off' },
  },
  '/rider': {
    trip: { label: 'Ride updates', tone: 'marimba', level: 'normal', buzz: 'short' },
    message: { label: 'Messages from drivers', tone: 'ping', level: 'normal', buzz: 'short' },
    call: { label: 'Incoming calls', tone: 'bells', level: 'loud', buzz: 'long' },
    news: { label: 'News from Junction', tone: 'pop', level: 'soft', buzz: 'off' },
  },
};
const APP = globalThis.location?.pathname;
const KEY = `alerts:${APP}`;
export const alertTypes = () => TYPES[APP] ?? {};

const stored = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
// Only choices that still exist count, so an old or broken setting falls back to the usual one.
export function alertChoice(type) {
  const usual = alertTypes()[type];
  if (!usual) return { tone: 'off', level: 'normal', buzz: 'off', voice: false };
  const mine = stored()[type] ?? {};
  const pick = (name, list) => (Object.hasOwn(list, mine[name] ?? '') ? mine[name] : usual[name]);
  return { tone: pick('tone', TONES), level: pick('level', LEVELS), buzz: pick('buzz', BUZZES), voice: typeof mine.voice === 'boolean' ? mine.voice : !!usual.voice };
}
export function setChoice(type, change) {
  localStorage.setItem(KEY, JSON.stringify({ ...stored(), [type]: { ...alertChoice(type), ...change } }));
  share();
}
export function resetChoices() {
  localStorage.removeItem(KEY);
  share();
}
// The part that shows notifications while the app is closed cannot read localStorage, so it gets a copy.
const PATTERNS = { off: [], short: [180], long: [500, 180, 500], pulse: [120, 90, 120, 90, 120, 90, 320] };
async function share() {
  try {
    const choices = Object.fromEntries(Object.keys(alertTypes()).map((t) => [t, alertChoice(t)]).map(([t, c]) => [t, { silent: c.tone === 'off', vibrate: PATTERNS[c.buzz] }]));
    await (await caches.open('alerts')).put(`/alerts${APP}`, new Response(JSON.stringify(choices)));
  } catch { /* notifications then use the phone's own sound */ }
}
if (TYPES[APP]) {
  // The one switch there was before this page of choices.
  if (localStorage.getItem('requestSound') === 'off' && APP === '/driver') setChoice('ride', { tone: 'off', buzz: 'off', voice: false });
  localStorage.removeItem('requestSound');
  share();
}

// ---- making the sound ----
// Each tone: notes as [start, pitch], how long a note rings, and its overtones as [multiple, strength].
// The pitches sit where a small phone speaker is loudest, which is also why the overtones matter.
const SHAPES = {
  sunrise: { notes: [[0, 784], [0.13, 988], [0.26, 1175], [0.39, 1568], [0.75, 1175], [0.88, 1568]], ring: 0.7, over: [[1, 1], [2, 0.45], [3, 0.16]] },
  marimba: { notes: [[0, 784], [0.15, 1175], [0.3, 988], [0.45, 1568]], ring: 0.32, over: [[1, 1], [4, 0.22]] },
  bells: { notes: [[0, 1319], [0.32, 1047], [0.8, 1319], [1.12, 1047]], ring: 0.9, over: [[1, 1], [2, 0.5], [3, 0.2], [4.2, 0.08]] },
  classic: { notes: [[0, 660], [0.16, 880], [0.45, 660], [0.61, 880]], ring: 0.18, over: [[1, 1], [3, 0.11], [5, 0.04]] },
  ping: { notes: [[0, 880], [0.14, 1175]], ring: 0.35, over: [[1, 1], [2, 0.3]] },
  pop: { notes: [[0, 587], [0.08, 880]], ring: 0.12, over: [[1, 1]] },
};
const GAIN = { soft: 0.22, normal: 0.7, loud: 1.8 };
export const toneLength = (tone) => (SHAPES[tone] ? SHAPES[tone].notes.at(-1)[0] + SHAPES[tone].ring : 0);

// Schedules a tone on any audio context and returns the part to disconnect to cut it short.
export function playTone(ctx, tone, level, from = ctx.currentTime) {
  const shape = SHAPES[tone];
  if (!shape) return null;
  // Evens the notes out, so loud can be loud without crackling.
  const press = new DynamicsCompressorNode(ctx, { threshold: -20, knee: 12, ratio: 8, attack: 0.002, release: 0.12 });
  const out = new GainNode(ctx, { gain: GAIN[level] * 0.8 });
  press.connect(out).connect(ctx.destination);
  for (const [at, pitch] of shape.notes) {
    for (const [multiple, strength] of shape.over) {
      const start = from + at;
      const end = start + shape.ring / Math.sqrt(multiple); // overtones fade first, as on a real bell
      const note = new OscillatorNode(ctx, { frequency: pitch * multiple });
      const volume = new GainNode(ctx, { gain: 0.0001 });
      volume.gain.setValueAtTime(0.0001, start);
      volume.gain.exponentialRampToValueAtTime(0.45 * strength, start + 0.008);
      volume.gain.exponentialRampToValueAtTime(0.0001, end);
      note.connect(volume).connect(press);
      note.start(start);
      note.stop(end + 0.01);
    }
  }
  return out;
}

let audio = null;
let playing = null;
// Browsers allow sound only after the person has touched the page once.
export const alertReady = () => audio?.state === 'running';
export const canVibrate = () => 'vibrate' in navigator;
export const canSpeak = () => 'speechSynthesis' in globalThis;

function wake() {
  try {
    if (!audio) {
      audio = new AudioContext();
      if (canSpeak()) speechSynthesis.speak(new SpeechSynthesisUtterance('')); // iPhones allow speech only once it began with a touch
    }
    if (canSpeak()) speechSynthesis.getVoices(); // the list loads in the background the first time it is asked for
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* no sound on this device: the alert still shows on screen */ }
}
if (globalThis.document && TYPES[APP]) for (const type of ['pointerup', 'keydown']) document.addEventListener(type, wake);

function hush() {
  playing?.disconnect();
  playing = null;
}
function speak(words, level) {
  if (!canSpeak()) return;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('en'));
  const say = new SpeechSynthesisUtterance(words);
  // A voice that is on the phone answers at once, even with a poor connection.
  say.voice = voices.find((v) => v.localService && /NG|GB/.test(v.lang)) ?? voices.find((v) => v.localService) ?? voices[0] ?? null;
  say.lang = say.voice?.lang ?? 'en-GB';
  say.volume = { soft: 0.4, normal: 0.75, loud: 1 }[level];
  speechSynthesis.cancel();
  speechSynthesis.speak(say);
}

let speaking = null;
function sound(type, words) {
  const { tone, level, buzz, voice } = alertChoice(type);
  if (PATTERNS[buzz].length) navigator.vibrate?.(PATTERNS[buzz]);
  hush();
  if (tone !== 'off' && alertReady()) playing = playTone(audio, tone, level);
  clearTimeout(speaking);
  if (voice && words) speaking = setTimeout(() => speak(words, level), tone === 'off' ? 0 : toneLength(tone) * 1000);
}

// ---- alerts ----
let ringing = null; // { type, id, timer }: a request or a call waiting for an answer
const LASTS = { ride: 16_000, call: 40_000 }; // it ends by itself even if the connection drops

export function stopRing(type) {
  if (ringing?.type !== type) return;
  clearInterval(ringing.timer);
  clearTimeout(speaking);
  hush();
  if (canSpeak()) speechSynthesis.cancel();
  navigator.vibrate?.(0);
  ringing = null;
}
// Called on every refresh with what is waiting, or nothing.
export function ringFor(type, id, words) {
  if (!id) return stopRing(type);
  if (ringing?.type === type && ringing.id === id) return;
  if (ringing) stopRing(ringing.type);
  const { tone, voice } = alertChoice(type);
  const until = Date.now() + LASTS[type];
  const again = () => (Date.now() < until ? sound(type, words) : clearInterval(ringing?.timer));
  ringing = { type, id, timer: setInterval(again, toneLength(tone) * 1000 + (voice && words ? 2200 : 900)) };
  again();
}
// One sound for something that needs no answer. It never talks over a waiting request or call.
export function alertOnce(type) {
  if (!ringing) sound(type);
}
export const RIDE_WORDS = 'You have a new ride';
export function tryAlert(type) {
  wake();
  // The first touch may still be opening the sound.
  Promise.resolve(audio?.resume?.()).then(() => sound(type, type === 'ride' ? RIDE_WORDS : '')).catch(() => {});
}
