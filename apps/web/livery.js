// Where a company dresses its cars: colour, style and logo, with the car changing as they choose.
import { button, card, el, h2, p } from '/common.js';
import { LIVERIES, car3dPicture, carViewer } from '/car3d.js';
import { filePreview } from '/widgets.js';

const SWATCHES = ['#0e1512', '#1f5fbf', '#0f8a7a', '#1d7a4f', '#7a3fb5', '#c0302b', '#d9661f', '#f2c014'];
const KINDS = [['economy', 'Corolla', 'Sedan'], ['comfort', 'Highlander', 'SUV'], ['van', 'HiAce', 'Van'], ['keke', 'RE', 'Keke'], ['truck', '', 'Truck']];
const lettersOf = (name) => name.replace(/\(.*?\)/g, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function brandEditor({ name, brand = {}, logo, readOnly = false, save }) {
  const chosen = { color: brand?.color ?? '#1f5fbf', livery: brand?.livery ?? 'full', logo };
  let kind = KINDS[0];
  let file = null;
  const wearing = (livery = chosen.livery) => ({ vehicleClass: kind[0], model: kind[1], color: 'White', plate: 'ABC-123-DE', brand: { name, letters: lettersOf(name), color: chosen.color, livery, logo: chosen.logo } });
  const viewer = carViewer(wearing());
  const styles = el('div', { className: 'liveries', role: 'radiogroup', ariaLabel: 'Style' });
  const group = (list, current, choose) => list.map(([id, node, text]) => {
    const b = el('button', { type: 'button', className: 'livery', onclick: () => { choose(id); draw(); } }, node, text ? el('span', { textContent: text }) : null);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(id === current));
    return b;
  });
  const colour = el('input', { type: 'color', value: chosen.color });
  colour.setAttribute('aria-label', 'Your own colour');
  const swatches = el('div', { className: 'swatchrow', role: 'radiogroup', ariaLabel: 'Colour' });
  const kinds = el('div', { className: 'chips wrap' });
  function draw() {
    viewer.look({ vehicle: wearing() });
    colour.value = chosen.color;
    styles.replaceChildren(...group(Object.entries(LIVERIES).map(([id, text]) => [id, car3dPicture(wearing(id), { width: 120 }), text]), chosen.livery, (id) => { chosen.livery = id; }));
    swatches.replaceChildren(...SWATCHES.map((hex) => {
      const b = el('button', { type: 'button', className: 'dot', onclick: () => { chosen.color = hex; draw(); } });
      b.style.setProperty('--dot', hex);
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', hex);
      b.setAttribute('aria-checked', String(hex === chosen.color));
      return b;
    }), el('label', { className: 'dot own' }, colour));
    kinds.replaceChildren(...KINDS.map((k) => {
      const b = el('button', { type: 'button', className: 'chip', textContent: k[2], onclick: () => { kind = k; draw(); } });
      b.setAttribute('aria-pressed', String(k === kind));
      return b;
    }));
  }
  colour.oninput = () => { chosen.color = colour.value; viewer.look({ vehicle: wearing() }); };
  colour.onchange = draw;
  const pick = el('input', { type: 'file', accept: 'image/png,image/jpeg' });
  pick.setAttribute('aria-label', 'Logo');
  pick.addEventListener('change', () => {
    file = pick.files[0] ?? null;
    chosen.logo = file ? URL.createObjectURL(file) : logo;
    draw();
  });
  const saved = el('p', { className: 'muted', role: 'status' });
  draw();
  return card(h2('Your cars on the map'), p('Passengers see your cars like this. Drag the car to turn it.', 'muted'), el('div', { className: 'carstage big' }, viewer), kinds,
    ...(readOnly ? [p('Only the owner can change this.', 'muted')] : [
      el('h3', { textContent: 'Style' }), styles, el('h3', { textContent: 'Colour' }), swatches,
      el('h3', { textContent: 'Logo' }), p('A square PNG or JPEG you own, up to 1 MB.', 'muted'), pick, filePreview(pick, { label: 'Logo' }),
      button('Save', async () => {
        await save({ color: chosen.color, livery: chosen.livery, logo: file });
        file = null;
        saved.textContent = 'Saved. Your cars look like this from now on.';
      }, 'primary'), saved]));
}
