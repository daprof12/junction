// Asks "are you sure" the same way everywhere, on top of whatever is open.
import { el, row } from '/common.js';
import { icon } from '/icons.js';

// A fact written "old → new" is left out when both are the same.
const changed = ([, value]) => { const [a, b] = String(value).split(' → '); return b === undefined || a !== b; };

// Resolves to false if they go back. If they go on, resolves to true, or to the reason they gave.
// facts: [[label, value]] of what is about to happen. reasons: ready answers; one must be given.
// optional: a reason may be left out. danger: false for a step that is important but not a loss.
export function ask({ title, text = '', facts: given = [], reasons = null, optional = false, yes = 'Yes', no = 'Go back', danger = true, glyph }) {
  const all = given.filter(Boolean);
  const facts = all.filter(changed);
  if (all.length && !facts.length) facts.push(['Changes', 'None']);
  return new Promise((done) => {
    // The button that led here stops spinning while the question is open.
    const busy = [...document.querySelectorAll('button.busy')];
    busy.forEach((b) => b.classList.remove('busy'));
    let answer = false;
    const error = el('p', { className: 'error', role: 'alert' });
    const go = el('button', { type: 'button', className: danger ? 'danger solid' : 'primary', textContent: yes });
    const back = el('button', { type: 'button', textContent: no });
    const other = el('textarea', { maxLength: 200, rows: 2, placeholder: 'Tell us more', hidden: true });
    other.setAttribute('aria-label', 'Your reason');
    let reason = '';
    const list = reasons && el('div', { className: 'reasons', role: 'radiogroup' }, ...[...reasons, 'Something else'].map((why) => {
      const b = el('button', { type: 'button', className: 'reason' }, el('span', { textContent: why }), icon('check'));
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.onclick = () => {
        for (const x of list.children) x.setAttribute('aria-checked', String(x === b));
        other.hidden = why !== 'Something else';
        reason = other.hidden ? why : '';
        error.textContent = '';
        if (!other.hidden) other.focus();
      };
      return b;
    }));
    const box = el('dialog', { className: `ask ${danger ? 'risky' : ''}` },
      el('span', { className: 'askmark' }, icon(glyph ?? (danger ? 'alert' : 'check'))),
      el('h2', { textContent: title }), text ? el('p', { className: 'muted', textContent: text }) : '',
      ...(facts.length ? [el('div', { className: 'facts' }, ...facts.map(([a, b]) => row(a, String(b))))] : []),
      ...(list ? [list, other] : []), error, el('div', { className: 'askbar' }, back, go));
    box.setAttribute('aria-label', title);
    const leave = () => {
      box.classList.add('leaving');
      setTimeout(() => box.close(), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 140);
    };
    back.onclick = leave;
    go.onclick = () => {
      const why = reason || other.value.trim();
      if (list && !why && !optional) { error.textContent = 'Choose a reason first'; return; }
      answer = list ? why || 'No reason given' : true;
      leave();
    };
    box.addEventListener('cancel', (e) => { e.preventDefault(); leave(); });
    box.addEventListener('click', (e) => { if (e.target === box) leave(); }); // a tap outside is a no
    box.addEventListener('close', () => {
      box.remove();
      if (answer) busy.forEach((b) => b.classList.add('busy'));
      done(answer);
    });
    document.body.append(box);
    box.showModal();
    // The safe answer has the focus, so a stray Enter does nothing.
    back.focus({ preventScroll: true });
    if (danger) navigator.vibrate?.(12);
  });
}

// Wraps an action so that it asks first. The question may depend on what is filled in by then.
export const sure = (question, action) => async () => {
  const answer = await ask(typeof question === 'function' ? question() : question);
  return answer ? action(answer) : undefined;
};
