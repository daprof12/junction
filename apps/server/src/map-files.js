// The street map as the apps download it: main roads, water and names in one small file, and
// small streets in squares that are fetched only when someone zooms in on them.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const SQUARE = 2000; // map units, about 2 km
const made = new WeakMap();

const pack = (value) => {
  const text = JSON.stringify(value);
  return { text, gzip: gzipSync(text, { level: 9 }), etag: `"${createHash('sha256').update(text).digest('base64url').slice(0, 16)}"` };
};

export function mapFiles(roads) {
  let files = made.get(roads);
  if (files) return files;
  files = new Map();
  const { data } = roads;
  // Steps between points are smaller than positions.
  const steps = (line) => { let [y, x] = [0, 0]; const out = []; for (let i = 0; i < line.length; i += 2) { out.push(line[i] - y, line[i + 1] - x); y = line[i]; x = line[i + 1]; } return out; };
  const main = joinUp(roads);
  const squares = new Map();
  data.roads.forEach((r, e) => {
    if (r[2] < 5) return;
    const line = roads.shape(e);
    const mid = Math.floor(line.length / 4) * 2;
    const key = `${Math.floor(line[mid] / SQUARE)}_${Math.floor(line[mid + 1] / SQUARE)}`;
    (squares.get(key) ?? squares.set(key, []).get(key)).push([data.names[r[4]] || 0, ...steps(line)]);
  });
  files.set('/map/base.json', pack({
    credit: data.credit, south: data.south, west: data.west, scale: data.scale, square: SQUARE,
    // [class, link, name, ...points]
    roads: main.map((x) => [x.cls, x.link ? 1 : 0, data.names[x.name] || 0, ...steps(x.line)]),
    water: data.water.map(steps), parks: data.parks.map(steps), rivers: data.rivers.map(steps), runways: data.runways.map(steps),
    towns: data.towns.map(([name, rank, y, x]) => [name.replace(/ District$/, ''), rank, y, x]),
    spots: data.spots.map(([name, kind, y, x]) => [name, kind, y, x]),
    squares: [...squares.keys()],
  }));
  for (const [key, list] of squares) files.set(`/map/${key}.json`, pack(list));
  made.set(roads, files);
  return files;
}

// Main roads come cut at every junction. Joined again, they draw faster and their names have room.
function joinUp(roads) {
  const { data } = roads;
  const starts = new Map();
  const list = [];
  data.roads.forEach((r, e) => {
    if (r[2] > 4) return;
    const x = { e, a: r[0], b: r[1], key: `${r[2]}:${r[3] & 7}:${r[4]}`, cls: r[2], link: !!(r[3] & 2), name: r[4], used: false };
    list.push(x);
    const at = `${x.a}:${x.key}`;
    (starts.get(at) ?? starts.set(at, []).get(at)).push(x);
  });
  const ends = new Set(list.map((x) => `${x.b}:${x.key}`));
  const out = [];
  const run = (first) => {
    const line = roads.shape(first.e);
    first.used = true;
    let at = first;
    for (;;) {
      const next = starts.get(`${at.b}:${first.key}`)?.find((x) => !x.used);
      if (!next || line.length > 160) break;
      next.used = true;
      line.push(...roads.shape(next.e).slice(2));
      at = next;
    }
    out.push({ cls: first.cls, link: first.link, name: first.name, line });
  };
  for (const x of list) if (!x.used && !ends.has(`${x.a}:${x.key}`)) run(x);
  for (const x of list) if (!x.used) run(x);
  return out;
}

// A way as sent to an app: points as whole steps of about a metre, and the turns.
export function packWay(way, from, to) {
  const points = way.points ?? [from, to];
  let [y, x] = [0, 0];
  const line = points.flatMap((p) => {
    const [ny, nx] = [Math.round(p.lat * 1e5), Math.round(p.lng * 1e5)];
    const step = [ny - y, nx - x];
    [y, x] = [ny, nx];
    return step;
  });
  return { real: !!way.real, km: Math.round(way.km * 100) / 100, minutes: way.minutes, line, steps: way.steps ?? [] };
}
