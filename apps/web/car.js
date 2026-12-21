// What a rider looks for at the kerb: the picture, brand, colour, type and plate.
// Pictures are drawn here by class and colour. Brand badges are lettered, not the makers' logos.
import { el } from '/common.js';
import { COLOURS, car3dPicture } from '/car3d.js';

export const MAKES = ['Toyota', 'Honda', 'Kia', 'Hyundai', 'Nissan', 'Mercedes-Benz', 'Ford', 'Peugeot', 'Volkswagen', 'Lexus', 'Suzuki', 'BYD', 'Innoson (IVM)', 'Bajaj', 'TVS', 'Qlink', 'Haojue', 'Other'];
export { COLOURS };
export const CLASS_NAMES = { economy: 'Economy car', comfort: 'Comfort car', keke: 'Keke', bike: 'Motorbike', van: 'Van', truck: 'Truck' };

const picker = (empty, list) => el('select', {}, el('option', { value: '', textContent: empty }), ...list.map((x) => el('option', { value: x, textContent: x })));
export const makePicker = (value = '') => Object.assign(picker('Choose brand', MAKES), { value });
export const colourPicker = (value = '') => Object.assign(picker('Choose colour', Object.keys(COLOURS)), { value });

// The same 3D vehicle as on the map, in its own colour.
// With a brand, it wears that company's colour and mark instead.
export function carPicture(vehicleClass, colour, brand) {
  const picture = car3dPicture({ vehicleClass, color: colour, brand });
  picture.setAttribute('class', 'carpicture');
  picture.setAttribute('aria-label', `${colour || ''} ${CLASS_NAMES[vehicleClass] ?? 'car'}`.trim());
  return picture;
}

export const carName = (v) => [v.color, v.make === 'Other' ? '' : v.make, v.model].filter(Boolean).join(' ');

export function carBlock(v, photo = null) {
  const make = v.make && v.make !== 'Other' ? v.make : '';
  const title = [make, v.model].filter(Boolean).join(' ') || CLASS_NAMES[v.vehicleClass] || 'Vehicle';
  const details = [v.color, title === CLASS_NAMES[v.vehicleClass] ? '' : CLASS_NAMES[v.vehicleClass], v.ev ? 'Electric' : ''].filter(Boolean).join(' · ');
  return el('div', { className: 'carblock' },
    el('div', { className: 'carstage' }, photo ?? carPicture(v.vehicleClass, v.color)),
    el('div', { className: 'carline' },
      el('span', { className: 'brandmark', textContent: (make || title).slice(0, 1) }),
      el('span', { className: 'cartext' }, el('strong', { textContent: title }), el('span', { className: 'muted', textContent: details })),
      el('span', { className: 'plate', textContent: v.plate })));
}

export const FUEL_NAMES = { fuel: 'Fuel (petrol, diesel or gas)', ev: 'Electric', hybrid: 'Hybrid' };
export const SIDE_NAMES = { front: 'Front', back: 'Back', left: 'Left side', right: 'Right side' };
