// Turns an OpenStreetMap download into the road network Junction routes on and draws.
//   node tools/build-map.mjs raw.json apps/server/map/abuja-map.json
// The download comes from Overpass: `out body geom` for roads, `out geom` for water and parks.
// Data © OpenStreetMap contributors, Open Database Licence (ODbL). See apps/server/map/README.md.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , from, to] = process.argv;
const raw = JSON.parse(readFileSync(from, 'utf8')).elements;
const AREA = { south: 8.85, west: 7.2 };
const CLASS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const Q = 1e5; // about a metre
const pack = (p) => [Math.round((p.lat - AREA.south) * Q), Math.round((p.lon - AREA.west) * Q)];
const KY = 111_320 / Q;
const KX = KY * Math.cos((9.06 * Math.PI) / 180);
const metres = (a, b) => Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * KX);
const lengthOf = (line) => line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0);

// Drops points that lie within `slack` metres of the line without them.
function thin(line, slack) {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line.at(-1)];
  const [dy, dx] = [(b[0] - a[0]) * KY, (b[1] - a[1]) * KX];
  const long = Math.hypot(dy, dx);
  let far = 0;
  let at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const [y, x] = [(line[i][0] - a[0]) * KY, (line[i][1] - a[1]) * KX];
    const off = long ? Math.abs(y * dx - x * dy) / long : Math.hypot(y, x);
    if (off > far) [far, at] = [off, i];
  }
  if (far <= slack) return [a, b];
  return [...thin(line.slice(0, at + 1), slack).slice(0, -1), ...thin(line.slice(at), slack)];
}

const names = [''];
const nameAt = new Map([['', 0]]);
const nameOf = (text = '') => {
  if (!nameAt.has(text)) { nameAt.set(text, names.length); names.push(text); }
  return nameAt.get(text);
};

// ---- roads: cut every way where it meets another ----
const ways = raw.filter((e) => e.type === 'way' && e.tags?.highway && e.nodes?.length > 1 && e.tags.access !== 'no' && e.tags.motor_vehicle !== 'no');
const uses = new Map();
for (const w of ways) w.nodes.forEach((id, i) => uses.set(id, (uses.get(id) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1)));
const nodes = new Map(); // OSM id -> our number
const points = [];
const edges = [];
for (const w of ways) {
  const kind = w.tags.highway;
  const link = kind.endsWith('_link');
  const at = CLASS.indexOf(kind.replace('_link', ''));
  const cls = at < 0 ? 5 : at;
  const ring = w.tags.junction === 'roundabout' || w.tags.junction === 'circular';
  const back = w.tags.oneway === '-1';
  const oneway = back || ring || ['yes', '1', 'true'].includes(w.tags.oneway) || (kind.startsWith('motorway') && w.tags.oneway !== 'no');
  const ids = back ? [...w.nodes].reverse() : w.nodes;
  const line = (back ? [...w.geometry].reverse() : w.geometry).map(pack);
  let start = 0;
  for (let i = 1; i < ids.length; i++) {
    if (uses.get(ids[i]) < 2) continue;
    const ends = [ids[start], ids[i]].map((id, k) => {
      if (!nodes.has(id)) { nodes.set(id, points.length); points.push(line[k ? i : start]); }
      return nodes.get(id);
    });
    const part = line.slice(start, i + 1);
    const metresLong = Math.round(lengthOf(part));
    if (metresLong > 0 && !(ends[0] === ends[1] && part.length < 4)) {
      edges.push({ a: ends[0], b: ends[1], cls, link, oneway, ring, name: nameOf(w.tags.name ?? w.tags.ref), m: metresLong, line: thin(part, cls > 4 ? 3 : 2).slice(1, -1) });
    }
    start = i;
  }
}

// ---- only roads that can be reached from everywhere, and left again, are used for routes ----
const reach = (next) => {
  const seen = new Uint8Array(points.length);
  const stack = [hub];
  seen[hub] = 1;
  while (stack.length) for (const n of next[stack.pop()]) if (!seen[n]) { seen[n] = 1; stack.push(n); }
  return seen;
};
const out = points.map(() => []);
const into = points.map(() => []);
for (const e of edges) {
  out[e.a].push(e.b);
  into[e.b].push(e.a);
  if (!e.oneway) { out[e.b].push(e.a); into[e.a].push(e.b); }
}
const centre = pack({ lat: 9.0766, lon: 7.4694 });
const big = edges.filter((e) => e.cls <= 3 && !e.link).sort((x, y) => metres(points[x.a], centre) - metres(points[y.a], centre));
let hub = big[0].a;
const [there, home] = [reach(out), reach(into)];
const used = (n) => there[n] && home[n];

// ---- everything else that is drawn ----
const shape = (e, slack) => {
  const ring = e.geometry.map(pack);
  return thin(ring.slice(0, Math.ceil(ring.length / 2) + 1), slack).concat(thin(ring.slice(Math.ceil(ring.length / 2)), slack).slice(1)).flat();
};
const areas = (test, slack, least) => raw.filter((e) => e.type === 'way' && e.geometry?.length > 3 && test(e.tags ?? {}) && lengthOf(e.geometry.map(pack)) > least).map((e) => shape(e, slack));
const water = areas((t) => t.natural === 'water', 6, 120);
const parks = areas((t) => ['park', 'golf_course'].includes(t.leisure), 6, 160);
const rivers = raw.filter((e) => e.type === 'way' && e.tags?.waterway === 'river' && e.geometry).map((e) => thin(e.geometry.map(pack), 12).flat());
const runways = raw.filter((e) => e.type === 'way' && e.tags?.aeroway === 'runway' && e.geometry).map((e) => e.geometry.map(pack).flat());

const RANK = { town: 0, suburb: 0, quarter: 1, village: 1, neighbourhood: 1 };
const towns = raw.filter((e) => e.type === 'node' && RANK[e.tags?.place] !== undefined).map((e) => [e.tags.name, RANK[e.tags.place], ...pack(e)]);

const KIND = (t) => (t.aeroway === 'terminal' ? 'airport' : t.amenity === 'hospital' ? 'hospital' : ['university', 'college'].includes(t.amenity) ? 'university' : t.amenity === 'school' ? 'school' : ['mall', 'supermarket'].includes(t.shop) || t.amenity === 'marketplace' ? 'shop' : t.tourism === 'hotel' ? 'hotel'
  : t.amenity === 'place_of_worship' ? 'worship' : t.amenity === 'bus_station' || t.public_transport === 'station' ? 'bus' : t.amenity === 'fuel' ? 'fuel' : t.amenity === 'bank' ? 'bank' : t.amenity === 'police' ? 'police' : t.amenity === 'restaurant' ? 'food' : t.amenity === 'cinema' ? 'cinema' : t.leisure === 'park' || t.leisure === 'stadium' ? 'park' : t.amenity || t.tourism || t.office || t.shop ? 'office' : null);
const seen = new Set();
const spots = [];
for (const e of raw) {
  const t = e.tags ?? {};
  const kind = !t.highway && !t.place && t.name && KIND(t);
  const at = e.center ?? (e.lat ? e : null);
  if (!kind || !at) continue;
  const p = pack(at);
  const key = `${t.name.toLowerCase()}:${Math.round(p[0] / 300)}:${Math.round(p[1] / 300)}`;
  if (seen.has(key) || t.name.length > 48) continue;
  seen.add(key);
  spots.push([t.name, kind, ...p, t['addr:street'] ?? '']);
}

const deltas = (list) => { let [y, x] = [0, 0]; return list.flatMap(([a, b]) => { const d = [a - y, b - x]; [y, x] = [a, b]; return d; }); };
const data = {
  credit: '© OpenStreetMap contributors', licence: 'ODbL 1.0', taken: JSON.parse(readFileSync(from, 'utf8')).osm3s.timestamp_osm_base,
  south: AREA.south, west: AREA.west, scale: Q, names, nodes: deltas(points),
  // [from, to, class, flags, name, metres, ...points between as steps from the one before]
  // flags: 1 one way, 2 link, 4 roundabout, 8 not used for routes
  roads: edges.map((e) => {
    let last = points[e.a];
    const mid = e.line.flatMap((p) => { const d = [p[0] - last[0], p[1] - last[1]]; last = p; return d; });
    return [e.a, e.b, e.cls, (e.oneway ? 1 : 0) | (e.link ? 2 : 0) | (e.ring ? 4 : 0) | (used(e.a) && used(e.b) ? 0 : 8), e.name, e.m, ...mid];
  }),
  water, parks, rivers, runways, towns, spots,
};
writeFileSync(to, JSON.stringify(data));
console.log({ ways: ways.length, junctions: points.length, roads: edges.length, notRouted: data.roads.filter((r) => r[3] & 8).length, names: names.length, water: water.length, parks: parks.length, towns: towns.length, spots: spots.length });
