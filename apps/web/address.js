// Pickup and destination boxes: type to search, choose a place used before, use where the phone
// is, or set the spot on the map.
import { api, el } from '/common.js';
import { whereAmI } from '/gps.js';
import { icon } from '/icons.js';

const PICTURE = { area: 'building', street: 'route', airport: 'plane', hospital: 'cross', university: 'cap', school: 'cap', shop: 'bag', hotel: 'bed', worship: 'building', bus: 'car', fuel: 'fuel', bank: 'Wallet', police: 'shield', food: 'cup', park: 'tree', office: 'building', recent: 'Trips', home: 'Home', work: 'building', here: 'locate' };

// The last places this person went to, kept on this phone only.
const KEY = 'recentPlaces';
export const recent = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } };
export const forgetRecent = () => localStorage.removeItem(KEY);
export function remember(place) {
  const { label, lat, lng } = place;
  localStorage.setItem(KEY, JSON.stringify([{ label, lat, lng }, ...recent().filter((x) => x.label !== label)].slice(0, 5)));
}

export function addressField(id, labelText, chosen, { onPick, onMap, saved = () => [], here = false }) {
  const value = chosen ?? { label: '' };
  const input = el('input', { id, value: value.label, maxLength: 60, autocomplete: 'off', placeholder: 'Type a street, area or landmark' });
  const list = el('div', { className: 'results' });
  list.setAttribute('aria-live', 'polite');
  let timer = null;
  let latest = 0;
  let found = [];

  const close = () => { clearTimeout(timer); latest += 1; found = []; list.replaceChildren(); };
  const choose = (place) => { close(); input.value = place.label; input.blur(); onPick({ label: place.label, lat: place.lat, lng: place.lng }); };
  const onMapButton = el('button', { type: 'button', className: 'link', textContent: 'Set on map', onclick: () => { close(); onMap(); } });
  onMapButton.setAttribute('aria-label', `Set ${labelText.toLowerCase()} on the map`);
  const line = (kind, text, hint, onclick) => el('button', { type: 'button', className: 'result', onclick }, el('span', { className: 'resultmark' }, icon(PICTURE[kind] ?? 'pin')),
    el('span', {}, el('strong', { textContent: text }), hint ? el('span', { className: 'muted', textContent: hint }) : null));
  const say = (text) => el('p', { className: 'muted', textContent: text });

  // Before anything is typed: where they are, and places they already know.
  function suggest() {
    const known = [...saved(), ...recent().map((x) => ({ ...x, kind: 'recent' }))].filter((x, i, all) => x.label !== value.label && all.findIndex((y) => y.label === x.label) === i).slice(0, 5);
    const now = here ? line('here', 'Use my current location', '', async () => {
      const mine = ++latest;
      list.replaceChildren(say('Finding you…'));
      try {
        const spot = await whereAmI();
        if (mine === latest) choose(spot);
      } catch (e) { if (mine === latest) list.replaceChildren(say(e.message)); }
    }) : null;
    list.replaceChildren(...[now, ...known.map((x) => line(x.kind, x.name ?? x.label, x.name ? x.label : '', () => choose(x)))].filter(Boolean));
  }

  async function look() {
    const mine = ++latest;
    const text = input.value.trim();
    if (text.length < 2) return suggest();
    const results = await api(`/v1/places/search?q=${encodeURIComponent(text)}`).catch(() => null);
    if (mine !== latest) return; // the person has typed more since
    found = results ?? [];
    list.replaceChildren(...(found.length
      ? found.map((place) => line(place.kind, place.label, '', () => choose(place)))
      : [say(results ? 'Nothing found. Try another word, or set it on the map.' : 'Search is not reachable right now.')]));
  }

  input.onfocus = () => { input.select(); suggest(); };
  input.oninput = () => { clearTimeout(timer); found = []; timer = setTimeout(look, 200); };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && found[0]) { e.preventDefault(); choose(found[0]); }
    if (e.key === 'Escape') { close(); input.value = value.label; }
  };

  const node = el('div', { className: 'address' },
    el('div', { className: 'address-head' }, el('label', { htmlFor: id, textContent: labelText }), onMapButton), input, list);
  // Half-typed text is never treated as the chosen place.
  node.addEventListener('focusout', () => setTimeout(() => {
    if (!node.contains(document.activeElement)) { close(); input.value = value.label; }
  }, 200));
  return node;
}
