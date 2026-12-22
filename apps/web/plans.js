// Renting a car and paying towards owning one: the standard terms, agreeing to them, and how a plan is going.
import { api, card, el, h2, naira, p, row } from '/common.js';

const ZONE = { timeZone: 'Africa/Lagos' };
const day = (t) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, dateStyle: 'medium' });
export const PLAN_NAMES = { rent_to_drive: 'Rent to drive', drive_to_own: 'Drive to own', commission: 'Commission', salary: 'Salary', other: 'Other arrangement' };

let terms = null;
export const loadTerms = () => (terms ??= api('/v1/work-terms').catch((e) => { terms = null; throw e; }));

export const termsBody = ({ lead, glance, sections }) => [
  p(lead, 'lead'),
  el('dl', { className: 'glance' }, ...glance.map(([label, text]) => el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: text })))),
  ...sections.map((s, i) => el('section', { className: 'clause' }, el('h2', { textContent: `${i + 1}. ${s.title}` }),
    el('ul', {}, ...s.points.map((text) => el('li', { textContent: text }))))),
];

// It opens beside the form, so nothing typed is lost.
export const termsLink = (type, text = `${PLAN_NAMES[type]} terms`) => el('a', { href: `/terms#${type}`, target: '_blank', rel: 'noopener', textContent: text });

// A tick box for one offer. value() is what the server needs to record who accepted what.
export function agreeTo(type, all) {
  const box = el('input', { type: 'checkbox' });
  const standard = all?.types[type];
  return {
    box,
    node: el('label', { className: 'check' }, box, el('span', {}, 'I have read and accept ', ...(standard ? ['the ', termsLink(type), ' and '] : []), 'this offer')),
    value: () => ({ acceptTerms: box.checked, ...(standard && { termsVersion: all.version }) }),
  };
}

export const agreedText = (agreed, type) => (!agreed ? 'Not recorded' : [day(agreed.at), agreed.version ? `terms of ${day(`${agreed.version.slice(0, 10)}T12:00:00+01:00`)}` : ['rent_to_drive', 'drive_to_own'].includes(type) ? 'before the standard terms' : ''].filter(Boolean).join(', '));

export const bar = (value, max, label) => {
  const node = el('progress', { max: Math.max(1, max), value: Math.min(value, max) });
  node.setAttribute('aria-label', label);
  return node;
};

// How the driver's own plan is going: what is owed now, what comes next and, when buying, what is left.
export function planCard(s, ...more) {
  const t = s.terms;
  const buying = t.type === 'drive_to_own';
  const late = s.arrearsKobo > 0;
  const next = s.nextDueAt ? row(`Next ${naira(t.periodKobo)} is due`, day(s.nextDueAt)) : null;
  const pays = ['rent_to_drive', 'drive_to_own'].includes(t.type);
  return card(el('div', { className: 'itemhead' }, h2(pays ? 'My car plan' : 'My work plan'), el('span', { className: `badge ${pays && late ? 'pending' : 'approved'}`, textContent: s.status !== 'ACTIVE' ? s.status.toLowerCase() : pays && late ? 'Payment due' : 'Up to date' })),
    p(`${PLAN_NAMES[t.type]} · ${s.companyName} · ${s.plate}`, 'muted'),
    ...(buying ? [bar(s.paidKobo, t.totalKobo, 'Paid towards owning the car'),
      el('p', { className: 'under' }, el('span', { textContent: `${naira(s.paidKobo)} paid` }), el('span', { textContent: s.toOwnKobo ? `${naira(s.toOwnKobo)} left` : 'The car is yours' }))] : []),
    pays || late ? row('To pay the company now', naira(s.arrearsKobo)) : null, next, ...more);
}
