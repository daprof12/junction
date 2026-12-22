// Real roads: the shortest way by time, its length, its shape and the turns to take.
// The network is OpenStreetMap data baked by tools/build-map.mjs. No location leaves this server.
// Speeds are assumptions for a normal day. There is no live traffic, so times are estimates.
import { readFileSync } from 'node:fs';
import { minutesFor, straightKm } from './domain.js';

const KMH = [75, 58, 42, 36, 30, 20]; // motorway, trunk, primary, secondary, tertiary, small street
const LINK_KMH = 34;
const JUNCTION_S = 2.5; // slowing down where roads meet
const FAR_KM = 1.5; // further than this from any known road, the straight-line estimate is used
const CELL = 250; // map units (about a metre each) per side of a lookup square
const ONE_WAY = 1;
const LINK = 2;
const RING = 4;
const UNUSED = 8;

const TURNS = { left: 'Turn left', right: 'Turn right', 'slight-left': 'Keep left', 'slight-right': 'Keep right', 'sharp-left': 'Turn sharp left', 'sharp-right': 'Turn sharp right', uturn: 'Make a U-turn', straight: 'Continue' };
const NTH = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

export class Roads {
  constructor(data) {
    this.data = data;
    const { nodes, roads, south, west, scale } = data;
    this.south = south;
    this.west = west;
    this.scale = scale;
    this.ky = 111_320 / scale;
    this.kx = this.ky * Math.cos((9.06 * Math.PI) / 180);
    const n = nodes.length / 2;
    this.y = new Float64Array(n);
    this.x = new Float64Array(n);
    for (let i = 0, y = 0, x = 0; i < n; i++) {
      this.y[i] = y += nodes[i * 2];
      this.x[i] = x += nodes[i * 2 + 1];
    }
    // Every road twice when it can be driven both ways: arc 2e runs a to b, arc 2e + 1 runs b to a.
    const m = roads.length;
    this.seconds = new Float32Array(m);
    const degree = new Uint32Array(n + 1);
    const arcs = [];
    this.cells = new Map();
    roads.forEach((r, e) => {
      const [a, b, cls, flags, , metres] = r;
      this.seconds[e] = metres / ((flags & LINK ? LINK_KMH : KMH[cls]) / 3.6) + JUNCTION_S;
      if (flags & UNUSED) return;
      arcs.push(2 * e);
      degree[a + 1]++;
      if (!(flags & ONE_WAY)) { arcs.push(2 * e + 1); degree[b + 1]++; }
      this.#index(e);
    });
    for (let i = 0; i < n; i++) degree[i + 1] += degree[i];
    this.first = degree;
    this.arcs = new Uint32Array(arcs.length);
    const fill = degree.slice();
    for (const arc of arcs) this.arcs[fill[this.#tail(arc)]++] = arc;
    // Working space for the search, cleared by a run number instead of by hand.
    this.run = 0;
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.cost = new Float64Array(n);
    this.via = new Int32Array(n);
    this.cache = new Map();
  }

  static load(url = new URL('../map/abuja-map.json', import.meta.url)) {
    return new Roads(JSON.parse(readFileSync(url, 'utf8')));
  }

  #tail(arc) { return this.data.roads[arc >> 1][arc & 1]; }
  #head(arc) { return this.data.roads[arc >> 1][arc & 1 ? 0 : 1]; }

  // The points of a road, in the direction it is stored: [y, x, y, x, ...]
  shape(e) {
    const r = this.data.roads[e];
    let [y, x] = [this.y[r[0]], this.x[r[0]]];
    const line = [y, x];
    for (let i = 6; i < r.length; i += 2) line.push((y += r[i]), (x += r[i + 1]));
    line.push(this.y[r[1]], this.x[r[1]]);
    return line;
  }

  #index(e) {
    const line = this.shape(e);
    const mine = new Set();
    for (let i = 0; i < line.length - 2; i += 2) {
      const [y0, y1] = [line[i], line[i + 2]].sort((p, q) => p - q);
      const [x0, x1] = [line[i + 1], line[i + 3]].sort((p, q) => p - q);
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) mine.add(cy * 1000 + cx);
      }
    }
    for (const key of mine) (this.cells.get(key) ?? this.cells.set(key, []).get(key)).push(e);
  }

  toUnits(p) { return [(p.lat - this.south) * this.scale, (p.lng - this.west) * this.scale]; }
  toPoint(y, x) { return { lat: this.south + y / this.scale, lng: this.west + x / this.scale }; }

  // The nearest road to a point: which one, how far along it (0 to 1), where, and how many metres away.
  snap(p) {
    const [y, x] = this.toUnits(p);
    const [cy, cx] = [Math.floor(y / CELL), Math.floor(x / CELL)];
    let best = null;
    const rings = Math.ceil((FAR_KM * 1000) / (CELL * this.kx));
    for (let r = 0; r <= rings; r++) {
      // One ring further than the first find, as a road in the next square can still be nearer.
      if (best && best.off < (r - 1) * CELL * this.kx) break;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx += Math.abs(dy) === r || r === 0 ? 1 : 2 * r) {
          for (const e of this.cells.get((cy + dy) * 1000 + cx + dx) ?? []) {
            const hit = this.#onto(e, y, x);
            if (!best || hit.off < best.off) best = hit;
          }
        }
      }
    }
    return best && best.off <= FAR_KM * 1000 ? best : null;
  }

  #onto(e, y, x) {
    const line = this.shape(e);
    let whole = 0;
    let best = null;
    for (let i = 0; i < line.length - 2; i += 2) {
      const [ay, ax] = [line[i] * this.ky, line[i + 1] * this.kx];
      const [dy, dx] = [line[i + 2] * this.ky - ay, line[i + 3] * this.kx - ax];
      const long = Math.hypot(dy, dx);
      const t = long ? Math.min(1, Math.max(0, ((y * this.ky - ay) * dy + (x * this.kx - ax) * dx) / (long * long))) : 0;
      const off = Math.hypot(ay + dy * t - y * this.ky, ax + dx * t - x * this.kx);
      if (!best || off < best.off) best = { e, off, along: whole + long * t, piece: i / 2, y: (ay + dy * t) / this.ky, x: (ax + dx * t) / this.kx };
      whole += long;
    }
    best.t = whole ? best.along / whole : 0;
    return best;
  }

  // Where a point would be if it were on the road beside it.
  onRoad(p) {
    const hit = this.snap(p);
    return hit ? this.toPoint(hit.y, hit.x) : p;
  }

  // The named street beside a point, or ''.
  streetAt(p) {
    const [y, x] = this.toUnits(p);
    const [cy, cx] = [Math.floor(y / CELL), Math.floor(x / CELL)];
    let best = null;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const e of this.cells.get((cy + dy) * 1000 + cx + dx) ?? []) {
          if (!this.data.roads[e][4]) continue;
          const hit = this.#onto(e, y, x);
          if (hit.off < 80 && (!best || hit.off < best.off)) best = hit;
        }
      }
    }
    return best ? this.data.names[this.data.roads[best.e][4]] : '';
  }

  // A* over travel time. Returns the arcs driven, with the part of the first and last that counts.
  #search(from, to) {
    const { roads } = this.data;
    const [ea, eb] = [from.e, to.e];
    const [fa, fb] = [roads[ea][3], roads[eb][3]];
    let best = Infinity;
    let end = -1; // the arc we finish on
    let direct = null;
    // Both on the same road, going the way it allows.
    if (ea === eb && (to.t >= from.t || !(fa & ONE_WAY))) {
      best = this.seconds[ea] * Math.abs(to.t - from.t);
      direct = { arc: 2 * ea + (to.t >= from.t ? 0 : 1) };
    }
    const run = ++this.run;
    const { stamp, closed, cost, via } = this;
    const heap = new Heap();
    const [gy, gx] = [to.y, to.x];
    const guess = (n) => Math.hypot((this.y[n] - gy) * this.ky, (this.x[n] - gx) * this.kx) / (KMH[0] / 3.6);
    const reach = (n, c, arc) => {
      if (stamp[n] === run && cost[n] <= c) return;
      stamp[n] = run;
      cost[n] = c;
      via[n] = arc;
      heap.push(n, c + guess(n));
    };
    reach(roads[ea][1], this.seconds[ea] * (1 - from.t), -1);
    if (!(fa & ONE_WAY)) reach(roads[ea][0], this.seconds[ea] * from.t, -2);
    while (heap.size) {
      const [n, least] = heap.pop();
      if (least >= best) break;
      if (closed[n] === run) continue;
      closed[n] = run;
      const c = cost[n];
      if (n === roads[eb][0] && c + this.seconds[eb] * to.t < best) { best = c + this.seconds[eb] * to.t; end = 2 * eb; direct = null; }
      if (n === roads[eb][1] && !(fb & ONE_WAY) && c + this.seconds[eb] * (1 - to.t) < best) { best = c + this.seconds[eb] * (1 - to.t); end = 2 * eb + 1; direct = null; }
      for (let i = this.first[n]; i < this.first[n + 1]; i++) {
        const arc = this.arcs[i];
        reach(this.#head(arc), c + this.seconds[arc >> 1], arc);
      }
    }
    if (best === Infinity) return null;
    if (direct) return { seconds: best, arcs: [direct.arc] };
    const arcs = [end];
    let n = this.#tail(end);
    while (via[n] >= 0) { arcs.push(via[n]); n = this.#tail(via[n]); }
    arcs.push(2 * ea + (via[n] === -1 ? 0 : 1));
    return { seconds: best, arcs: arcs.reverse() };
  }

  // Everything about the way from one point to another. `real` is false where we know no roads.
  route(a, b) {
    const key = `${a.lat.toFixed(4)},${a.lng.toFixed(4)},${b.lat.toFixed(4)},${b.lng.toFixed(4)}`;
    const had = this.cache.get(key);
    if (had) {
      this.cache.delete(key); // back to the newest end
      this.cache.set(key, had);
      return had;
    }
    const made = this.#make(a, b);
    this.cache.set(key, made);
    if (this.cache.size > 5000) this.cache.delete(this.cache.keys().next().value);
    return made;
  }

  #make(a, b) {
    const [from, to] = [this.snap(a), this.snap(b)];
    const found = from && to && this.#search(from, to);
    if (!found) {
      const km = straightKm(a, b) * 1.35;
      return { real: false, km, minutes: minutesFor(km), points: [a, b], steps: [] };
    }
    const { roads, names } = this.data;
    const flat = []; // [y, x] of the whole way
    const add = (y, x) => { const last = flat.at(-1); if (!last || last[0] !== y || last[1] !== x) flat.push([y, x]); };
    const legs = found.arcs.map((arc, i) => {
      const e = arc >> 1;
      const line = this.shape(e);
      const points = [];
      for (let k = 0; k < line.length; k += 2) points.push([line[k], line[k + 1]]);
      const [first, last] = [i === 0, i === found.arcs.length - 1];
      // Cut the ends off where the way starts or stops part of the way along.
      let list = points;
      const ahead = !(arc & 1);
      const cut = (hit) => [hit.y, hit.x];
      if (first && last) {
        const [lo, hi] = from.t <= to.t ? [from, to] : [to, from];
        list = [cut(lo), ...points.slice(lo.piece + 1, hi.piece + 1), cut(hi)];
      } else if (first) list = ahead ? [cut(from), ...points.slice(from.piece + 1)] : [...points.slice(0, from.piece + 1), cut(from)];
      else if (last) list = ahead ? [...points.slice(0, to.piece + 1), cut(to)] : [cut(to), ...points.slice(to.piece + 1)];
      if (!ahead) list = [...list].reverse();
      const share = first && last ? Math.abs(to.t - from.t) : first ? (ahead ? 1 - from.t : from.t) : last ? (ahead ? to.t : 1 - to.t) : 1;
      const start = flat.length ? flat.length - 1 : 0;
      for (const [y, x] of list) add(y, x);
      return { e, arc, m: roads[e][5] * share, start, list, name: names[roads[e][4]], ring: !!(roads[e][3] & RING), link: !!(roads[e][3] & LINK) };
    });
    // The walk between the kerb and the point itself counts as distance too.
    const metres = legs.reduce((sum, l) => sum + l.m, 0) + from.off + to.off;
    const km = metres / 1000;
    return {
      real: true, km, minutes: Math.max(1, Math.round((found.seconds + (from.off + to.off) / 5) / 60)),
      points: flat.map(([y, x]) => this.toPoint(y, x)), steps: this.#steps(legs, flat),
    };
  }

  #bearing(p, q) { return (Math.atan2((q[1] - p[1]) * this.kx, (q[0] - p[0]) * this.ky) * 180) / Math.PI; }

  // Direction some metres into (or before the end of) a leg, so a kink at the kerb does not count as a turn.
  #heading(list, end) {
    const pts = end ? [...list].reverse() : list;
    let far = pts[1] ?? pts[0];
    for (const p of pts) {
      far = p;
      if (Math.hypot((p[0] - pts[0][0]) * this.ky, (p[1] - pts[0][1]) * this.kx) > 18) break;
    }
    return end ? this.#bearing(far, pts[0]) : this.#bearing(pts[0], far);
  }

  #steps(legs, flat) {
    const steps = [];
    const onto = (name) => (name ? ` onto ${name}` : '');
    const add = (turn, text, name, leg) => steps.push({ turn, text, name, m: 0, at: leg.start });
    add('start', legs[0].name ? `Start on ${legs[0].name}` : 'Start', legs[0].name, legs[0]);
    let circle = null; // exits passed on a roundabout
    legs.forEach((leg, i) => {
      const before = legs[i - 1];
      if (before) {
        const node = this.#tail(leg.arc);
        const choices = this.first[node + 1] - this.first[node];
        const angle = ((this.#heading(leg.list) - this.#heading(before.list, true) + 540) % 360) - 180;
        const size = Math.abs(angle);
        if (leg.ring && !before.ring) {
          circle = { exits: 0 };
          add('roundabout', 'Enter the roundabout', '', leg);
        } else if (leg.ring) {
          if (circle && this.#exits(node)) circle.exits++;
        } else if (before.ring) {
          const step = steps.at(-1);
          const nth = Math.min(circle ? circle.exits + 1 : 1, 8);
          step.text = `At the roundabout, take the ${NTH[nth]} exit${onto(leg.name)}`;
          step.name = leg.name;
          circle = null;
        } else {
          const side = angle > 0 ? 'right' : 'left';
          const turn = size > 160 ? 'uturn' : size > 115 ? `sharp-${side}` : size > 42 ? side : size > 16 ? `slight-${side}` : 'straight';
          const renamed = leg.name && leg.name !== steps.at(-1).name;
          const real = choices > (size > 160 ? 0 : 1) && (size > 42 || (size > 16 && (leg.link !== before.link || renamed)));
          if (real) add(turn, `${TURNS[turn]}${onto(leg.name)}`, leg.name, leg);
          else if (renamed && !before.link) add('straight', `Continue on ${leg.name}`, leg.name, leg);
          else if (renamed) { steps.at(-1).name = leg.name; if (!/onto|on /.test(steps.at(-1).text)) steps.at(-1).text += onto(leg.name); }
        }
      }
      steps.at(-1).m += leg.m;
    });
    // A step of a few metres is part of the one before it.
    const kept = steps.filter((x, i) => {
      if (i && x.m < 40 && x.turn === 'straight') { steps[i - 1].m += x.m; return false; }
      return true;
    });
    kept.push({ turn: 'arrive', text: 'You have arrived', name: '', m: 0, at: flat.length - 1 });
    return kept.map((x) => ({ ...x, m: Math.round(x.m) }));
  }

  #exits(node) {
    for (let i = this.first[node]; i < this.first[node + 1]; i++) if (!(this.data.roads[this.arcs[i] >> 1][3] & RING)) return true;
    return false;
  }

  km(a, b) { return this.route(a, b).km; }
  minutes(a, b) { return this.route(a, b).minutes; }
}

class Heap {
  constructor() { this.ids = []; this.keys = []; }
  get size() { return this.ids.length; }
  push(id, key) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      ids[i] = ids[up];
      keys[i] = keys[up];
      i = up;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop() {
    const { ids, keys } = this;
    const top = [ids[0], keys[0]];
    const [id, key] = [ids.pop(), keys.pop()];
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= n) break;
        if (k + 1 < n && keys[k + 1] < keys[k]) k++;
        if (keys[k] >= key) break;
        ids[i] = ids[k];
        keys[i] = keys[k];
        i = k;
      }
      ids[i] = id;
      keys[i] = key;
    }
    return top;
  }
}

// How far along a way a point is, for cars that follow it.
export function along(points, km) {
  let left = km;
  for (let i = 0; i < points.length - 1; i++) {
    const step = straightKm(points[i], points[i + 1]);
    if (left <= step) {
      const t = step ? left / step : 0;
      return { lat: points[i].lat + (points[i + 1].lat - points[i].lat) * t, lng: points[i].lng + (points[i + 1].lng - points[i].lng) * t };
    }
    left -= step;
  }
  return points.at(-1);
}
