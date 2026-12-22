// The public terms page: /terms#rent_to_drive and /terms#drive_to_own.
import { $, button, el, p } from '/common.js';
import { loadTerms, termsBody } from '/plans.js';

try {
  const { version, types } = await loadTerms();
  const open = () => {
    const type = Object.hasOwn(types, location.hash.slice(1)) ? location.hash.slice(1) : 'rent_to_drive';
    $('tabs').replaceChildren(...Object.entries(types).map(([id, t]) => {
      const b = el('button', { type: 'button', textContent: t.title, onclick: () => { location.hash = id; } });
      b.setAttribute('aria-pressed', String(id === type));
      return b;
    }));
    document.title = `${types[type].title} terms`;
    const date = new Date(`${version.slice(0, 10)}T12:00:00`).toLocaleDateString('en-NG', { dateStyle: 'long' });
    $('view').replaceChildren(el('h1', { textContent: `${types[type].title} terms` }), p(`In force from ${date}. Your offer adds the amounts.`, 'muted'),
      ...termsBody(types[type]), button('Print or save a copy', () => window.print()));
    window.scrollTo(0, 0);
  };
  window.addEventListener('hashchange', open);
  open();
} catch (e) {
  $('error').textContent = e.message;
}
