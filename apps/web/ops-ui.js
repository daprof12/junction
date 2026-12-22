// The desk's shared parts: tables, filters, side panels, confirmations and messages that something is done.
import { $, button, el, empty, h2, menuRow, modal, p, row, skeleton } from '/common.js';
import { icon } from '/icons.js';

const ZONE = { timeZone: 'Africa/Lagos' };
// A date never breaks across two lines.
export const day = (t) => (t ? new Date(t).toLocaleDateString('en-NG', { ...ZONE, dateStyle: 'medium' }).replaceAll(' ', '\u00a0') : 'Never');
export const when = (t) => (t ? `${day(t)}, ${new Date(t).toLocaleTimeString('en-NG', { ...ZONE, timeStyle: 'short' })}` : 'Never');
export const ago = (t) => {
  const min = Math.floor((Date.now() - t) / 60_000);
  return min < 1 ? 'now' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
};
export const words = (s) => String(s).toLowerCase().replaceAll('_', ' ');
export const badge = (text, tone = '') => el('span', { className: `badge ${tone}`, textContent: text });
export const input = (label, props = {}) => {
  const node = el('input', { placeholder: label, maxLength: 500, ...props });
  node.setAttribute('aria-label', label);
  return node;
};
export const select = (label, pairs, value) => {
  const node = el('select', {}, ...pairs.map(([v, text]) => el('option', { value: v, textContent: text })));
  node.setAttribute('aria-label', label);
  if (value !== undefined) node.value = value;
  return node;
};
export const tick = (text, checked = false) => {
  const box = el('input', { type: 'checkbox', checked });
  return { box, node: el('label', { className: 'check' }, box, ` ${text}`) };
};

// A short note that something worked. It sits above an open pop-up.
export function toast(text) {
  document.querySelector('.toast')?.remove();
  const node = el('div', { className: 'toast', role: 'status' }, icon('check'), text);
  node.popover = 'manual';
  document.body.append(node);
  node.showPopover?.();
  setTimeout(() => node.remove(), 4000);
}

// ---- list or grid: one choice for the whole desk, kept on this computer ----
export function viewSwitch() {
  const box = el('div', { className: 'viewswitch', role: 'group' });
  box.setAttribute('aria-label', 'Show records as');
  const set = (view) => {
    localStorage.setItem('deskView', view);
    document.body.dataset.view = view;
    for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  };
  for (const [view, text] of [['list', 'List'], ['grid', 'Grid']]) {
    const b = el('button', { type: 'button', title: text, onclick: () => set(view) }, icon(view));
    b.setAttribute('aria-label', text);
    b.dataset.view = view;
    box.append(b);
  }
  set(localStorage.getItem('deskView') === 'grid' ? 'grid' : 'list');
  return box;
}

// ---- pop-ups ----
// Every box in a pop-up gets a label that stays when something is typed.
const BOX = 'input:not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea';
export const labelled = (nodes) => [nodes].flat(3).filter(Boolean).map((node) => {
  if (!node.matches?.(BOX) || !node.hasAttribute('aria-label')) return node;
  const text = node.getAttribute('aria-label');
  if (node.placeholder === text) node.placeholder = '';
  return el('label', { className: 'field' }, el('span', { textContent: text }), node);
});

// A record opens as a panel at the side; { small: true } is a short form in the middle.
// build(sheet) returns what goes in it.
export function popup(title, build, { small = false } = {}) {
  const sheet = modal(title, null, { autofocus: small, className: small ? 'small' : 'drawer' });
  // A note about the last action stays above the pop-up that opens after it.
  const note = document.querySelector('.toast');
  note?.hidePopover?.();
  note?.showPopover?.();
  sheet.show(title, skeleton());
  const { show, push } = sheet;
  sheet.show = (name, ...nodes) => show(name, ...labelled(nodes));
  sheet.push = (name, ...nodes) => push(name, ...labelled(nodes));
  Promise.resolve().then(() => build(sheet)).then((nodes) => sheet.show(title, nodes)).catch((e) => show(title, p(e.message, 'warn')));
  return sheet;
}

// The buttons that finish the job, kept in view at the bottom of the pop-up.
export const footbar = (...buttons) => {
  const shown = buttons.flat().filter(Boolean);
  return shown.length ? el('div', { className: 'footbar' }, ...shown) : null;
};
// What the record is, and the state it is in.
export const headline = (text, ...badges) => el('div', { className: 'headline' }, el('strong', { textContent: text }), ...badges);
export const facts = (...pairs) => el('div', { className: 'facts' }, ...pairs.filter(Boolean).map(([a, b]) => row(a, String(b))));
export const part = (title, ...nodes) => el('section', { className: 'part' }, el('h3', { textContent: title }), ...labelled(nodes));

// A button that opens a step inside the pop-up.
export const step = (sheet, text, build, className = '') => button(text, async () => sheet.push(text, await build()), className);

// Asks before doing something that is hard to undo.
export const confirmed = (sheet, text, { title = text, note, yes = text }, run, className = 'danger') =>
  step(sheet, text, () => [title === text ? null : h2(title), p(note), footbar(button('Go back', sheet.pop), sheet.act(yes, run, className))], className);

// Asks why first. The common reasons are one tap.
export function withReason(sheet, text, { note, label = 'Reason', reasons = [], yes = text }, run, className = 'danger') {
  return step(sheet, text, () => {
    const box = el('textarea', { maxLength: 200, rows: 3 });
    box.setAttribute('aria-label', label);
    const chips = reasons.map((why) => el('button', { type: 'button', className: 'chip', textContent: why, onclick: () => { box.value = why; box.focus(); } }));
    return [note ? p(note, 'muted') : null, chips.length ? el('div', { className: 'chips wrap' }, ...chips) : null, box,
      footbar(button('Go back', sheet.pop), sheet.act(yes, () => {
        if (!box.value.trim()) {
          box.focus();
          throw new Error('Give a reason');
        }
        return run(box.value.trim());
      }, className))];
  }, className);
}

// Tabs inside a pop-up. A tab with nothing the viewer may see is left out.
export function tabbed(tabs, start = '', onTab = () => {}) {
  const body = el('div');
  const shown = tabs.map(([name, nodes]) => [name, labelled(nodes)]).filter(([, nodes]) => nodes.length);
  const first = Math.max(0, shown.findIndex(([name]) => name === start || (start && name.startsWith(`${start} (`))));
  const bar = el('nav', { className: 'tabs' }, ...shown.map(([name, nodes], i) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => {
      for (const other of bar.children) other.setAttribute('aria-pressed', String(other === b));
      body.replaceChildren(...nodes);
      onTab(name);
    } });
    b.setAttribute('aria-pressed', String(i === first));
    return b;
  }));
  if (shown.length) body.replaceChildren(...shown[first][1]);
  return el('div', {}, bar, body);
}

// ---- rows and tables ----
const rowNode = ({ id, ...r }) => {
  const node = menuRow(r);
  if (id) node.dataset.record = id;
  return node;
};
export const items = (rows, whenEmpty) => (rows.length ? el('div', { className: 'items' }, ...rows.map(rowNode)) : empty(whenEmpty));

export function section(title, rows, whenEmpty, ...extra) {
  return el('section', { className: 'group-box' },
    el('header', {}, h2(title), el('span', { className: 'count', textContent: String(rows.length) })),
    ...extra, rows.length || whenEmpty ? items(rows, whenEmpty) : null);
}

// "26–50 of 132", with a way to the pages either side.
export function pager({ page, size, total, go }) {
  if (total <= size) return null;
  const turn = (name, label, to, off) => {
    const b = el('button', { type: 'button', disabled: off, onclick: () => go(to) }, icon(name));
    b.setAttribute('aria-label', label);
    return b;
  };
  return el('nav', { className: 'pager' }, el('span', { className: 'muted', textContent: `${page * size + 1}–${Math.min(total, (page + 1) * size)} of ${total}` }),
    turn('prev', 'Previous page', page - 1, page === 0), turn('next', 'Next page', page + 1, (page + 1) * size >= total));
}

const sorted = new Map(); // table name -> how it was last sorted, kept when the screen is drawn again
const textOf = (cell) => (cell instanceof Node ? cell.textContent : cell && typeof cell === 'object' ? cell.text : cell) ?? '';
const valueOf = (cell) => (cell && typeof cell === 'object' && !(cell instanceof Node) && cell.sort !== undefined ? cell.sort : textOf(cell));

// cols: names; a name starting with "#" is a column of numbers. rows: { id, icon, onclick, cells }.
// A cell is text, a badge, or { text, sub, sort }. On a phone, and in grid view, each row becomes a card.
export function table(name, cols, rows, whenEmpty, server) {
  if (!rows.length) return empty(whenEmpty);
  const root = el('div', { className: 'tablebox' });
  const SIZE = 25;
  let page = 0;
  const numeric = cols.map((c) => c.startsWith('#'));
  const labels = cols.map((c) => c.replace(/^#/, ''));
  const line = (r) => {
    const tr = el('tr', {}, ...r.cells.map((cell, i) => {
      const text = String(textOf(cell));
      // Text has a method called sub, so only a { text, sub } cell is asked for one.
      const sub = typeof cell === 'object' && typeof cell?.sub === 'string' && cell.sub ? el('span', { className: 'muted', textContent: cell.sub }) : null;
      const td = el('td', { className: [i ? (cell instanceof Node ? 'state' : 'rest') : 'main', numeric[i] ? 'num' : '', text ? '' : 'none'].join(' ') },
        ...(i ? [cell instanceof Node ? cell : text, sub]
          : [r.icon ? icon(r.icon) : null, el('span', { className: 'menutext' }, el('button', { type: 'button', className: 'rowlink', textContent: text, onclick: r.onclick }), sub)]));
      td.dataset.label = labels[i];
      td.setAttribute('role', 'cell');
      return td;
    }));
    tr.setAttribute('role', 'row');
    if (r.id) tr.querySelector('.rowlink').dataset.record = r.id;
    return tr;
  };
  function draw() {
    const by = sorted.get(name);
    const all = !by ? rows : [...rows].sort((a, b) => {
      const [x, y] = [valueOf(a.cells[by.col]), valueOf(b.cells[by.col])];
      return by.dir * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true }));
    });
    const head = el('tr', {}, ...labels.map((label, i) => {
      // A list that comes a page at a time is already in order, so only whole lists can be sorted here.
      const th = el('th', { className: numeric[i] ? 'num' : '', scope: 'col' }, server ? label : el('button', { type: 'button', textContent: label, onclick: () => {
        sorted.set(name, { col: i, dir: by?.col === i ? -by.dir : 1 });
        page = 0;
        draw();
      } }));
      th.setAttribute('role', 'columnheader');
      if (by?.col === i && !server) th.setAttribute('aria-sort', by.dir > 0 ? 'ascending' : 'descending');
      return th;
    }));
    const t = el('table', { className: 'table' }, el('thead', {}, head), el('tbody', {}, ...(server ? rows : all.slice(page * SIZE, (page + 1) * SIZE)).map(line)));
    t.setAttribute('role', 'table');
    t.setAttribute('aria-label', name);
    const pages = pager(server ?? { page, size: SIZE, total: rows.length, go: (to) => { page = to; draw(); } });
    root.replaceChildren(t, ...(pages ? [pages] : []));
  }
  draw();
  return root;
}

// A titled table with its main action on the right.
export const tableSection = (title, cols, rows, whenEmpty, { note, action } = {}) => el('section', { className: 'group-box' },
  el('header', {}, h2(title), el('span', { className: 'count', textContent: String(rows.length) }), action ? el('span', { className: 'push' }, action) : null),
  note ? p(note, 'muted') : null, table(title, cols, rows, whenEmpty));

// Headline numbers. One with onclick opens the page behind it.
export const tiles = (list) => el('div', { className: 'tiles' }, ...list.map(({ label, value, icon: name, alert, onclick }) =>
  el(onclick ? 'button' : 'div', { className: `tile ${alert ? 'alert' : ''}`, ...(onclick && { type: 'button', onclick }) },
    name ? icon(name) : null, el('span', { className: 'muted', textContent: label }), el('strong', { textContent: String(value) }))));

// ---- filters ----
export const placeBoxes = () => ({ state: select('State', [['', 'All states']]), area: input('Area or street', { type: 'search', maxLength: 40, placeholder: 'e.g. Wuse 2' }) });
export const dateBoxes = () => ({ from: input('From date', { type: 'date' }), to: input('To date', { type: 'date' }) });

// One bar of labelled filters for any list. run() is called when something changes. On a phone
// the search box shows and the rest open with a button.
export function filterBar(run, boxes) {
  const all = Object.entries(boxes);
  const set = () => all.filter(([key, box]) => key !== 'q' && box.value).length;
  const any = () => all.some(([, box]) => box.value);
  let timer;
  const more = el('button', { type: 'button', className: 'compact more', onclick: () => {
    node.classList.toggle('open');
    more.setAttribute('aria-expanded', String(node.classList.contains('open')));
  } });
  more.setAttribute('aria-expanded', 'false');
  const clear = el('button', { type: 'button', className: 'compact clear', textContent: 'Clear', onclick: () => {
    for (const [, box] of all) box.value = '';
    changed();
  } });
  const mark = () => {
    clear.hidden = !any();
    more.textContent = set() ? `Filters (${set()})` : 'Filters';
  };
  const changed = () => {
    mark();
    Promise.resolve(run()).catch((e) => ($('error').textContent = e.message));
  };
  for (const [, box] of all) {
    if (box.type === 'search') box.oninput = () => { clearTimeout(timer); timer = setTimeout(changed, 250); };
    else box.onchange = changed;
  }
  const node = el('div', { className: 'filterbar', role: 'search' },
    ...all.map(([key, box]) => el('label', { className: `field ${key === 'q' ? 'q' : ''}` }, el('span', { textContent: box.getAttribute('aria-label') }), box)),
    all.length > 1 ? more : null, clear);
  mark();
  return {
    node, any,
    value: (key) => boxes[key].value.trim(),
    query: (extra = {}) => new URLSearchParams([...all.map(([key, box]) => [key, box.value.trim()]), ...Object.entries(extra)].filter(([, v]) => v)).toString(),
    // The list of states arrives with the first answer.
    states: (list) => boxes.state.length > 1 || boxes.state.append(...list.map((name) => el('option', { value: name, textContent: name }))),
  };
}
const lagosDay = (t) => new Date(t).toLocaleDateString('en-CA', ZONE);
export const between = (t, from, to) => (!from || lagosDay(t) >= from) && (!to || lagosDay(t) <= to);

// ---- files ----
// Files need the desk's token, so they are fetched and then shown from memory.
export async function fileView(token, doc, box) {
  const res = await fetch(`/v1/documents/${doc.id}`, { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Could not open the file');
  const url = URL.createObjectURL(await res.blob());
  box.replaceChildren(doc.mime === 'application/pdf'
    ? el('a', { className: 'button', textContent: 'Download PDF', href: url, download: `${doc.type}.pdf` })
    : doc.mime.startsWith('video/') ? el('video', { src: url, controls: true, playsInline: true, className: 'docview' })
    : el('img', { src: url, alt: doc.label, className: 'docview' }));
}
// The file itself, opened with the record so it is seen before anything is decided.
export function filePane(token, doc) {
  const box = el('div', { className: 'filepane' }, skeleton('Loading the file'));
  fileView(token, doc, box).catch((e) => box.replaceChildren(p(e.message, 'warn')));
  return box;
}

// A key shown once, with a button that copies it.
export function secret(label, value) {
  const box = el('input', { value, readOnly: true, className: 'code', onfocus: (e) => e.target.select() });
  box.setAttribute('aria-label', label);
  return [box, button('Copy', async () => {
    await navigator.clipboard.writeText(value).then(() => toast('Copied'), () => box.focus());
  }, 'compact')];
}

// Suggests a free car and its company's offer to a driver who has none.
export function matchForm(sheet, driver, cars, send) {
  if (!cars.length) return [el('p', { className: 'warn', textContent: 'No company has a free car with an open offer right now.' })];
  const car = select('Car', cars.map((c) => [c.vehicleId, `${c.name} · ${c.plate} · ${c.companyName}${c.vehicleClass === driver.wants ? ' · type asked for' : ''}`]),
    (cars.find((c) => c.vehicleClass === driver.wants) ?? cars[0]).vehicleId);
  const plan = select('Offer', []);
  const fill = () => plan.replaceChildren(...cars.find((c) => c.vehicleId === car.value).plans.map((x) => el('option', { value: x.planId, textContent: x.title })));
  car.onchange = fill;
  fill();
  return [car, plan, el('p', { className: 'muted', textContent: 'The driver sees the terms and accepts or declines. The company then approves and hands over the car.' }),
    footbar(sheet.act('Offer this car', () => send({ vehicleId: car.value, planId: plan.value }), 'primary'))];
}
