// The platform settings every app needs, even before signing in: how to reach us, what is switched
// on, the emergency number and any notice. The last answer is kept, so SOS works without a connection.
import { el } from '/common.js';
import { icon } from '/icons.js';

const KEY = 'platformSettings';
export const config = {
  emergency: '112', safetyPhone: '', support: {}, pay: ['cash', 'transfer', 'wallet'], services: { ride: true, share: true, delivery: true },
  paused: '', offer: { minPct: 85, maxPct: 130 }, cancelFreeMin: 2, notice: null,
};
let seen = '';
try {
  seen = localStorage.getItem(KEY) ?? '';
  Object.assign(config, JSON.parse(seen || '{}'));
} catch { /* the standard values stay */ }

const listeners = [];
export const onConfig = (run) => listeners.push(run);

async function refresh() {
  try {
    const res = await fetch('/v1/config', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return;
    const text = await res.text();
    if (text === seen) return;
    seen = text;
    Object.assign(config, JSON.parse(text));
    localStorage.setItem(KEY, text);
    for (const run of listeners) run();
  } catch { /* no connection: what we have stays, and it is asked again in a minute */ }
}
refresh();
setInterval(refresh, 60_000);

export const dial = (number) => `tel:${String(number).replace(/\s/g, '')}`;
// The button that calls for help outside the app.
export const emergencyCall = (className = '') => el('a', { className: `button ${className}`.trim(), href: dial(config.emergency), textContent: `Call ${config.emergency}` });

// Ways to reach our team directly. Nothing shows until the desk has filled them in.
export function contactLinks() {
  const { phone, whatsapp, email, hours, address } = config.support;
  const links = [
    phone && ['phone', 'Call us', phone, dial(phone)],
    whatsapp && ['chat', 'WhatsApp', whatsapp, `https://wa.me/${whatsapp.replace(/\D/g, '').replace(/^0/, '234')}`],
    email && ['mail', 'Email', email, `mailto:${email}`],
  ].filter(Boolean);
  if (!links.length) return null;
  return el('div', { className: 'contacts' }, ...links.map(([name, label, value, href]) => el('a', { className: 'menurow', href, ...(href.startsWith('https') && { target: '_blank', rel: 'noopener' }) },
    icon(name), el('span', { className: 'menutext' }, el('strong', { textContent: label }), el('span', { className: 'muted', textContent: value })), icon('next'))),
  ...[hours, address].filter(Boolean).map((text) => el('p', { className: 'muted', textContent: text })));
}

// A short notice above the page for one kind of user. Once closed it stays away until the words change.
export function noticeBar(role) {
  const text = el('span');
  const close = el('button', { type: 'button', className: 'x', onclick: () => { localStorage.setItem('noticeClosed', config.notice.text); draw(); }, textContent: '✕' });
  close.setAttribute('aria-label', 'Close this notice');
  const bar = el('div', { className: 'notice', role: 'status', hidden: true }, icon('bell'), text, close);
  function draw() {
    const { notice } = config;
    bar.hidden = !notice?.for.includes(role) || localStorage.getItem('noticeClosed') === notice.text;
    text.textContent = bar.hidden ? '' : notice.text;
  }
  document.querySelector('main').before(bar);
  onConfig(draw);
  draw();
}
