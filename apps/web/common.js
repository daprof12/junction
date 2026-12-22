// Shared helpers. All text goes through textContent, never innerHTML.
import { icon } from '/icons.js';

export const $ = (id) => document.getElementById(id);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

export const naira = (kobo) => '₦' + (kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });

// A short note that something worked. It sits above an open pop-up.
export function toast(text, mark = 'check') {
  document.querySelector('.toast')?.remove();
  const node = el('div', { className: 'toast', role: 'status' }, icon(mark), text);
  node.popover = 'manual';
  document.body.append(node);
  node.showPopover?.();
  setTimeout(() => { node.classList.add('leaving'); setTimeout(() => node.remove(), 200); }, 3600);
}

// What a person reads after something they did was saved. The desk words its own.
const DONE = [
  [/^\/v1\/me\/profile$/, 'Your details are saved'], [/^\/v1\/me\/places$/, 'Saved'], [/^\/v1\/me\/contact/, 'Emergency contact saved'],
  [/^\/v1\/me\/vehicle$/, 'Your car is sent for checking'], [/^\/v1\/me\/avatar\/remove$/, 'Photo removed'],
  [/\/rate$/, 'Thank you for rating'], [/\/price$/, 'Your new price is sent'], [/\/block$/, 'You will not share a ride again'], [/\/stranger$/, 'Our safety team has been told'],
  [/^\/v1\/drivers\/me\/notice$/, (b) => (b.cancel ? 'You keep the car' : 'Your request is sent')], [/^\/v1\/drivers\/me\/contracts\/[^/]+\/paid$/, 'Sent. They check it and answer you'],
  [/^\/v1\/drivers\/me\/applications\/[^/]+\/withdraw$/, 'Application withdrawn'], [/^\/v1\/plans\/[^/]+\/apply$/, 'Application sent'],
  [/^\/v1\/drivers\/me\/car\/report$/, 'Reported to the owner'], [/\/disagree$/, 'Sent to Junction'], [/\/transfer$/, 'Papers recorded'],
  [/^\/v1\/company\/staff$/, 'Added to your team'], [/^\/v1\/company\/staff\/[^/]+\/remove$/, 'Removed from your team'],
  [/^\/v1\/company\/vehicles$/, 'Car added'], [/^\/v1\/company\/vehicles\/[^/]+\/(update|care)$/, 'Car details saved'], [/^\/v1\/company\/vehicles\/[^/]+\/retire$/, 'Car taken off your fleet'],
  [/^\/v1\/company\/vehicles\/[^/]+\/media\/remove$/, 'Picture removed'], [/^\/v1\/company\/vehicles\/[^/]+\/off-road$/, (b) => (b.off ? 'Car taken off the road' : 'Car back on the road')],
  [/^\/v1\/company\/faults\//, 'Your answer is sent'], [/^\/v1\/company\/applications\//, (b) => (b.approve ? 'Approved. The car is theirs to drive' : 'Your answer is sent')],
  [/^\/v1\/company\/contracts\/[^/]+\/payments$/, (b) => (b.refuse ? 'Your answer is sent' : 'Payment recorded')], [/^\/v1\/company\/contracts\/[^/]+\/end$/, 'Contract ended'],
  [/^\/v1\/company\/notes$/, 'Note saved'], [/^\/v1\/company\/plans$/, 'Offer published'], [/^\/v1\/company\/campaigns$/, 'Campaign started'], [/^\/v1\/company\/awards\//, 'Bonus marked as paid'],
  [/^\/v1\/company\/managed$/, (b) => (b.end ? 'Your notice is sent' : 'Your request is sent')], [/^\/v1\/(company|portal)\/brand$/, 'Your brand is on the map'],
  [/^\/v1\/(portal|company\/api)\/keys$/, 'New keys are ready'], [/\/resend$/, 'Sent again'], [/^\/v1\/tickets$/, 'Sent to our support team'],
  [/^\/v1\/service\/(jobs|claims|policies)\//, 'Saved. Junction has been told'], [/^\/v1\/service\/profile$/, 'Your details are saved'],
  [/^\/v1\/wallet\/topup$/, 'Sent. We check it and add it'], [/^\/v1\/wallet\/withdraw$/, 'Withdrawal requested'], [/^\/v1\/wallet\/cancel$/, 'Request cancelled'], [/^\/v1\/wallet\/bank$/, 'Bank account saved'], [/^\/v1\/wallet\/pin/, 'Your wallet PIN is set'],
];
const say = (path, body) => {
  const note = DONE.find(([shape]) => shape.test(path))?.[1];
  if (note) toast(typeof note === 'function' ? note(body ?? {}) : note);
};

// A thin bar while there is no connection, and a word when it is back.
let lost = false;
let misses = 0;
function connection(ok, sure = false) {
  misses = ok ? 0 : misses + 1;
  if (!ok && !sure && misses < 2 && navigator.onLine) return; // one lost request is not a lost connection
  if (ok !== lost || !globalThis.document?.body) return;
  lost = !ok;
  document.querySelector('.offline')?.remove();
  if (lost) document.body.append(el('div', { className: 'offline', role: 'status', textContent: 'No connection. Trying again…' }));
  else toast('You are connected again');
}
globalThis.addEventListener?.('offline', () => connection(false, true));

const OFFLINE = 'No connection. Check your internet and try again.';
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
    connection(false);
    // The bar already says it for what runs by itself; only something they pressed needs an error.
    throw Object.assign(new Error(method === 'GET' ? '' : OFFLINE), { offline: true });
  }
  connection(true);
  if ($('error')?.textContent === OFFLINE) $('error').textContent = '';
  const data = await res.json().catch(() => null);
  if (!data) throw Object.assign(new Error('Something went wrong on our side. Try again in a moment.'), { status: res.status });
  if (!res.ok) throw Object.assign(new Error(data.error.message), { status: res.status });
  if (method === 'POST') say(path, body);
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
  // The open tab is brought into view when the row is wider than the phone.
  const open = view.querySelector('nav.tabs > [aria-current], nav.tabs > [aria-pressed="true"]');
  if (open) open.parentElement.scrollLeft = open.offsetLeft - (open.parentElement.clientWidth - open.offsetWidth) / 2;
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
  // It leaves the way it came. Code that closes it does so at once.
  const leave = () => {
    dialog.classList.add('leaving');
    setTimeout(() => dialog.close(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140);
  };
  close.onclick = leave;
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
