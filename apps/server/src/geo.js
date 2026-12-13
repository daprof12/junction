// Address search and "what is here?" for the map pin.
// DEMO DATA: a short built-in list of Abuja places with approximate positions. A real service
// replaces search() and describe() with a map provider and keeps the same answers.
import { PLACES } from './demo.js';
import { AppError, straightKm } from './domain.js';

// id, name, area, lat, lng
const EXTRA = [
  ['aminu-kano', 'Aminu Kano Crescent', 'Wuse 2', 9.0789, 7.4702],
  ['ademola', 'Adetokunbo Ademola Crescent', 'Wuse 2', 9.0780, 7.4768],
  ['banex', 'Banex Plaza', 'Wuse 2', 9.0837, 7.4659],
  ['wuse-market', 'Wuse Market', 'Wuse Zone 5', 9.0643, 7.4677],
  ['berger', 'Berger Junction', 'Wuse', 9.0600, 7.4570],
  ['zone4', 'Sheraton Hotel', 'Wuse Zone 4', 9.0618, 7.4762],
  ['ceddi', 'Ceddi Plaza', 'Central Area', 9.0560, 7.4862],
  ['eagle-square', 'Eagle Square', 'Central Area', 9.0560, 7.4989],
  ['secretariat', 'Federal Secretariat', 'Central Area', 9.0601, 7.5010],
  ['mosque', 'National Mosque', 'Central Area', 9.0607, 7.4896],
  ['christian-centre', 'National Christian Centre', 'Central Area', 9.0554, 7.4911],
  ['national-hospital', 'National Hospital', 'Central Area', 9.0405, 7.4655],
  ['ahmadu-bello', 'Ahmadu Bello Way', 'Central Area', 9.0520, 7.4830],
  ['transcorp', 'Transcorp Hilton', 'Maitama', 9.0747, 7.4960],
  ['ministers-hill', 'Ministers Hill', 'Maitama', 9.0965, 7.5102],
  ['gana', 'Gana Street', 'Maitama', 9.0860, 7.4945],
  ['maitama-hospital', 'Maitama District Hospital', 'Maitama', 9.0901, 7.4893],
  ['asokoro-hospital', 'Asokoro District Hospital', 'Asokoro', 9.0405, 7.5235],
  ['aya', 'AYA Junction', 'Asokoro', 9.0520, 7.5290],
  ['nyanya', 'Nyanya Bus Stop', 'Nyanya', 9.0330, 7.5720],
  ['area1', 'Area 1 Shopping Centre', 'Garki', 9.0280, 7.4760],
  ['gimbiya', 'Gimbiya Street', 'Garki Area 11', 9.0368, 7.4872],
  ['area3', 'Area 3 Junction', 'Garki', 9.0262, 7.4715],
  ['apo', 'Apo Roundabout', 'Apo', 8.9985, 7.4875],
  ['gudu', 'Gudu Market', 'Gudu', 9.0050, 7.4720],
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

// Every typed word must start a word of the place. Names that begin as typed come first.
export function search(query, limit = 6) {
  const typed = words(String(query ?? '').slice(0, 60));
  if (typed.join('').length < 2) return [];
  return ALL.filter((p) => { const has = words(p.label); return typed.every((t) => has.some((w) => w.startsWith(t))); })
    .sort((a, b) => Number(words(b.label)[0].startsWith(typed[0])) - Number(words(a.label)[0].startsWith(typed[0])))
    .slice(0, limit);
}

export function describe(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError(400, 'bad_location', 'A valid lat and lng are needed');
  }
  const point = { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
  const inArea = lat >= AREA.south && lat <= AREA.north && lng >= AREA.west && lng <= AREA.east;
  if (!inArea) return { ...point, inArea, label: 'Outside the area we cover' };
  const [near] = ALL.map((p) => ({ p, km: straightKm(p, point) })).sort((a, b) => a.km - b.km);
  const label = near.km < 0.06 ? near.p.label : near.km < 2 ? `Near ${near.p.label}` : 'Pinned spot on the map';
  return { ...point, inArea, label };
}
