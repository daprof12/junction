// One search for the whole desk: pages, people, trips, partner apps and settings. Opens with Ctrl+K.
import { api, el, p } from '/common.js';
import { icon } from '/icons.js';

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

// pages() lists the pages this person may open. go(page, record) opens one, with a record in it.
export function createSearch({ token, pages, go }) {
  let open = null;

  function show() {
    if (!token() || open || document.querySelector('dialog[open]')) return;
    const box = el('input', { type: 'search', maxLength: 40, placeholder: 'Name, phone, plate, trip or setting', autocomplete: 'off' });
    box.setAttribute('aria-label', 'Search the desk');
    box.setAttribute('role', 'combobox');
    box.setAttribute('aria-expanded', 'true');
    box.setAttribute('aria-controls', 'found');
    const list = el('div', { className: 'found', id: 'found' });
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Results');
    const close = el('button', { type: 'button', className: 'x', onclick: () => dialog.close(), textContent: '✕' });
    close.setAttribute('aria-label', 'Close');
    const dialog = el('dialog', { className: 'finder' }, el('div', { className: 'finderhead' }, icon('search'), box, close), list);
    dialog.setAttribute('aria-label', 'Search the desk');
    let at = 0;
    let asked = 0;
    let timer;

    const rows = () => [...list.querySelectorAll('[role=option]')];
    const mark = (to) => {
      const all = rows();
      at = all.length ? (to + all.length) % all.length : 0;
      all.forEach((row, i) => row.setAttribute('aria-selected', String(i === at)));
      if (all[at]) box.setAttribute('aria-activedescendant', all[at].id);
      else box.removeAttribute('aria-activedescendant');
      all[at]?.scrollIntoView({ block: 'nearest' });
    };
    const draw = (results, whenEmpty) => {
      const groups = [...new Set(results.map((r) => r.group))];
      let n = 0;
      list.replaceChildren(...groups.flatMap((group) => [el('p', { className: 'navgroup', textContent: group }),
        ...results.filter((r) => r.group === group).map((r) => {
          const row = el('button', { type: 'button', id: `found-${n++}`, tabIndex: -1, onclick: () => { dialog.close(); go(r.page, r.record); } },
            icon(r.icon), el('span', { className: 'menutext' }, el('strong', { textContent: r.title }), r.hint ? el('span', { className: 'muted', textContent: r.hint }) : null));
          row.setAttribute('role', 'option');
          return row;
        })]), ...(results.length ? [] : [p(whenEmpty, 'muted')]));
      mark(0);
    };
    const inPages = (q) => pages().filter((x) => `${x.title ?? x.name} ${x.name}`.toLowerCase().includes(q.toLowerCase()))
      .map((x) => ({ group: 'Pages', page: x.name, icon: x.icon ?? 'Account', title: x.title ?? x.name }));
    async function search() {
      const q = box.value.trim();
      const mine = ++asked;
      const here = inPages(q);
      if (q.length < 2) return draw(here, 'Nothing found.');
      const found = await api(`/v1/admin/search?q=${encodeURIComponent(q)}`, { token: token() }).catch(() => null);
      if (mine !== asked || !dialog.isConnected) return undefined; // a later search has started
      return draw([...(found ?? []), ...here], found ? `Nothing found for “${q}”.` : 'Search did not work. Check your connection and try again.');
    }
    box.oninput = () => { clearTimeout(timer); timer = setTimeout(search, 200); };
    box.onkeydown = (e) => {
      if (e.key === 'ArrowDown') mark(at + 1);
      else if (e.key === 'ArrowUp') mark(at - 1);
      else if (e.key === 'Enter') rows()[at]?.click();
      else return;
      e.preventDefault();
    };
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => { dialog.remove(); open = null; });
    document.body.append(dialog);
    open = dialog;
    dialog.showModal();
    search();
    box.focus();
  }

  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    show();
  });
  const node = el('button', { type: 'button', className: 'findbutton', onclick: show }, icon('search'), el('span', { textContent: 'Search' }), el('kbd', { textContent: MAC ? '⌘ K' : 'Ctrl K' }));
  node.setAttribute('aria-label', 'Search the desk');
  return node;
}
