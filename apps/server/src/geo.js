// Address search and "what is here?" for the map pin.
// A short built-in list of well-known places, and, with the street network, every named street,
// district and landmark OpenStreetMap has for Abuja.
import { PLACES } from './demo.js';
import { AppError, straightKm } from './domain.js';

// id, name, area, lat, lng
const EXTRA = [
  ['aminu-kano', 'Aminu Kano Crescent', 'Wuse 2', 9.0789, 7.4702],
  ['ademola', 'Adetokunbo Ademola Crescent', 'Wuse 2', 9.0780, 7.4768],
  ['banex', 'Banex Plaza', 'Wuse 2', 9.0837, 7.4659],
  ['wuse-market', 'Wuse Market', 'Wuse Zone 5', 9.0686, 7.4660],
  ['berger', 'Berger Junction', 'Wuse', 9.0600, 7.4570],
  ['zone4', 'Sheraton Hotel', 'Wuse Zone 4', 9.0633, 7.4841],
  ['ceddi', 'Ceddi Plaza', 'Central Area', 9.0552, 7.4898],
  ['eagle-square', 'Eagle Square', 'Central Area', 9.0560, 7.4989],
  ['secretariat', 'Federal Secretariat', 'Central Area', 9.0601, 7.5010],
  ['mosque', 'National Mosque', 'Central Area', 9.0602, 7.4898],
  ['christian-centre', 'National Christian Centre', 'Central Area', 9.0554, 7.4911],
  ['national-hospital', 'National Hospital', 'Central Area', 9.0407, 7.4618],
  ['ahmadu-bello', 'Ahmadu Bello Way', 'Central Area', 9.0520, 7.4830],
  ['transcorp', 'Transcorp Hilton', 'Maitama', 9.0750, 7.4948],
  ['ministers-hill', 'Ministers Hill', 'Maitama', 9.0965, 7.5102],
  ['gana', 'Gana Street', 'Maitama', 9.0860, 7.4945],
  ['maitama-hospital', 'Maitama District Hospital', 'Maitama', 9.0901, 7.4893],
  ['asokoro-hospital', 'Asokoro District Hospital', 'Asokoro', 9.0459, 7.5230],
  ['aya', 'AYA Junction', 'Asokoro', 9.0520, 7.5290],
  ['nyanya', 'Nyanya Bus Stop', 'Nyanya', 9.0330, 7.5720],
  ['area1', 'Area 1 Shopping Centre', 'Garki', 9.0280, 7.4760],
  ['gimbiya', 'Gimbiya Street', 'Garki Area 11', 9.0368, 7.4872],
  ['area3', 'Area 3 Junction', 'Garki', 9.0262, 7.4715],
  ['apo', 'Apo Roundabout', 'Apo', 8.9985, 7.4875],
  ['gudu', 'Gudu Market', 'Gudu', 8.9986, 7.4713],
  ['games-village', 'Games Village', 'Kaura', 9.0125, 7.4520],
  ['utako', 'Utako Motor Park', 'Utako', 9.0660, 7.4430],
  ['jabi-park', 'Jabi Motor Park', 'Jabi', 9.0672, 7.4252],
  ['nile', 'Nile University', 'Jabi Airport Road', 9.0185, 7.4025],
  ['lifecamp', 'Life Camp Junction', 'Life Camp', 9.0740, 7.4050],
  ['katampe', 'Katampe Extension', 'Katampe', 9.1065, 7.4640],
  ['mpape', 'Mpape Junction', 'Mpape', 9.1180, 7.4960],
  ['kubwa', 'Kubwa 2/1 Junction', 'Kubwa', 9.1530, 7.3340],
  ['dutse', 'Dutse Market', 'Dutse Alhaji', 9.1500, 7.3720],
  ['lugbe', 'Lugbe Car Wash Bus Stop', 'Lugbe', 8.9780, 7.3760],
  ['galadimawa', 'Galadimawa Roundabout', 'Galadimawa', 8.9930, 7.4230],
  ['gwarinpa-3rd', '3rd Avenue', 'Gwarinpa', 9.1055, 7.3980],
  ['charly-boy', 'Charly Boy Bus Stop', 'Gwarinpa', 9.1010, 7.4090],
];

const ALL = [
  ...PLACES.map((p) => ({ id: p.id, label: p.label, lat: p.lat, lng: p.lng })),
  ...EXTRA.map(([id, name, area, lat, lng]) => ({ id, label: `${name}, ${area}`, lat, lng })),
];

// Where the service works. Outside it the pin cannot be confirmed.
const AREA = { south: 8.85, north: 9.25, west: 7.2, east: 7.62 };

const words = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

const tidy = (name) => name.replace(/ District$/, '').replace('Asokor ', 'Asokoro ');

// Everything with a name on the street map, worked out once.
const atlases = new WeakMap();
function atlas(roads) {
  let made = atlases.get(roads);
  if (made) return made;
  const { towns, spots, names, roads: lines } = roads.data;
  const districts = towns.map(([name, , y, x]) => ({ name: tidy(name), ...roads.toPoint(y, x) }));
  const district = (at) => districts.reduce((best, d) => { const km = straightKm(d, at); return km < best.km ? { name: d.name, km } : best; }, { name: '', km: 4 }).name;
  const round = (at) => ({ lat: Math.round(at.lat * 1e5) / 1e5, lng: Math.round(at.lng * 1e5) / 1e5 });
  const list = [];
  const add = (id, name, kind, at) => {
    const area = district(at);
    const label = area && !name.toLowerCase().includes(area.toLowerCase()) ? `${name}, ${area}` : name;
    list.push({ id, label: label.slice(0, 80), kind, ...round(at) });
  };
  districts.forEach((d, i) => add(`d${i}`, d.name, 'area', roads.onRoad(d)));
  spots.forEach(([name, kind, y, x], i) => name !== 'Airport' && add(`s${i}`, name, kind, roads.toPoint(y, x)));
  // A street is one entry per district it runs through, at its longest piece there.
  const streets = new Map();
  lines.forEach((r, e) => {
    if (!r[4] || r[3] & 14) return;
    const line = roads.shape(e);
    const mid = Math.floor(line.length / 4) * 2;
    const at = roads.toPoint(line[mid], line[mid + 1]);
    const key = `${r[4]}:${Math.round(at.lat * 40)}:${Math.round(at.lng * 40)}`;
    if (!(streets.get(key)?.m >= r[5])) streets.set(key, { m: r[5], name: names[r[4]], at });
  });
  const known = new Set(list.map((x) => x.label));
  let n = 0;
  for (const x of [...streets.values()].sort((a, b) => b.m - a.m)) {
    const before = list.length;
    add(`r${n++}`, x.name, 'street', x.at);
    if (known.has(list.at(-1).label)) list.length = before;
    else known.add(list.at(-1).label);
  }
  made = { list, district };
  atlases.set(roads, made);
  return made;
}

const RANK = { area: 0, airport: 0, shop: 1, hospital: 1, university: 1, hotel: 2, bus: 2, office: 2, street: 2 };

// Every typed word must start a word of the place. Names that begin as typed come first.
export function search(query, limit = 6, roads = null) {
  const typed = words(String(query ?? '').slice(0, 60));
  if (typed.join('').length < 2) return [];
  const fits = (p) => { const has = words(p.label); return typed.every((t) => has.some((w) => w.startsWith(t))); };
  const first = (p) => Number(words(p.label)[0].startsWith(typed[0]));
  const own = ALL.filter(fits).sort((a, b) => first(b) - first(a));
  if (!roads) return own.slice(0, limit);
  const start = (p) => words(p.label)[0];
  const more = atlas(roads).list.filter(fits)
    // The same place under almost the same name is shown once.
    .filter((p) => !own.some((o) => start(o) === start(p) && straightKm(o, p) < 0.6))
    .sort((a, b) => first(b) - first(a) || (RANK[a.kind] ?? 3) - (RANK[b.kind] ?? 3) || a.label.length - b.label.length);
  const labels = new Set(own.map((p) => p.label));
  const once = more.filter((p) => !labels.has(p.label) && labels.add(p.label));
  return [...own, ...once].sort((a, b) => first(b) - first(a)).slice(0, limit);
}

export function describe(lat, lng, roads = null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError(400, 'bad_location', 'A valid lat and lng are needed');
  }
  const point = { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
  const inArea = lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
  if (!inArea) return { ...point, inArea, label: 'Outside the area we cover' };
  const [near] = ALL.map((p) => ({ p, km: straightKm(p, point) })).sort((a, b) => a.km - b.km);
  if (roads && near.km >= 0.06) {
    // The street it is on, and the district.
    const { list, district } = atlas(roads);
    const beside = list.filter((p) => p.kind !== 'street' && p.kind !== 'area').map((p) => ({ p, km: straightKm(p, point) })).sort((a, b) => a.km - b.km)[0];
    const street = roads.streetAt(point);
    const area = district(point);
    const label = beside.km < 0.04 ? beside.p.label : street ? [street, area].filter(Boolean).join(', ') : beside.km < 0.25 ? `Near ${beside.p.label}` : area ? `Pinned spot, ${area}` : null;
    if (label) return { ...point, inArea, label };
  }
  const label = near.km < 0.06 ? near.p.label : near.km < 2 ? `Near ${near.p.label}` : 'Pinned spot on the map';
  return { ...point, inArea, label };
}
