// The launch screen. It runs before the page is drawn, so the page never flashes first.
// The three roads of the logo race in from the edges of the screen and meet; the dark screen then
// closes into the logo on the page, or into the first welcome screen for someone new.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const read = (store, key) => { try { return globalThis[store].getItem(key); } catch { return 'blocked'; } };
  const again = location.search === '?welcome'; // to look at it once more
  const known = ['welcomed', 'rider', 'driver', 'company'].some((key) => read('localStorage', key));
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; // installed: they have met us already
  const first = again || (!known && !app && ['/', '/rider'].includes(location.pathname) && !location.hash && !location.search);
  // Once each time the app is opened, and never in the way of someone coming for a message or back from paying.
  if (!first && (read('sessionStorage', 'launched') || location.hash || location.search)) return;
  try { sessionStorage.setItem('launched', '1'); } catch { /* shown again next time */ }

  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pace = known && !again ? 0.55 : 1; // quicker for people who have seen it
  const make = (tag, attrs) => {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const screen = document.createElement('div');
  screen.className = 'launch';
  screen.setAttribute('aria-hidden', 'true');
  const mark = make('svg', { viewBox: '0 0 34 34', class: 'launchmark' });
  const word = document.createElement('span');
  word.className = 'launchword';
  word.textContent = 'Junction';
  // Each road: where it ends in the logo, as a step from the meeting point at 17,16.
  const reach = (Math.max(innerWidth, innerHeight) / 84) * 34;
  const roads = [[-9, 9], [9, 9], [0, -8]].map(([x, y]) => {
    const arm = Math.hypot(x, y);
    const length = Math.max(reach, arm * 2);
    const road = make('path', { d: `M${17 + (x / arm) * length} ${16 + (y / arm) * length} L17 16`, 'stroke-dasharray': `${arm} ${length * 2}`, 'stroke-dashoffset': arm - length });
    return { road, arm, length };
  });
  const ring = make('circle', { cx: 17, cy: 16, r: 6, class: 'ring' });
  const dot = make('circle', { cx: 17, cy: 16, r: 3.4, class: 'dot' });
  mark.append(...roads.map((x) => x.road), ring, dot);
  screen.append(mark, word);
  document.documentElement.append(screen);
  // The phone's own bar matches the screen while it is up. The first such mark on a page is the one used.
  const bar = document.createElement('meta');
  bar.name = 'theme-color';
  bar.content = '#0e1512';
  document.head.prepend(bar);
  const gone = () => { screen.remove(); bar.remove(); };

  const run = (node, frames, options) => node.animate(frames, { fill: 'both', ...options, duration: options.duration * pace, delay: (options.delay ?? 0) * pace }).finished;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const land = 'cubic-bezier(.16,.84,.3,1)';
  const spring = 'cubic-bezier(.3,1.7,.5,1)';

  async function intro() {
    if (still) return wait(600);
    const shift = (screen.clientWidth - mark.getBoundingClientRect().width) / 2 - mark.getBoundingClientRect().left;
    mark.style.translate = `${shift}px 0`;
    roads.forEach(({ road, arm, length }, i) => run(road, [
      { strokeDasharray: `${arm * 3} ${length * 2}`, strokeDashoffset: arm * 3 },
      { strokeDasharray: `${arm} ${length * 2}`, strokeDashoffset: arm - length },
    ], { duration: 620, delay: 60 + i * 90, easing: land }));
    run(dot, [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], { duration: 380, delay: 520, easing: spring });
    run(ring, [{ transform: 'scale(.4)', opacity: 0 }, { opacity: 0.9, offset: 0.08 }, { transform: 'scale(4.5)', opacity: 0 }], { duration: 700, delay: 560, easing: 'ease-out' });
    run(mark, [{ translate: `${shift}px 0` }, { translate: '0 0' }], { duration: 460, delay: 860, easing: land });
    await run(word, [{ opacity: 0, clipPath: 'inset(-20% 100% -20% 0)', transform: 'translateX(-14px)' }, { opacity: 1, clipPath: 'inset(-20% -5% -20% 0)', transform: 'none' }], { duration: 460, delay: 900, easing: land });
    mark.style.translate = '';
    await wait(320 * pace);
  }

  // Closes the dark screen into a box on the page, with the logo landing on the one drawn there.
  async function leave(box, logo) {
    const seen = (node) => node?.getClientRects().length && node.getBoundingClientRect();
    const to = seen(logo);
    const hole = seen(box);
    if (still || !to || !hole) {
      await screen.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'both' }).finished;
      return gone();
    }
    const from = mark.getBoundingClientRect();
    const round = getComputedStyle(box).borderRadius;
    const corner = box === logo ? `${(to.width * 10) / 34}px` : round;
    run(word, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 });
    run(mark, [{ transform: 'none' }, { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})` }], { duration: 560, easing: 'cubic-bezier(.6,0,.15,1)' });
    await run(screen, [{ clipPath: 'inset(0 0 0 0 round 0)' }, { clipPath: `inset(${hole.top}px ${innerWidth - hole.right}px ${innerHeight - hole.bottom}px ${hole.left}px round ${corner})` }], { duration: 560, easing: 'cubic-bezier(.6,0,.15,1)' });
    await run(screen, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 });
    gone();
  }

  const loaded = new Promise((done) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', done, { once: true }) : done()));
  // A touch moves on at once.
  const touched = new Promise((done) => screen.addEventListener('pointerdown', done, { once: true }));
  const welcome = first ? import('/welcome.js').catch(() => null) : null;
  (async () => {
    await Promise.race([intro(), touched]);
    await loaded;
    const page = (await welcome)?.welcome({ all: location.pathname === '/' });
    if (page) await leave(page.panel, page.logo);
    else {
      const logo = document.querySelector('.brand svg');
      await leave(logo, logo);
    }
    page?.start();
  })().catch(gone);
})();
