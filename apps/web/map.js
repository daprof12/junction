// The live map: real streets (streets.js) with the cars, pins and routes on top, and a camera that
// follows whatever the person is waiting for until they move the map themselves.
import { el } from '/common.js';
import { carCanvas } from '/car3d.js';
import { icon } from '/icons.js';
import { createStreets, onWay, pathOf, place, spotAt, wayBetween, world } from '/streets.js';

const SVG = 'http://www.w3.org/2000/svg';
const NEAR = 1000; // the closest zoom, in pixels per km
const WIDE = 5;
const MOVE_MS = 1100; // positions arrive every second

export const straightKm = (a, b) => { const [p, q] = [world(a), world(b)]; return Math.hypot(p[0] - q[0], p[1] - q[1]); };
// A quick estimate for lists of cars. Anything a person books or waits for uses the real way.
export const roadKm = (a, b) => straightKm(a, b) * 1.35;
export const minutes = (km) => Math.max(1, Math.round((km / 32) * 60));
export const distanceText = (km) => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`);

const s = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const set = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) if (node.getAttribute(k) !== String(v)) node.setAttribute(k, v); };
const show = (node, on) => set(node, { visibility: on ? 'visible' : 'hidden' });
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const VOICE = 'voice'; // spoken directions, remembered on this phone

export function createMap(places, { onSelect, guide = false } = {}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let [W, H] = [400, 340];

  // ---- what is drawn ----
  const streets = createStreets(() => { note.hidden = false; });
  const stroke = { 'vector-effect': 'non-scaling-stroke', fill: 'none' };
  const plan = [s('path', { class: 'm-way edge', ...stroke }), s('path', { class: 'm-way plan', ...stroke })]; // the trip as booked
  const main = [s('path', { class: 'm-way edge', ...stroke }), s('path', { class: 'm-way', ...stroke })]; // what is left to drive now
  const link = s('path', { class: 'm-link', ...stroke }); // a driver being asked
  const ground = s('g', {}, ...plan, ...main, link); // drawn in kilometres, moved with the camera
  const radius = s('circle', { class: 'm-radius' });
  const pulses = [0, 1, 2].map((i) => s('circle', { class: `m-pulse p${i}`, r: 40 }));
  const radar = s('g', {}, ...pulses);
  const pin = (kind, letter) => {
    const text = s('text', { class: 'm-pin-text', 'text-anchor': 'middle', y: -19 });
    text.textContent = letter;
    const drop = s('g', { class: 'm-drop' }, s('path', { d: 'M0 0C-3-7-12-12-12-23a12 12 0 0 1 24 0C12-12 3-7 0 0z' }), s('circle', { cy: -23, r: 8 }), text);
    return s('g', { class: `m-pin ${kind}` }, s('ellipse', { class: 'm-foot', rx: 5, ry: 2 }), drop);
  };
  const pickupPin = pin('from', 'A');
  const dropPin = pin('to', 'B');
  const alertPin = pin('alert', '!');
  const carLayer = el('div', { className: 'm-cars' }); // pictures, so they are not part of the drawing
  const stopLayer = s('g');
  const tagText = s('text', { 'text-anchor': 'middle', y: 4.5 });
  const tagBox = s('rect', { rx: 12, height: 24, y: -12 });
  const tag = s('g', { class: 'm-tag' }, tagBox, tagText);
  const pickerText = s('text', { 'text-anchor': 'middle', y: -36 });
  const picker = s('g', { class: 'm-picker', visibility: 'hidden' },
    s('ellipse', { rx: 6, ry: 2.5 }), s('g', { class: 'm-lift' }, s('line', { x1: 0, y1: 0, x2: 0, y2: -26 }), s('circle', { cy: -40, r: 14 }), pickerText));
  const under = s('svg', { 'aria-hidden': 'true' }, radius, radar, ground, pickupPin, dropPin, stopLayer);
  const over = s('svg', { 'aria-hidden': 'true' }, alertPin, tag, picker);
  const root = el('div', { className: 'livemap', tabIndex: 0 }, under, carLayer, over);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Live map of vehicles');

  // ---- state ----
  const camera = { x: 0, y: 0, z: 40 };
  let target = { ...camera };
  let manual = false; // the person moved the map
  let whole = false; // a driver looking at the whole route instead of the road ahead
  let picking = null; // { kind, start, onSettle }
  let state = { vehicles: [] };
  let phaseKey = '';
  let placed = false;
  const cars = new Map(); // ref -> what is on screen
  const ways = { plan: null, main: null, link: null, stops: [] }; // each { key, way, drawnAt }

  const project = ([x, y]) => [W / 2 + (x - camera.x) * camera.z, H / 2 + (y - camera.y) * camera.z];
  const screen = (p) => project(world(p));

  // ---- the camera ----
  const pads = () => (guide && ways.main?.way?.real ? { t: 128, r: 60, b: 44, l: 44 } : W > 620 ? { t: 60, r: 70, b: 48, l: 60 } : { t: 64, r: 62, b: 56, l: 44 });
  function frameFor(spots, extra = 0) {
    const xs = spots.map((q) => q[0]);
    const ys = spots.map((q) => q[1]);
    const [w, e, n, so] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const pad = pads();
    const [iw, ih] = [Math.max(80, W - pad.l - pad.r - extra * 2), Math.max(80, H - pad.t - pad.b - extra * 2)];
    const z = clamp(Math.min(iw / Math.max(e - w, 0.35), ih / Math.max(so - n, 0.35)), WIDE, 420);
    return { x: (w + e) / 2 + (pad.r - pad.l) / 2 / z, y: (n + so) / 2 + (pad.b - pad.t) / 2 / z, z };
  }
  const bend = (entry, from = 0) => (entry?.way ? entry.way.line.filter((_, i) => entry.way.at[i] >= from) : []);

  // What the camera should show depends on what the person is waiting for.
  function focus() {
    const { phase, pickup, dropoff, candidate, driver, me } = state;
    const moving = driver ?? me;
    const w = (list) => list.filter(Boolean).map(world);
    if (state.stops?.length) return frameFor([...w(moving ? [moving, ...state.stops] : state.stops), ...ways.stops.flatMap((x) => bend(x))]);
    if (phase === 'SEARCHING') return candidate ? frameFor([...w([pickup, candidate]), ...bend(ways.link)], 20) : { ...frameFor(w([pickup])), z: 130 };
    if (phase === 'OFFER') return frameFor([...w([pickup, dropoff, me]), ...bend(ways.plan)]);
    if (phase === 'ACCEPTED' && moving) return frameFor([...w([pickup, moving]), ...bend(ways.main, ways.main?.along)], 10);
    if (phase === 'ARRIVED') return { ...frameFor(w([pickup])), z: 380 };
    if (phase === 'IN_PROGRESS' && moving) return frameFor([...w([moving, dropoff]), ...bend(ways.main, ways.main?.along)]);
    // Browsing: stay close to the pickup so nearby vehicles are easy to see.
    if (phase === 'BROWSE') {
      const near = state.vehicles.filter((v) => !v.dim && straightKm(v, pickup) < 2.6);
      const f = frameFor(w([pickup, ...near]));
      return { ...f, z: Math.min(f.z, 190) };
    }
    if (phase === 'SOS') return frameFor(w([state.alert, ...state.vehicles, pickup, dropoff]));
    if (pickup && dropoff) return frameFor([...w([pickup, dropoff]), ...bend(ways.plan)]);
    if (me) return { ...frameFor(w([me])), z: 170 };
    // The desk has no pickup of its own, so it frames the vehicles.
    if (!pickup && state.vehicles.length) return frameFor(w(state.vehicles));
    return frameFor(w(places));
  }
  const following = () => guide && !whole && !manual && ways.main?.way?.real && ['ACCEPTED', 'IN_PROGRESS'].includes(state.phase);

  // ---- routes ----
  const spotKey = (p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
  // Keeps the way in a slot up to date. The old one stays on screen until the new one is here.
  function want(slot, key, from, to, after) {
    const now = ways[slot];
    if (now?.key === key) return;
    ways[slot] = { key, way: null, along: 0, askedAt: performance.now() };
    wayBetween(from, to).then((way) => {
      if (ways[slot]?.key !== key) return;
      Object.assign(ways[slot], { way, shownAt: performance.now() });
      after?.();
      if (!manual) target = focus();
    }).catch(() => { if (ways[slot]?.key === key) ways[slot] = null; });
  }

  function planRoutes(time) {
    const { phase, pickup, dropoff, candidate } = state;
    const trip = pickup && dropoff && !['BROWSE', 'ARRIVED', 'SOS', 'SEARCHING'].includes(phase) && !state.stops?.length;
    if (trip) want('plan', `${spotKey(pickup)}>${spotKey(dropoff)}`, pickup, dropoff);
    else ways.plan = null;
    if (phase === 'SEARCHING' && candidate) want('link', `${candidate.ref}>${spotKey(pickup)}`, candidate, pickup);
    else ways.link = null;
    const mover = state.driver ?? state.me;
    const goal = phase === 'IN_PROGRESS' ? dropoff : ['ACCEPTED', 'OFFER'].includes(phase) ? pickup : null;
    if (mover && goal && !state.stops?.length) {
      const key = `${mover.ref}>${spotKey(goal)}`;
      const entry = ways.main;
      if (entry?.goal !== key) {
        want('main', `${key}:0`, mover, goal);
        Object.assign(ways.main, { goal: key, turn: 0 });
      } else if (entry.way) {
        const hit = onWay(entry.way, world(mover));
        // Off the route for good: work out a new one from here.
        if (hit.side > 0.09 && entry.way.real && time - entry.askedAt > 4000) {
          const { turn, way } = entry;
          want('main', `${key}:${turn + 1}`, mover, goal);
          Object.assign(ways.main, { goal: key, turn: turn + 1, way, along: hit.along });
        } else entry.along = hit.side > 0.09 ? entry.along : hit.along;
      }
    } else ways.main = null;
    // Shared rides and round trips: from stop to stop, in order.
    const stops = state.stops ?? [];
    const legs = stops.map((to, i) => [i ? stops[i - 1] : mover, to]).filter(([from]) => from);
    ways.stops.length = legs.length;
    legs.forEach(([from, to], i) => {
      const key = `${i && mover ? spotKey(from) : from === mover ? mover.ref : spotKey(from)}>${spotKey(to)}`;
      const entry = ways.stops[i];
      const first = from === mover;
      if (entry?.key === key) {
        if (first && entry.way) {
          const hit = onWay(entry.way, world(mover));
          if (hit.side < 0.09) { entry.along = hit.along; return; }
          if (time - entry.askedAt < 4000) return;
        } else return;
      }
      const made = { key, way: entry?.key === key ? entry.way : null, along: 0, askedAt: time };
      ways.stops[i] = made;
      wayBetween(from, to).then((way) => { made.way = way; made.along = 0; made.shownAt = performance.now(); if (!manual) target = focus(); }).catch(() => {});
    });
  }

  // ---- cars ----
  function carNode(v) {
    const art = carCanvas(v, { width: 62, heading: 115, className: 'm-art', sharp: 3 });
    const node = el('div', { className: 'm-car' }, el('i', { className: 'm-ring' }), art.node);
    art.node.setAttribute('role', 'presentation');
    node.setAttribute('role', 'button');
    const choose = () => { if (!moved && onSelect) { navigator.vibrate?.(8); onSelect(cars.get(v.ref).data); } };
    node.addEventListener('click', choose);
    node.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect?.(cars.get(v.ref).data)));
    carLayer.append(node);
    return { node, art, drawn: '', heading: null, from: world(v), to: world(v), started: 0 };
  }

  // Where a car is on screen now. One that follows a route goes round its corners.
  const at = (car, time) => {
    const t = still.matches ? 1 : Math.min(1, (time - car.started) / MOVE_MS);
    if (car.run) return spotAt(car.run.way, car.run.from + (car.run.to - car.run.from) * t);
    return { x: car.from[0] + (car.to[0] - car.from[0]) * t, y: car.from[1] + (car.to[1] - car.from[1]) * t };
  };

  function dress(car) {
    const v = car.data;
    // Drawn again only when what it looks like changes. A car not yet seen moving is shown side on.
    const view = Math.round((car.heading ?? 115) / 6) * 6;
    const look = `${v.vehicleClass}:${v.model}:${v.color}:${v.brand?.name}:${v.brand?.color}:${v.brand?.logo}:${v.brand?.livery}:${view}`;
    if (look === car.drawn) return;
    car.art.look({ vehicle: v, heading: view });
    car.drawn = look;
  }

  function update(next) {
    state = { vehicles: [], ...next };
    const key = `${state.phase}:${state.candidate?.ref ?? ''}:${state.pickup?.lat},${state.pickup?.lng}:${state.dropoff?.lat},${state.dropoff?.lng}:${state.stops?.length ?? 0}`;
    if (key !== phaseKey && !picking) { phaseKey = key; manual = false; }
    const time = performance.now();
    planRoutes(time);
    const mover = (state.driver ?? state.me)?.ref;
    const seen = new Set();
    for (const v of state.vehicles) {
      seen.add(v.ref);
      let car = cars.get(v.ref);
      if (!car) { car = carNode(v); cars.set(v.ref, car); }
      const now = at(car, time);
      const to = world(v);
      const [dx, dy] = [to[0] - now.x, to[1] - now.y];
      const gone = Math.hypot(dx, dy);
      const way = v.ref === mover ? (ways.main?.way ?? ways.stops[0]?.way) : null;
      car.run = null;
      if (way?.real && gone > 0.003) {
        const [a, b] = [onWay(way, [now.x, now.y]), onWay(way, to)];
        if (a.side < 0.06 && b.side < 0.06 && b.along > a.along) car.run = { way, from: a.along, to: b.along };
      }
      if (!car.run && gone > 0.012) car.heading = (Math.atan2(dx, -dy) * 180) / Math.PI;
      // A car that has jumped a long way is put there; sliding across the city would look like flying.
      const far = gone > 3 && !car.run;
      Object.assign(car, { from: far ? to : [now.x, now.y], to, started: time, data: v });
      // Before it has moved, the car of this ride already faces the way it will go.
      if (car.heading === null && way?.real) car.heading = spotAt(way, onWay(way, to).along, 0.12).heading;
      dress(car);
      set(car.node, { class: `m-car ${v.ev ? 'ev' : ''} ${v.role ?? ''} ${v.dim ? 'dim' : ''} ${v.ref === state.selected ? 'selected' : ''}`,
        'aria-label': v.label ?? v.vehicleClass, tabindex: v.dim || !onSelect ? -1 : 0 });
    }
    for (const [ref, car] of cars) {
      if (!seen.has(ref)) { car.node.remove(); cars.delete(ref); }
    }
    if (!manual) target = focus();
    if (!placed && node.isConnected && W) { Object.assign(camera, target); placed = true; }
    if (guide) directions();
    draw(time);
  }

  // ---- every frame ----
  function draw(time) {
    const ride = cars.get((state.driver ?? state.me)?.ref);
    const now = ride && at(ride, time);
    if (following() && now) {
      // The road ahead gets more room than the road behind.
      const z = clamp(420 - (ways.main.speed ?? 0) * 2.2, 230, 420);
      const turn = ((now.heading ?? ride.heading ?? 0) * Math.PI) / 180;
      target = { x: now.x + (Math.sin(turn) * 46) / z, y: now.y - (Math.cos(turn) * 34 + 34) / z, z };
    }
    if (fling) {
      target = { ...target, x: target.x - fling.x / camera.z, y: target.y - fling.y / camera.z };
      Object.assign(camera, { x: target.x, y: target.y });
      fling = Math.hypot(fling.x, fling.y) > 0.4 ? { x: fling.x * 0.93, y: fling.y * 0.93 } : null;
      if (!fling) settle();
    }
    const ease = still.matches || touch.size ? 1 : 0.11;
    camera.x += (target.x - camera.x) * ease;
    camera.y += (target.y - camera.y) * ease;
    camera.z *= (target.z / camera.z) ** ease;
    if (Math.abs(target.z / camera.z - 1) < 0.0005) camera.z = target.z;
    if (Math.hypot(target.x - camera.x, target.y - camera.y) * camera.z < 0.05) Object.assign(camera, { x: target.x, y: target.y });
    streets.frame(camera, time);
    ground.setAttribute('transform', `translate(${W / 2 - camera.x * camera.z},${H / 2 - camera.y * camera.z}) scale(${camera.z})`);

    const { phase, pickup, dropoff } = state;
    const movePin = (node, point) => {
      show(node, point);
      if (point) node.setAttribute('transform', `translate(${screen(point)})`);
    };
    movePin(pickupPin, picking?.kind === 'pickup' || state.stops?.length ? null : pickup);
    movePin(alertPin, state.alert);
    movePin(dropPin, phase === 'BROWSE' || picking?.kind === 'dropoff' || state.stops?.length ? null : dropoff);
    show(picker, picking);
    if (picking) picker.setAttribute('transform', `translate(${W / 2},${H / 2})`);

    show(radar, phase === 'SEARCHING');
    show(radius, phase === 'SEARCHING' && state.radiusKm);
    if (pickup) {
      const [x, y] = screen(pickup);
      for (const pulse of pulses) set(pulse, { cx: x, cy: y });
      set(radius, { cx: x, cy: y, r: ((state.radiusKm ?? 0) / 1.35) * camera.z });
    }

    // Far out, cars are drawn smaller so they do not hide the streets.
    const size = clamp((camera.z / 130) ** 0.4, 0.55, 1);
    for (const car of cars.values()) {
      const spot = at(car, time);
      if (car.run && spot.heading !== undefined) { car.heading = spot.heading; dress(car); }
      const [x, y] = project([spot.x, spot.y]);
      car.node.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${car.data.role ? Math.max(size, 0.85) : size})`;
    }

    drawWays(time, now);
    drawStops();
  }

  // A new route draws itself from start to finish. The part already driven fades.
  const grown = (entry, time) => (still.matches ? 1 : clamp((time - entry.shownAt) / 750, 0, 1) ** 0.6);
  function lay(nodes, entry, d) {
    for (const node of nodes) set(node, { d });
  }
  function drawWays(time, now) {
    const offer = state.phase === 'OFFER';
    const p = ways.plan;
    const quiet = !!ways.main && !offer; // under way: the booked trip stays in the background
    lay(plan, p, p?.way && !(quiet && state.phase === 'IN_PROGRESS') ? pathOf(p.way, 0, p.way.long * grown(p, time)) : '');
    set(plan[1], { class: `m-way plan ${quiet ? 'quiet' : ''}` });
    const m = ways.main ?? ways.stops[0];
    let d = '';
    if (m?.way) {
      const done = now && m.way.real ? onWay(m.way, [now.x, now.y]).along : 0;
      m.shownAlong = done;
      d = pathOf(m.way, done, done + (m.way.long - done) * grown(m, time));
    }
    const rest = ways.stops.slice(1).map((x) => (x?.way ? pathOf(x.way) : '')).join('');
    lay(main, m, d + rest);
    set(main[1], { class: `m-way ${offer ? 'approach' : ''}` });
    const l = ways.link;
    set(link, { d: l?.way ? pathOf(l.way) : '' });
    drawTag(now);
  }

  // How far and how long, on the map beside what it is about.
  let tagged = '';
  function drawTag(now) {
    const { phase } = state;
    let text = '';
    let spot = null;
    if (phase === 'SEARCHING' && ways.link?.way) {
      text = `${ways.link.way.minutes} min away`;
      spot = spotAt(ways.link.way, ways.link.way.long / 2);
    } else if (['ACCEPTED', 'IN_PROGRESS'].includes(phase) && ways.main?.way && now && !guide) {
      const left = ways.main.way.long - (ways.main.shownAlong ?? 0);
      const mins = Math.max(1, Math.round(ways.main.way.minutes * (left / (ways.main.way.long || 1))));
      text = `${mins} min · ${distanceText(left)}`;
      spot = now;
    } else if (phase === 'QUOTE' && ways.plan?.way) {
      text = `${ways.plan.way.minutes} min · ${distanceText(ways.plan.way.km)}`;
      spot = spotAt(ways.plan.way, ways.plan.way.long / 2);
    }
    show(tag, text);
    if (!text) return;
    if (text !== tagged) {
      tagged = text;
      tagText.textContent = text;
      const wide = (tagText.getComputedTextLength?.() || text.length * 7) + 22;
      set(tagBox, { width: wide, x: -wide / 2 });
      tag.halfWide = wide / 2;
    }
    const [x, y] = project([spot.x, spot.y]);
    const half = tag.halfWide ?? 40;
    tag.setAttribute('transform', `translate(${clamp(x, half + 8, W - half - (y < 300 ? 60 : 8)).toFixed(1)},${clamp(y - (spot === now ? 40 : 0), 22, H - 40).toFixed(1)})`);
  }

  // Passengers' pickup and drop-off points, numbered in the order to reach them.
  function drawStops() {
    const stops = state.stops ?? [];
    while (stopLayer.children.length > stops.length) stopLayer.lastChild.remove();
    stops.forEach((stop, i) => {
      const node = stopLayer.children[i] ?? stopLayer.appendChild(pin('from', ''));
      set(node, { class: `m-pin ${stop.type === 'pickup' ? 'from' : 'to'}` });
      const text = node.querySelector('text');
      if (text.textContent !== String(i + 1)) text.textContent = String(i + 1);
      const [x, y] = screen(stop);
      // Stops at the same place are fanned out so every number can be read.
      const same = stops.slice(0, i).filter((other) => straightKm(other, stop) * camera.z < 12).length;
      node.setAttribute('transform', `translate(${x + same * 26},${y})`);
    });
  }

  // ---- turn-by-turn directions, for drivers ----
  const bar = el('div', { className: 'turnbar', hidden: true });
  bar.setAttribute('role', 'status');
  let barKey = '';
  let saidKey = '';
  let aloud = localStorage.getItem(VOICE) !== 'off';
  function speak(text) {
    if (!aloud || !window.speechSynthesis || document.hidden) return;
    const words = new SpeechSynthesisUtterance(text);
    words.lang = 'en-NG';
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(words);
  }
  const spoken = (km) => (km < 0.95 ? `${Math.max(50, Math.round(km * 20) * 50)} metres` : `${km.toFixed(1).replace('.0', '')} kilometres`);
  function directions() {
    const entry = ways.main;
    const live = ['ACCEPTED', 'IN_PROGRESS'].includes(state.phase) && entry?.way?.real && !picking;
    bar.hidden = !live;
    node.classList.toggle('guiding', !!live);
    if (!live) { barKey = ''; return; }
    const { way, along } = entry;
    const next = way.steps.findIndex((x, i) => i && way.at[x.at] > along + 0.012);
    const step = way.steps[next < 0 ? way.steps.length - 1 : next];
    const left = Math.max(0, way.at[step.at] - along);
    const after = way.steps[next + 1];
    const total = Math.max(0, way.long - along);
    const mins = Math.max(1, Math.round((way.minutes * total) / (way.long || 1)));
    const far = left < 0.03 ? 'Now' : distanceText(left).replace(/^50 m$/, `${Math.max(10, Math.round(left * 100) * 10)} m`);
    const text = step.turn === 'arrive' ? (state.phase === 'ACCEPTED' ? 'Pickup point' : 'Drop-off point') : step.text;
    const key = `${far}|${text}|${mins}|${distanceText(total)}`;
    if (key !== barKey) {
      barKey = key;
      const eta = new Date(Date.now() + mins * 60_000).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
      bar.replaceChildren(el('span', { className: 'turnicon' }, icon(step.turn)),
        el('span', { className: 'turntext' }, el('strong', { textContent: far }), el('span', { textContent: text }),
          after && step.turn !== 'arrive' && way.at[after.at] - way.at[step.at] < 0.25 ? el('small', { textContent: `Then ${after.text.replace(/^./, (c) => c.toLowerCase())}` }) : null),
        el('span', { className: 'turneta' }, el('strong', { textContent: `${mins} min` }), el('span', { textContent: distanceText(total) }), el('span', { textContent: eta })));
    }
    // Said twice: on the way to the turn, and at it.
    const stage = left < 0.07 ? 'now' : left < 0.45 ? 'soon' : 'early';
    const say = `${entry.key}:${step.at}:${stage}`;
    if (say !== saidKey && stage !== 'early') {
      saidKey = say;
      speak(stage === 'now' ? text : `In ${spoken(left)}, ${text.replace(/^./, (c) => c.toLowerCase())}`);
    }
  }

  // ---- controls ----
  const control = (name, label, action) => {
    const b = el('button', { type: 'button', onclick: action }, icon(name));
    b.setAttribute('aria-label', label);
    b.title = label;
    return b;
  };
  const zoom = (factor, about) => {
    manual = !picking || manual;
    const z = clamp(target.z * factor, WIDE, NEAR);
    // Zooms about a point, so what is under the finger stays there.
    const [px, py] = about ?? [W / 2, H / 2];
    target = { x: target.x + (px - W / 2) * (1 / target.z - 1 / z), y: target.y + (py - H / 2) * (1 / target.z - 1 / z), z };
    if (picking) setTimeout(settle, 350);
    showLocate();
  };
  const locate = control('locate', 'Back to the live view', () => {
    if (picking) return centreOn(picking.start);
    manual = false;
    whole = false;
    target = focus();
    showLocate();
  });
  const showLocate = () => { node.classList.toggle('moved', manual || whole); };
  const overview = guide ? control('route', 'Show the whole route', () => { whole = !whole; manual = false; target = focus(); showLocate(); }) : null;
  const voice = guide ? control(aloud ? 'voice' : 'mute', 'Spoken directions', () => {
    aloud = !aloud;
    localStorage.setItem(VOICE, aloud ? 'on' : 'off');
    voice.replaceChildren(icon(aloud ? 'voice' : 'mute'));
    voice.setAttribute('aria-pressed', String(aloud));
    if (aloud) speak('Spoken directions on'); else window.speechSynthesis?.cancel();
  }) : null;
  voice?.classList.add('guideonly');
  overview?.classList.add('guideonly');
  const note = el('a', { className: 'mapnote', textContent: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener noreferrer', hidden: true });
  const hint = el('p', { className: 'maphint', textContent: 'Hold Ctrl and scroll to zoom', hidden: true });
  const node = el('div', { className: 'mapbox' }, streets.node, root, bar,
    el('div', { className: 'mapctl' }, ...[control('plus', 'Zoom in', () => zoom(1.7)), control('minus', 'Zoom out', () => zoom(1 / 1.7)), locate, overview, voice].filter(Boolean)), note, hint);

  const resize = () => {
    const box = node.getBoundingClientRect();
    if (!box.width || !box.height || (box.width === W && box.height === H && placed)) return;
    [W, H] = [box.width, box.height];
    for (const layer of [under, over]) layer.setAttribute('viewBox', `0 0 ${W} ${H}`);
    streets.size(W, H);
    if (!manual && !picking) target = focus();
    if (!placed && state.phase) { Object.assign(camera, target); placed = true; }
  };
  new ResizeObserver(resize).observe(node);

  let gone = 0;
  const loop = (time) => {
    // A map that was taken off the page stops working once it has clearly not come back.
    if (!node.isConnected) { if (++gone > 1800) return streets.stop(); } else {
      gone = 0;
      if (node.offsetParent !== null) draw(time);
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  // ---- moving the map by hand ----
  const centre = () => place([camera.x, camera.y]);
  function settle() {
    node.classList.remove('dragging');
    picking?.onSettle(centre());
  }
  function moveTo(x, y) {
    Object.assign(camera, { x, y });
    target = { ...target, x, y };
  }
  function centreOn(point) {
    moveTo(...world(point));
    settle();
  }

  const touch = new Map(); // fingers on the map
  let moved = false;
  let fling = null;
  let speed = { x: 0, y: 0, t: 0 };
  let lastTap = 0;
  const local = (e) => { const box = root.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  root.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    if (!touch.size) moved = false;
    fling = null;
    touch.set(e.pointerId, local(e));
    speed = { x: 0, y: 0, t: performance.now() };
    target = { ...camera };
    if (touch.size === 2) moved = true;
  });
  root.addEventListener('pointermove', (e) => {
    const was = touch.get(e.pointerId);
    if (!was) return;
    const now = local(e);
    const [dx, dy] = [now[0] - was[0], now[1] - was[1]];
    if (!moved && Math.hypot(dx, dy) < 6) return; // still a tap
    if (!moved) {
      moved = true;
      node.classList.add('dragging');
    }
    // Captured only once it is a drag, so a tap on a car still reaches the car.
    if (!root.hasPointerCapture(e.pointerId)) root.setPointerCapture(e.pointerId);
    if (!manual) { manual = true; showLocate(); }
    if (touch.size === 2) {
      const [other] = [...touch].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
      const [a, b] = [Math.hypot(was[0] - other[0], was[1] - other[1]), Math.hypot(now[0] - other[0], now[1] - other[1])];
      const middle = [(now[0] + other[0]) / 2, (now[1] + other[1]) / 2];
      const z = clamp(camera.z * (b / (a || 1)), WIDE, NEAR);
      const [x, y] = [camera.x + (middle[0] - W / 2) * (1 / camera.z - 1 / z) - dx / 2 / z, camera.y + (middle[1] - H / 2) * (1 / camera.z - 1 / z) - dy / 2 / z];
      Object.assign(camera, { x, y, z });
      target = { x, y, z };
    } else {
      moveTo(camera.x - dx / camera.z, camera.y - dy / camera.z);
      const t = performance.now();
      const k = Math.min(1, (t - speed.t) / 60);
      const step = 16 / Math.max(t - speed.t, 1);
      speed = { x: speed.x * (1 - k) + dx * step * k, y: speed.y * (1 - k) + dy * step * k, t };
    }
    touch.set(e.pointerId, now);
  });
  const lift = (e) => {
    if (!touch.has(e.pointerId)) return;
    const spot = touch.get(e.pointerId);
    touch.delete(e.pointerId);
    if (touch.size) return;
    if (moved) {
      if (!still.matches && performance.now() - speed.t < 60 && Math.hypot(speed.x, speed.y) > 2) fling = { x: clamp(speed.x, -40, 40), y: clamp(speed.y, -40, 40) };
      else settle();
      setTimeout(() => { moved = false; }, 0); // the click that follows a drag is not a tap
      return;
    }
    if (e.type !== 'pointerup') return;
    const time = performance.now();
    if (picking) {
      // A tap moves the pin to the tapped spot.
      target = { ...target, x: camera.x + (spot[0] - W / 2) / camera.z, y: camera.y + (spot[1] - H / 2) / camera.z };
      setTimeout(() => { if (picking && !touch.size) { Object.assign(camera, target); settle(); } }, still.matches ? 0 : 380);
    } else if (time - lastTap < 320) zoom(1.9, spot);
    lastTap = time;
  };
  root.addEventListener('pointerup', lift);
  root.addEventListener('pointercancel', lift);
  let hinting = null;
  root.addEventListener('wheel', (e) => {
    // Plain scrolling moves the page. Ctrl, or two fingers on a trackpad, moves the map.
    if (!e.ctrlKey && !e.metaKey && !picking) {
      hint.hidden = false;
      clearTimeout(hinting);
      hinting = setTimeout(() => { hint.hidden = true; }, 1200);
      return;
    }
    e.preventDefault();
    zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.004)), picking ? undefined : local(e));
  }, { passive: false });
  root.addEventListener('keydown', (e) => {
    if (e.target !== root) return;
    if (e.key === '+' || e.key === '=') return zoom(1.4);
    if (e.key === '-') return zoom(1 / 1.4);
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!step) return;
    e.preventDefault();
    const km = ((picking ? 6 : 50) * (e.shiftKey ? 6 : 1)) / camera.z;
    if (!picking) { manual = true; showLocate(); target = { ...target, x: target.x + step[0] * km, y: target.y + step[1] * km }; return; }
    moveTo(camera.x + step[0] * km, camera.y + step[1] * km);
    settle();
  });

  // ---- placing the pin ----
  function startPick(point, kind, onSettle) {
    picking = { kind, start: point, onSettle };
    manual = true;
    pickerText.textContent = kind === 'pickup' ? 'A' : 'B';
    target = { ...target, z: 380 };
    camera.z = 380;
    node.classList.add('picking');
    root.setAttribute('aria-label', 'Move the pin: drag the map, tap a spot, or use the arrow keys');
    centreOn(point);
    root.focus({ preventScroll: true });
  }
  function endPick() {
    if (!picking) return;
    picking = null;
    touch.clear();
    fling = null;
    manual = false;
    phaseKey = '';
    node.classList.remove('picking', 'dragging');
    root.setAttribute('aria-label', 'Live map of vehicles');
    target = focus();
  }
  // Lets a new filter move the camera even after someone has zoomed or dragged.
  const refit = () => { manual = false; showLocate(); };
  return { node, update, startPick, endPick, refit };
}
