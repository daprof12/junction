// Phone sign-in, bottom navigation, trip history, ratings, reports, earnings and account.
import { $, api, button, card, el, h2, modal, naira, p, row, submitOnEnter, backStep, skeleton } from '/common.js';
import { removable } from '/widgets.js';
import { icon } from '/icons.js';
import { walletCard } from '/wallet.js';

const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' });
const STATES = {
  SEARCHING: 'Searching', ACCEPTED: 'Accepted', ARRIVED: 'At pickup', IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed', CANCELLED: 'Cancelled', NO_DRIVER: 'No driver',
};
const EVENTS = { ...STATES, created: 'Requested', price_raised: 'Price raised', offered: 'Offered to a driver', declined: 'Driver passed', offer_expired: 'Offer timed out', sos: 'SOS raised' };
const REASONS = [['overcharged', 'I was charged wrongly'], ['wrong_route', 'Wrong route'], ['behaviour', 'Behaviour'], ['safety', 'Safety problem'], ['lost_item', 'Lost item'], ['damaged_package', 'Damaged package'], ['not_paid', 'I was not paid'], ['co_passenger', 'Another passenger'], ['other', 'Something else']];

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
  return submitOnEnter(box);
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

function disputeForm(token, orderId, done) {
  const reason = el('select', {}, ...REASONS.map(([value, textContent]) => el('option', { value, textContent })));
  reason.setAttribute('aria-label', 'Reason');
  const details = el('input', { maxLength: 1000, placeholder: 'What happened?' });
  details.setAttribute('aria-label', 'What happened');
  const title = 'Report a problem with this trip';
  return button(title, () => {
    const sheet = modal(title);
    sheet.show(title, reason, details, sheet.act('Send report', async () => {
      await api(`/v1/me/trips/${orderId}/dispute`, { method: 'POST', token, body: { reason: reason.value, details: details.value } });
      sheet.close();
      await done();
    }, 'primary'));
  });
}

async function tripDetail(box, token, orderId, back) {
  const again = () => tripDetail(box, token, orderId, back);
  await fill(box, async () => {
    const t = await api(`/v1/me/trips/${orderId}`, { token });
    const s = t.split;
    return [
      backStep(Object.assign(button('All trips', back), { hidden: true })),
      card(h2(`${t.from} → ${t.to}`), p(`${when(t.at)} · ${STATES[t.state]}${t.mode === 'delivery' ? ' · Delivery' : ''}`, 'muted'),
        row('Distance', `${t.km} km`), row('Fare', naira(t.fareKobo)), row('Payment', t.payment),
        t.driverName ? row('Driver', `${t.driverName} · ${t.plate}`) : null,
        t.cancelFeeKobo ? row('Cancellation fee', naira(t.cancelFeeKobo)) : null,
        t.parcel ? row('Package', t.parcel.description) : null,
        t.myStars ? row('Your rating', '★'.repeat(t.myStars)) : null),
      s ? card(h2('Your money'), row('Fare', naira(t.fareKobo)), row('Platform fee', `− ${naira(s.platform)}`),
        s.supplyPartner + s.demandPartner ? row('Partner share', `− ${naira(s.supplyPartner + s.demandPartner)}`) : null,
        s.levy ? row('Government levy', `− ${naira(s.levy)}`) : null,
        s.companyShare ? row('Company share', `− ${naira(s.companyShare)}`) : null,
        row('You keep', naira(t.netKobo))) : null,
      card(h2('Timeline'), el('ol', { className: 'timeline' }, ...t.timeline.map((e) => el('li', {}, el('strong', { textContent: EVENTS[e.type] ?? e.type }), el('span', { className: 'muted', textContent: ` ${when(e.at)}` }))))),
      t.canRate ? ratingCard(token, orderId, 'Rate this trip', again) : null,
      t.dispute ? card(h2('Your report'), p(`Status: ${t.dispute.status.toLowerCase()}`, t.dispute.status === 'OPEN' ? 'warn' : ''), t.dispute.note ? p(t.dispute.note) : null) : null,
      t.canDispute ? disputeForm(token, orderId, again) : null,
    ];
  });
}

export async function tripsPage(box, token) {
  const back = () => tripsPage(box, token);
  await fill(box, async () => {
    const trips = await api('/v1/me/trips', { token });
    if (!trips.length) return [card(h2('No trips yet'), p('Your trips and receipts will appear here.', 'muted'))];
    return [h2('Your trips'), ...trips.map((t) => el('button', { type: 'button', className: 'option', onclick: () => tripDetail(box, token, t.id, back) },
      el('span', {}, el('strong', { textContent: `${t.from} → ${t.to}` }), el('br'),
        el('span', { className: 'muted', textContent: `${when(t.at)} · ${STATES[t.state]}${t.disputeStatus ? ` · Report ${t.disputeStatus.toLowerCase()}` : ''}` })),
      el('strong', { textContent: naira(t.netKobo ?? t.fareKobo) })))];
  });
}

export async function earningsPage(box, token) {
  await fill(box, async () => {
    const e = await api('/v1/me/earnings', { token });
    const block = (title, x) => card(h2(title), el('div', { className: 'money', textContent: naira(x.netKobo) }),
      p(`${x.trips} ${x.trips === 1 ? 'trip' : 'trips'} · what you keep after fees`, 'muted'),
      row('Fares', naira(x.faresKobo)), row('Fees and levy', `− ${naira(x.feesKobo)}`),
      x.companyKobo ? row('Company share', `− ${naira(x.companyKobo)}`) : null,
      row('Fares paid in cash', naira(x.cashKobo)), row('Bonuses earned', naira(x.bonusKobo)));
    const best = Math.max(1, ...e.days.map((d) => d.netKobo));
    return [
      block('Today', e.today), block('This week', e.week),
      card(h2('Last 7 days'), ...e.days.map((d) => {
        const bar = el('progress', { max: best, value: d.netKobo });
        bar.setAttribute('aria-label', `${day(d.date)} earnings`);
        return el('div', {}, row(day(d.date), naira(d.netKobo)), bar);
      })),
      block('Last week', e.lastWeek), block('All time', e.all),
      p('Your balance and withdrawals are under Wallet.', 'muted'),
    ];
  });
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
        await send('/v1/me/avatar/remove');
        box.close();
      }, 'danger') : null);
  };
  await draw();
  return node;
}

export async function accountPage(box, token, signOut, extra = []) {
  await fill(box, async () => {
    const me = await api('/v1/me', { token });
    return [card(el('div', { className: 'profilehead' }, await avatarButton(token, me.name),
      el('div', {}, h2(me.name || 'Your account'), p(me.phone ?? 'Signed in without a phone number (demo)', 'muted')))), ...extra, button('Sign out', signOut)];
  });
}
