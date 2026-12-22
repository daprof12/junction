// Phone sign-in, bottom navigation, ratings and account.
import { ask, sure } from '/confirm.js';
import { $, api, button, card, el, h2, modal, p, submitOnEnter, backStep, skeleton } from '/common.js';
import { installLink } from '/install.js';
import { removable } from '/widgets.js';
import { icon } from '/icons.js';
import { walletCard } from '/wallet.js';

export const loading = () => skeleton();

// Shows a loading state, then the content, or the problem with a way to retry.
export async function fill(box, build) {
  box.replaceChildren(loading());
  try {
    box.replaceChildren(...(await build()).filter(Boolean));
  } catch (e) {
    box.replaceChildren(card(p(e.message, 'warn'), button('Try again', () => fill(box, build))));
  }
}

// onDone({ token, registered }) is called once the phone number is proven.
export function signInCard(role, onDone) {
  const box = el('div');
  const phone = el('input', { id: 'phone', type: 'tel', autocomplete: 'tel', placeholder: '0803 000 0000' });
  const askPhone = () => box.replaceChildren(card(h2('Sign in'),
    p('We’ll send you a 6-digit code.', 'muted'),
    el('label', { htmlFor: 'phone', textContent: 'Phone number' }), phone,
    button('Send code', async () => {
      const { demoCode } = await api('/v1/auth/start', { method: 'POST', body: { role, phone: phone.value } });
      askCode(demoCode);
    }, 'primary')));
  const askCode = (demoCode) => {
    const code = el('input', { id: 'code', inputMode: 'numeric', autocomplete: 'one-time-code', maxLength: 6 });
    const name = el('input', { id: 'yourname', autocomplete: 'name', maxLength: 40 });
    box.replaceChildren(card(h2('Enter your code'),
      demoCode ? p(`Demo only, no SMS is sent. Your code is ${demoCode}`, 'warn') : p(`Sent to ${phone.value}`, 'muted'),
      el('label', { htmlFor: 'code', textContent: '6-digit code' }), code,
      ...(role === 'rider' ? [el('label', { htmlFor: 'yourname', textContent: 'Your name (first time only)' }), name] : []),
      button('Confirm', async () => {
        onDone(await api('/v1/auth/verify', { method: 'POST', body: { role, phone: phone.value, code: code.value, name: name.value } }));
      }, 'primary'),
      backStep(button('Change number', askPhone))));
    code.focus();
  };
  askPhone();
  return el('div', {}, submitOnEnter(box), installLink());
}

export function bottomNav(tabs, onPick) {
  const buttons = tabs.map((name) => el('button', { type: 'button', onclick: () => pick(name) }, icon(name), name));
  const node = el('nav', { className: 'bottomnav' }, ...buttons);
  node.setAttribute('aria-label', 'Sections');
  const pick = (name) => {
    buttons.forEach((b) => b.setAttribute('aria-current', b.textContent === name ? 'page' : 'false'));
    buttons[0].toggleAttribute('data-back', name !== tabs[0]);
    onPick(name);
    window.scrollTo(0, 0);
  };
  buttons[0].setAttribute('aria-current', 'page');
  return node;
}

export function ratingCard(token, orderId, question, after) {
  let stars = 0;
  const comment = el('textarea', { maxLength: 300, rows: 3, placeholder: 'Comment (optional)' });
  comment.setAttribute('aria-label', 'Comment');
  const picks = [1, 2, 3, 4, 5].map((n) => {
    const b = el('button', { type: 'button', textContent: '★', onclick: () => { stars = n; picks.forEach((x, i) => x.classList.toggle('on', i < n)); } });
    b.setAttribute('aria-label', `${n} of 5 stars`);
    return b;
  });
  const node = card(h2(question), el('div', { className: 'stars' }, ...picks), comment,
    button('Send rating', async () => {
      await api(`/v1/me/trips/${orderId}/rate`, { method: 'POST', token, body: { stars, comment: comment.value } });
      node.replaceChildren(p('Thank you for rating.'));
      after?.();
    }, 'primary'));
  return node;
}

export async function walletPage(box, token) {
  await fill(box, async () => [await walletCard(token, () => walletPage(box, token))]);
}

// Phone photos are large and carry where they were taken. Cropping to a small square on the
// device removes both before anything is sent.
async function squarePhoto(file) {
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) throw new Error('Choose a JPEG or PNG photo');
  const side = Math.min(picture.width, picture.height);
  const canvas = el('canvas', { width: 512, height: 512 });
  canvas.getContext('2d').drawImage(picture, (picture.width - side) / 2, (picture.height - side) / 2, side, side, 0, 0, 512, 512);
  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
}

export async function avatarButton(token, name, { note = 'Only you see this photo. It does not replace the face photo used to check your identity.', onChange } = {}) {
  const node = el('button', { type: 'button', className: 'avatar photo' });
  const auth = { authorization: `Bearer ${token}` };
  let url = null;
  async function draw() {
    const res = await fetch('/v1/me/avatar', { headers: auth });
    if (url) URL.revokeObjectURL(url);
    url = res.status === 200 ? URL.createObjectURL(await res.blob()) : null;
    node.replaceChildren(url ? el('img', { src: url, alt: '' }) : el('span', { textContent: (name || '?').slice(0, 1).toUpperCase() }),
      el('span', { className: 'edit', textContent: url ? 'Change' : 'Add' }));
    node.setAttribute('aria-label', url ? 'Change your photo' : 'Add a photo');
  }
  const send = async (path, body) => {
    const res = await fetch(path, { method: 'POST', headers: auth, body });
    if (!res.ok) throw new Error((await res.json()).error.message);
    await draw();
    onChange?.();
  };

  node.onclick = () => {
    const box = modal('Your photo');
    const file = el('input', { type: 'file', accept: 'image/jpeg,image/png' });
    file.setAttribute('aria-label', 'Choose a photo');
    const preview = el('div', { className: 'avatar photo large' }, url ? el('img', { src: url, alt: 'Your photo' }) : el('span', { textContent: (name || '?').slice(0, 1).toUpperCase() }));
    let chosen = null;
    const original = [...preview.childNodes];
    const holder = removable(preview, () => {
      chosen = null;
      file.value = '';
      preview.replaceChildren(...original);
      save.hidden = x.hidden = true;
    }, 'Remove the new photo');
    holder.classList.add('round');
    const x = holder.querySelector('button.x');
    x.hidden = true;
    const save = box.act('Save photo', async () => {
      await send('/v1/me/avatar', chosen);
      box.close();
    }, 'primary');
    save.hidden = true;
    file.onchange = async () => {
      if (!file.files[0]) return;
      try {
        chosen = await squarePhoto(file.files[0]);
        preview.replaceChildren(el('img', { src: URL.createObjectURL(chosen), alt: 'New photo' }));
        save.hidden = x.hidden = false;
      } catch (e) {
        box.show('Your photo', holder, p(e.message, 'warn'), file, save);
      }
    };
    box.show('Your photo', holder, p(note, 'muted'), file, save,
      url ? box.act('Remove photo', async () => {
        if (!(await ask({ title: 'Remove your photo?', text: 'Your initial is shown instead.', yes: 'Remove photo' }))) return;
        await send('/v1/me/avatar/remove');
        box.close();
      }, 'danger') : null);
  };
  await draw();
  return node;
}

export const SIGN_OUT = { title: 'Sign out?', text: 'You need your phone number and a code to sign in again.', yes: 'Sign out', no: 'Stay signed in', danger: false, glyph: 'Account' };
export const SIGN_OUT_ALL = { title: 'Sign out everywhere?', text: 'Every phone and computer using this account is signed out, this one too.', yes: 'Sign out everywhere' };

export async function accountPage(box, token, signOut, extra = []) {
  await fill(box, async () => {
    const me = await api('/v1/me', { token });
    return [card(el('div', { className: 'profilehead' }, await avatarButton(token, me.name),
      el('div', {}, h2(me.name || 'Your account'), p(me.phone ?? 'Signed in without a phone number (demo)', 'muted')))), ...extra, button('Sign out', sure(SIGN_OUT, () => signOut())), button('Sign out of all devices', sure(SIGN_OUT_ALL, () => signOut(true)), 'link')];
  });
}
