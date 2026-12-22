// The streets under the map: loads them, draws them on a canvas and works out routes on them.
// Data © OpenStreetMap contributors. It all comes from our own server, so no map company learns
// where anyone is. Main roads come first; small streets load only where someone zooms in.
import { api } from '/common.js';
import { iconPath } from '/icons.js';

const KY = 111.32;
const HOME = { lat: 9.06, lng: 7.48 };
const KX = KY * Math.cos((HOME.lat * Math.PI) / 180);

// World positions are kilometres east and south of HOME.
export const world = (p) => [(p.lng - HOME.lng) * KX, (HOME.lat - p.lat) * KY];
export const place = ([x, y]) => ({ lat: HOME.lat - y / KY, lng: HOME.lng + x / KX });

// ---- the streets themselves ----
let base = null; // null until loaded, false if there are none
let loading = null;
const squares = new Map(); // key -> roads, or 'wait'
const watchers = new Set();
const changed = () => watchers.forEach((tell) => tell());

const unfold = (steps, from = 0) => {
  const line = new Float32Array(steps.length - from);
  let [y, x] = [0, 0];
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = from; i < steps.length; i += 2) {
    y += steps[i];
    x += steps[i + 1];
    const [wx, wy] = world({ lat: base.south + y / base.scale, lng: base.west + x / base.scale });
    line[i - from] = wx;
    line[i - from + 1] = wy;
    box = [Math.min(box[0], wx), Math.min(box[1], wy), Math.max(box[2], wx), Math.max(box[3], wy)];
  }
  return { line, box };
};

async function load() {
  const res = await fetch('/map/base.json');
  if (!res.ok) throw new Error('no map');
  base = await res.json();
  const shape = (list) => list.map((x) => unfold(x));
  const at = (y, x) => world({ lat: base.south + y / base.scale, lng: base.west + x / base.scale });
  Object.assign(base, {
    roads: base.roads.map((r) => ({ cls: r[0], link: r[1], name: r[2] || '', ...unfold(r, 3) })),
    water: shape(base.water), parks: shape(base.parks), rivers: shape(base.rivers), runways: shape(base.runways),
    towns: base.towns.map(([name, rank, y, x]) => ({ name, rank, at: at(y, x) })),
    spots: base.spots.map(([name, kind, y, x]) => ({ name, kind, at: at(y, x) })).sort((a, b) => (IMPORTANT[a.kind] ?? 5) - (IMPORTANT[b.kind] ?? 5)),
    squares: new Set(base.squares),
  });
  changed();
}
// A second try later, so a phone that was offline still gets its streets.
const start = () => (loading ??= load().catch(() => { base = null; loading = null; }));

function small(box) {
  const unit = (km, k) => (km / k) * base.scale;
  const [x0, y0, x1, y1] = box;
  const side = base.square;
  const row = (wy) => Math.floor(unit(HOME.lat * KY - wy - base.south * KY, KY) / side);
  const col = (wx) => Math.floor(unit(wx + (HOME.lng - base.west) * KX, KX) / side);
  const out = [];
  for (let r = row(y1); r <= row(y0); r++) {
    for (let c = col(x0); c <= col(x1); c++) {
      const key = `${r}_${c}`;
      if (!base.squares.has(key)) continue;
      const have = squares.get(key);
      if (have === undefined) {
        squares.set(key, 'wait');
        fetch(`/map/${key}.json`).then((res) => (res.ok ? res.json() : [])).then((list) => {
          squares.set(key, list.map((s) => ({ cls: 5, name: s[0] || '', ...unfold(s, 1) })));
          changed();
        }).catch(() => squares.delete(key));
      } else if (have !== 'wait') out.push(...have);
    }
  }
  return out;
}

// ---- drawing ----
const IMPORTANT = { airport: 0, hospital: 1, shop: 2, university: 2, hotel: 3, bus: 3, police: 3, cinema: 4, park: 4 };
const GLYPH = { hospital: 'cross', shop: 'bag', university: 'cap', school: 'cap', hotel: 'bed', bus: 'car', police: 'team', airport: 'plane', park: 'tree', fuel: 'fuel', bank: 'building', food: 'cup', worship: 'building', cinema: 'grid', office: 'building' };
const WIDTH = [4.6, 4.3, 3.7, 3.1, 2.5, 1.7];
const SHOWN_FROM = [0, 0, 0, 17, 32, 85]; // the zoom (pixels per km) at which a kind of road appears
const wide = (cls, z, link) => WIDTH[cls] * Math.min(Math.max((z / 55) ** 0.62, 0.42), 4.6) * (link ? 0.72 : 1);
const PALETTE = ['land', 'road', 'casing', 'water', 'park', 'highway', 'highway-edge', 'muted', 'faint', 'text', 'surface', 'font'];

export function createStreets(onReady) {
  const canvas = document.createElement('canvas');
  canvas.className = 'streets';
  const ctx = canvas.getContext('2d');
  let shot = null; // the camera the picture was taken with
  let colours = null;
  let dirty = true;
  let W = 0;
  let H = 0;
  let movedAt = 0;
  let last = '';
  const spread = 1.45; // the picture is larger than the window, so short drags need no redraw

  const told = () => { dirty = true; onReady?.(); };
  watchers.add(told);
  start();
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  dark.addEventListener('change', () => { colours = null; dirty = true; });

  function size(w, h) {
    if (w === W && h === H) return;
    [W, H] = [w, h];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * spread * dpr);
    canvas.height = Math.round(H * spread * dpr);
    Object.assign(canvas.style, { width: `${W * spread}px`, height: `${H * spread}px`, left: `${(-W * (spread - 1)) / 2}px`, top: `${(-H * (spread - 1)) / 2}px` });
    dirty = true;
  }

  // Called every frame. Slides the last picture along, and takes a new one when it no longer fits.
  function frame(camera, time) {
    if (!W || !base) return;
    const key = `${camera.x.toFixed(4)},${camera.y.toFixed(4)},${camera.z.toFixed(2)}`;
    if (key !== last) { last = key; movedAt = time; }
    if (shot) {
      const k = camera.z / shot.z;
      const [dx, dy] = [(shot.x - camera.x) * camera.z, (shot.y - camera.y) * camera.z];
      const short = (W * spread * k) / 2 - Math.abs(dx) < W / 2 || (H * spread * k) / 2 - Math.abs(dy) < H / 2;
      const blurry = k < 0.7 || k > 1.5;
      const still = time - movedAt > 90 && (k !== 1 || Math.abs(dx) > W * 0.12 || Math.abs(dy) > H * 0.12);
      if (!dirty && !short && !blurry && !still) {
        canvas.style.transform = `translate(${dx}px,${dy}px) scale(${k})`;
        return;
      }
    }
    draw(camera);
    shot = { ...camera };
    dirty = false;
    canvas.style.transform = '';
  }

  function draw({ x, y, z }) {
    colours ??= Object.fromEntries(PALETTE.map((name) => [name, getComputedStyle(canvas).getPropertyValue(`--${name}`).trim()]));
    const c = colours;
    const [w, h] = [W * spread, H * spread];
    const dpr = canvas.width / w;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = c.land;
    ctx.fillRect(0, 0, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const view = [x - w / 2 / z, y - h / 2 / z, x + w / 2 / z, y + h / 2 / z];
    const seen = ({ box }) => box[0] < view[2] && box[2] > view[0] && box[1] < view[3] && box[3] > view[1];
    const px = (wx) => (wx - x) * z + w / 2;
    const py = (wy) => (wy - y) * z + h / 2;
    const trace = ({ line }) => {
      ctx.moveTo(px(line[0]), py(line[1]));
      for (let i = 2; i < line.length; i += 2) ctx.lineTo(px(line[i]), py(line[i + 1]));
    };
    const area = (list, colour) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      list.filter(seen).forEach(trace);
      ctx.fill('evenodd');
    };
    const line = (list, colour, width) => {
      if (!list.length) return;
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      list.forEach(trace);
      ctx.stroke();
    };
    area(base.parks, c.park);
    area(base.water, c.water);
    line(base.rivers.filter(seen), c.water, Math.max(1, z / 40));
    line(base.runways.filter(seen), c.casing, Math.max(2, z * 0.06));

    const roads = base.roads.filter((r) => z >= SHOWN_FROM[r.cls] && seen(r) && !(r.link && z < 45));
    const lanes = z >= SHOWN_FROM[5] ? small(view).filter(seen) : [];
    // Small streets first, motorways last. Edges of a kind are drawn before its surface, so crossings join up.
    const edge = z < 60 ? 0.8 : 1.6;
    if (lanes.length) {
      if (z > 150) line(lanes, c.casing, wide(5, z) + edge);
      line(lanes, c.road, wide(5, z));
    }
    for (const link of [1, 0]) {
      for (let cls = 4; cls >= 0; cls--) {
        const list = roads.filter((r) => r.cls === cls && r.link === link);
        const high = cls < 2;
        line(list, high ? c['highway-edge'] : c.casing, wide(cls, z, link) + edge * 2);
      }
      for (let cls = 4; cls >= 0; cls--) line(roads.filter((r) => r.cls === cls && r.link === link), cls < 2 ? c.highway : c.road, wide(cls, z, link));
    }

    // ---- names, the most important first; one that would cover another is left out ----
    const taken = [];
    const fits = (x0, y0, x1, y1) => {
      if (taken.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])) return false;
      taken.push([x0, y0, x1, y1]);
      return true;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = c.land;
    const write = (text, tx, ty, colour, halo = 3.5) => {
      ctx.lineWidth = halo;
      ctx.strokeStyle = c.land;
      ctx.strokeText(text, tx, ty);
      ctx.fillStyle = colour;
      ctx.fillText(text, tx, ty);
    };
    if (z < 420) {
      for (const t of base.towns) {
        if (t.rank > 0 && z < 26) continue;
        const [tx, ty] = [px(t.at[0]), py(t.at[1])];
        if (tx < 0 || ty < 0 || tx > w || ty > h) continue;
        ctx.font = `650 ${t.rank ? 11 : 12.5}px ${c.font}`;
        const half = ctx.measureText(t.name).width / 2 + 6;
        if (fits(tx - half, ty - 10, tx + half, ty + 10)) write(t.name, tx, ty, c.muted);
      }
    }
    if (z >= 105) {
      const named = z >= 170;
      for (const s of base.spots) {
        if (z < 230 && (IMPORTANT[s.kind] ?? 5) > 2) continue;
        if (z < 380 && (IMPORTANT[s.kind] ?? 5) > 4) continue;
        const [sx, sy] = [px(s.at[0]), py(s.at[1])];
        if (sx < 0 || sy < 0 || sx > w || sy > h) continue;
        if (!fits(sx - 13, sy - 13, sx + 13, sy + 13)) continue;
        ctx.fillStyle = c.surface;
        ctx.beginPath();
        ctx.arc(sx, sy, 9.5, 0, 7);
        ctx.fill();
        ctx.fillStyle = c.faint;
        ctx.beginPath();
        ctx.arc(sx, sy, 8, 0, 7);
        ctx.fill();
        ctx.save();
        ctx.translate(sx - 5.4, sy - 5.4);
        ctx.scale(0.45, 0.45);
        ctx.strokeStyle = c.surface;
        ctx.lineWidth = 2.6;
        ctx.stroke(glyph(GLYPH[s.kind] ?? 'pin'));
        ctx.restore();
        if (!named) continue;
        ctx.font = `600 11px ${c.font}`;
        const text = s.name.length > 24 ? `${s.name.slice(0, 23)}…` : s.name;
        const half = ctx.measureText(text).width / 2 + 3;
        if (fits(sx - half, sy + 11, sx + half, sy + 25)) write(text, sx, sy + 18, c.muted, 3);
      }
    }
    if (z >= 62) {
      const spots = new Map(); // name -> where it is already written
      const list = [...roads.filter((r) => r.name && !r.link), ...(z >= 230 ? lanes.filter((r) => r.name) : [])];
      for (const r of list) {
        ctx.font = `600 ${r.cls < 3 ? 11 : 10.5}px ${c.font}`;
        const text = r.name;
        const need = ctx.measureText(text).width + 10;
        const at = straight(r.line, need, px, py, w, h);
        if (!at || spots.get(text)?.some((o) => Math.hypot(o[0] - at.x, o[1] - at.y) < 260)) continue;
        const [bw, bh] = [Math.abs(Math.cos(at.turn)) * need + Math.abs(Math.sin(at.turn)) * 12, Math.abs(Math.sin(at.turn)) * need + Math.abs(Math.cos(at.turn)) * 12];
        if (!fits(at.x - bw / 2, at.y - bh / 2, at.x + bw / 2, at.y + bh / 2)) continue;
        (spots.get(text) ?? spots.set(text, []).get(text)).push([at.x, at.y]);
        ctx.save();
        ctx.translate(at.x, at.y);
        ctx.rotate(at.turn);
        write(text, 0, 0.5, c.muted, 3);
        ctx.restore();
      }
    }
  }
  return { node: canvas, size, frame, ready: () => !!base, stop: () => watchers.delete(told) };
}

const glyphs = new Map();
const glyph = (name) => glyphs.get(name) ?? glyphs.set(name, new Path2D(iconPath(name))).get(name);

// A stretch of road straight and long enough to write on, nearest the middle of what is in view.
function straight(line, need, px, py, w, h) {
  let best = null;
  let from = 0;
  const far = (i, j) => Math.hypot(px(line[i]) - px(line[j]), py(line[i + 1]) - py(line[j + 1]));
  let long = 0;
  for (let i = 2; i < line.length; i += 2) {
    long += far(i - 2, i);
    while (from < i - 2 && long - far(from, from + 2) >= need) { long -= far(from, from + 2); from += 2; }
    if (long < need || far(from, i) < long * 0.985) continue;
    const [x, y] = [(px(line[from]) + px(line[i])) / 2, (py(line[from + 1]) + py(line[i + 1])) / 2];
    if (x < 30 || y < 12 || x > w - 30 || y > h - 12) continue;
    const off = Math.hypot(x - w / 2, y - h / 2);
    if (best && best.off <= off) continue;
    let turn = Math.atan2(py(line[i + 1]) - py(line[from + 1]), px(line[i]) - px(line[from]));
    if (turn > Math.PI / 2) turn -= Math.PI;
    if (turn < -Math.PI / 2) turn += Math.PI;
    best = { x, y, turn, off };
  }
  return best;
}

// ---- routes ----
const kept = new Map(); // from,to -> promise of a way

// The way by road between two points: { real, km, minutes, line, at, steps }
// line is [[x, y], ...] in world km; at[i] is how many km along it point i is.
export function wayBetween(from, to) {
  const key = [from.lat, from.lng, to.lat, to.lng].map((n) => n.toFixed(4)).join();
  let way = kept.get(key);
  if (!way) {
    way = api('/v1/route', { method: 'POST', body: { from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } } }).then((r) => {
      const line = [];
      let [y, x] = [0, 0];
      for (let i = 0; i < r.line.length; i += 2) line.push(world({ lat: (y += r.line[i]) / 1e5, lng: (x += r.line[i + 1]) / 1e5 }));
      const at = [0];
      for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
      return { ...r, line, at, long: at.at(-1) };
    });
    kept.set(key, way);
    way.catch(() => kept.delete(key));
    if (kept.size > 200) kept.delete(kept.keys().next().value);
  }
  return way;
}

// Where on a way a spot is: how far along, and how far off to the side, both in km.
export function onWay(way, [x, y]) {
  let best = { side: Infinity, along: 0 };
  for (let i = 1; i < way.line.length; i++) {
    const [ax, ay] = way.line[i - 1];
    const [dx, dy] = [way.line[i][0] - ax, way.line[i][1] - ay];
    const long = dx * dx + dy * dy;
    const t = long ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / long)) : 0;
    const side = Math.hypot(ax + dx * t - x, ay + dy * t - y);
    if (side < best.side) best = { side, along: way.at[i - 1] + Math.sqrt(long) * t };
  }
  return best;
}

const pieceAt = (way, km) => {
  let [lo, hi] = [0, way.at.length - 1];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (way.at[mid] <= km) lo = mid; else hi = mid; }
  return lo;
};

const pointAt = (way, km) => {
  const i = pieceAt(way, km);
  const [a, b] = [way.line[i], way.line[Math.min(i + 1, way.line.length - 1)]];
  const long = way.at[Math.min(i + 1, way.at.length - 1)] - way.at[i];
  const t = long ? Math.min(1, Math.max(0, (km - way.at[i]) / long)) : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
};

// The spot some km along a way, and the heading there in degrees clockwise from north. The heading
// looks a little back and ahead, so a car turns through a corner instead of snapping round it.
export function spotAt(way, km, ahead = 0.016) {
  const [x, y] = pointAt(way, km);
  const [a, b] = [pointAt(way, Math.max(0, km - 0.008)), pointAt(way, Math.min(way.long, km + ahead))];
  return { x, y, heading: (Math.atan2(b[0] - a[0], a[1] - b[1]) * 180) / Math.PI };
}

// Part of a way as an SVG path in world units.
export function pathOf(way, from = 0, to = way.long) {
  if (to - from < 0.002) return '';
  const [a, b] = [spotAt(way, from), spotAt(way, to)];
  const inner = way.line.slice(pieceAt(way, from) + 1, pieceAt(way, to) + 1);
  return `M${[[a.x, a.y], ...inner, [b.x, b.y]].map(([x, y]) => `${x.toFixed(4)} ${y.toFixed(4)}`).join('L')}`;
}
