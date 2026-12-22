// Insurance, service and repairs of the cars our team runs. The driver, the owner, our desk and the
// insurer or workshop read the same records, so the words for each step live here.
import { api, button, card, el, h2, menu, menuRow, modal, naira, p, row } from '/common.js';
import { choices, field } from '/widgets.js';
import { photoBox, photoOf } from '/handover.js';

const ZONE = { timeZone: 'Africa/Lagos' };
export const day = (t) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, dateStyle: 'medium' });
export const when = (t) => new Date(t).toLocaleString('en-NG', { ...ZONE, dateStyle: 'medium', timeStyle: 'short' });
export const km = (n) => `${n.toLocaleString('en-NG')} km`;
export const badge = (text, kind = '') => el('span', { className: `badge ${kind}`, textContent: text });
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};

export const COVER = { comprehensive: 'Comprehensive', third_party: 'Third party' };
export const POLICY = {
  REQUESTED: ['Waiting for a price', 'pending'], PRICED: ['Price to answer', 'pending'], ACCEPTED: ['Premium to pay', 'pending'], PAID: ['Waiting for the policy', 'pending'],
  ACTIVE: ['In force', 'approved'], DECLINED: ['Insurer declined', 'bad'], REFUSED: ['Price turned down', ''],
};
export const CLAIM = {
  SUBMITTED: ['Sent to the insurer', 'pending'], ASSESSING: ['Being looked at', 'pending'], INFO_NEEDED: ['Insurer has a question', 'pending'], OFFERED: ['Offer made', 'pending'],
  APPROVED: ['Approved', 'approved'], SETTLED: ['Paid by the insurer', 'approved'], REJECTED: ['Turned down', 'bad'], WITHDRAWN: ['Withdrawn', ''],
};
export const JOB = {
  REQUESTED: ['Waiting for a price', 'pending'], QUOTED: ['Price being checked', 'pending'], APPROVED: ['Booked', 'approved'], IN_WORKSHOP: ['In the workshop', 'pending'],
  DONE: ['Done, being checked', 'pending'], CONFIRMED: ['Finished', 'approved'], CANCELLED: ['Cancelled', ''], DECLINED: ['Workshop cannot do it', 'bad'],
};
// One record: what it is, where it stands, and what can be done about it.
export const record = (title, status, ...rest) => el('section', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: title }), status ? badge(...status) : null), ...rest.flat().filter(Boolean));

export const carePhotos = (token, list, label = 'Photos') => (list?.length ? [p(label, 'muted'), el('div', { className: 'gallery' }, ...list.map((x) => photoOf(token, `/v1/care-photos/${x.id}`, x.id, label)))] : []);

// What a price is made of.
export const lineRows = (lines, sum = null) => [...(lines ?? []).map((x) => row(`${x.what}${x.kind === 'labour' && !/labour/i.test(x.what) ? ' (labour)' : ''}${x.extra ? ' · extra' : ''}`, naira(x.amountKobo))), sum === null ? null : el('p', { className: 'row' }, el('strong', { textContent: 'Total' }), el('strong', { textContent: naira(sum) }))];

const DUE = { late: ['Due now', 'bad'], soon: ['Due soon', 'pending'], ok: ['Fine', 'approved'] };
export const scheduleRows = (items, extra = () => null) => items.map((x) => el('div', { className: 'record' }, el('div', { className: 'itemhead' }, el('strong', { textContent: x.label }), badge(...DUE[x.state])),
  p(`Due at ${km(x.dueKm)} or on ${day(x.dueAt)}`, 'muted'), extra(x)));

// ---- telling our team that something happened ----
const report = (token, body) => api('/v1/drivers/me/car/report', { method: 'POST', token, body });
const sendPhotos = (pictures, token, id) => pictures.send(token, `/v1/drivers/me/reports/${id}`, '');
// The time as the phone's own clock shows it, for the date box.
const local = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
const yesNo = (first) => choices([['', 'Choose'], ...first]);

// The report is sent once. A photo that fails can be tried again without sending the report twice.
async function finish(box, token, made, pictures, thanks) {
  try {
    await sendPhotos(pictures, token, made.id);
  } catch (e) {
    return box.show('Your photos were not sent', p(`Your report is with our team. The reason: ${e.message}`), box.act('Try the photos again', () => finish(box, token, made, pictures, thanks), 'primary'), box.act('Go on without them', () => box.close()));
  }
  return box.show('Thank you', ...thanks, box.act('Done', () => box.close(), 'primary'));
}

// Safety first, then the facts an insurer asks for, then the photos.
export function accidentForm(token, car, onClose) {
  const box = modal('Report an accident', onClose);
  const hurt = yesNo([['no', 'No, everyone is fine'], ['yes', 'Yes, someone is hurt']]);
  const at = el('input', { type: 'datetime-local', max: local(Date.now()), value: local(Date.now()) });
  const place = el('input', { maxLength: 160, placeholder: 'Street, junction or landmark' });
  const note = el('textarea', { maxLength: 500, rows: 3 });
  const others = el('textarea', { maxLength: 300, rows: 2, placeholder: 'Name, phone, plate, their insurer' });
  const police = el('input', { maxLength: 160, placeholder: 'Station and report number' });
  const drives = yesNo([['yes', 'Yes, it drives safely'], ['no', 'No, or I am not sure']]);
  const pictures = photoBox('The damage, both plates and the road, up to 8', 'aphotos');
  const facts = () => {
    need(hurt.value, 'Say if anyone is hurt');
    box.push('What happened', hurt.value === 'yes' ? p('Go to the nearest police station within 24 hours and show the insurance details from My car.', 'warn') : null,
      ...field('aat', 'When', at), ...field('aplace', 'Where', place), ...field('anote', 'What happened', note), ...field('aothers', 'The other driver or car, if any', others), ...field('apolice', 'Police report, if you have one', police),
      box.act('Continue', () => {
        need(at.value && place.value.trim() && note.value.trim(), 'Give the time, the place and what happened');
        box.push('The car', ...field('adrive', 'Can it still be driven safely?', drives), ...pictures.nodes, box.act('Send', async () => {
          need(drives.value, 'Say if the car can be driven');
          const made = await report(token, { type: 'accident', hurt: hurt.value === 'yes', happenedAt: new Date(at.value).getTime(), place: place.value, note: note.value, others: others.value, police: police.value, canDrive: drives.value === 'yes' });
          await finish(box, token, made, pictures, [p('Our team has your report and will contact you. If there is a claim, we send it to the insurer for you.'),
            drives.value === 'no' ? p('Leave the car parked. No rent is added while it is off the road.') : null, p('Do not agree to pay anyone, or accept blame, before you have spoken to us.', 'muted')].filter(Boolean));
        }, 'primary'));
      }, 'primary'));
  };
  box.show('Is everyone safe?', p('Stop, switch on your hazard lights and move people away from traffic.'), el('a', { className: 'button danger', href: 'tel:112', textContent: 'Call 112' }),
    ...field('ahurt', 'Is anyone hurt?', hurt), box.act('Continue', facts, 'primary'));
}

export function faultForm(token, car, onClose) {
  const box = modal('Report a fault', onClose);
  const note = el('textarea', { maxLength: 500, rows: 3, placeholder: 'e.g. Brakes squeal when I slow down' });
  const reading = el('input', { type: 'number', inputMode: 'numeric', min: car.odometerKm, value: car.odometerKm });
  const drives = yesNo([['yes', 'Yes, it drives safely'], ['no', 'No, or I am not sure']]);
  const pictures = photoBox('Photos, such as a warning light (optional)', 'fphotos');
  box.show('Report a fault', ...field('fnote', 'What is wrong', note), ...field('fkm', 'Odometer now, km', reading), ...field('fdrive', 'Is it safe to drive?', drives), ...pictures.nodes, box.act('Send', async () => {
    need(note.value.trim() && drives.value, 'Say what is wrong and if the car is safe to drive');
    const made = await report(token, { type: 'fault', note: note.value, odometerKm: Number(reading.value), canDrive: drives.value === 'yes' });
    await finish(box, token, made, pictures, [p('Our team will answer you here and book the workshop if it is needed.'), drives.value === 'no' ? p('Leave the car parked. No rent is added while it is off the road.') : null].filter(Boolean));
  }, 'primary'));
}

export function odometerForm(token, car, onClose) {
  const box = modal('Update the odometer', onClose);
  const reading = el('input', { type: 'number', inputMode: 'numeric', min: car.odometerKm });
  box.show('Update the odometer', p('We use it to book your service on time.', 'muted'), ...field('okm', `Odometer now, km. Last time ${car.odometerKm.toLocaleString('en-NG')}`, reading), box.act('Save', async () => {
    need(reading.value, 'Give the reading');
    await report(token, { type: 'odometer', odometerKm: Number(reading.value) });
    box.close();
  }, 'primary'));
}

// ---- the driver's own view of the car ----
export function driverCar(token, car, reports, again) {
  const { insurance: cover, job } = car;
  const due = car.service.items.filter((x) => x.state !== 'ok');
  const call = (phone, name) => (phone ? el('a', { className: 'button compact', href: `tel:${phone}`, textContent: `Call ${name}` }) : null);
  return [
    car.stopped ? card(h2('Do not drive this car now'), p(car.stopped.why ? `The reason: ${car.stopped.why}.` : car.stopped.text), p('No rent is added while it is off the road.', 'muted')) : null,
    row('Car', `${car.plate} · ${car.model}`), row('Odometer', km(car.odometerKm)),
    job ? record(job.kind === 'service' ? 'Service' : 'Repair', JOB[job.status], p(job.description), row(['IN_WORKSHOP', 'DONE'].includes(job.status) ? 'Taken in' : 'Day', day(job.takenAt ?? job.visitAt)), row('Workshop', job.workshop), job.address ? p(job.address, 'muted') : null,
      job.status === 'APPROVED' ? p('Take the car there on this day.', 'warn') : null, call(job.phone, job.workshop)) : null,
    menu('', menuRow({ icon: 'alert', label: 'Report an accident', onclick: () => accidentForm(token, car, again) }), menuRow({ icon: 'wrench', label: 'Report a fault', onclick: () => faultForm(token, car, again) }), menuRow({ icon: 'car', label: 'Update the odometer', onclick: () => odometerForm(token, car, again) })),
    cover ? record('Insurance', ['In force', 'approved'], row('Insurer', cover.insurer), row('Policy', cover.policyNo), row('Cover', COVER[cover.cover]), row('Until', day(cover.until)), p('Show this if the police ask for it.', 'muted'), call(cover.phone, cover.insurer))
      : record('Insurance', ['Not in force', 'bad'], p('Do not drive until it is. Our team is arranging it.')),
    record('Next service', due.length ? DUE[due.some((x) => x.state === 'late') ? 'late' : 'soon'] : DUE.ok, p(`${km(car.service.dueKm)} or ${day(car.service.dueAt)}, whichever comes first.`), due.length ? p(`${due.map((x) => x.label).join(', ')}.${job ? '' : ' We will book it.'}`, 'muted') : null),
    ...car.claims.map((c) => record(`Accident on ${day(c.at)}`, CLAIM[c.status], p(c.description), c.excessBy === 'driver' ? p('You pay the insurance excess. See My car plan.', 'warn') : null)),
    ...reports.map((r) => record(r.type === 'accident' ? 'You reported an accident' : 'You reported a fault', r.status === 'NEW' ? ['With our team', 'pending'] : ['Answered', 'approved'], p(`${day(r.at)}: ${r.note}`), r.answer ? p(`Our team: ${r.answer}`) : null, ...carePhotos(token, r.photos, 'Your photos'))),
    car.history.length ? el('details', {}, el('summary', { textContent: 'Work done on this car' }), ...car.history.map((x) => el('div', {}, row(x.description, day(x.at)), x.guaranteeUntil > Date.now() ? p(`Guaranteed until ${day(x.guaranteeUntil)}`, 'muted') : null))) : null,
  ].filter(Boolean);
}

// ---- a price, line by line ----
export function lineForm(old = []) {
  const list = el('div');
  const sum = el('strong');
  const read = () => [...list.children].map((x) => x.read()).filter((x) => x.what || x.amountKobo);
  const count = () => (sum.textContent = naira(read().reduce((n, x) => n + x.amountKobo, 0)));
  const add = (x = {}) => {
    const what = el('input', { maxLength: 80, placeholder: 'e.g. Brake pads, front', value: x.what ?? '' });
    const kind = choices([['part', 'Part'], ['labour', 'Labour']]);
    if (x.kind) kind.value = x.kind;
    const price = el('input', { type: 'number', min: 0, inputMode: 'numeric', placeholder: '₦', value: x.amountKobo ? x.amountKobo / 100 : '', oninput: count });
    what.setAttribute('aria-label', 'Part or work');
    kind.setAttribute('aria-label', 'Part or labour');
    price.setAttribute('aria-label', 'Price in naira');
    const gone = el('button', { type: 'button', className: 'x', textContent: '✕', onclick: () => { node.remove(); count(); } });
    gone.setAttribute('aria-label', 'Remove this line');
    const node = el('div', { className: 'priceline' }, what, kind, price, gone);
    node.read = () => ({ what: what.value.trim(), kind: kind.value, amountKobo: Math.round(Number(price.value) * 100) });
    list.append(node);
    count();
  };
  (old.length ? old : [{ kind: 'part' }, { kind: 'labour', what: 'Labour' }]).forEach(add);
  return {
    nodes: [list, button('Add a line', () => add(), 'compact'), el('p', { className: 'row' }, el('span', { textContent: 'Total' }), sum)],
    read() {
      const lines = read();
      need(lines.length && lines.every((x) => x.what && x.amountKobo > 0), 'Give every line a name and a price');
      return lines;
    },
  };
}

const STEP = { ...Object.fromEntries([...Object.entries(CLAIM), ...Object.entries(JOB), ...Object.entries(POLICY)].map(([k, [text]]) => [k, text])), EXTRA_ASKED: 'Extra work asked for', EXTRA_APPROVED: 'Extra work approved', EXTRA_REFUSED: 'Extra work refused', QUOTED: 'Price given', PRICED: 'Price given', REQUESTED: 'Asked for', IN_WORKSHOP: 'In the workshop' };
export const historyList = (list) => el('ol', { className: 'timeline' }, ...list.map((h) => el('li', {}, STEP[h.status] ?? h.status, el('span', { className: 'muted', textContent: ` ${when(h.at)}${h.note ? ` · ${h.note}` : ''}` }))));

// What is known about the accident. The insurer, the workshop and our desk read the same facts.
export const claimFacts = (x) => [row('When', when(x.incidentAt)), x.place ? row('Where', x.place) : null, row('Anyone hurt', x.hurt ? 'Yes' : 'No'), p(x.description), x.others ? p(`Other side: ${x.others}`) : null, x.police ? row('Police report', x.police) : null,
  row('Pays for', x.covers === 'third_party' ? 'Harm to other people only' : 'Our car'),
  x.approvedKobo ? row(x.totalLoss ? 'Value of the car' : 'Pays for repairs up to', naira(x.approvedKobo)) : null, x.approvedKobo ? row('Less the excess', naira(x.excessKobo)) : null, x.approvedKobo ? row('Insurer pays', naira(x.approvedKobo - x.excessKobo)) : null,
  x.totalLoss ? p('The insurer says the car cannot be repaired.', 'warn') : null, ...(x.questions ?? []).flatMap((q) => [p(`Insurer asked: ${q.question}`), q.answer ? p(`Answer: ${q.answer}`, 'muted') : null])].filter(Boolean);
