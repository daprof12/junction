// What two sides of a car agreement put on record: how the car was when it changed hands, what became
// of the deposit, and a payment they see differently. The owner, the driver and our desk see the same thing.
import { api, button, el, h2, naira, p, row } from '/common.js';
import { icon } from '/icons.js';
import { field, removable } from '/widgets.js';

const ZONE = { timeZone: 'Africa/Lagos' };
const day = (t) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, dateStyle: 'medium' });
const kobo = (input) => (input.value ? Math.round(Number(input.value) * 100) : 0);
const badge = (text, kind) => el('span', { className: `badge ${kind}`, textContent: text });
const money = (value = '') => el('input', { type: 'number', min: 0, inputMode: 'numeric', value });
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};
const MOST = 8;
export const ANSWER_DAYS = 3;
const late = (at) => Date.now() - at >= ANSWER_DAYS * 86_400_000;

// ---- photos ----
// Drawn again at a sensible size before it is sent. That also drops the place and time the phone hides in a photo.
async function lighter(file) {
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = el('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    if (blob) return blob;
  } catch { /* handled below */ }
  throw new Error(`${file.name} could not be read as a photo. Choose a JPEG or PNG.`);
}

// Several photos at once, each with an X to take it off again. send(base, target) uploads them.
export function photoBox(label, id) {
  let files = [];
  const input = el('input', { type: 'file', id, accept: 'image/jpeg,image/png', multiple: true, hidden: true });
  const add = button('Add photos', () => input.click());
  const shown = el('div', { className: 'gallery' });
  const note = p('', 'muted');
  const draw = () => {
    shown.querySelectorAll('img').forEach((n) => URL.revokeObjectURL(n.src));
    shown.replaceChildren(...files.map((file) => removable(el('img', { src: URL.createObjectURL(file), alt: file.name }), () => {
      files = files.filter((x) => x !== file);
      draw();
    }, 'Remove photo')));
    add.textContent = files.length ? 'Add more photos' : 'Add photos';
    add.hidden = files.length >= MOST;
  };
  input.addEventListener('change', () => {
    const room = MOST - files.length;
    note.textContent = input.files.length > room ? `You can add up to ${MOST} photos. The rest were left out.` : '';
    files = [...files, ...[...input.files].slice(0, room)];
    input.value = ''; // so the same photo can be chosen again after it was removed
    draw();
  });
  return {
    nodes: [p(label, 'muted'), shown, note, input, add],
    any: () => files.length > 0,
    async send(token, base, target) {
      while (files.length) {
        const body = await lighter(files[0]);
        const res = await fetch(`${base}/photos?for=${encodeURIComponent(target)}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body });
        if (!res.ok) throw new Error((await res.json()).error.message);
        files = files.slice(1); // a second try sends only what is left
      }
      draw();
    },
  };
}

const kept = new Map(); // each photo is fetched once
export function photoOf(token, path, id, alt) {
  const image = el('img', { alt });
  if (!kept.has(id)) {
    kept.set(id, fetch(path, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
      if (!res.ok) throw new Error('not available');
      return URL.createObjectURL(await res.blob());
    }));
  }
  kept.get(id).then((src) => (image.src = src)).catch(() => kept.delete(id));
  const open = el('button', { type: 'button', className: 'photo', onclick: () => open.setAttribute('aria-expanded', String(open.getAttribute('aria-expanded') !== 'true')) }, image);
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-label', 'Make this photo bigger');
  return open;
}
const photo = (token, contractId, item) => photoOf(token, `/v1/contracts/${contractId}/photos/${item.id}`, item.id, `Photo from the ${item.by === 'driver' ? 'driver' : 'company'}`);
const photos = (token, contractId, list, by, label) => {
  const some = (list ?? []).filter((x) => x.by === by);
  return some.length ? [p(label, 'muted'), el('div', { className: 'gallery' }, ...some.map((x) => photo(token, contractId, x)))] : [];
};

// ---- the car, when it changes hands ----
export const SIDES = { given: 'Car when given', returned: 'Car when returned' };
const standing = (r) => (r.answer?.agreed ? badge('Signed', 'approved') : r.answer ? badge('Driver disagrees', 'bad') : badge('Not signed yet', 'pending'));

// more: buttons for whoever is looking.
export function recordCard(token, s, side, ...more) {
  const r = s[side];
  if (!r) return null;
  return el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: SIDES[side] }), standing(r)),
    row('Odometer', `${r.odometerKm.toLocaleString('en-NG')} km`), row('Condition', r.condition), row('Recorded', day(r.at)),
    r.answer?.agreed ? row('Signed by', `${r.answer.name}, ${day(r.answer.at)}`) : null, r.answer && !r.answer.agreed ? p(`The driver says: ${r.answer.note}`, 'warn') : null,
    ...photos(token, s.contractId, r.photos, 'company', 'Photos from the company'), ...photos(token, s.contractId, r.photos, 'driver', 'Photos from the driver'), ...more);
}

// The form a company or our desk fills in. read() is undefined when it was left empty.
export function recordForm(title, old = null, required = false) {
  const km = money(old?.odometerKm ?? '');
  const condition = el('input', { maxLength: 300, placeholder: 'e.g. Good. Small scratch on the left door', value: old?.condition ?? '' });
  const pictures = photoBox('Photos of the car, up to 8', 'hphotos');
  return {
    pictures,
    nodes: [title ? h2(title) : null, p(`${required ? '' : 'Optional, but it settles any argument later. '}The driver is asked to sign it.`, 'muted'), ...field('hkm', 'Odometer, km', km), ...field('hcond', 'Condition', condition), ...pictures.nodes].filter(Boolean),
    read() {
      if (!required && !km.value && !condition.value.trim() && !pictures.any()) return undefined;
      need(km.value && condition.value.trim(), required ? 'Give the odometer and the condition' : 'Give both the odometer and the condition, or leave everything empty');
      return { odometerKm: Math.round(Number(km.value)), condition: condition.value.trim() };
    },
  };
}

// The driver looks at the record, then signs it or says what is wrong.
export function signForm(box, token, s, side, name, done) {
  const base = `/v1/drivers/me/contracts/${s.contractId}`;
  const post = (body) => api(`${base}/handover`, { method: 'POST', token, body: { when: side, ...body } });
  const typed = el('input', { maxLength: 80, autocomplete: 'name' });
  const wrong = el('textarea', { maxLength: 500, rows: 3 });
  const pictures = photoBox('Your own photos (optional)', 'wphotos');
  return [recordCard(token, s, side), p('Sign only if this is how the car was. Your name and the time are kept with the record.', 'muted'),
    ...field('signname', `Type your full name to sign: ${name}`, typed),
    box.act('It is right. Sign', async () => {
      await post({ agree: true, name: typed.value, version: s[side].version ?? 1 });
      await done();
    }, 'primary'),
    box.act('Something is wrong', () => box.push('What is wrong?', p(`${s.managed ? 'Our fleet team' : s.companyName} sees what you write and your photos, and can correct the record.`, 'muted'),
      ...field('wrongnote', 'What is wrong', wrong), ...pictures.nodes, box.act('Send', async () => {
        need(wrong.value.trim(), 'Say what is wrong');
        await pictures.send(token, base, side);
        await post({ agree: false, note: wrong.value });
        await done();
      }, 'primary')))];
}

// ---- the papers, once the car is paid for ----
const PAPERS = { preparing: ['Papers to come', 'pending'], check: ['Check and sign', 'pending'], missing: ['Something is missing', 'bad'], done: ['Complete', 'approved'] };
const owes = (s) => (s.managed ? 'Our fleet team' : s.companyName);
// The same list for both sides. mine: the driver is looking.
export function transferCard(token, s, mine, ...more) {
  const x = s.transfer;
  if (!x || s.loss) return null;
  const told = {
    preparing: mine ? `${owes(s)} must give you these by ${day(x.dueAt)}. You can keep driving.` : `Give the driver these by ${day(x.dueAt)}.`,
    check: mine ? 'Check that you have everything, then sign.' : 'The driver has been asked to check and sign.',
    missing: mine ? `${owes(s)} has been told. They must put it right by ${day(x.dueAt)}.` : `Put it right by ${day(x.dueAt)}, then record it again.`,
    done: mine ? 'Register the car and insure it in your own name, then send us both papers under Account.' : 'The sale is complete.',
  }[x.state];
  return el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: 'Ownership papers' }), badge(...(x.late ? ['Late', 'bad'] : PAPERS[x.state]))),
    el('ul', { className: 'papers' }, ...x.items.map((i) => el('li', { className: i.given ? 'done' : '' }, icon(i.given ? 'check' : 'doc'), el('span', { textContent: i.label })))),
    x.note ? p(`Note: ${x.note}`) : null, x.answer && !x.answer.agreed ? p(`The driver says: ${x.answer.note}`, 'warn') : null, p(told, x.late ? 'warn' : 'muted'),
    x.answer?.agreed ? row('Signed by', `${x.answer.name}, ${day(x.answer.at)}`) : null, ...photos(token, s.contractId, x.photos, 'company', 'Photos of the papers'), ...photos(token, s.contractId, x.photos, 'driver', 'Photos from the driver'), ...more);
}

// Whoever sold the car records what they handed over. base: where this contract lives for them.
export function transferForm(box, token, s, base, done) {
  const x = s.transfer;
  const ticks = x.items.map((i) => {
    const input = el('input', { type: 'checkbox', checked: i.given });
    return { ...i, input, node: el('label', { className: 'check' }, input, el('span', { textContent: i.label })) };
  });
  const note = el('textarea', { maxLength: 300, rows: 2, value: x.note, placeholder: 'e.g. Only one key was ever supplied' });
  const pictures = photoBox('Photos of the signed papers', 'tphotos');
  return [p('Tick only what is now in the driver’s hands. They check it and sign.', 'muted'), ...ticks.map((t) => t.node), ...field('tnote', 'If something is not there, say why', note), ...pictures.nodes, box.act('Ask the driver to sign', async () => {
    const given = ticks.filter((t) => t.input.checked).map((t) => t.key);
    need(given.includes('papers') && given.includes('change'), 'The original papers and the signed change of ownership must be handed over');
    need(given.includes('keys') || note.value.trim(), 'Say why a key is missing');
    await pictures.send(token, base, 'transfer');
    await api(`${base}/transfer`, { method: 'POST', token, body: { given, note: note.value } });
    await done();
  }, 'primary')];
}

// The driver signs for the papers, or says what is missing.
export function takeForm(box, token, s, name, done) {
  const base = `/v1/drivers/me/contracts/${s.contractId}`;
  const post = (body) => api(`${base}/transfer`, { method: 'POST', token, body });
  const typed = el('input', { maxLength: 80, autocomplete: 'name' });
  const missing = el('textarea', { maxLength: 500, rows: 3 });
  const pictures = photoBox('Photos (optional)', 'mphotos');
  return [transferCard(token, s, true), p('Sign only when everything ticked is in your hands. The sale is then complete.', 'muted'), ...field('takename', `Type your full name to sign: ${name}`, typed),
    box.act('I have everything. Sign', async () => {
      await post({ agree: true, name: typed.value, handedAt: s.transfer.handedAt });
      await done();
    }, 'primary'),
    box.act('Something is missing', () => box.push('What is missing?', p(`${owes(s)} sees this and must put it right.`, 'muted'), ...field('missnote', 'What is missing or wrong', missing), ...pictures.nodes, box.act('Send', async () => {
      need(missing.value.trim(), 'Say what is missing');
      await pictures.send(token, base, 'transfer');
      await post({ agree: false, note: missing.value });
      await done();
    }, 'primary')))];
}

// Money besides the rent. more(charge) gives the buttons for whoever is looking.
export const chargeCards = (s, more = () => null) => (s.charges ?? []).toReversed().map((x) => el('section', { className: 'record' },
  el('div', { className: 'itemhead' }, el('strong', { textContent: `${naira(x.amountKobo)} · ${x.what}` }), badge(...(x.cancelledAt ? ['Cancelled', ''] : x.paidAt ? ['Paid', 'approved'] : ['To pay', 'pending']))),
  p(`Why: ${x.reason}`), p(`Charged on ${day(x.at)}. This is not part of the rent or the price of the car.`, 'muted'), x.paidAt || x.cancelledAt ? null : more(x)));

// The car was written off: what became of the insurer's money.
export const lossCard = (s, ...more) => (s.loss ? el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: 'Car written off' }), s.loss.amountKobo ? badge(...(s.loss.ref ? ['Sent', 'approved'] : ['To be sent', 'pending'])) : null),
  row('The insurer paid', naira(s.loss.paidKobo)), row('The driver’s share', naira(s.loss.amountKobo)), s.loss.ref ? row('Reference', s.loss.ref) : null, p(`Why: ${s.loss.reason}`), ...more) : null);

// ---- the deposit ----
const STATES = { held: ['Held by the company', ''], due: ['Not settled yet', 'pending'], owed: ['To be sent back', 'bad'], settled: ['Settled', 'approved'] };
export function depositCard(s, ...more) {
  const d = s.deposit;
  if (!d) return null;
  return el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: `Deposit of ${naira(d.amountKobo)}` }), badge(...STATES[d.state])),
    ...d.returns.map((x) => row(`Sent back ${day(x.at)} · ${x.ref}`, naira(x.kobo))), d.toReturnKobo ? row('Still to send back', naira(d.toReturnKobo)) : null,
    d.rentKobo ? row('Used for unpaid rent', naira(d.rentKobo)) : null, d.keptKobo ? row('Kept by the company', naira(d.keptKobo)) : null, d.keptKobo && d.reason ? p(`Why: ${d.reason}`, 'muted') : null, ...more);
}

// post(body) sends it to the right place for a company or for our desk.
export function depositForm(box, s, post, done) {
  const d = s.deposit;
  const ref = el('input', { maxLength: 40 });
  const refField = field('dref', 'Reference of the transfer', ref);
  if (d.toReturnKobo) {
    return [p(`Our team decided that ${naira(d.toReturnKobo)} goes back to the driver. Send it, then record it here. This does not move money.`, 'muted'), ...refField,
      box.act('Record it as sent', async () => {
        need(ref.value.trim(), 'Give the reference of the transfer');
        await post({ ref: ref.value });
        await done();
      }, 'primary')];
  }
  const most = Math.min(s.arrearsKobo, d.amountKobo);
  const rent = money(most / 100);
  const other = money();
  const why = el('input', { maxLength: 300, placeholder: 'e.g. Broken tail lamp' });
  const whyField = field('dwhy', 'Why you keep it', why);
  const left = el('strong');
  const sum = () => ({ rentKobo: most ? kobo(rent) : 0, otherKobo: kobo(other) });
  const back = () => d.amountKobo - sum().rentKobo - sum().otherKobo;
  const count = () => {
    left.textContent = back() < 0 ? 'More than the deposit' : naira(back());
    // Each part is asked for only when it applies.
    for (const x of refField) x.hidden = back() <= 0;
    for (const x of whyField) x.hidden = !sum().otherKobo;
  };
  rent.oninput = count;
  other.oninput = count;
  count();
  return [p('Send the driver their money first, then record it here. This does not move money. It can be done once.', 'muted'), row('Deposit', naira(d.amountKobo)),
    ...(most ? field('drent', `Use for unpaid money, up to ${naira(most)}`, rent) : []), ...field('dother', 'Keep for something else, in naira (optional)', other), ...whyField,
    el('p', { className: 'row' }, el('span', { textContent: 'Goes back to the driver' }), left), ...refField,
    box.act('Continue', () => {
      need(back() >= 0, 'That is more than the deposit');
      need(!sum().otherKobo || why.value.trim(), 'Say why you keep part of it');
      need(!back() || ref.value.trim(), 'Give the reference of the transfer to the driver');
      box.push('Check the deposit', row('Deposit', naira(d.amountKobo)), sum().rentKobo ? row('Used for unpaid money', naira(sum().rentKobo)) : null, sum().otherKobo ? row('Kept', naira(sum().otherKobo)) : null,
        sum().otherKobo ? p(`Why: ${why.value.trim()}`, 'muted') : null, row('Goes back to the driver', naira(back())), back() ? row('Reference', ref.value.trim()) : null,
        p('The driver is told all of this, and can ask Junction to look at it.', 'muted'),
        box.act('Record it', async () => {
          await post({ ...sum(), reason: why.value, ref: ref.value });
          await done();
        }, 'primary'));
    }, 'primary')];
}

// ---- disagreements ----
const ENDS = { OPEN: ['With our team', 'pending'], UPHELD: ['Decided for the driver', 'approved'], TURNED_DOWN: ['Decided for the company', ''], SETTLED: ['Settled by the company', 'approved'] };
export const subject = (x) => ({ deposit: `Deposit of ${naira(x.amountKobo)}`, papers: 'Ownership papers', charge: `Charge of ${naira(x.amountKobo)}`, loss: 'Share for the written-off car' }[x.kind] ?? `${naira(x.amountKobo)} · ${x.ref}`);
export function disagreementCard(token, x, ...more) {
  return el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: subject(x) }), badge(...ENDS[x.status])),
    x.refused ? p(`${['charge', 'loss'].includes(x.kind) ? 'Junction’s fleet team' : 'The company'} said: ${x.refused.reason}`, 'muted') : x.kind === 'payment' ? p('The company did not answer.', 'muted') : null, p(`The driver says: ${x.note}`),
    ...photos(token, x.contractId, x.photos, 'driver', 'Photos from the driver'), x.answer ? p(`The company says: ${x.answer.text}`) : null, ...photos(token, x.contractId, x.photos, 'company', 'Photos from the company'),
    x.decision ? p(`Junction decided on ${day(x.decision.at)}: ${x.decision.reason}`, 'warn') : null, ...more);
}

// What this driver may bring to our team now.
export const canAsk = {
  payment: (s, ref) => !s.asked.some((x) => x.kind === 'payment' && x.ref === ref && x.status !== 'SETTLED'),
  unanswered: (s) => s.said.filter((x) => late(x.at) && canAsk.payment(s, x.ref)),
  refused: (s) => s.refused.filter((x) => canAsk.payment(s, x.ref)),
  papers: (s) => !!s.transfer && !s.loss && !s.asked.some((x) => x.kind === 'papers' && x.status === 'OPEN') && (s.transfer.state === 'missing' ? late(s.transfer.answer.at) : s.transfer.late),
  charge: (s, id) => !s.asked.some((x) => x.kind === 'charge' && x.ref === id),
  loss: (s) => !!s.loss && !s.loss.ref && !s.asked.some((x) => x.kind === 'loss'),
  deposit: (s) => !!s.deposit && s.status === 'ENDED' && (s.deposit.state !== 'due' || late(s.endedAt)) && s.deposit.state !== 'owed' && !s.asked.some((x) => x.kind === 'deposit'),
};

export function askForm(box, token, s, about, done) {
  const base = `/v1/drivers/me/contracts/${s.contractId}`;
  const note = el('textarea', { maxLength: 500, rows: 3 });
  const pictures = photoBox(about.kind === 'payment' ? 'Photo of the receipt or transfer' : 'Photos (optional)', 'aphotos');
  let made = null; // a photo that fails to upload must not send the question twice
  return [p(`Our team looks at what you and ${s.managed ? 'our fleet team' : s.companyName} say, decides, and tells you both why. ${s.managed ? 'They' : 'The company'} can see what you write here.`, 'muted'),
    ...field('asknote', 'What happened', note), ...pictures.nodes,
    box.act('Ask Junction to decide', async () => {
      need(note.value.trim(), 'Say what happened');
      made ??= await api(`${base}/disagree`, { method: 'POST', token, body: { ...about, note: note.value } });
      await pictures.send(token, base, made.id);
      await done();
    }, 'primary')];
}
