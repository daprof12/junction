// Rings and vibrates while a new request waits for an answer.
const KEY = 'requestSound';
const RINGS = 10; // a request lasts 15 seconds, so this ends by itself even if the connection drops
let audio = null;
let current = null; // the request being rung for
let timer = null;

export const alertOn = () => localStorage.getItem(KEY) !== 'off';
// Browsers allow sound only after the person has touched the page once.
export const alertReady = () => audio?.state === 'running';

function wake() {
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  } catch { /* no sound on this device: the request still shows on screen */ }
}
for (const type of ['pointerup', 'keydown']) document.addEventListener(type, wake);

// Two rising notes, twice.
function ring() {
  navigator.vibrate?.([250, 120, 250]);
  if (!alertReady()) return;
  for (const [at, pitch] of [[0, 660], [0.16, 880], [0.45, 660], [0.61, 880]]) {
    const start = audio.currentTime + at;
    const note = audio.createOscillator();
    const volume = audio.createGain();
    note.type = 'triangle';
    note.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.5, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
    note.connect(volume).connect(audio.destination);
    note.start(start);
    note.stop(start + 0.16);
  }
}

function silence() {
  clearInterval(timer);
  timer = null;
  navigator.vibrate?.(0);
}

// Called on every refresh with the waiting request, or nothing.
export function alertFor(id) {
  if ((id ?? null) === current) return;
  if (timer) silence();
  current = id ?? null;
  if (!current || !alertOn()) return;
  let left = RINGS;
  const again = () => {
    ring();
    left -= 1;
    if (!left) silence();
  };
  timer = setInterval(again, 1500);
  again();
}

export function setAlert(on) {
  localStorage.setItem(KEY, on ? 'on' : 'off');
  if (!on) return silence();
  wake();
  ring(); // so they hear what to listen for
}
