// The desk's shared pattern: every record is one row (or tile) that opens its own pop-up.
import { button, el, empty, h2, menuRow, modal } from '/common.js';

export const when = (t) => (t ? new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }) : 'never');
export const day = (t) => (t ? new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' }) : 'never');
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
    const b = button(text, () => set(view), 'compact');
    b.dataset.view = view;
    box.append(b);
  }
  set(localStorage.getItem('deskView') === 'grid' ? 'grid' : 'list');
  return box;
}

// Opens a pop-up. build(sheet) returns what goes in it.
export function popup(title, build) {
  const sheet = modal(title);
  const show = async () => sheet.show(title, ...[await build(sheet)].flat().filter(Boolean));
  show().catch((e) => sheet.show(title, el('p', { className: 'error', textContent: e.message })));
  return sheet;
}

export const items = (rows, whenEmpty) => (rows.length ? el('div', { className: 'items' }, ...rows.map(menuRow)) : empty(whenEmpty));

export function section(title, rows, whenEmpty, ...extra) {
  return el('section', { className: 'group-box' },
    el('header', {}, h2(title), el('span', { className: 'count', textContent: String(rows.length) })),
    ...extra, rows.length || whenEmpty ? items(rows, whenEmpty) : null);
}

// A search box over rows that are already loaded.
export function searchable(label, records, toRow, whenEmpty) {
  const q = input(label, { type: 'search', maxLength: 60 });
  const list = el('div');
  const draw = () => {
    const wanted = q.value.trim().toLowerCase();
    list.replaceChildren(items(records.map(toRow).filter((r) => `${r.label} ${r.hint}`.toLowerCase().includes(wanted)), whenEmpty));
  };
  q.oninput = draw;
  draw();
  return el('div', {}, q, list);
}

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

// State, area and date boxes shared by the screens that can be filtered.
export function placeAndDate(run, { place = true } = {}) {
  const state = select('State', [['', 'All states']]);
  const area = input('Area or street', { type: 'search', maxLength: 40, placeholder: 'Area, e.g. Wuse 2' });
  const from = input('From date', { type: 'date' });
  const to = input('To date', { type: 'date' });
  for (const box of [state, from, to]) box.onchange = run;
  area.oninput = run;
  const day = (label, box) => el('label', {}, el('span', { className: 'muted', textContent: label }), box);
  return {
    node: el('div', { className: 'filters' }, ...(place ? [state, area] : []), day('From', from), day('To', to)),
    query: () => new URLSearchParams(Object.entries({ state: state.value, area: area.value, from: from.value, to: to.value }).filter(([, v]) => v)).toString(),
    values: () => ({ from: from.value, to: to.value }),
    // The list of states arrives with the first answer.
    states: (list) => state.length > 1 || state.append(...list.map((name) => el('option', { value: name, textContent: name }))),
  };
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
    sheet.act('Offer this car', () => send({ vehicleId: car.value, planId: plan.value }), 'primary')];
}


// Tabs inside a pop-up. A tab with nothing the viewer may see is left out.
export function tabbed(tabs) {
  const body = el('div');
  const shown = tabs.map(([name, nodes]) => [name, nodes.filter(Boolean)]).filter(([, nodes]) => nodes.length);
  const bar = el('nav', { className: 'tabs' }, ...shown.map(([name, nodes], i) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => {
      for (const other of bar.children) other.setAttribute('aria-pressed', String(other === b));
      body.replaceChildren(...nodes);
    } });
    b.setAttribute('aria-pressed', String(!i));
    return b;
  }));
  if (shown.length) body.replaceChildren(...shown[0][1]);
  return el('div', {}, bar, body);
}
