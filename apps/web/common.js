// Shared helpers. All text goes through textContent, never innerHTML.
import { icon } from '/icons.js';

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

export const naira = (kobo) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

const OFFLINE = 'No connection. We will keep trying.';
globalThis.document?.addEventListener('click', (e) => { if (e.target.id === 'error') e.target.textContent = ''; });

// The corner arrow goes back one step when the screen has one (marked data-back), else to the start page.
globalThis.document?.addEventListener('click', (e) => {
  if (!e.target.closest('a.back')) return;
  const steps = [...document.querySelectorAll('[data-back]')].filter((n) => !n.parentElement.closest('[hidden]'));
  // A step on screen comes before the section switcher.
  const step = steps.find((n) => !n.closest('.bottomnav, .tabs')) ?? steps[0];
  if (!step) return;
  e.preventDefault();
  step.click();
});

// Marks a control as the way back from the current step.
export const backStep = (node) => {
  node.dataset.back = '';
  return node;
};

// Enter presses the main button. Only for sign-in forms, where there is nothing to approve by accident.
export function submitOnEnter(box) {
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) box.querySelector('button.primary:not([disabled])')?.click();
  });
  return box;
}

export async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { ...headers, ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error(OFFLINE);
  }
  // The connection is back.
  if ($('error')?.textContent === OFFLINE) $('error').textContent = '';
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error.message), { status: res.status });
  return data;
}

// Disables the button while the action runs and shows any error.
export function button(text, action, className = '') {
  const b = el('button', { type: 'button', textContent: text, className });
  b.onclick = async () => {
    b.disabled = true;
    b.classList.add('busy');
    b.setAttribute('aria-busy', 'true');
    $('error').textContent = '';
    try { await action(); } catch (e) { $('error').textContent = e.message; }
    b.disabled = false;
    b.classList.remove('busy');
    b.removeAttribute('aria-busy');
  };
  return b;
}

// Re-render only when the content changes, so inputs keep what the user typed.
let last = '';
let shown = '';
// A new screen slides in; the same screen with new numbers changes quietly.
export function render(key, build, screen = key.split(':')[0]) {
  if (key === last) return false;
  last = key;
  const view = $('view');
  view.classList.remove('enter');
  view.replaceChildren(...build().filter(Boolean));
  if (screen !== shown) {
    shown = screen;
    void view.offsetWidth; // lets the animation start again
    view.classList.add('enter');
  }
  return true;
}

// Grey shapes where content is on its way.
export const skeleton = (label = 'Loading') => {
  const node = el('div', { className: 'skeleton' }, el('i'), el('i'), el('i'));
  node.setAttribute('role', 'status');
  node.setAttribute('aria-label', label);
  return node;
};

export const card = (...children) => el('section', { className: 'card' }, ...children);
export const p = (text, className = '') => el('p', { textContent: text, className });
export const h2 = (text) => el('h2', { textContent: text });
export const row = (a, b) => el('div', { className: 'row' }, el('span', { textContent: a }), el('span', { textContent: b }));

// What will appear here, said plainly, so an empty screen never looks broken.
export const empty = (text) => el('p', { className: 'empty' }, icon('check'), el('span', { textContent: text }));

// A titled block with a count. With nothing in it, it says so.
export function panel(title, items, whenEmpty, className = '') {
  const list = items.filter(Boolean);
  return el('section', { className: `panel ${className}` },
    el('header', {}, h2(title), el('span', { className: 'count', textContent: String(list.length) })),
    ...(list.length ? list : [empty(whenEmpty)]));
}

// Headline numbers: [label, value, needsAttention].
export const stats = (items) => el('dl', { className: 'stats' }, ...items.map(([label, value, alert]) =>
  el('div', { className: alert ? 'alert' : '' }, el('dt', { textContent: label }), el('dd', { textContent: String(value) }))));

export const board = (...children) => el('div', { className: 'board' }, ...children.filter(Boolean));

// ---- the pop-up ----
// One dialog for every multi-step flow. It lives outside the page, so a page refresh does not close it.
export function modal(title, onClose, { autofocus = true, className = '' } = {}) {
  document.querySelector('dialog.modal')?.remove();
  const heading = el('h2', { textContent: title });
  const body = el('div', { className: 'flow' });
  const error = el('p', { className: 'error', role: 'alert' });
  const close = el('button', { type: 'button', className: 'x', textContent: '✕' });
  close.setAttribute('aria-label', 'Close');
  // Steps opened inside the pop-up. Going back returns the same nodes, so nothing typed is lost.
  const steps = [];
  const back = el('button', { type: 'button', className: 'x', hidden: true }, icon('prev'));
  back.setAttribute('aria-label', 'Back');
  const dialog = el('dialog', { className: `modal ${className}` }, el('div', { className: 'head' }, back, heading, close), error, body);
  dialog.setAttribute('aria-label', title);
  const put = (step, nodes, focus) => {
    heading.textContent = step;
    error.textContent = '';
    body.replaceChildren(...nodes.filter(Boolean));
    body.scrollTop = 0;
    back.hidden = !steps.length;
    if (focus) body.querySelector('input:not([type=file]), select, textarea')?.focus({ preventScroll: true });
  };
  const pop = () => {
    const { step, nodes, top } = steps.pop();
    put(step, nodes, false);
    body.scrollTop = top;
  };
  back.onclick = pop;
  close.onclick = () => dialog.close();
  // Escape goes back one step before it closes the pop-up.
  dialog.addEventListener('cancel', (e) => {
    if (!steps.length) return;
    e.preventDefault();
    pop();
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  return {
    show(step, ...nodes) {
      steps.length = 0;
      put(step, nodes, autofocus);
    },
    // Opens a step inside the pop-up, with a way back.
    push(step, ...nodes) {
      steps.push({ step: heading.textContent, nodes: [...body.childNodes], top: body.scrollTop });
      put(step, nodes, true);
    },
    pop,
    // A button whose errors show inside the pop-up.
    act(text, action, className = '') {
      return button(text, async () => {
        error.textContent = '';
        try { await action(); } catch (e) { error.textContent = e.message; }
      }, className);
    },
    close: () => dialog.close(),
    isOpen: () => dialog.isConnected,
  };
}

// ---- settings menu ----
// One line per thing you can do, each opening its own screen.
export function menuRow({ icon: name, label, hint = '', end = null, tone = '', onclick }) {
  const node = el('button', { type: 'button', className: `menurow ${tone}`, onclick },
    name ? icon(name) : null,
    el('span', { className: 'menutext' }, el('strong', { textContent: label }), hint ? el('span', { className: 'muted', textContent: hint }) : null),
    end);
  node.append(icon('next'));
  return node;
}

// A row whose screen is built fresh each time it is opened.
export const screenRow = ({ build, onClose, ...row }) => menuRow({ ...row, onclick: () => modal(row.label, onClose).show(row.label, build()) });

export const menu = (title, ...rows) => el('section', { className: 'menu' }, title ? el('h3', { textContent: title }) : null, ...rows);
