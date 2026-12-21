// The screen every new user sees once registration is complete.
import { el, p } from '/common.js';
import { modeArt, s } from '/car3d.js';

const tick = () => s('svg', { viewBox: '0 0 52 52', class: 'tick', 'aria-hidden': 'true' },
  s('circle', { cx: 26, cy: 26, r: 24, pathLength: 1 }), s('path', { d: 'M15 27 l8 8 l15 -17', pathLength: 1 }));

// art is the picture that drives in. onGo opens the user's main screen.
export function registrationComplete({ text, action, art = modeArt('ride'), onGo }) {
  const go = el('button', { type: 'button', className: 'primary', textContent: action });
  const dialog = el('dialog', { className: 'finished' },
    el('div', { className: 'confetti' }, ...Array.from({ length: 18 }, () => el('i'))),
    el('div', { className: 'finished-body' }, tick(), el('h1', { textContent: 'Registration complete' }), p(text, 'muted'),
      el('div', { className: 'finished-art' }, art), go));
  dialog.setAttribute('aria-label', 'Registration complete');
  go.onclick = () => dialog.close();
  // Escape goes to the same place as the button.
  dialog.addEventListener('close', () => {
    go.disabled = true;
    onGo();
  });
  document.body.append(dialog);
  dialog.showModal();
  go.focus();
}
