// The cars in 3D, drawn by the phone's graphics chip: smooth bodies, glass, lamps, and the
// livery of the company that runs them. One hidden canvas draws every car; the pictures are copied
// from it. Where there is no WebGL, car3d.js draws its simpler version instead.
// The shapes are our own and stand for a kind of car. They carry no maker's badge or design.

// Model space, in tenths of a metre: x runs to the front, y to the left, z up, ground at z = 0.
// body:  [x, half width, underside, top]
// cabin: [x, half width at the waist, half width at the roof, waist, roof]
const SEDAN = {
  body: [[-23.2, 6.6, 4.6, 8], [-22.6, 8, 3.2, 9.4], [-21, 8.7, 2.4, 10], [-15, 9.05, 2, 10], [-6, 9.2, 1.9, 9.6], [4, 9.2, 1.9, 9.3], [10, 9.1, 1.9, 9], [15, 9, 2, 8.5], [19, 8.7, 2, 7.8], [21.6, 8, 2.2, 6.9], [22.8, 6.9, 2.7, 6], [23.2, 5.4, 3.4, 5]],
  cabin: [[-18.6, 7.9, 7.4, 9.7, 9.8], [-15.5, 8.1, 6.9, 9.7, 11.6], [-11.5, 8.3, 6.4, 9.6, 13.7], [-6, 8.45, 6.3, 9.4, 14.8], [0, 8.45, 6.3, 9.2, 14.7], [4, 8.4, 6.4, 9.1, 13.8], [8.5, 8.3, 6.9, 9, 11.3], [12.8, 8, 7.6, 8.8, 8.9]],
  front: [3, 12.4], rear: [-18.3, -10.6], pillars: [-3, -12.2], doors: [6.4, -3, -11], wheels: [-13.6, 13.6, 3.35], sign: [-3, 14.8], logo: [1.6, 6], lamp: [5.7, 7.5, 7.4, 9.2],
};
const HATCH = {
  body: [[-19.6, 6.8, 4, 8.6], [-19, 8, 2.8, 10], [-17, 8.6, 2.2, 10.3], [-11, 8.9, 2, 10.1], [-2, 9, 1.9, 9.7], [6, 9, 1.9, 9.4], [12, 8.9, 2, 8.9], [16, 8.6, 2.1, 8.2], [18.6, 7.9, 2.4, 7.2], [19.8, 6.4, 3, 6]],
  cabin: [[-19, 7.7, 7.2, 9.8, 10.2], [-17.6, 7.9, 6.7, 9.8, 13], [-14.5, 8.1, 6.4, 9.7, 15], [-7, 8.3, 6.4, 9.6, 15.7], [-1, 8.3, 6.4, 9.4, 15.3], [3, 8.3, 6.5, 9.3, 14], [7, 8.2, 6.9, 9.2, 11.6], [11, 7.9, 7.5, 9, 9.1]],
  front: [2, 10.6], rear: [-18.9, -15.2], pillars: [-4, -12.5], doors: [5, -4, -11], wheels: [-12.4, 12.4, 3.35], sign: [-5, 15.7], logo: [0.6, 6], lamp: [6, 7.8, 7.4, 9.6],
};
const SUV = {
  body: [[-22.6, 7.6, 5, 9.6], [-22, 8.9, 3.6, 11.4], [-20, 9.4, 3, 11.8], [-12, 9.6, 2.8, 11.6], [-2, 9.7, 2.7, 11.3], [7, 9.7, 2.7, 11], [14, 9.6, 2.8, 10.6], [18.6, 9.3, 2.9, 9.9], [21.4, 8.5, 3.2, 8.8], [22.6, 7, 3.9, 7.4]],
  cabin: [[-21.9, 8.5, 8, 11.4, 11.8], [-20.4, 8.7, 7.4, 11.4, 15], [-17, 8.8, 7.2, 11.3, 17], [-8, 8.9, 7.2, 11.1, 17.6], [0, 8.9, 7.2, 10.9, 17.2], [4, 8.9, 7.3, 10.8, 16], [8, 8.8, 7.7, 10.8, 13.4], [12, 8.5, 8.2, 10.6, 10.7]],
  front: [3, 11.6], rear: [-21.8, -18], pillars: [-3.6, -13], doors: [6, -3.6, -12], wheels: [-14, 13.8, 3.9], sign: [-6, 17.6], logo: [1.2, 7.2], lamp: [7.6, 9.4, 8.8, 11.2], rails: true,
};
const PICKUP = {
  ...SUV,
  body: [[-26, 8, 5, 10.4], [-25.4, 9.2, 3.8, 11.4], [-22, 9.4, 3.2, 11.4], [-12, 9.5, 3, 11.3], [-2, 9.6, 2.9, 11.2], [7, 9.6, 2.9, 10.9], [14, 9.5, 3, 10.5], [19, 9.2, 3.1, 9.8], [21.8, 8.4, 3.4, 8.7], [23, 7, 4, 7.4]],
  cabin: [[-7.6, 8.7, 8, 11.1, 11.4], [-6.6, 8.8, 7.4, 11.1, 16.2], [-4, 8.8, 7.2, 11, 17], [0, 8.8, 7.2, 10.9, 16.8], [3.6, 8.8, 7.3, 10.8, 15.8], [7.6, 8.7, 7.7, 10.7, 13.2], [11.6, 8.4, 8.1, 10.5, 10.6]],
  rear: [-7.5, -5.6], pillars: [-0.4, -90], doors: [6, -0.4, -7], wheels: [-15.4, 14.4, 4], bed: [-24.6, -8.6, 8, 11.5], sign: [-1.6, 17], rails: false,
};
const VAN = {
  body: [[-25.6, 8.4, 5, 10.6], [-25, 9.2, 3.4, 11.6], [-22, 9.4, 2.8, 11.8], [-10, 9.5, 2.6, 11.7], [4, 9.5, 2.6, 11.6], [14, 9.5, 2.7, 11.3], [20, 9.3, 2.8, 10.4], [23.6, 8.6, 3, 9], [25, 7, 3.6, 7.6]],
  cabin: [[-25, 8.8, 8.4, 11.4, 12], [-24.4, 9, 7.9, 11.4, 20], [-21.5, 9.1, 7.7, 11.4, 21.4], [-8, 9.1, 7.7, 11.4, 21.6], [6, 9.1, 7.7, 11.3, 21.4], [11, 9.1, 7.7, 11.2, 20.4], [15, 9, 8, 11.1, 17], [19.6, 8.8, 8.4, 10.8, 11.4], [21, 8.6, 8.4, 10.3, 10.4]],
  front: [10.4, 19.8], rear: [-24.9, -23.6], pillars: [7, -4], extra: -14, doors: [13, 5, -8], wheels: [-15.6, 15.2, 3.6], sign: [2, 21.5], logo: [-3, 7.2], lamp: [7.4, 9.4, 8.4, 11],
};
const TRUCK = {
  body: [[10, 9.2, 4, 10], [11, 9.7, 3.2, 11.6], [20, 9.7, 3, 11.4], [23.6, 9.3, 3.2, 10.6], [24.8, 8, 4, 9]],
  cabin: [[10.2, 9.2, 8.8, 11, 11.8], [10.8, 9.3, 8.4, 11, 20], [13, 9.3, 8.2, 11, 21.4], [18, 9.3, 8.2, 11, 21], [21, 9.2, 8.4, 11, 18], [24, 8.8, 8.4, 10.6, 11]],
  front: [18.4, 23.8], rear: [-90, -89], pillars: [-90, -91], doors: [20, 12, -90], wheels: [-15, 17.4, 4.4], sign: [-90, 0], logo: [-7, 15], logoSize: 4.6, lamp: [6.4, 8.4, 7.4, 11],
  box: [-25, 8.6, 10.2, 7.6, 25],
};
const KEKE = {
  body: [[-13.6, 6, 4.4, 9], [-13, 7, 3.2, 10], [-8, 7.4, 2.8, 10], [-1, 7.4, 2.6, 5.4], [5, 6.8, 2.7, 5.6], [9, 5.4, 3.2, 9.6], [12.4, 3.8, 4, 9.4], [14.4, 2.2, 5.2, 8]],
  front: [-90, -89], rear: [-90, -89], pillars: [-90, -91], doors: [-90, -91, -92], wheels: [-9, 11.6, 2.7], sign: [-3, 19.4], logo: [-9.6, 6.4], logoSize: 2.2, lamp: [7, 8.8, 0, 1.4], keke: true,
};
const BIKE = { bike: true, wheels: [-9, 9.6, 4.1], front: [-90, -89], rear: [-90, -89], pillars: [-90, -91], doors: [-90, -91, -92], sign: [-90, 0], logo: [-10.4, 15.4], logoSize: 2.6, lamp: [90, 91, 0, 0] };

// Which shape a model has, going by its name.
const SHAPES = [
  [PICKUP, /hilux|ranger|l200|navara|frontier|amarok|tacoma|tundra|pick ?up|d-?max/i],
  [SUV, /highlander|rav ?4|venza|cr-?v|pilot|hr-?v|kona|tucson|santa|creta|sportage|sorento|seltos|soul|x-?trail|qashqai|pathfinder|patrol|murano|rogue|\b[rgln]x|prado|cruiser|runner|gl[kces]|\bml\b|edge|explorer|escape|ecosport|[23]008|5008|tiguan|touareg|vitara|jimny|atto|tang|song|yuan|g40|g5|g6|g80|suv|jeep/i],
  [HATCH, /yaris|vitz|picanto|morning|i10|i20|i30|getz|golf|polo|swift|alto|celerio|matrix|fiesta|focus|figo|[12]0[678]\b|dolphin|seagull|micra|note|leaf|\bfit\b|jazz|starlet|spark|hatch/i],
  [VAN, /hiace|sienna|urvan|sprinter|transit|bus|h1\b|starex|quest|odyssey|express/i],
];
function shapeOf(v) {
  if (v.vehicleClass === 'keke') return KEKE;
  if (v.vehicleClass === 'bike') return BIKE;
  if (v.vehicleClass === 'van') return VAN;
  if (v.vehicleClass === 'truck') return TRUCK;
  return SHAPES.find(([, name]) => name.test(v.model ?? ''))?.[0] ?? SEDAN;
}

// ---- building the shapes ----
const PAINT = 0, CABIN = 1, RUBBER = 2, RIM = 3, DARK = 4, CHROME = 5, LAMP = 6, TAIL = 7, SIGN = 8, CARGO = 9, GLASS = 10, SHADOW = 11, SEAT = 12, BOX = 13;

const mix = (a, b, t) => a + (b - a) * t;
// A smooth curve through the stations, without overshooting between them.
function curve(rows, x) {
  let i = 0;
  while (i < rows.length - 2 && x > rows[i + 1][0]) i++;
  const [a, b] = [rows[i], rows[i + 1]];
  const h = b[0] - a[0];
  const t = Math.min(1, Math.max(0, (x - a[0]) / h));
  const [p, n] = [rows[i - 1], rows[i + 2]];
  const slope = (l, m, r, k) => {
    if (!l || !r) return 0;
    const [d0, d1] = [(m[k] - l[k]) / (m[0] - l[0]), (r[k] - m[k]) / (r[0] - m[0])];
    return d0 * d1 <= 0 ? 0 : (2 * d0 * d1) / (d0 + d1);
  };
  return a.map((_, k) => {
    if (!k) return x;
    const [m0, m1] = [i ? slope(p, a, b, k) : (b[k] - a[k]) / h, n ? slope(a, b, n, k) : (b[k] - a[k]) / h];
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * b[k] + (t3 - t2) * h * m1;
  });
}

class Mesh {
  constructor() { this.data = []; }
  // A grid of points, with normals worked out from its neighbours.
  sheet(grid, mat, uv = () => [0, 0], flip = 1) {
    const [n, m] = [grid.length, grid[0].length];
    const at = (i, j) => grid[Math.min(n - 1, Math.max(0, i))][Math.min(m - 1, Math.max(0, j))];
    const points = grid.map((row, i) => row.map((q, j) => {
      const [a, b, c, d] = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)];
      const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [d[0] - c[0], d[1] - c[1], d[2] - c[2]]];
      const k = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = (Math.hypot(...k) || 1) * flip;
      return [...q, k[0] / l, k[1] / l, k[2] / l, mat, ...uv(i, j, q)];
    }));
    for (let i = 0; i < n - 1; i++) for (let j = 0; j < m - 1; j++) this.data.push(...points[i][j], ...points[i + 1][j], ...points[i + 1][j + 1], ...points[i][j], ...points[i + 1][j + 1], ...points[i][j + 1]);
  }
  flat(corners, normal, mat, uvs = [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const q = corners.map((c, i) => [...c, ...normal, mat, ...uvs[i]]);
    this.data.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
  }
  // A box with softened light at its edges.
  box([x0, x1], [y0, y1], [z0, z1], mat) {
    this.flat([[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0], mat);
    this.flat([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], [-1, 0, 0], mat);
    this.flat([[x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1]], [0, 1, 0], mat);
    this.flat([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], mat);
    this.flat([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], mat, [[0, 0], [0, 0], [0, 0], [0, 0]]);
  }
  tube(a, b, r, mat) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d) || 1;
    const w = d.map((x) => x / l);
    const side = Math.abs(w[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
    let u = [w[1] * side[2] - w[2] * side[1], w[2] * side[0] - w[0] * side[2], w[0] * side[1] - w[1] * side[0]];
    const ul = Math.hypot(...u);
    u = u.map((x) => x / ul);
    const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    const ring = (c) => Array.from({ length: 11 }, (_, i) => { const t = (i / 10) * 2 * Math.PI; return [0, 1, 2].map((k) => c[k] + (u[k] * Math.cos(t) + v[k] * Math.sin(t)) * r); });
    this.sheet([ring(a), ring(b)], mat);
  }
  ball([x, y, z], [rx, ry, rz], mat) {
    this.sheet(Array.from({ length: 11 }, (_, i) => { const p = (i / 10) * Math.PI; return Array.from({ length: 17 }, (_, j) => { const t = (j / 16) * 2 * Math.PI; return [x - Math.cos(p) * rx, y + Math.sin(p) * Math.cos(t) * ry, z + Math.sin(p) * Math.sin(t) * rz]; }); }), mat);
  }
  // Turned round the axle: tyre, rim and hub.
  wheel(x, y, r, side, thick) {
    const profile = [[r * 0.9, -thick], [r, -thick * 0.7], [r, thick * 0.6], [r * 0.93, thick * 0.95], [r * 0.7, thick], [r * 0.68, thick * 0.72], [0.01, thick * 0.84]];
    for (let k = 0; k < profile.length - 1; k++) {
      const [a, b] = [profile[k], profile[k + 1]];
      const ring = ([q, h]) => Array.from({ length: 33 }, (_, i) => { const t = (i / 32) * 2 * Math.PI; return [x + Math.cos(t) * q, y + side * h, r + Math.sin(t) * q]; });
      this.sheet([ring(a), ring(b)], k < 4 ? RUBBER : RIM, (i, j) => [(i ? b : a)[0] / r, (j / 32) * 2 * Math.PI], side);
    }
  }
}

const SLICES = 44;
function bodyRing([x, w, low, high]) {
  const h = high - low;
  // From the middle of the underside, up the right flank and over to the middle of the top.
  const half = [[0, low], [w * 0.7, low], [w * 0.9, low + h * 0.05], [w * 0.975, low + h * 0.16], [w, low + h * 0.34], [w * 1.005, low + h * 0.5], [w * 0.995, low + h * 0.66], [w * 0.97, low + h * 0.8], [w * 0.925, low + h * 0.91], [w * 0.84, low + h * 0.98], [w * 0.66, high + 0.12], [w * 0.34, high + 0.32], [0, high + 0.4]];
  return [...half.map(([y, z]) => [x, -y, z]), ...half.slice(0, -1).reverse().map(([y, z]) => [x, y, z])];
}
function cabinRing([x, w, r, waist, roof]) {
  const h = roof - waist;
  const e = Math.min(1, h * 0.3);
  const half = [[w, waist - 0.7, 0], [w, waist, 0.04], [mix(w, r, 0.26) + 0.12, waist + h * 0.24, 0.27], [mix(w, r, 0.52) + 0.16, waist + h * 0.5, 0.54], [mix(w, r, 0.8) + 0.1, waist + h * 0.76, 0.82], [r, roof - e * 0.5, 0.97], [r * 0.93, roof - e * 0.12, 1.4], [r * 0.8, roof + 0.05, 2], [r * 0.45, roof + 0.3, 2], [0, roof + 0.4, 2]];
  const right = half.map(([y, z, u]) => [x, -y, z, u]);
  return [...right, ...half.slice(0, -1).reverse().map(([y, z, u]) => [x, y, z, u])];
}
const slices = (rows, n) => Array.from({ length: n + 1 }, (_, i) => curve(rows, mix(rows[0][0], rows.at(-1)[0], 0.5 - 0.5 * Math.cos((i / n) * Math.PI))));

function build(model) {
  const m = new Mesh();
  const { wheels: [back, front, r] } = model;
  if (model.bike) return bikeMesh(m, model);
  const body = slices(model.body, SLICES).map(bodyRing);
  m.sheet(body, PAINT);
  for (const [end, dir] of [[body[0], -1], [body.at(-1), 1]]) {
    const mid = [end[0][0] + dir * 0.35, 0, (end[0][2] + end[12][2]) / 2];
    m.sheet([end, end.map((q) => [mid[0], q[1] * 0.02, mix(q[2], mid[2], 0.98)])], PAINT, undefined, 1);
  }
  const wide = Math.max(...model.body.map((b) => b[1]));
  if (model.cabin) {
    const cabin = slices(model.cabin, SLICES).map(cabinRing);
    m.sheet(cabin.map((ring) => ring.map((q) => q.slice(0, 3))), CABIN, (i, j) => [cabin[i][j][3], Math.min(9, cabin[i][5][2] - cabin[i][1][2])]);
    // Mirrors
    const mx = model.front[1] - (model.box ? 3 : 3.6);
    const mz = curve(model.cabin, mx)[3] + 1.4;
    for (const side of [-1, 1]) m.ball([mx, side * (wide + 0.9), mz], [0.8, 1.2, 0.75], DARK);
  }
  if (model.rails) for (const side of [-1, 1]) m.tube([-16, side * 6.6, 17.7], [1, side * 6.6, 17.6], 0.22, DARK);
  if (model.bed) {
    const [x0, x1, y, z] = model.bed;
    m.flat([[x0, -y, z], [x1, -y, z], [x1, y, z], [x0, y, z]], [0, 0, 1], DARK);
  }
  if (model.box) {
    const [x0, x1, y, z0, z1] = model.box;
    m.box([x0, x1], [-y, y], [z0, z1], CARGO);
    m.box([x0 + 1, 12], [-4.5, 4.5], [4, 7.6], DARK);
    for (const x of [back - 4.8, back + 4.8]) for (const side of [-1, 1]) m.wheel(x, side * 7.6, r, side, 1.9);
  } else if (!model.keke) for (const side of [-1, 1]) m.wheel(back, side * (wide - 1.35), r, side, 1.25);
  if (model.keke) {
    for (const side of [-1, 1]) m.wheel(back, side * 6.6, r, side, 0.85);
    m.wheel(front, 0, r, 1, 0.85);
    m.wheel(front, 0, r, -1, 0.85);
    // Canopy, posts, windscreen and seats
    const canopy = [[-13.4, 6.4, 17.4, 18], [-12.6, 7.4, 17, 18.8], [-6, 7.7, 16.9, 19.5], [1, 7.5, 16.9, 19.3], [6.4, 6.7, 16.8, 18.6], [7.4, 6, 16.9, 17.8]];
    m.sheet(slices(canopy, 26).map(bodyRing), BOX);
    m.sheet([[[-13, -6.8, 9], [-13, -2, 9.6], [-13, 2, 9.6], [-13, 6.8, 9]], [[-13, -6.8, 17.6], [-13.4, -2, 17.8], [-13.4, 2, 17.8], [-13, 6.8, 17.6]]], BOX, undefined, -1);
    for (const side of [-1, 1]) {
      m.tube([8.8, side * 4.6, 9], [6.2, side * 6.2, 17.4], 0.3, DARK);
      m.tube([-1.4, side * 7, 5.4], [-1.4, side * 7.1, 17.2], 0.26, DARK);
    }
    m.flat([[9.2, -4.6, 9.2], [9.2, 4.6, 9.2], [6.5, 6, 17], [6.5, -6, 17]], [0.95, 0, 0.32], GLASS);
    m.box([-10.5, -3.5], [-6, 6], [5, 8.6], SEAT);
    m.box([-11.6, -9.8], [-6, 6], [8, 13.4], SEAT);
    m.box([1.6, 5], [-2.4, 2.4], [5, 8.4], SEAT);
    m.tube([8.6, -3.4, 11], [8.6, 3.4, 11], 0.35, DARK);
  } else for (const side of [-1, 1]) m.wheel(front, side * (wide - 1.35), r, side, 1.25);
  return m.data;
}

function bikeMesh(m, model) {
  const [back, front, r] = model.wheels;
  for (const x of [back, front]) for (const side of [-1, 1]) m.wheel(x, 0, r, side, 0.75);
  for (const side of [-1, 1]) {
    m.tube([front, side * 0.9, r], [6, side * 0.9, 13.6], 0.32, CHROME);
    m.tube([back, side * 1, r], [-1, side * 1, 6.4], 0.32, DARK);
    m.tube([back + 1, side * 1.2, r + 1], [-6, side * 1.2, 11], 0.3, CHROME);
    m.tube([5.6, 0, 14], [4.4, side * 4.4, 14.8], 0.32, DARK);
    m.ball([4, side * 4.6, 16.6], [0.3, 1, 0.7], DARK);
  }
  m.box([-2.6, 3.2], [-1.9, 1.9], [3.6, 8.2], DARK); // engine
  m.tube([-1, -2, 4.4], [-11, -2.2, 5.6], 0.55, CHROME); // exhaust
  m.ball([2.4, 0, 11], [4.4, 2.3, 2.3], PAINT);
  m.ball([-3.4, 0, 11.4], [5, 1.9, 1.1], SEAT);
  m.ball([-8.6, 0, 10.2], [2.8, 1.5, 1.2], PAINT);
  m.ball([front - 0.4, 0, r * 2 + 0.6], [3, 0.95, 0.6], PAINT);
  m.ball([7.4, 0, 13], [1.2, 1.4, 1.4], LAMP);
  m.box([-13.6, -7.2], [-3.4, 3.4], [11.8, 18.6], CARGO);
  return m.data;
}

// ---- the graphics program ----
const VERTEX = `
attribute vec3 pos; attribute vec3 normal; attribute float mat; attribute vec2 uv;
uniform mat3 turn; uniform vec4 frame; uniform float depth; uniform float persp;
varying vec3 p; varying vec3 n; varying float m; varying vec2 q;
void main() {
  vec3 w = turn * (pos - vec3(0., 0., frame.z));
  p = pos; n = turn * normal; m = mat; q = uv;
  float k = 1. - w.z * persp;
  gl_Position = vec4(w.x * frame.x, w.y * frame.y + frame.w * k, -w.z * depth * k, k);
}`;
// Everything small is painted on: door gaps, windows, lamps, wheel arches, livery, plate.
const FRAGMENT = `
precision highp float;
varying vec3 p; varying vec3 n; varying float m; varying vec2 q;
uniform vec3 paint; uniform vec3 brand; uniform vec3 view; uniform mat3 turn;
uniform vec4 wheels; uniform vec3 doors; uniform vec4 screens; uniform vec4 pillars; uniform vec4 lamp; uniform vec4 logo; uniform vec4 ends;
uniform float livery; uniform float marked; uniform sampler2D art;

vec3 room(vec3 d) { // what the paint reflects: sky, horizon, ground and two long lights
  float up = d.y;
  vec3 c = mix(vec3(.34, .36, .37), vec3(.80, .86, .92), smoothstep(-.06, .10, up));
  c = mix(c, vec3(.52, .66, .84), smoothstep(.12, 1., up));
  c += vec3(1.25) * smoothstep(.55, .72, up) * smoothstep(.96, .80, up) * smoothstep(.75, .2, abs(d.x + .25));
  c += vec3(.55) * smoothstep(.18, .26, up) * smoothstep(.44, .34, up) * smoothstep(.2, .8, d.x);
  return c;
}
float line(float a, float b, float w) { return 1. - smoothstep(w * .5, w, abs(a - b)); }
float inside(float a, float lo, float hi, float s) { return smoothstep(lo - s, lo + s, a) * (1. - smoothstep(hi - s, hi + s, a)); }

void main() {
  vec3 N = normalize(n);
  vec3 V = view;
  if (dot(N, V) < 0.) N = -N;
  float side = step(.001, p.y) * 2. - 1.;
  float mat = floor(m + .5);
  if (mat > 10.5 && mat < 11.5) { // soft shadow on the ground
    float d = length(max(abs(q) - vec2(.62, .34), 0.) / vec2(.38, .66));
    gl_FragColor = vec4(0., 0., 0., .46 * pow(max(0., 1. - d), 1.6));
    return;
  }
  vec3 base = paint; float gloss = 1.; float metal = 0.; float glow = 0.; float rough = 0.;
  vec3 wrap = paint; // the paint, with the livery over it
  float flank = smoothstep(.35, .6, abs((n * turn).y)) ;
  if (livery < .5) wrap = brand;
  else if (livery < 1.5) wrap = mix(brand, paint, smoothstep(-.12, .12, p.z - (6.9 + p.x * .035)));
  else if (livery < 2.5) {
    float s = p.z - (4.7 + p.x * .06);
    wrap = mix(paint, brand, inside(s, 0., 1.9, .08) * flank);
    wrap = mix(wrap, brand, inside(s, 2.5, 2.9, .06) * flank);
  }
  if (mat < .5) {
    base = wrap;
    float arch = min(length(vec2(p.x - wheels.x, p.z - wheels.z)), length(vec2(p.x - wheels.y, p.z - wheels.z)));
    float hole = (1. - smoothstep(wheels.z + .95, wheels.z + 1.1, arch)) * step(wheels.w, abs(p.y));
    float lip = inside(arch, wheels.z + 1.05, wheels.z + 1.5, .1) * step(wheels.w, abs(p.y)) * .22;
    float gap = max(max(line(p.x, doors.x, .16), line(p.x, doors.y, .16)), line(p.x, doors.z, .16)) * flank * step(3.1, p.z);
    float handle = (inside(p.x, doors.y + .9, doors.y + 2.5, .08) + inside(p.x, doors.z + .9, doors.z + 2.5, .08)) * line(p.z, logo.y + 2.3, .3) * flank;
    float sill = 1. - smoothstep(ends.z + .75, ends.z + 1., p.z);
    base = mix(base, base * .3, max(gap * .8, lip));
    base = mix(base, base * .5, handle);
    if (hole > .5) { base = vec3(.03); gloss = 0.; }
    if (sill > .5 && hole < .5) { base = vec3(.06, .065, .07); gloss = .25; }
    // front and back
    float nose = smoothstep(ends.y - 3.4, ends.y - 3., p.x);
    float tail = 1. - smoothstep(ends.x + 1.5, ends.x + 1.9, p.x);
    float eye = inside(p.z, lamp.x + (abs(p.y) - lamp.w) * .12, lamp.y, .08);
    float grille = nose * inside(p.z, ends.z + 1.1, lamp.x - .1, .1) * (1. - smoothstep(lamp.w * .6, lamp.w * .64, abs(p.y)));
    if (grille > .5) { base = vec3(.045) + .05 * step(.5, fract(p.z * 1.6)); gloss = .35; }
    if (nose * eye * smoothstep(lamp.w * .52, lamp.w * .56, abs(p.y)) > .5) { base = vec3(.93, .96, 1.); glow = .45; gloss = .8; }
    float back = tail * inside(p.z, ends.w - 2.9, ends.w - 1.1, .08);
    if (back * smoothstep(lamp.z * .48, lamp.z * .52, abs(p.y)) > .5) { base = vec3(.78, .04, .05); glow = .3; gloss = .9; }
    float plate = (nose * inside(p.z, ends.z + 1.2, ends.z + 2.5, .05) + tail * inside(p.z, ends.w - 4.9, ends.w - 3.4, .05)) * inside(p.y, -2.6, 2.6, .05);
    if (plate > .5) {
      float low = p.x > 0. ? ends.z + 1.2 : ends.w - 4.9; float tall = p.x > 0. ? 1.3 : 1.5;
      vec2 t = vec2((p.x > 0. ? p.y : -p.y) / 5.2 + .5, (p.z - low) / tall);
      base = texture2D(art, vec2(.5 + t.x * .5, .5 + t.y * .5)).rgb; gloss = .15;
    }
  } else if (mat < 1.5) {
    float tall = q.y;
    float top = step(1.02, q.x);
    float win = inside(q.x, .13, .87, .02) * (1. - top) * step(1.6, tall);
    float post = max(max(line(p.x, pillars.x, .75), line(p.x, pillars.y, .85)), line(p.x, pillars.z, .8));
    float ahead = inside(p.x, screens.x, screens.y, .12);
    float behind = inside(p.x, screens.z, screens.w, .12);
    float sweep = clamp((tall - 1.6) / 1.6, 0., 1.);
    float glass = max(win * (1. - post) * sweep, step(1.9, q.x) * max(ahead, behind));
    base = livery > .5 && livery < 2.5 ? paint : wrap;
    if (glass > .5) { base = vec3(.035, .05, .06); gloss = 1.7; }
    else if (win > .5) { base = vec3(.03); gloss = .5; }
  } else if (mat < 2.5) { base = vec3(.045); gloss = .12; rough = 1.; }
  else if (mat < 3.5) {
    float star = smoothstep(-.15, .05, cos(q.y * 5.) - (.55 - q.x * .5));
    float cap = 1. - smoothstep(.12, .15, q.x);
    base = mix(vec3(.05), vec3(.74, .76, .78), max(star, max(cap, smoothstep(.60, .64, q.x)))); metal = .5; gloss = .5;
  } else if (mat < 4.5) { base = vec3(.055, .06, .065); gloss = .4; }
  else if (mat < 5.5) { base = vec3(.7, .72, .75); metal = .8; }
  else if (mat < 6.5) { base = vec3(.95, .97, 1.); glow = .4; }
  else if (mat < 7.5) { base = vec3(.75, .03, .04); glow = .3; }
  else if (mat < 8.5) { base = q.x < 0. ? vec3(.97, .95, .86) : texture2D(art, vec2(.5 + q.x * .5, q.y * .5)).rgb; glow = .3; gloss = .3; }
  else if (mat < 9.5) { base = marked > .5 ? mix(vec3(.93), brand, livery < .5 ? 1. : livery < 1.5 ? step(p.z, 13.5) : livery < 2.5 ? inside(p.z - p.x * .05, 9.6, 12., .1) : 0.) : vec3(.92, .93, .94); gloss = .35; }
  else if (mat < 10.5) { base = vec3(.10, .14, .16); gloss = 1.8; }
  else if (mat < 12.5) { base = vec3(.07, .07, .075); gloss = .12; }
  else { base = mix(wrap, paint, step(.5, livery) * step(livery, 2.5)); gloss = .55; }

  // The company's mark on the doors
  if (marked > .5 && (mat < .5 || (mat > 8.5 && mat < 9.5)) && flank > .5) {
    vec2 t = vec2(-side * (p.x - logo.x), p.z - logo.y) / logo.z;
    if (dot(t, t) < 1.) { base = texture2D(art, vec2(.25 + t.x * .25, .5 + t.y * .5)).rgb; gloss *= .4; }
  }

  vec3 sun = normalize(vec3(-.42, .80, .46));
  float day = max(dot(N, sun), 0.);
  vec3 soft = mix(vec3(.40, .41, .42), vec3(.86, .90, .95), N.y * .5 + .5);
  float under = smoothstep(-.5, 6.5, p.z) * .45 + .55; // darker close to the road
  vec3 c = base * (soft * .74 + day * vec3(1.02, .99, .94) * .62) * under;
  vec3 R = reflect(-V, N);
  float fresnel = .045 + .95 * pow(1. - max(dot(N, V), 0.), 5.);
  c = mix(c, room(R) * mix(vec3(1.), base, metal), clamp(fresnel * gloss + metal * .45, 0., .9) * under);
  c += pow(max(dot(R, sun), 0.), 90.) * gloss * .9 + pow(max(dot(R, sun), 0.), 14.) * gloss * .07;
  c += base * glow;
  c = c / (1. + max(max(c.r, max(c.g, c.b)) - .82, 0.) * .55);
  gl_FragColor = vec4(pow(c, vec3(1. / 1.12)), 1.);
}`;

let kit; // undefined until tried, null where there is no WebGL
const SIZE = [960, 640];
function open() {
  if (kit !== undefined) return kit;
  kit = null;
  try {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = SIZE;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: false });
    if (!gl) return null;
    const shader = (type, text) => {
      const x = gl.createShader(type);
      gl.shaderSource(x, text);
      gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x));
      return x;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const u = Object.fromEntries(['turn', 'frame', 'depth', 'persp', 'paint', 'brand', 'view', 'wheels', 'doors', 'screens', 'pillars', 'lamp', 'logo', 'ends', 'livery', 'marked', 'art'].map((x) => [x, gl.getUniformLocation(program, x)]));
    const a = ['pos', 'normal', 'mat', 'uv'].map((x) => gl.getAttribLocation(program, x));
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); kit = undefined; }); // built again when next needed
    kit = { canvas, gl, u, a, meshes: new Map(), arts: new Map() };
  } catch (e) {
    console.warn('Cars are drawn the simple way:', e.message);
  }
  return kit;
}

function meshFor(model, signed) {
  const key = signed ? 'signed' : 'plain';
  const made = kit.meshes.get(model) ?? kit.meshes.set(model, {}).get(model);
  if (made[key]) return made[key];
  const { gl } = kit;
  const extra = new Mesh();
  const [x, z] = model.sign;
  // A lit sign on the roof, so a company's car can be told from any side.
  if (signed && x > -50) {
    extra.box([x - 1.3, x + 1.3], [-3.6, 3.6], [z, z + 0.7], DARK);
    const [x0, x1, y, z0, z1] = [x - 1, x + 1, 3.3, z + 0.7, z + 3];
    extra.flat([[x1, -y, z0], [x1, y, z0], [x1 - 0.4, y, z1], [x1 - 0.4, -y, z1]], [0.97, 0, 0.2], SIGN);
    extra.flat([[x0, y, z0], [x0, -y, z0], [x0 + 0.4, -y, z1], [x0 + 0.4, y, z1]], [-0.97, 0, 0.2], SIGN);
    const none = [[-1, 0], [-1, 0], [-1, 0], [-1, 0]];
    for (const s of [-1, 1]) extra.flat([[x0, s * y, z0], [x1, s * y, z0], [x1 - 0.4, s * y, z1], [x0 + 0.4, s * y, z1]], [0, s, 0], SIGN, none);
    extra.flat([[x0 + 0.4, -y, z1], [x1 - 0.4, -y, z1], [x1 - 0.4, y, z1], [x0 + 0.4, y, z1]], [0, 0, 1], SIGN, none);
  }
  const rows = model.body ?? [[-14, 3], [14, 3]];
  const [from, to] = [model.box?.[0] ?? rows[0][0], rows.at(-1)[0]];
  const [long, wide] = [(to - from) / 2 + 3.4, Math.max(...rows.map((b) => b[1])) + 3.2];
  const mid = (to + from) / 2;
  const ground = new Mesh();
  ground.flat([[mid - long, -wide, 0], [mid + long, -wide, 0], [mid + long, wide, 0], [mid - long, wide, 0]], [0, 0, 1], SHADOW, [[-1, -1], [1, -1], [1, 1], [-1, 1]]);
  const data = new Float32Array([...ground.data, ...build(model), ...extra.data]);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return (made[key] = { buffer, count: data.length / 9 });
}

// What is written on the car: the company's mark, its name on the roof sign, and the plate.
const pictures = new Map(); // logo address -> image, once it has loaded
function artFor(v, again) {
  const { gl, arts } = kit;
  const logo = v.brand?.logo ? pictures.get(v.brand.logo) : null;
  const plate = (v.plate ?? '').slice(0, 12);
  const key = `${v.brand?.name}|${v.brand?.letters}|${v.brand?.logo}|${!!logo}|${plate}`;
  if (arts.has(key)) return arts.get(key);
  if (v.brand?.logo && !logo && !pictures.has(v.brand.logo)) {
    pictures.set(v.brand.logo, null);
    const image = new Image();
    image.onload = () => { pictures.set(v.brand.logo, image); again.forEach((tell) => tell()); };
    image.src = v.brand.logo;
  }
  const sheet = document.createElement('canvas');
  sheet.width = 512;
  sheet.height = 256;
  const c = sheet.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, 512, 256);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const font = '"Segoe UI", system-ui, sans-serif';
  const fit = (text, x, y, max, size, weight = 800) => {
    do c.font = `${weight} ${size}px ${font}`; while (c.measureText(text).width > max && (size -= 2) > 10);
    c.fillText(text, x, y);
  };
  c.fillStyle = '#0e1512';
  c.beginPath();
  c.arc(128, 128, 127, 0, 7);
  c.fill();
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.arc(128, 128, 118, 0, 7);
  c.fill();
  if (logo) {
    const k = Math.min(164 / logo.width, 164 / logo.height);
    c.drawImage(logo, 128 - (logo.width * k) / 2, 128 - (logo.height * k) / 2, logo.width * k, logo.height * k);
  } else {
    c.fillStyle = '#0e1512';
    fit(v.brand?.letters ?? '', 128, 134, 170, (v.brand?.letters ?? '').length > 1 ? 118 : 160);
  }
  // Top right: the plate. Bottom right: the roof sign.
  c.fillStyle = '#f7f8f3';
  c.fillRect(256, 0, 256, 128);
  c.fillStyle = '#14406e';
  fit(plate || '•••-•••', 384, 68, 232, 74);
  c.fillStyle = '#fff3c4';
  c.fillRect(256, 128, 256, 128);
  c.fillStyle = '#0e1512';
  fit((v.brand?.name ?? '').replace(/\(.*?\)/g, '').trim().toUpperCase().slice(0, 14), 384, 194, 236, 84);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, sheet);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  arts.set(key, texture);
  if (arts.size > 60) { const [old, t] = arts.entries().next().value; gl.deleteTexture(t); arts.delete(old); }
  return texture;
}

const rgb = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 1.12);
const LIVERIES = { full: 0, two: 1, stripe: 2, door: 3 };
const listeners = new Set(); // told when a logo has arrived

export const hasGl = () => !!open();
export const onLogo = (tell) => { listeners.add(tell); return () => listeners.delete(tell); };

// Draws a car and copies it onto a canvas of the given size. spread is how many model units
// the width shows; heading is clockwise from north, as on the map.
export function paintCar(target, vehicle, { heading = 115, pitch = 27, paint = '#a9b0b5', spread = 62, lift = 0, persp = 0 } = {}) {
  if (!open()) return false;
  const { gl, u, a, canvas } = kit;
  const [w, h] = [Math.min(target.width, SIZE[0]), Math.min(target.height, SIZE[1])];
  const model = shapeOf(vehicle);
  const mesh = meshFor(model, !!vehicle.brand);
  const art = artFor(vehicle, listeners);
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  // Turn to the heading, then tip towards the viewer. Screen space: x right, y up, z to the viewer.
  const [t, k] = [(heading * Math.PI) / 180, (pitch * Math.PI) / 180];
  const [sh, ch, sp, cp] = [Math.sin(t), Math.cos(t), Math.sin(k), Math.cos(k)];
  // model (x forward, y left, z up) -> ground (east, north) -> screen
  gl.uniformMatrix3fv(u.turn, false, [sh, ch * sp, -ch * cp, -ch, sh * sp, -sh * cp, 0, cp, sp]);
  const scale = 2 / spread;
  gl.uniform4f(u.frame, scale, (scale * w) / h, 6, lift);
  gl.uniform1f(u.depth, 0.012);
  gl.uniform1f(u.persp, persp);
  gl.uniform3f(u.view, 0, 0, 1);
  const own = rgb(paint);
  const theirs = vehicle.brand ? rgb(vehicle.brand.color) : own;
  gl.uniform3fv(u.paint, own);
  gl.uniform3fv(u.brand, theirs);
  gl.uniform1f(u.livery, vehicle.brand ? LIVERIES[vehicle.brand.livery] ?? 0 : 3);
  gl.uniform1f(u.marked, vehicle.brand ? 1 : 0);
  const [back, front, r] = model.wheels;
  const body = model.body ?? [[-90, 0, 0, 0], [90, 0, 0, 0]];
  const wide = Math.max(...body.map((b) => b[1]));
  gl.uniform4f(u.wheels, model.box ? -90 : back, model.keke ? -90 : front, r, wide * 0.72);
  gl.uniform3fv(u.doors, model.doors);
  gl.uniform4f(u.screens, ...model.front, ...model.rear);
  gl.uniform4f(u.pillars, ...model.pillars, model.extra ?? -95, 0);
  gl.uniform4f(u.lamp, ...model.lamp);
  gl.uniform4f(u.logo, ...model.logo, model.logoSize ?? 2.5, 0);
  gl.uniform4f(u.ends, body[0][0], body.at(-1)[0], Math.min(...body.map((b) => b[2])), body[Math.min(2, body.length - 1)][3]);
  gl.bindTexture(gl.TEXTURE_2D, art);
  gl.uniform1i(u.art, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
  [[3, 0], [3, 12], [1, 24], [2, 28]].forEach(([size, at], i) => {
    if (a[i] < 0) return;
    gl.enableVertexAttribArray(a[i]);
    gl.vertexAttribPointer(a[i], size, gl.FLOAT, false, 36, at);
  });
  gl.depthMask(false);
  gl.drawArrays(gl.TRIANGLES, 0, 6); // the shadow
  gl.depthMask(true);
  gl.drawArrays(gl.TRIANGLES, 6, mesh.count - 6);
  const c = target.getContext('2d');
  c.clearRect(0, 0, target.width, target.height);
  c.drawImage(canvas, 0, SIZE[1] - h, w, h, 0, 0, target.width, target.height);
  return true;
}
