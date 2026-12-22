// What Junction is, in a few screens, for someone who has never opened it.
// One junction stays in place and each screen tells its part of the story on it.
import { el } from '/common.js';
import { car3d, s } from '/car3d.js';

const X = 180;
const Y = 165;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Every scene is drawn as it ends; the movement only leads up to it.
const move = (node, frames, options) => { if (!still) node.animate(frames, { fill: 'backwards', easing: 'cubic-bezier(.2,.8,.25,1)', ...options }); return node; };
const from = (node, x, y, delay = 0, duration = 1100) => move(node, [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], { delay, duration });
const pop = (node, delay) => move(node, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { delay, duration: 320, easing: 'cubic-bezier(.3,1.6,.5,1)' });

const car = (color, heading, x, y, size = 1.55, vehicleClass = 'economy') => s('g', {}, s('g', { transform: `translate(${x} ${y}) scale(${size})` }, car3d({ vehicleClass, color }, heading)));
const route = (d, delay, duration = 700) => move(s('path', { d, class: 'way', pathLength: 1 }), [{ strokeDasharray: '1 1', strokeDashoffset: 1 }, { strokeDasharray: '1 1', strokeDashoffset: 0 }], { delay, duration });
const stop = (x, y) => s('circle', { cx: x, cy: y, r: 9, class: 'stop' });
const person = (x, y, kind) => s('g', { class: `person ${kind}` }, s('path', { d: `M${x - 11} ${y + 20}a11 13 0 0 1 22 0z` }), s('circle', { cx: x, cy: y - 2, r: 8 }));
// A small label over the drawing. Its place is in the drawing's own units.
const chip = (x, y, className, ...children) => el('span', { className: `scenechip ${className}`, style: `left:${(x / 360) * 100}%;top:${(y / 300) * 100}%` }, ...children);

const SCREENS = [
  {
    title: 'One request. Every car nearby.',
    text: 'Junction looks across many car companies and asks the nearest driver first.',
    draw: () => ({
      road: [
        route(`M${X - 62} ${Y + 62} L${X} ${Y}`, 1150, 420),
        from(car('Blue', 200, X, Y - 92), 0, -190, 120),
        from(car('White', 300, X + 96, Y + 90), 170, 170, 240),
        from(car('Yellow', 60, X - 92, Y + 88), -170, 170, 0),
        s('circle', { cx: X, cy: Y, r: 15, class: 'here' }), s('circle', { cx: X, cy: Y, r: 5.5, class: 'heredot' }),
      ],
      chips: [pop(chip(X - 118, Y + 22, 'lime', '2 min away'), 1500)],
    }),
  },
  {
    title: 'Same route? Share the car.',
    text: 'Book one seat and pay less. Get in and out at your own junction.',
    draw: () => ({
      road: [
        route(`M${X - 130} ${Y + 130} L${X} ${Y} L${X} ${Y - 190}`, 0, 1000),
        stop(X - 84, Y + 84), stop(X, Y),
        pop(person(X - 118, Y + 58, 'blue'), 150), pop(person(X + 34, Y - 8, 'green'), 300),
        move(car('Yellow', 20, X, Y - 74), [
          { transform: 'translate(-190px, 264px)', easing: 'cubic-bezier(.3,.6,.4,1)' }, { transform: 'translate(-40px, 114px)', offset: 0.5, easing: 'ease-in-out' }, { transform: 'none' }], { duration: 2000, delay: 350 }),
      ],
      chips: [pop(chip(X - 86, Y + 118, '', 'Ada gets in here'), 900), pop(chip(X + 88, Y + 34, '', 'You get in here'), 1500)],
    }),
  },
  {
    title: 'Know who is coming.',
    text: 'Checked drivers, a PIN that starts the ride, and SOS all the way.',
    draw: () => ({
      road: [from(car('White', 60, X, Y + 6, 2.7), -260, 260, 0, 1000)],
      chips: [
        pop(chip(X + 4, Y + 82, 'plate', 'ABJ-771-QA'), 850), pop(chip(X - 96, Y - 76, 'lime', 'Driver checked'), 1050),
        pop(chip(X + 100, Y - 60, '', 'Your PIN ', el('b', { textContent: '4084' })), 1250), pop(chip(X + 116, Y + 58, 'red', 'SOS'), 1450)],
    }),
  },
  {
    title: 'Drive, or own cars? Earn here.',
    text: 'See what you keep before you accept. No car yet? Find one to rent or own.',
    homeOnly: true,
    draw: () => ({
      road: [
        from(car('White', 300, X + 96, Y + 90), 190, 190, 250), from(car('Blue', 200, X, Y - 92), 0, -200, 350),
        from(car('Yellow', 60, X - 70, Y + 66, 1.9), -200, 200, 0),
      ],
      chips: [pop(chip(X - 66, Y - 6, 'lime', 'New ride · you keep ₦3,200'), 1000), pop(chip(X + 76, Y + 128, '', 'Your car, earning'), 1300)],
    }),
  },
];

const ground = () => {
  const lines = [[-420, 420], [420, 420], [0, -420]].map(([x, y]) => `M${X + x} ${Y + y} L${X} ${Y}`).join(' ');
  return [s('path', { d: lines, class: 'tarmac' }), s('path', { d: lines, class: 'dashes' })];
};

export function welcome({ all }) {
  const screens = SCREENS.filter((x) => all || !x.homeOnly);
  let at = 0;
  const layer = s('g', {});
  const chips = el('div', { className: 'scenechips' });
  const logo = s('svg', { viewBox: '0 0 34 34', 'aria-hidden': 'true' },
    s('path', { d: 'M8 25 17 16 17 8M26 25 17 16', fill: 'none', stroke: '#c6f432', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }), s('circle', { cx: 17, cy: 16, r: 3.4, fill: '#fff' }));
  const skip = el('button', { type: 'button', className: 'skip', textContent: 'Skip', onclick: () => done() });
  const panel = el('div', { className: 'scene' },
    el('div', { className: 'scenebox', ariaHidden: 'true' }, s('svg', { viewBox: '0 0 360 300' }, ...ground(), layer), chips),
    el('div', { className: 'scenehead' }, el('span', { className: 'brand' }, logo, 'Junction'), skip));
  const title = el('h1', { tabIndex: -1 });
  const text = el('p', { className: 'lead' });
  const dots = screens.map((x, i) => el('button', { type: 'button', ariaLabel: `Screen ${i + 1} of ${screens.length}`, onclick: () => go(i) }));
  const next = el('button', { type: 'button', className: 'primary', onclick: () => (at === screens.length - 1 ? done() : go(at + 1)) });
  const words = el('div', { className: 'welcomewords' }, title, text);
  const page = el('div', { className: 'welcome', role: 'dialog', ariaModal: 'true', ariaLabel: 'Welcome to Junction' }, panel,
    el('div', { className: 'welcomebody' }, words, el('div', { className: 'welcomefoot' }, el('div', { className: 'welcomedots' }, ...dots), next)));

  // On a narrow phone a label near the side moves in, so its words are never cut.
  function keepIn() {
    const box = panel.getBoundingClientRect();
    const wide = chips.getBoundingClientRect();
    for (const c of chips.children) {
      const half = c.offsetWidth / 2 + 8;
      const x = wide.left + (parseFloat(c.style.left) / 100) * wide.width;
      c.style.marginLeft = `${Math.min(Math.max(x, box.left + half), box.right - half) - x}px`;
    }
  }
  function show(play) {
    const { title: heading, text: line, draw } = screens[at];
    title.textContent = heading;
    text.textContent = line;
    dots.forEach((b, i) => b.setAttribute('aria-current', i === at ? 'step' : 'false'));
    next.textContent = at < screens.length - 1 ? 'Next' : 'Get started';
    skip.style.visibility = at === screens.length - 1 ? 'hidden' : '';
    const scene = play ? draw() : { road: [], chips: [] };
    layer.replaceChildren(...scene.road);
    chips.replaceChildren(...scene.chips);
    keepIn();
  }
  function go(i) {
    if (i < 0 || i >= screens.length || i === at) return;
    const side = i > at ? 24 : -24;
    at = i;
    show(true);
    move(words, [{ opacity: 0, transform: `translateX(${side}px)` }, { opacity: 1, transform: 'none' }], { duration: 320 });
    title.focus({ preventScroll: true }); // so a screen reader reads the new screen
  }
  const main = document.querySelector('main');
  const keys = (e) => {
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1 }[e.key];
    if (to != null) go(to);
    if (e.key === 'Escape') done();
  };
  function done() {
    try { localStorage.setItem('welcomed', '1'); } catch { /* shown again next time */ }
    if (location.search === '?welcome') history.replaceState(null, '', location.pathname);
    document.removeEventListener('keydown', keys);
    main.inert = false;
    const out = still ? null : page.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-16px)' }], { duration: 240, easing: 'ease-in', fill: 'both' });
    (out?.finished ?? Promise.resolve()).then(() => page.remove());
    if (location.pathname === '/') document.querySelector('.roles a')?.focus({ preventScroll: true, focusVisible: false });
  }
  // Swiping, as people expect from screens like these.
  let startX = null;
  page.addEventListener('pointerdown', (e) => { startX = e.clientX; });
  page.addEventListener('pointerup', (e) => {
    const gone = startX == null ? 0 : e.clientX - startX;
    startX = null;
    if (Math.abs(gone) > 50) go(at + (gone < 0 ? 1 : -1));
  });
  document.addEventListener('keydown', keys);
  new ResizeObserver(keepIn).observe(panel);
  main.inert = true;
  show(false);
  document.body.append(page);
  return { panel, logo, start() { show(true); title.focus({ preventScroll: true }); } };
}
