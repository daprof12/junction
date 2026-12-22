// Putting Junction on the phone's home screen, and the worker that shows a page when there is no connection.
import { button, el, menu, menuRow, modal, p } from '/common.js';
import { icon } from '/icons.js';

const NAMES = { '/rider': 'Junction', '/driver': 'Junction Driver', '/company': 'Junction Fleet', '/admin': 'Junction Operations' };
const name = () => NAMES[location.pathname] ?? 'Junction';
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// An iPad says it is a Mac, but a Mac has no touch screen.
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/.test(navigator.userAgent);

let offer = null; // the browser's own install question, kept until the person asks for it
const waiting = new Set();
const redraw = () => waiting.forEach((draw) => draw());
globalThis.addEventListener?.('beforeinstallprompt', (e) => {
  e.preventDefault();
  offer = e;
  redraw();
});
globalThis.addEventListener?.('appinstalled', () => {
  offer = null;
  document.querySelector('dialog.howto')?.close();
  redraw();
});
if (globalThis.navigator?.serviceWorker && globalThis.document) navigator.serviceWorker.register('/sw.js').catch(() => {});

const step = (pic, text, hint) => el('li', {}, icon(pic), el('span', {}, el('strong', { textContent: text }), hint ? el('span', { className: 'muted', textContent: hint }) : null));

// Browsers that do not ask by themselves: the person does it from the browser's menu.
function howTo() {
  const title = `Install ${name()}`;
  const sheet = modal(title, undefined, { autofocus: false, className: 'howto' });
  const steps = isApple()
    ? [step('share', 'Tap Share', 'On the bar of your browser, or under its ••• button'), step('addto', 'Tap Add to Home Screen', 'Scroll the list if you do not see it'), step('check', 'Tap Add', 'Then open it from your home screen')]
    : [step('more', 'Open the browser’s menu', 'The three dots at the top or bottom'), step('addto', 'Tap Install or Add to Home screen'), step('check', 'Open it from your home screen')];
  sheet.show(title, el('div', { className: 'appicon' }, el('img', { src: `/icons/${location.pathname.slice(1)}-192.png`, alt: '', width: 72, height: 72 })),
    el('ol', { className: 'steplist' }, ...steps),
    p(isApple() ? 'Sign in once more there. If Add to Home Screen is missing, open this page in Safari.' : 'Already installed? Look for it on your home screen.', 'muted'),
    button('Done', () => sheet.close(), 'primary'));
}

export async function install() {
  if (!offer) return howTo();
  const asked = offer;
  offer = null; // a browser lets each question be asked once
  await asked.prompt();
  await asked.userChoice;
  redraw();
}

// Shown only where installing is possible and not yet done.
function whenPossible(node) {
  const draw = () => { node.hidden = installed() || !(offer || isApple() || isAndroid()); };
  waiting.add(draw);
  draw();
  return node;
}
export const installMenu = () => whenPossible(menu('App', menuRow({ icon: 'install', label: 'Install the app', hint: isApple() ? 'One tap to open, and alerts on your iPhone' : 'One tap to open, right on your home screen', onclick: install })));
export const installLink = () => whenPossible(button('Install the app', install, 'link'));
