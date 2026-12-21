// Which state and area a record belongs to, for filtering on the operations desk.
// ponytail: a point goes to the nearest state capital, so places near a border can be filed next
// door. Use a geocoder's state (or boundary polygons) when trips run outside Abuja.
import { PLACES } from './demo.js';
import { straightKm } from './domain.js';

const CAPITALS = [
  ['FCT Abuja', 9.06, 7.49], ['Abia', 5.53, 7.49], ['Adamawa', 9.21, 12.48], ['Akwa Ibom', 5.03, 7.93], ['Anambra', 6.21, 7.07],
  ['Bauchi', 10.31, 9.84], ['Bayelsa', 4.92, 6.26], ['Benue', 7.73, 8.52], ['Borno', 11.83, 13.15], ['Cross River', 4.95, 8.32],
  ['Delta', 6.2, 6.73], ['Ebonyi', 6.32, 8.11], ['Edo', 6.34, 5.6], ['Ekiti', 7.62, 5.22], ['Enugu', 6.45, 7.51],
  ['Gombe', 10.29, 11.17], ['Imo', 5.48, 7.03], ['Jigawa', 11.76, 9.34], ['Kaduna', 10.52, 7.44], ['Kano', 12.0, 8.52],
  ['Katsina', 12.99, 7.6], ['Kebbi', 12.45, 4.2], ['Kogi', 7.8, 6.74], ['Kwara', 8.5, 4.55], ['Lagos', 6.6, 3.35],
  ['Nasarawa', 8.49, 8.52], ['Niger', 9.61, 6.55], ['Ogun', 7.15, 3.35], ['Ondo', 7.25, 5.2], ['Osun', 7.77, 4.56],
  ['Oyo', 7.38, 3.9], ['Plateau', 9.9, 8.89], ['Rivers', 4.82, 7.03], ['Sokoto', 13.06, 5.24], ['Taraba', 8.89, 11.36],
  ['Yobe', 11.75, 11.96], ['Zamfara', 12.17, 6.66],
];
export const STATES = CAPITALS.map(([name]) => name).sort();

const nearest = (list, point) => list.reduce((best, x) => (straightKm(point, x) < straightKm(point, best) ? x : best));
const capitals = CAPITALS.map(([name, lat, lng]) => ({ name, lat, lng }));

export const stateOfPoint = (point) => (point ? nearest(capitals, point).name : '');
export const areaOfPoint = (point) => {
  if (!point) return '';
  const place = nearest(PLACES, point);
  return straightKm(point, place) <= 5 ? place.label : '';
};
// For an address someone typed.
export function stateOfText(text) {
  const s = String(text ?? '').toLowerCase();
  if (!s) return '';
  if (s.includes('abuja') || s.includes('fct') || PLACES.some((p) => s.includes(p.label.toLowerCase()))) return 'FCT Abuja';
  // "Niger" is also a word in other names, so whole words only.
  return STATES.find((name) => new RegExp(`\\b${name.toLowerCase()}\\b`).test(s)) ?? '';
}
