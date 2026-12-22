// Pictures of the cars for every screen. cargl.js draws them with the graphics chip. Where there is
// none, the small renderer in this file draws a simpler car: a lofted shell, lit face by face and
// drawn back to front as SVG. Both turn to any heading.
import { hasGl, onLogo, paintCar } from '/cargl.js';

export const COLOURS = { White: '#f5f5f2', Black: '#1c1d1f', Silver: '#c3c7cb', Grey: '#7d8287', Blue: '#1f5fbf', Red: '#c0302b', Green: '#1d7a4f', Yellow: '#f2c014', Brown: '#7a5232' };

const NS = 'http://www.w3.org/2000/svg';
export const s = (tag, attrs, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

const PITCH = (27 * Math.PI) / 180; // how far down the camera looks
const SIN = Math.sin(PITCH);
const COS = Math.cos(PITCH);

const paintOf = (vehicle) => COLOURS[vehicle.color] ?? '#a9b0b5';
const coat = (vehicle) => vehicle.brand?.color ?? paintOf(vehicle); // the simple renderer has one colour
export const LIVERIES = { full: 'Full colour', two: 'Two tone', stripe: 'Side stripe', door: 'Door logo only' };

// Model space: x runs to the front, y to the left, z up. The ground is z = 0.
// A body station is [x, half width, underside, shoulder]; a cabin station is
// [x, half width at the waist, half width at the roof, waist, roof].
const MODELS = {
  car: {
    body: [[-23, 7.4, 4.2, 8.6], [-22, 9, 2.8, 10.4], [-17, 9.8, 2.6, 11], [-9, 10, 2.5, 10.8], [6, 10, 2.5, 10.4], [13, 9.9, 2.6, 9.6], [19, 9.4, 2.7, 8.4], [22, 8.4, 3, 7.4], [23.2, 6.6, 3.8, 6]],
    cabin: [[-16.5, 9, 7.6, 10.8, 11.2], [-10.5, 9.2, 7, 10.6, 16.4], [-5, 9.3, 7.2, 10.5, 17.6], [2, 9.3, 7.2, 10.4, 17.4], [5.5, 9.3, 7, 10.3, 16.4], [12.5, 9, 7.6, 9.4, 9.8]],
    wheels: [[-14, 8.7, 4.6], [14, 8.7, 4.6]], mirrors: 8.5, doors: [-9.5, 0.5, 9], badge: [-0.5, 6.8],
  },
  van: {
    body: [[-23, 9.6, 3.4, 11], [-22, 10.2, 2.8, 11.4], [-9, 10.4, 2.6, 11.4], [8, 10.4, 2.6, 11.4], [16, 10.2, 2.7, 10.8], [21.5, 9.6, 3, 9], [23.2, 8, 3.8, 7.6]],
    cabin: [[-22.6, 9.8, 9, 11.2, 21], [-21, 10, 9.2, 11.2, 22.6], [-6, 10.2, 9.4, 11.2, 23], [8, 10.2, 9.3, 11.2, 22.6], [13, 10, 8.8, 11, 21], [20, 9.6, 8.4, 9.8, 10.4]],
    wheels: [[-14, 9.1, 4.6], [14.5, 9.1, 4.6]], mirrors: 15.5, doors: [-13, -1, 10], badge: [-7, 7],
  },
  // A cab in front and a box for the load behind it.
  truck: {
    body: [[-23, 8.4, 4, 8.4], [8, 8.4, 4, 8.4], [10, 10.2, 3, 11], [20, 10, 3, 10.6], [23, 9, 3.6, 9]],
    cabin: [[10.2, 9.8, 9, 11, 18.5], [12, 10, 9.2, 11, 20], [18, 9.6, 8.6, 10.6, 19], [22.4, 9, 8, 9.4, 10]],
    cargo: [[-23.5, 10.6, 8, 22], [8.5, 10.6, 8, 22]],
    wheels: [[-15, 9.2, 4.8], [16, 9.2, 4.8]], mirrors: 19, badge: [-7, 15],
  },
  keke: {
    body: [[-17, 8, 3.4, 9], [-15.5, 9, 2.8, 10], [2, 9, 2.8, 10], [9, 8, 3, 10], [14, 5.4, 3.4, 9.4], [17, 3.4, 4.4, 7.8]],
    cabin: [[-16.5, 8.6, 7.6, 9.8, 18], [-14, 9, 8, 9.8, 20.5], [-1, 9, 8, 9.8, 21.4], [7, 8, 7, 9.8, 20.4], [13, 5.4, 4.8, 9.4, 10]],
    wheels: [[-11, 9, 4.3], [13.5, 0, 4.3]], open: true, badge: [-2, 6.4],
  },
  bike: {
    body: [[-13, 1.6, 8.4, 10], [-9, 2.6, 7.6, 11], [-2, 3, 4.6, 11], [3, 3.4, 4.4, 13], [7, 2.6, 6, 12.6], [10, 1.4, 8, 11]],
    cabin: [],
    wheels: [[-12, 0, 5.4], [13, 0, 5.4]], bars: [8.5, 16], badge: [2, 9],
  },
};

// Colour maths: lighten towards white or darken towards black.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const tone = (hex, light) => {
  const to = light > 0 ? 255 : 0;
  const t = Math.min(Math.abs(light), 1);
  return `rgb(${rgb(hex).map((c) => Math.round(c + (to - c) * t)).join()})`;
};

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const n = Math.hypot(...a) || 1; return a.map((v) => v / n); };

// World space after turning: u to the right of the screen, v away from the viewer, z up.
const TOWARDS = [0, -COS, SIN];
const SUN = unit([-0.45, -0.5, 0.75]);
const HALF = unit([SUN[0] + TOWARDS[0], SUN[1] + TOWARDS[1], SUN[2] + TOWARDS[2]]);

// Heading is in degrees clockwise from north, as on the map.
function camera(heading) {
  const sin = Math.sin((heading * Math.PI) / 180);
  const cos = Math.cos((heading * Math.PI) / 180);
  const turn = ([x, y, z]) => [x * sin - y * cos, x * cos + y * sin, z];
  // Lifted so the middle of the vehicle sits on the map position.
  const screen = ([u, v, z]) => [u, -(v * SIN + z * COS) + 7];
  return { sin, cos, turn, screen, at: (p) => screen(turn(p)), depth: (p) => dot(turn(p), TOWARDS) };
}

const list = (points) => points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
const polygon = (points, fill, extra = {}) => s('polygon', { points: list(points), fill, stroke: fill, 'stroke-width': 0.35, 'stroke-linejoin': 'round', ...extra });

// One flat face, or nothing if it faces away. `inside` tells which way is out.
function face(cam, corners, inside, colour, gloss) {
  const world = corners.map(cam.turn);
  const middle = world.reduce((a, p) => [a[0] + p[0] / world.length, a[1] + p[1] / world.length, a[2] + p[2] / world.length], [0, 0, 0]);
  // Newell's method copes with slightly bent quads and repeated corners.
  let normal = [0, 0, 0];
  world.forEach((p, i) => {
    const q = world[(i + 1) % world.length];
    const n = cross(sub(p, middle), sub(q, middle));
    normal = [normal[0] + n[0], normal[1] + n[1], normal[2] + n[2]];
  });
  normal = unit(normal);
  if (dot(normal, sub(middle, cam.turn(inside))) < 0) normal = normal.map((v) => -v);
  if (dot(normal, TOWARDS) <= 0.02) return null;
  const light = (dot(normal, SUN) - 0.45) * (colour === GLASS ? 0.2 : 0.55) + gloss * Math.max(dot(normal, HALF), 0) ** 18;
  return { depth: dot(middle, TOWARDS), node: polygon(world.map(cam.screen), tone(colour, light)) };
}

const nearest = (faces) => faces.filter(Boolean).sort((a, b) => a.depth - b.depth).map((f) => f.node);

// Cross-section of the lower body at a station: rounded off at the sill and the shoulder.
const ring = ([x, w, low, high]) => {
  const h = high - low;
  const right = [[w * 0.86, low], [w, low + h * 0.28], [w, low + h * 0.68], [w * 0.95, low + h * 0.9], [w * 0.78, high], [w * 0.4, high + 0.35]];
  return [...right.map(([y, z]) => [x, -y, z]), ...[...right].reverse().map(([y, z]) => [x, y, z])];
};

function bodyFaces(cam, stations, paint) {
  const rings = stations.map(ring);
  const faces = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const [a, b] = [rings[i], rings[i + 1]];
    const inside = [(stations[i][0] + stations[i + 1][0]) / 2, 0, (stations[i][2] + stations[i][3]) / 2];
    a.forEach((p, j) => {
      const k = (j + 1) % a.length;
      const underneath = k === 0;
      faces.push(face(cam, [p, b[j], b[k], a[k]], inside, underneath ? '#202428' : paint, 0.5));
    });
  }
  for (const [end, next] of [[0, 1], [rings.length - 1, rings.length - 2]]) {
    const [x, , low, high] = stations[next];
    faces.push(face(cam, rings[end], [x, 0, (low + high) / 2], paint, 0.3));
  }
  return nearest(faces);
}

const GLASS = '#1f3447';

// The greenhouse: windows with painted pillars and roof. A keke's sides are open.
function cabinNodes(cam, stations, paint, open) {
  if (!stations.length) return [];
  const faces = [];
  const trim = [];
  const roofOf = ([x, , r, , top], side) => [x, side * r, top];
  const waistOf = ([x, w, , z], side) => [x, side * w, z];
  stations.slice(0, -1).forEach((a, i) => {
    const b = stations[i + 1];
    const inside = [(a[0] + b[0]) / 2, 0, a[3]];
    const slope = Math.abs(b[4] - a[4]) / Math.abs(b[0] - a[0]);
    const screen = slope > 0.55; // a windscreen or rear window rather than roof
    const top = face(cam, [roofOf(a, -1), roofOf(b, -1), roofOf(b, 1), roofOf(a, 1)], inside, screen ? GLASS : paint, screen ? 0.3 : 0.5);
    faces.push(top);
    if (top && screen) {
      const across = (t, k) => roofOf(a, -1).map((v, n) => {
        const near = v + (roofOf(a, 1)[n] - v) * k;
        const far = roofOf(b, -1)[n] + (roofOf(b, 1)[n] - roofOf(b, -1)[n]) * k;
        return near + (far - near) * t;
      });
      trim.push({ depth: top.depth + 0.3, node: s('polygon', { points: list([across(0.1, 0.16), across(0.1, 0.34), across(0.9, 0.62), across(0.9, 0.44)].map(cam.at)), fill: '#ffffff', 'fill-opacity': 0.14 }) });
    }
    for (const side of [-1, 1]) {
      const corners = [waistOf(a, side), waistOf(b, side), roofOf(b, side), roofOf(a, side)];
      const pane = face(cam, corners, inside, open ? '#14181b' : GLASS, open ? 0 : 0.2);
      if (!pane) continue;
      faces.push(pane);
      const line = (from, to, width) => ({
        depth: pane.depth + 0.6,
        node: s('line', { x1: cam.at(from)[0], y1: cam.at(from)[1], x2: cam.at(to)[0], y2: cam.at(to)[1], stroke: tone(paint, -0.08), 'stroke-width': width, 'stroke-linecap': 'round' }),
      });
      trim.push(line(corners[0], corners[3], 0.9), line(corners[3], corners[2], 1.1), line(corners[1], corners[2], 0.9));
      // A streak of sky across the glass.
      if (!open && b[4] - b[3] > 3 && a[4] - a[3] > 3) {
        const mix = (t, up) => {
          const low = waistOf(a, side).map((v, k) => v + (waistOf(b, side)[k] - v) * t);
          const high = roofOf(a, side).map((v, k) => v + (roofOf(b, side)[k] - v) * t);
          return low.map((v, k) => v + (high[k] - v) * up);
        };
        trim.push({ depth: pane.depth + 0.3, node: s('polygon', { points: list([mix(0.15, 0.12), mix(0.4, 0.12), mix(0.75, 0.88), mix(0.5, 0.88)].map(cam.at)), fill: '#ffffff', 'fill-opacity': 0.16 }) });
      }
    }
  });
  const first = stations[0];
  const last = stations.at(-1);
  for (const [end, inward] of [[first, stations[1]], [last, stations.at(-2)]]) {
    faces.push(face(cam, [waistOf(end, -1), waistOf(end, 1), roofOf(end, 1), roofOf(end, -1)], [inward[0], 0, inward[3]], end[4] - end[3] > 3 ? GLASS : paint, 0.5));
  }
  return nearest([...faces, ...trim]);
}

// Points round a circle standing in the x-z plane at a given y.
const disc = (cam, [x, y, z], r, from = 0, to = 2 * Math.PI) => {
  const steps = 22;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = from + ((to - from) * i) / steps;
    return cam.at([x + Math.cos(t) * r, y, z + Math.sin(t) * r]);
  });
};

function wheel(cam, x, y, r, side) {
  const thick = r * 0.62;
  const outer = y + (side * thick) / 2;
  const inner = y - (side * thick) / 2;
  const tread = Array.from({ length: 5 }, (_, i) => polygon(disc(cam, [x, inner + ((outer - inner) * i) / 4, r], r), '#14161a'));
  const facing = -side * cam.cos < 0 ? [side, 0] : null;
  const hubY = facing ? outer : inner;
  const spokes = Array.from({ length: 5 }, (_, i) => {
    const t = (i * 2 * Math.PI) / 5 + 0.3;
    const [a, b] = [cam.at([x, hubY, r]), cam.at([x + Math.cos(t) * r * 0.56, hubY, r + Math.sin(t) * r * 0.56])];
    return s('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: '#e7eaed', 'stroke-width': r * 0.17, 'stroke-linecap': 'round' });
  });
  return [
    ...tread,
    polygon(disc(cam, [x, hubY, r], r * 0.92), '#23262b'),
    polygon(disc(cam, [x, hubY, r], r * 0.64), '#aeb5bc'),
    polygon(disc(cam, [x, hubY, r], r * 0.5), '#565d65'),
    ...spokes,
    polygon(disc(cam, [x, hubY, r], r * 0.17), '#d9dde1'),
  ];
}

const shows = (cam, normal) => dot(cam.turn(normal), TOWARDS) > 0.02;

// Door gaps, handles and a dark sill along the flank that faces us.
function flank(cam, model, width, paint) {
  if (!model.doors) return [];
  const side = cam.sin < 0 ? 1 : -1;
  const y = side * (width + 0.12);
  const line = (a, b, colour, wide) => {
    const [p, q] = [cam.at([a[0], y, a[1]]), cam.at([b[0], y, b[1]])];
    return s('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: colour, 'stroke-width': wide, 'stroke-linecap': 'round' });
  };
  const [rear, front] = [model.wheels[0], model.wheels[1]];
  return [
    line([rear[0] + rear[2] + 1.4, 3.2], [front[0] - front[2] - 1.4, 3.2], '#2a2f34', 1.3),
    ...model.doors.map((x) => line([x, 3.8], [x, 10], tone(paint, -0.32), 0.35)),
    ...model.doors.slice(1).map((x) => line([x - 3.4, 8.9], [x - 1.6, 8.9], tone(paint, -0.45), 0.7)),
    line([model.body[1][0], 8], [model.body.at(-2)[0] - 2, 6.6], tone(paint, 0.35), 0.35),
  ];
}

// Lamps and grille sit on the two ends.
function lamps(cam, stations) {
  const [rear, front] = [stations[0], stations.at(-1)];
  const out = [];
  const plate = (x, y0, y1, z0, z1, fill, extra) => polygon([[x, y0, z0], [x, y1, z0], [x, y1, z1], [x, y0, z1]].map(cam.at), fill, extra);
  if (shows(cam, [1, 0, 0])) {
    const [x, w, low, high] = front;
    for (const side of [-1, 1]) out.push(plate(x + 0.1, side * w * 0.42, side * w * 0.86, high - 1.9, high - 0.4, '#fff6cf', { stroke: '#7d858c', 'stroke-width': 0.3 }));
    out.push(plate(x + 0.1, -w * 0.36, w * 0.36, low + 0.4, high - 1.3, '#1b1f23'));
  }
  if (shows(cam, [-1, 0, 0])) {
    const [x, w, , high] = rear;
    for (const side of [-1, 1]) out.push(plate(x - 0.1, side * w * 0.5, side * w * 0.88, high - 2.2, high - 0.5, '#e0362c'));
    out.push(plate(x - 0.1, -w * 0.28, w * 0.28, high - 4.2, high - 2.4, '#f2f3ee'));
  }
  return out;
}

// The mark, painted flat on the door that faces us: the company's logo, or its initials.
function badge(cam, brand, [x, z], y) {
  const side = cam.sin < 0 ? 1 : -1; // the flank turned towards the viewer
  const run = Math.sign(cam.sin) || 1; // keeps the letters reading left to right
  const [cx, cy] = cam.at([x, side * y, z]);
  const r = 3.5;
  const matrix = [run * cam.sin, -run * cam.cos * SIN, 0, COS, cx, cy].map((n) => n.toFixed(3)).join();
  const parts = [s('circle', { r, fill: '#ffffff', stroke: '#1b1f23', 'stroke-width': 0.35 })];
  if (brand.logo) parts.push(s('image', { href: brand.logo, x: -r * 0.72, y: -r * 0.72, width: r * 1.44, height: r * 1.44, preserveAspectRatio: 'xMidYMid meet' }));
  else {
    const text = s('text', { y: r * 0.38, 'text-anchor': 'middle', 'font-size': brand.letters.length > 1 ? r * 0.95 : r * 1.3, 'font-weight': 800, fill: '#0e1512' });
    text.textContent = brand.letters;
    parts.push(text);
  }
  return s('g', { transform: `matrix(${matrix})` }, ...parts);
}

// Eight headings that always show a side of the vehicle, never dead ahead or behind.
const VIEWS = [25, 65, 115, 155, 205, 245, 295, 335];
const viewOf = (heading) => VIEWS[Math.floor((((heading % 360) + 360) % 360) / 45)];

// Centred on 0,0 and about 50 units long.
function drawn(vehicle, heading = 115) {
  const model = MODELS[vehicle.vehicleClass] ?? MODELS.car;
  const paint = coat(vehicle);
  const cam = camera(viewOf(heading));
  const width = Math.max(...model.body.map((b) => b[1]));
  const length = model.body.at(-1)[0] - model.body[0][0];

  const shadow = [1, 0.86].map((k, i) => s('polygon', {
    points: list(Array.from({ length: 24 }, (_, n) => {
      const t = (n / 24) * 2 * Math.PI;
      return cam.at([Math.cos(t) * length * 0.56 * k + 0.5, Math.sin(t) * (width + 4) * k, 0]);
    })),
    fill: '#000000', 'fill-opacity': i ? 0.14 : 0.1,
  }));

  const near = [];
  const far = [];
  for (const [x, y, r] of model.wheels) {
    for (const side of y ? [-1, 1] : [1]) {
      const item = { depth: cam.depth([x, side * y, r]), x, y: side * y, r, side: y ? side : cam.sin < 0 ? 1 : -1 };
      // A wheel on the centre line is hidden by the body only when it is at the far end.
      const behind = y ? !shows(cam, [0, side, 0]) : item.depth < cam.depth([0, 0, r]);
      (behind ? far : near).push(item);
    }
  }
  const draw = (wheels) => wheels.sort((a, b) => a.depth - b.depth).flatMap((w) => wheel(cam, w.x, w.y, w.r, w.side));
  // A dark arch behind each wheel on a flank.
  const arches = near.filter((w) => w.y).map((w) => polygon(disc(cam, [w.x, w.side * (width + 0.05), w.r], w.r + 1.1, 0, Math.PI), '#15181b'));

  const extras = [];
  if (model.mirrors) {
    for (const side of [-1, 1]) {
      const node = polygon([[model.mirrors, side * (width - 0.6), 10.2], [model.mirrors - 0.8, side * (width + 1.8), 10.4], [model.mirrors - 1.2, side * (width + 1.8), 12], [model.mirrors - 0.4, side * (width - 0.6), 11.6]].map(cam.at), tone(paint, -0.15));
      extras.push({ far: !shows(cam, [0, side, 0]), node });
    }
  }
  if (model.bars) {
    const [x, z] = model.bars;
    const line = (a, b, colour, wide) => s('line', { x1: cam.at(a)[0], y1: cam.at(a)[1], x2: cam.at(b)[0], y2: cam.at(b)[1], stroke: colour, 'stroke-width': wide, 'stroke-linecap': 'round' });
    extras.push(
      { node: line([model.wheels[1][0], 0, 5.4], [x, 0, z], '#3a4046', 1.6) },
      { node: line([x, -5.5, z], [x, 5.5, z], '#1b1f23', 1.4) },
      { node: line([-7, 0, 11.6], [0, 0, 11.6], '#1b1f23', 3.2) });
  }

  const box = model.cargo ? bodyFaces(cam, model.cargo, vehicle.brand ? paint : '#e4e7ea') : [];
  // Seen from behind, the box hides the cab; from the front, the cab is nearer.
  const boxBehind = model.cargo && cam.depth([-8, 0, 15]) < cam.depth([16, 0, 15]);

  return s('g', {},
    ...shadow,
    ...extras.filter((e) => e.far).map((e) => e.node),
    ...draw(far),
    ...bodyFaces(cam, model.body, paint),
    ...flank(cam, model, width, paint),
    ...arches,
    ...lamps(cam, model.body),
    ...(boxBehind ? box : []),
    ...draw(near),
    ...cabinNodes(cam, model.cabin, paint, model.open),
    ...(boxBehind ? [] : box),
    ...extras.filter((e) => !e.far).map((e) => e.node),
    ...(vehicle.brand ? [badge(cam, vehicle.brand, model.badge, Math.max(width, model.cargo?.[0][1] ?? 0) + 0.15)] : []));
}

// Bigger vehicles need more room in the picture.
const ROOM = { truck: [74, -0.1], van: [64, -0.05], keke: [46, -0.05], bike: [44, -0.06] };
const RATIO = 1.5;
// Paints a car on a canvas of the given width in screen pixels.
function paintOn(canvas, vehicle, width, { heading = 115, pitch, spread, lift, sharp = 2 } = {}) {
  const [room, up] = ROOM[vehicle.vehicleClass] ?? [58, 0];
  const w = Math.round(width * Math.min(window.devicePixelRatio || 1, sharp));
  if (canvas.width !== w) Object.assign(canvas, { width: w, height: Math.round(w / RATIO) });
  return paintCar(canvas, vehicle, { heading, pitch, paint: paintOf(vehicle), spread: spread ?? room, lift: lift ?? up });
}

// For drawings made as SVG. The picture comes a moment after its place in the drawing.
const shots = new Map(); // look -> promise of a picture's address
export function car3d(vehicle, heading = 115) {
  if (!hasGl()) return drawn(vehicle, heading);
  const key = [vehicle.vehicleClass, vehicle.model, vehicle.color, vehicle.brand?.name, heading].join('|');
  if (!shots.has(key)) {
    const canvas = document.createElement('canvas');
    paintOn(canvas, vehicle, 280, { heading, spread: 62, lift: 0 });
    shots.set(key, new Promise((done) => { canvas.toBlob((file) => done(URL.createObjectURL(file))); }));
  }
  const image = s('image', { x: -31, y: -20.7, width: 62, height: 41.3 });
  shots.get(key).then((address) => image.setAttribute('href', address));
  return s('g', {}, image);
}

// A car as an element of its own. `look` paints it again: at another heading, or as another car.
export function carCanvas(vehicle, { width = 240, heading = 115, pitch, className = 'car3d' } = {}) {
  let now = { vehicle, heading, pitch };
  if (!hasGl()) {
    const node = s('svg', { viewBox: '-31 -21 62 40', class: className, role: 'img' }, drawn(vehicle, heading));
    return { node, look: (next) => { now = { ...now, ...next }; node.replaceChildren(drawn(now.vehicle, now.heading)); } };
  }
  const node = document.createElement('canvas');
  node.className = className;
  node.setAttribute('role', 'img');
  const look = (next) => { now = { ...now, ...next }; paintOn(node, now.vehicle, width, now); };
  look({});
  // A logo that arrives later is painted on then.
  let seen = false;
  const stop = onLogo(() => { seen ||= node.isConnected; if (seen && !node.isConnected) stop(); else look({}); });
  return { node, look };
}

const label = (vehicle) => `${vehicle.brand?.name ?? ''} ${vehicle.color ?? ''} car`.trim();
export function car3dPicture(vehicle, options) {
  const { node } = carCanvas(vehicle, options);
  node.setAttribute('aria-label', label(vehicle));
  return node;
}

// A car that can be turned round with a finger, the mouse or the arrow keys.
export function carViewer(vehicle) {
  const car = carCanvas(vehicle, { width: 300, heading: 150, pitch: 22 });
  const { node } = car;
  if (!hasGl()) return Object.assign(node, { look: car.look });
  let heading = 150;
  let from = null;
  let speed = 0;
  let running = false;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const turn = (by) => { heading = (heading + by + 360) % 360; car.look({ heading }); };
  const run = () => {
    if (from !== null || Math.abs(speed) < 0.15 || !node.isConnected) { running = false; return; }
    turn(speed);
    speed *= 0.94;
    requestAnimationFrame(run);
  };
  const go = () => { if (!running) { running = true; requestAnimationFrame(run); } };
  node.classList.add('spin');
  node.tabIndex = 0;
  node.setAttribute('aria-label', `${label(vehicle)}. Drag or use the arrow keys to turn it.`);
  node.addEventListener('pointerdown', (e) => { from = e.clientX; speed = 0; node.setPointerCapture(e.pointerId); });
  node.addEventListener('pointermove', (e) => {
    if (from === null) return;
    speed = (from - e.clientX) * 0.7;
    from = e.clientX;
    turn(speed);
  });
  const end = () => { from = null; if (!still) go(); };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
  node.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: 15, ArrowRight: -15 }[e.key];
    if (by) { e.preventDefault(); turn(by); }
  });
  // It turns in as it arrives, which shows that it can be turned.
  if (!still) { heading = 60; car.look({ heading }); speed = 5.4; go(); }
  return Object.assign(node, { look: car.look });
}

// A parcel seen from the same height as the cars: top, two sides and a strip of tape.
function parcelArt() {
  const card = '#d99a4e';
  const face = (points, light, fill = card) => polygon(points, tone(fill, light));
  return s('g', {},
    s('ellipse', { cx: 0, cy: 13, rx: 21, ry: 5, fill: '#000000', 'fill-opacity': 0.12 }),
    face([[-18, -8], [0, -1], [0, 17], [-18, 9]], -0.04),
    face([[0, -1], [18, -8], [18, 9], [0, 17]], -0.22),
    face([[-18, -8], [0, -16], [18, -8], [0, -1]], 0.28),
    face([[-11, -11.1], [-7, -12.9], [11, -5.3], [7, -3.7]], 0.2, '#f4e3b8'),
    face([[7, -3.7], [11, -5.3], [11, 2], [7, 3.6]], -0.05, '#f4e3b8'));
}

// Head and shoulders, for the passengers above a shared car.
const rider = (x, y, colour) => s('g', {},
  s('path', { d: `M${x - 6.5} ${y + 11} a6.5 6.5 0 0 1 13 0 z`, fill: tone(colour, -0.15) }),
  s('circle', { cx: x, cy: y, r: 4.6, fill: colour }),
  s('circle', { cx: x - 1.4, cy: y - 1.5, r: 1.6, fill: tone(colour, 0.55) }));

// The pictures on the Ride, Share and Send tabs.
export function modeArt(mode) {
  const art = mode === 'delivery' ? [parcelArt()]
    : mode === 'share' ? [rider(-9, -20, '#1f5fbf'), rider(8, -22, '#1d7a4f'), car3d({ vehicleClass: 'economy', color: 'Yellow' })]
      : [car3d({ vehicleClass: 'economy', color: 'Yellow' })];
  return s('svg', { viewBox: mode === 'share' ? '-31 -28 62 47' : mode === 'delivery' ? '-25 -19 50 39' : '-31 -21 62 40', class: 'modeart', 'aria-hidden': 'true' }, ...art);
}
