// What every page of the owner dashboard shares: who is signed in, the last answer from the server, and small helpers.
import { ask } from '/confirm.js';
import { $, api, card, el, h2, modal, p } from '/common.js';

export const app = {
  token: localStorage.getItem('company'),
  tab: 'Home', view: 'On contract',
  data: null, // the last dashboard
  extra: {}, // what only the open page needs
  // Set from the signed-in staff role on every load. The server enforces the same rules.
  can: { edit: false, pay: false, owner: false },
  load: null, // set by company.js
};

const ZONE = { timeZone: 'Africa/Lagos' };
export const day = (t) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, dateStyle: 'medium' });
export const when = (t) => new Date(t).toLocaleString('en-NG', { ...ZONE, dateStyle: 'medium', timeStyle: 'short' });
export const kobo = (input) => (input.value ? Math.round(Number(input.value) * 100) : 0);
export const amount = (value = '') => el('input', { type: 'number', min: 0, inputMode: 'numeric', value });
export const words = (s) => s.replaceAll('_', ' ').toLowerCase();
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const need = (ok, message) => {
  if (!ok) throw new Error(message);
};

export const get = (path) => api(path, { token: app.token });
export const send = (path, body) => api(path, { method: 'POST', token: app.token, body });
export const sendFile = async (path, file) => {
  const res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${app.token}` }, body: file });
  if (!res.ok) throw new Error((await res.json()).error.message);
};
// Figures over a period change slowly, so they are not worked out again on every refresh.
let kept = { at: 0, report: null };
export async function monthReport() {
  if (Date.now() - kept.at > 30_000) kept = { at: Date.now(), report: await get('/v1/company/report?range=month') };
  return kept.report;
}

// After something changed, the figures are asked for again.
export const refresh = () => {
  kept.at = 0;
  return app.load().catch((e) => ($('error').textContent = e.message));
};
export const go = (tab, sub) => {
  app.tab = tab;
  if (sub) app.view = sub;
  window.scrollTo(0, 0);
  return app.load().catch((e) => ($('error').textContent = e.message));
};

export const badge = (text, kind = '') => el('span', { className: `badge ${kind}`, textContent: text });
// The title of a page, what it is for, and its main action.
export const pageHead = (title, note, action) => el('div', { className: 'deskhead' }, el('div', {}, el('h1', { textContent: title }), note ? p(note, 'muted') : null), action ? el('div', { className: 'actions' }, action) : null);
export const heading = (title, action) => el('div', { className: 'pagehead' }, h2(title), action);
export const item = (title, note, status, ...rest) => card(el('div', { className: 'itemhead' }, el('strong', { textContent: title }), status), p(note, 'muted'), ...rest);

// One choice out of a few, shown as pills. options: [id, text].
export function chips(label, options, value, onPick) {
  const node = el('div', { className: 'chips' }, ...options.map(([id, text]) => {
    const b = el('button', { type: 'button', className: 'chip', textContent: text, onclick: () => {
      for (const other of node.children) other.setAttribute('aria-pressed', String(other === b));
      onPick(id);
    } });
    b.setAttribute('aria-pressed', String(id === value));
    return b;
  }));
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', label);
  return node;
}

// A last "are you sure", in the same pop-up style as everything else.
export function confirmBox(title, text, action, yes = 'Yes', kind = 'danger') {
  ask({ title, text, yes, danger: kind === 'danger' }).then(async (ok) => {
    if (!ok) return;
    try { await action(); } catch (e) { $('error').textContent = e.message; }
    await refresh();
  });
}

// What is left to do, in order. The first unfinished step carries the button.
export function todoList(steps, act) {
  const current = steps.findIndex((s) => !s.done);
  return el('ol', { className: 'todo' }, ...steps.map((s, i) => el('li', { className: s.done ? 'done' : i === current ? 'now' : '' },
    el('strong', { textContent: s.title }), el('span', { className: 'muted', textContent: s.hint }),
    i === current && s.action && act ? act(s) : null)));
}

// ---- cars and drivers, looked up the same way everywhere ----
export const liveCars = (d) => d.vehicles.filter((v) => ['AVAILABLE', 'ASSIGNED'].includes(v.status));
export const driverOf = (d, v) => d.drivers.find((x) => x.contract.status === 'ACTIVE' && x.contract.plate === v.plate);
// Paid off, but the papers are not all signed for yet.
export const passing = (x) => x.contract.status === 'COMPLETED' && !!x.contract.transfer && x.contract.transfer.state !== 'done' && !x.contract.loss;
export const activeDrivers = (d) => d.drivers.filter((x) => x.contract.status === 'ACTIVE');
// Our team runs these cars, so the owner watches and does not act.
export const runByUs = (d, x) => !!d.vehicles.find((v) => v.plate === x.contract.plate)?.managed;
// The first payment falls due when the car is collected, so on day one it is due and not late.
export const justStarted = (x) => Date.now() - x.contract.startedAt < 24 * 3600_000;
export const nowDoing = (x) => (passing(x) ? 'Owns the car now' : x.contract.status !== 'ACTIVE' ? 'Contract over' : x.onTrip ? `On a trip${x.area ? ` near ${x.area}` : ''}` : x.online ? `Waiting for trips${x.area ? ` near ${x.area}` : ''}` : x.blocked ? 'Cannot take trips now' : 'Offline');
