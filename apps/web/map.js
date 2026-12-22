// Animated SVG map with a moving camera. The roads are illustrative, not real streets:
// a production build swaps this file for a map provider SDK and keeps the same update() input.
import { el } from '/common.js';
import { car3d, paintOf, viewOf } from '/car3d.js';

const SVG = 'http://www.w3.org/2000/svg';
const W = 400;
const H = 340;
const KM_PER_DEG = 111.32;
const ROADS = [
  ['wuse2', 'cbd'], ['wuse2', 'maitama'], ['wuse2', 'jabi'], ['jabi', 'gwarinpa'], ['cbd', 'garki'],
  ['cbd', 'maitama'], ['gwarinpa', 'maitama'], ['jabi', 'airport'], ['garki', 'airport'],
];

export const roadKm = (a, b) => {
  const x = (b.lng - a.lng) * KM_PER_DEG * Math.cos((a.lat * Math.PI) / 180);
  const y = (b.lat - a.lat) * KM_PER_DEG;
  return Math.hypot(x, y) * 1.35;
};
export const minutes = (km) => Math.max(1, Math.round((km / 32) * 60));
export const distanceText = (km) => (km < 1 ? `${Math.max(50, Math.round(km * 20) * 50)} m` : `${km.toFixed(1)} km`);

const s = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const set = (node, attrs) => { for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); };

export function createMap(places, { onSelect } = {}) {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const origin = places[0];
  const kx = KM_PER_DEG * Math.cos((origin.lat * Math.PI) / 180);
  const world = (p) => [(p.lng - origin.lng) * kx, -(p.lat - origin.lat) * KM_PER_DEG];
  const byId = new Map(places.map((p) => [p.id, p]));

  const grid = s('path', { class: 'm-grid' });
  const roads = ROADS.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => ({ a, b, casing: s('path', { class: 'm-casing' }), road: s('path', { class: 'm-road' }) }));
  const lake = s('ellipse', { class: 'm-lake' });
  const labels = places.map((p) => ({ p, node: s('text', { class: 'm-label', 'text-anchor': 'middle' }) }));
  for (const l of labels) l.node.textContent = l.p.label;

  const radius = s('circle', { class: 'm-radius' });
  const route = s('line', { class: 'm-route' });
  const done = s('line', { class: 'm-done' });
  const pulses = [0, 1, 2].map((i) => s('circle', { class: `m-pulse p${i}`, r: 40 }));
  const radar = s('g', {}, ...pulses);
  const pin = (kind, letter) => {
    const text = s('text', { class: 'm-pin-text', 'text-anchor': 'middle', y: 4 });
    text.textContent = letter;
    return s('g', { class: `m-pin ${kind}` }, s('circle', { r: 11 }), text);
  };
  const pickupPin = pin('from', 'A');
  const dropPin = pin('to', 'B');
  const alertPin = pin('alert', '!');
  const carLayer = s('g');
  const stopLine = s('polyline', { class: 'm-route', fill: 'none' });
  const stopLayer = s('g');
  const badge = s('text', { class: 'm-badge', 'text-anchor': 'middle' });
  const pickerText = s('text', { 'text-anchor': 'middle', y: -26 });
  const picker = s('g', { class: 'm-picker', transform: `translate(${W / 2},${H / 2})`, visibility: 'hidden' },
    s('ellipse', { rx: 6, ry: 2.5 }), s('line', { x1: 0, y1: 0, x2: 0, y2: -20 }), s('circle', { cy: -30, r: 12 }), pickerText);
  let picking = null; // { kind, start, onSettle }

  const root = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'livemap', role: 'group', 'aria-label': 'Live map of vehicles' },
    s('rect', { width: W, height: H, class: 'm-land' }), grid, lake,
    ...roads.map((r) => r.casing), ...roads.map((r) => r.road), ...labels.map((l) => l.node),
    radius, radar, done, route, stopLine, pickupPin, dropPin, stopLayer, carLayer, alertPin, badge, picker);

  const camera = { x: 0, y: 0, z: 40 };
  let target = { ...camera };
  let manual = false;
  let state = { vehicles: [] };
  let phaseKey = '';
  let placed = false;
  const cars = new Map(); // ref -> { node, from, to, started, heading }

  const project = ([x, y]) => [W / 2 + (x - camera.x) * camera.z, H / 2 + (y - camera.y) * camera.z];
  const screen = (p) => project(world(p));

  function frameFor(points, pad = 56) {
    const pts = points.map(world);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [w, e, n, so] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const z = Math.min((W - pad * 2) / Math.max(e - w, 1.2), (H - pad * 2) / Math.max(so - n, 1.2));
    return { x: (w + e) / 2, y: (n + so) / 2, z: Math.min(Math.max(z, 6), 240) };
  }

  // What the camera should show depends on what the user is waiting for.
  function focus() {
    const { phase, pickup, dropoff, candidate, driver, me } = state;
    const moving = driver ?? me;
    if (state.stops?.length) return frameFor(moving ? [moving, ...state.stops] : state.stops, 60);
    if (phase === 'SEARCHING') return candidate ? frameFor([pickup, candidate], 90) : frameFor([pickup], 90);
    if (phase === 'ACCEPTED' && moving) return frameFor([pickup, moving], 80);
    if (phase === 'ARRIVED') return { ...frameFor([pickup]), z: 200 };
    if (phase === 'IN_PROGRESS' && moving) return frameFor([moving, dropoff], 70);
    // Browsing: stay close to the pickup so nearby vehicles are easy to see.
    if (phase === 'BROWSE') return frameFor([pickup, ...state.vehicles.filter((v) => !v.dim && roadKm(v, pickup) < 5)], 64);
    if (phase === 'SOS') return frameFor([state.alert, ...state.vehicles, pickup, dropoff].filter(Boolean));
    if (pickup && dropoff) return frameFor([pickup, dropoff]);
    if (me) return { ...frameFor([me]), z: 90 };
    // The desk has no pickup of its own, so it frames the vehicles.
    if (!pickup && state.vehicles.length) return frameFor(state.vehicles, 64);
    return frameFor(places);
  }

  function carNode(v) {
    const art = s('g');
    const node = s('g', { class: 'm-car', tabindex: 0, role: 'button' }, s('circle', { r: 27, class: 'm-hit' }), s('circle', { r: 29, class: 'm-ring' }), art);
    const choose = () => onSelect?.(cars.get(v.ref).data);
    node.addEventListener('click', choose);
    node.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose()));
    carLayer.append(node);
    return { node, art, drawn: '', heading: 0, from: world(v), to: world(v), started: 0 };
  }

  const at = (car, time) => {
    const t = still.matches ? 1 : Math.min(1, (time - car.started) / 1100);
    return [car.from[0] + (car.to[0] - car.from[0]) * t, car.from[1] + (car.to[1] - car.from[1]) * t];
  };

  function update(next) {
    state = { vehicles: [], ...next };
    const key = `${state.phase}:${state.candidate?.ref ?? ''}:${state.pickup?.id ?? state.pickup?.lat}:${state.dropoff?.id ?? state.dropoff?.lat}`;
    if (key !== phaseKey && !picking) { phaseKey = key; manual = false; }
    const time = performance.now();
    const seen = new Set();
    for (const v of state.vehicles) {
      seen.add(v.ref);
      let car = cars.get(v.ref);
      if (!car) { car = carNode(v); cars.set(v.ref, car); }
      const now = at(car, time);
      const to = world(v);
      if (Math.hypot(to[0] - now[0], to[1] - now[1]) > 0.02) car.heading = (Math.atan2(to[0] - now[0], -(to[1] - now[1])) * 180) / Math.PI;
      Object.assign(car, { from: now, to, started: time, data: v });
      // Drawn again only when what it looks like changes.
      // A car not yet seen moving is shown side on.
      const view = viewOf(car.heading || 115);
      const look = `${v.vehicleClass}:${paintOf(v)}:${v.brand?.letters}:${v.brand?.logo}:${view}`;
      if (look !== car.drawn) {
        car.art.replaceChildren(car3d(v, view));
        car.drawn = look;
      }
      car.node.setAttribute('class', `m-car ${v.ev ? 'ev' : ''} ${v.role ?? ''} ${v.dim ? 'dim' : ''} ${v.ref === state.selected ? 'selected' : ''}`);
      car.node.setAttribute('aria-label', v.label ?? v.vehicleClass);
      car.node.setAttribute('tabindex', v.dim || !onSelect ? -1 : 0);
    }
    for (const [ref, car] of cars) {
      if (!seen.has(ref)) { car.node.remove(); cars.delete(ref); }
    }
    if (!manual) target = focus();
    if (!placed) { Object.assign(camera, target); placed = true; }
    draw(time);
  }

  function draw(time) {
    const ease = still.matches ? 1 : 0.09;
    camera.x += (target.x - camera.x) * ease;
    camera.y += (target.y - camera.y) * ease;
    camera.z *= (target.z / camera.z) ** ease;

    const step = camera.z > 45 ? 0.5 : camera.z > 14 ? 2 : 8;
    const lines = [];
    const [halfW, halfH] = [W / 2 / camera.z, H / 2 / camera.z];
    for (let x = Math.floor((camera.x - halfW) / step) * step; x <= camera.x + halfW; x += step) lines.push(`M${project([x, 0])[0]},0V${H}`);
    for (let y = Math.floor((camera.y - halfH) / step) * step; y <= camera.y + halfH; y += step) lines.push(`M0,${project([0, y])[1]}H${W}`);
    grid.setAttribute('d', lines.join(''));

    roads.forEach((r, i) => {
      const [a, b] = [screen(byId.get(r.a)), screen(byId.get(r.b))];
      const bend = i % 2 ? 0.08 : -0.08;
      const d = `M${a}Q${(a[0] + b[0]) / 2 - (b[1] - a[1]) * bend},${(a[1] + b[1]) / 2 + (b[0] - a[0]) * bend} ${b}`;
      r.casing.setAttribute('d', d);
      r.road.setAttribute('d', d);
    });
    if (byId.has('jabi')) {
      const [x, y] = screen(byId.get('jabi'));
      set(lake, { cx: x - camera.z * 0.7, cy: y + camera.z * 0.5, rx: camera.z * 0.55, ry: camera.z * 0.35 });
    }
    for (const l of labels) {
      const [x, y] = screen(l.p);
      set(l.node, { x, y: y + 24 });
    }

    const { phase, pickup, dropoff } = state;
    const show = (node, on) => node.setAttribute('visibility', on ? 'visible' : 'hidden');
    const movePin = (node, point) => {
      show(node, point);
      if (point) node.setAttribute('transform', `translate(${screen(point)})`);
    };
    movePin(pickupPin, picking?.kind === 'pickup' ? null : pickup);
    movePin(alertPin, state.alert);
    movePin(dropPin, phase === 'BROWSE' || picking?.kind === 'dropoff' ? null : dropoff);
    show(picker, picking);

    show(radar, phase === 'SEARCHING');
    show(radius, phase === 'SEARCHING' && state.radiusKm);
    if (pickup) {
      const [x, y] = screen(pickup);
      for (const pulse of pulses) set(pulse, { cx: x, cy: y });
      set(radius, { cx: x, cy: y, r: ((state.radiusKm ?? 0) / 1.35) * camera.z });
    }

    const positions = new Map();
    for (const [ref, car] of cars) {
      const [x, y] = project(at(car, time));
      positions.set(ref, [x, y]);
      car.node.setAttribute('transform', `translate(${x},${y})`);
    }

    // Passengers' pickup and drop-off points, numbered in the order to reach them.
    const stops = state.stops ?? [];
    while (stopLayer.children.length > stops.length) stopLayer.lastChild.remove();
    const points = stops.map((stop, i) => {
      const node = stopLayer.children[i] ?? stopLayer.appendChild(pin('from', ''));
      node.setAttribute('class', `m-pin ${stop.type === 'pickup' ? 'from' : 'to'}`);
      node.lastChild.textContent = String(i + 1);
      const [x, y] = screen(stop);
      // Stops at the same place are fanned out so every number can be read.
      const same = stops.slice(0, i).filter((other) => other.lat === stop.lat && other.lng === stop.lng).length;
      node.setAttribute('transform', `translate(${x + same * 24},${y - 24})`);
      return `${x},${y}`;
    });
    const mine = positions.get(state.me?.ref);
    stopLine.setAttribute('points', stops.length ? [...(mine ? [mine.join()] : []), ...points].join(' ') : '');

    // The line shows who is connected to whom, with the distance between them.
    const mover = state.candidate?.ref ?? state.driver?.ref ?? state.me?.ref;
    const goal = phase === 'IN_PROGRESS' ? dropoff : pickup;
    const from = positions.get(mover);
    const linked = from && goal && ['SEARCHING', 'OFFER', 'ACCEPTED', 'IN_PROGRESS'].includes(phase);
    const preview = !linked && pickup && dropoff && !['ARRIVED', 'BROWSE'].includes(phase);
    show(route, linked || preview);
    show(done, phase === 'OFFER' && dropoff);
    show(badge, linked && phase !== 'OFFER');
    if (linked) {
      const to = screen(goal);
      set(route, { x1: from[0], y1: from[1], x2: to[0], y2: to[1] });
      const point = state.candidate ?? state.driver ?? state.me;
      badge.textContent = distanceText(roadKm(point, goal));
      set(badge, { x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 - 8 });
    } else if (preview) {
      const [a, b] = [screen(pickup), screen(dropoff)];
      set(route, { x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
    }
    if (phase === 'OFFER' && dropoff) {
      const [a, b] = [screen(pickup), screen(dropoff)];
      set(done, { x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
    }
  }

  const loop = (time) => { draw(time); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);

  const control = (text, label, action) => {
    const b = el('button', { type: 'button', textContent: text, onclick: action });
    b.setAttribute('aria-label', label);
    return b;
  };
  const zoom = (factor) => { manual = true; target = { ...target, z: Math.min(Math.max(target.z * factor, 6), 240) }; };
  const node = el('div', { className: 'mapbox' }, root,
    el('div', { className: 'mapctl' },
      control('+', 'Zoom in', () => zoom(1.6)), control('−', 'Zoom out', () => zoom(1 / 1.6)),
      control('◎', 'Recentre', () => (picking ? centreOn(picking.start) : ((manual = false), (target = focus()))))),
    el('span', { className: 'mapnote', textContent: 'Illustrative map' }));
  // ---- moving the pin ----
  const centre = () => ({ lat: origin.lat - camera.y / KM_PER_DEG, lng: origin.lng + camera.x / kx });
  const settle = () => picking?.onSettle(centre());
  // Moves at once, so a drag follows the finger.
  function moveTo(x, y) {
    Object.assign(camera, { x, y });
    target = { ...target, x, y };
  }
  function centreOn(point) {
    const [x, y] = world(point);
    moveTo(x, y);
    settle();
  }
  const units = () => W / (root.getBoundingClientRect().width || W); // screen pixels to map units

  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    if (!picking) return;
    root.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, travelled: 0 };
  });
  root.addEventListener('pointermove', (e) => {
    if (!picking || !drag) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    Object.assign(drag, { x: e.clientX, y: e.clientY, travelled: drag.travelled + Math.abs(dx) + Math.abs(dy) });
    moveTo(camera.x - (dx * units()) / camera.z, camera.y - (dy * units()) / camera.z);
  });
  const drop = (e) => {
    if (!picking || !drag) return;
    // A tap moves the pin to the tapped spot.
    if (drag.travelled < 6 && e.type === 'pointerup') {
      const box = root.getBoundingClientRect();
      moveTo(camera.x + ((e.clientX - box.left) * units() - W / 2) / camera.z, camera.y + ((e.clientY - box.top) * units() - H / 2) / camera.z);
    }
    drag = null;
    settle();
  };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);
  root.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!picking || !step) return;
    e.preventDefault();
    const km = e.shiftKey ? 0.3 : 0.03;
    moveTo(camera.x + step[0] * km, camera.y + step[1] * km);
    settle();
  });

  function startPick(point, kind, onSettle) {
    picking = { kind, start: point, onSettle };
    manual = true;
    pickerText.textContent = kind === 'pickup' ? 'A' : 'B';
    target = { ...target, z: 160 };
    camera.z = 160;
    node.classList.add('picking');
    root.setAttribute('tabindex', 0);
    root.setAttribute('aria-label', 'Move the pin: drag the map, tap a spot, or use the arrow keys');
    centreOn(point);
    root.focus({ preventScroll: true });
  }
  function endPick() {
    if (!picking) return;
    picking = null;
    drag = null;
    manual = false;
    phaseKey = '';
    node.classList.remove('picking');
    root.removeAttribute('tabindex');
    root.setAttribute('aria-label', 'Live map of vehicles');
    target = focus();
  }
  // Lets a new filter move the camera even after someone has zoomed or dragged.
  const refit = () => (manual = false);
  return { node, update, startPick, endPick, refit };
}
