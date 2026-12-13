// Pickup and destination boxes: type to search, or set the spot on the map.
import { api, el } from '/common.js';

export function addressField(id, labelText, value, { onPick, onMap }) {
  const input = el('input', { id, value: value.label, maxLength: 60, autocomplete: 'off', placeholder: 'Type a street, area or landmark' });
  const list = el('div', { className: 'results' });
  list.setAttribute('aria-live', 'polite');
  let timer = null;
  let latest = 0;
  let found = [];

  const close = () => { clearTimeout(timer); latest += 1; found = []; list.replaceChildren(); };
  const choose = (place) => { close(); input.value = place.label; onPick(place); };
  const onMapButton = el('button', { type: 'button', className: 'link', textContent: 'Set on map', onclick: () => { close(); onMap(); } });
  onMapButton.setAttribute('aria-label', `Set ${labelText.toLowerCase()} on the map`);

  async function look() {
    const mine = ++latest;
    const text = input.value.trim();
    if (text.length < 2) return list.replaceChildren();
    const results = await api(`/v1/places/search?q=${encodeURIComponent(text)}`).catch(() => null);
    if (mine !== latest) return; // the person has typed more since
    found = results ?? [];
    list.replaceChildren(...(found.length
      ? found.map((place) => el('button', { type: 'button', className: 'result', textContent: place.label, onclick: () => choose(place) }))
      : [el('p', { className: 'muted', textContent: results ? 'Nothing found. Try another word, or set it on the map.' : 'Search is not reachable right now.' })]));
  }

  input.onfocus = () => input.select();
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
