// The app's charts. One hue for one measure; every value is also in a list or table beside the chart.
import { el, naira } from '/common.js';

const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
// ₦12.5K, ₦1.2M: short enough for an axis.
export const short = (kobo) => {
  const n = kobo / 100;
  const cut = (x) => String(Math.round(x * 10) / 10);
  return `₦${n >= 1e6 ? `${cut(n / 1e6)}M` : n >= 1000 ? `${cut(n / 1000)}K` : Math.round(n)}`;
};
// A round top value and the lines under it.
function scale(max, least) {
  const rough = Math.max(max, least) / 3;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * size).find((x) => x >= rough && (least > 3 || Number.isInteger(x)));
  const count = Math.max(1, Math.ceil(Math.max(max, 1) / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

const W = 360;
const H = 200;
const BOX = { left: 44, right: 4, top: 20, bottom: 24 };

// points: { name, title, value, lines: [[label, text]], future }. label says what the chart shows.
// Values are money in kobo, or whole numbers with { count: true }.
export function columns(points, label, { count = false } = {}) {
  const [brief, full] = count ? [String, String] : [short, naira];
  const ticks = scale(Math.max(...points.map((x) => x.value)), count ? 3 : 100_00);
  const top = ticks.at(-1);
  const height = H - BOX.top - BOX.bottom;
  const y = (v) => BOX.top + height * (1 - v / top);
  const band = (W - BOX.left - BOX.right) / points.length;
  const width = Math.min(24, Math.max(4, band - Math.max(2, band * 0.4)));
  const middle = (i) => BOX.left + band * (i + 0.5);
  const every = Math.ceil(points.length / 7);
  const best = points.reduce((a, x, i) => (x.value > points[a].value ? i : a), 0);

  const marks = points.map((x, i) => {
    if (!(x.value > 0)) return null;
    const [l, r, t, b] = [middle(i) - width / 2, middle(i) + width / 2, y(x.value), y(0)];
    const c = Math.min(4, width / 2, b - t);
    return svg('path', { class: 'c-bar', d: `M${l} ${b}V${t + c}Q${l} ${t} ${l + c} ${t}H${r - c}Q${r} ${t} ${r} ${t + c}V${b}Z` });
  });
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, class: 'plot' },
    ...ticks.map((v) => svg('line', { class: v ? 'c-grid' : 'c-base', x1: BOX.left, x2: W - BOX.right, y1: y(v), y2: y(v) })),
    ...ticks.map((v) => svg('text', { class: 'c-text', x: BOX.left - 6, y: y(v) + 3.5, 'text-anchor': 'end' }, brief(v))),
    ...marks.filter(Boolean),
    ...points.map((x, i) => (i % every ? '' : svg('text', { class: 'c-text', x: middle(i), y: H - 6, 'text-anchor': 'middle' }, x.name))),
    points[best].value > 0 ? svg('text', { class: 'c-top', x: Math.min(W - 24, middle(best)), y: y(points[best].value) - 6, 'text-anchor': 'middle' }, brief(points[best].value)) : '');

  // The whole band answers to a finger or the pointer, not only the bar. Arrow keys do the same.
  const tip = el('div', { className: 'charttip', hidden: true });
  const node = el('div', { className: 'chart', tabIndex: 0 }, chart, tip);
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', `${label}. Use the left and right arrow keys to read each one.`);
  tip.setAttribute('aria-live', 'polite');
  let at = -1;
  const show = (i) => {
    if (i === at) return;
    at = i;
    marks.forEach((m, n) => m?.classList.toggle('on', n === i));
    tip.hidden = i < 0;
    if (i < 0) return;
    const x = points[i];
    tip.replaceChildren(el('strong', { textContent: full(x.value) }), el('span', { textContent: x.title }), ...(x.lines ?? []).map(([a, b]) => el('span', { textContent: `${b} ${a}` })));
    const half = tip.offsetWidth / 2;
    const room = node.clientWidth;
    tip.style.left = `${Math.min(room - half, Math.max(half, (middle(i) / W) * room))}px`;
  };
  const find = (e) => {
    const r = chart.getBoundingClientRect();
    const i = Math.floor((((e.clientX - r.left) / r.width) * W - BOX.left) / band);
    show(i >= 0 && i < points.length && !points[i].future ? i : -1);
  };
  node.addEventListener('pointermove', find);
  node.addEventListener('pointerdown', find);
  node.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') show(-1); });
  node.addEventListener('blur', () => show(-1));
  node.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!move) return;
    e.preventDefault();
    const last = points.filter((x) => !x.future).length - 1;
    show(at < 0 ? last : Math.min(last, Math.max(0, at + move)));
  });
  return node;
}

// Lengths to compare, each with its value written beside it. rows: [label, value, text, hint].
export function lengths(rows) {
  const max = Math.max(1, ...rows.map(([, value]) => value));
  return el('div', { className: 'lengths' }, ...rows.map(([label, value, text, hint]) => {
    const fill = el('i');
    fill.style.width = `${(Math.max(0, value) / max) * 100}%`;
    return el('div', {}, el('span', { textContent: label }), el('span', { className: 'track' }, fill), el('strong', { textContent: text }), hint ? el('small', { textContent: hint }) : null);
  }));
}

// One whole cut into parts. parts: { key: 1..5 for the colour, label, value }. The colour belongs to the part.
export function split(parts, label) {
  const shown = parts.filter((x) => x.value > 0);
  const whole = shown.reduce((n, x) => n + x.value, 0);
  const strip = el('div', { className: 'split', role: 'img' }, ...shown.map((x) => {
    const piece = el('i', { className: `c${x.key}` });
    piece.style.flexGrow = x.value / whole;
    return piece;
  }));
  strip.setAttribute('aria-label', label);
  return el('div', {}, strip, el('div', { className: 'splitkey' }, ...shown.map((x) => el('div', {},
    el('i', { className: `c${x.key}` }), el('span', { textContent: x.label }), el('span', { className: 'muted', textContent: `${Math.round((x.value / whole) * 1000) / 10}%` }), el('strong', { textContent: naira(x.value) })))));
}
