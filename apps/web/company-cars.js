// The owner's cars: what each one is doing and bringing in, its papers, its faults and its photos.
import { ask } from '/confirm.js';
import { board, button, card, el, empty, h2, modal, naira, p, row } from '/common.js';
import { carPicture, colourPicker, makePicker, CLASS_NAMES, FUEL_NAMES, SIDE_NAMES } from '/car.js';
import { carFile, choices, field, filePreview, needChecks, needsText } from '/widgets.js';
import { carForm, carTitle, sendShots } from '/company-signup.js';
import { app, badge, chips, count, day, driverOf, liveCars, need, nowDoing, pageHead, refresh, send, sendFile } from '/company-core.js';

const CAR_STATUS = { AVAILABLE: ['Free', 'approved'], ASSIGNED: ['With a driver', ''], OWNED_BY_DRIVER: ['Now the driver’s', ''], RETIRED: ['Removed', ''], WRITTEN_OFF: ['Written off', 'bad'] };
const statusOf = (v) => (v.offRoad ? ['Off the road', 'bad'] : CAR_STATUS[v.status] ?? [v.status.toLowerCase(), '']);
const openFaults = (d, v) => d.faults.filter((f) => f.vehicleId === v.id && f.status === 'NEW');

const careLine = (c) => (c.key === 'service'
  ? (c.state === 'late' ? `Service was due ${day(c.until)}` : `Service due ${day(c.until)}`)
  : `${c.label} ${c.state === 'late' ? 'ran out' : 'runs out'} ${day(c.until)}`);
// What needs the owner's eye on this car, worst first. Our team watches the cars it runs.
export const carFlags = (d, v) => (v.managed ? [] : [
  ...openFaults(d, v).map((f) => (f.type === 'accident' ? 'Accident reported' : 'Fault reported')),
  ...v.care.filter((c) => c.state === 'late').map(careLine), ...v.care.filter((c) => c.state === 'soon').map(careLine)]);

export function addCar() {
  const box = modal('Add a car', refresh);
  const form = carForm();
  box.show('Add a car', ...form.nodes, box.act('Save car', async () => {
    const car = await send('/v1/company/vehicles', form.read());
    const failed = await sendShots(app.token, car.id, form.files());
    await app.load();
    showCar(box, car.id);
    if (failed.length) document.getElementById('error').textContent = `Some files were not sent. ${failed[0]}`;
  }, 'primary'));
}

export const openCar = (id) => showCar(modal('Car', refresh), id);

function showCar(box, id) {
  const d = app.data;
  const v = d.vehicles.find((x) => x.id === id);
  if (!v) return box.close();
  const { edit } = app.can;
  const mine = edit && !v.managed && ['AVAILABLE', 'ASSIGNED'].includes(v.status);
  const media = v.media ?? [];
  const driver = driverOf(d, v);
  const money = app.extra.report?.cars.find((c) => c.vehicleId === id);
  const past = d.drivers.filter((x) => x.contract.status !== 'ACTIVE' && x.contract.plate === v.plate);
  const faults = d.faults.filter((f) => f.vehicleId === id);
  const photo = media.find((m) => m.mime.startsWith('image/'));
  const again = async () => {
    await app.load();
    showCar(box, id);
  };
  const [label, kind] = statusOf(v);
  const step = (text, build, className) => box.act(text, () => box.push(text, ...build()), className);
  box.show(v.plate,
    el('div', { className: 'carstage' }, photo ? carFile(app.token, v.id, photo) : carPicture(v.vehicleClass, v.color, null, v.model)),
    el('div', { className: 'itemhead' }, el('strong', { textContent: carTitle(v) }), badge(label, kind)),
    v.offRoad ? p(v.offRoad.reason, 'warn') : null, ...carFlags(d, v).map((text) => p(text, 'warn')),
    v.managed ? p('Our team runs this car for you. See Junction service.', 'muted') : null,
    driver ? row('Driver', `${driver.name} · ${nowDoing(driver)}`) : null,
    money ? row('Received, last 30 days', naira(money.receivedKobo)) : null,
    money ? row('With a driver', `${money.heldDays} of ${count(app.extra.report.days, 'day')}`) : null,
    row('Type', `${CLASS_NAMES[v.vehicleClass]} · ${FUEL_NAMES[v.fuel ?? (v.ev ? 'ev' : 'fuel')]}`),
    v.features.length ? row('Extras', needsText(v.features)) : null,
    v.managed ? null : h2('Papers and service'),
    ...(v.managed ? [] : v.care.map((c) => row(c.label, c.until ? `${day(c.until)}${{ late: ' · late', soon: ' · soon' }[c.state] ?? ''}` : 'No date yet'))),
    mine ? step('Update the dates', () => careStep(box, v, again)) : null,
    faults.length ? h2('Reports from drivers') : null,
    ...faults.map((f) => el('div', {}, row(`${day(f.at)} · ${f.driverName}`, f.status === 'NEW' ? 'New' : 'Handled'), p(f.note), f.answer ? p(`You answered: ${f.answer}`, 'muted') : null,
      edit && f.status === 'NEW' ? step('Answer this report', () => faultStep(box, f, again)) : null)),
    past.length ? h2('Earlier drivers') : null,
    ...past.map((x) => row(x.name, `${day(x.contract.startedAt)} – ${day(x.contract.endedAt)}`)),
    h2('Photos'),
    media.length ? el('div', { className: 'gallery' }, ...media.map((m) => el('figure', { className: `removable${m.mime.startsWith('video/') ? ' wide' : ''}` },
      carFile(app.token, v.id, m),
      m.view ? el('figcaption', { className: 'muted', textContent: SIDE_NAMES[m.view] }) : null,
      mine ? box.act('✕', async () => {
        await send(`/v1/company/vehicles/${v.id}/media/remove`, { mediaId: m.id });
        await again();
      }, 'x') : null))) : p('No photos yet. Cars with photos get chosen first.', 'warn'),
    mine ? step('Add photo or video', () => photoStep(box, v, again), 'primary') : null,
    mine ? step('Edit details', () => editStep(box, v, again)) : null,
    mine ? (v.offRoad ? box.act('Put back on the road', async () => {
      if (!(await ask({ title: `Is ${v.plate} fit to drive?`, text: 'The driver can go online with it and rent starts again.', yes: 'Yes, put it back', danger: false, glyph: 'car' }))) return;
      await send(`/v1/company/vehicles/${v.id}/off-road`, { off: false });
      await again();
    }) : step('Take off the road', () => offRoadStep(box, v, driver, again))) : null,
    mine && v.status === 'AVAILABLE' ? step('Remove from fleet', () => [p('It leaves your fleet and drivers can no longer ask for it. Past records are kept.'),
      box.act('Remove from fleet', async () => {
        await send(`/v1/company/vehicles/${v.id}/retire`);
        box.close();
      }, 'danger')], 'danger') : null);
}

const lagosDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
function careStep(box, v, done) {
  const dates = v.care.map((c) => [c, el('input', { type: 'date', value: c.until ? lagosDay(c.until) : '' })]);
  return [p('We remind you 30 days before each one.', 'muted'), ...dates.flatMap(([c, node]) => field(`care-${c.key}`, c.key === 'service' ? 'Next service' : `${c.label} runs out`, node)),
    box.act('Save dates', async () => {
      await send(`/v1/company/vehicles/${v.id}/care`, Object.fromEntries(dates.map(([c, node]) => [c.key, node.value])));
      await done();
    }, 'primary')];
}

export function faultStep(box, f, done) {
  const answer = el('textarea', { maxLength: 300, rows: 3 });
  return [p(f.note), ...field('fanswer', 'What you did, or will do. The driver sees this', answer), box.act('Send and mark handled', async () => {
    need(answer.value.trim(), 'Write a short answer first');
    await send(`/v1/company/faults/${f.id}`, { answer: answer.value });
    await done();
  }, 'primary')];
}

function offRoadStep(box, v, driver, done) {
  const reason = el('input', { maxLength: 200, placeholder: 'e.g. New brakes being fitted' });
  return [p(driver ? `${driver.name} goes offline and gets no trips until you put it back. Rent keeps counting, so agree with them what happens to it.` : 'New drivers cannot choose it until you put it back.', 'muted'),
    ...field('offwhy', driver ? 'Reason. The driver sees this' : 'Reason', reason), box.act('Take off the road', async () => {
      need(reason.value.trim(), 'Give a reason');
      await send(`/v1/company/vehicles/${v.id}/off-road`, { off: true, reason: reason.value });
      await done();
    }, 'danger')];
}

function photoStep(box, v, done) {
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,video/mp4,video/quicktime,video/webm' });
  file.setAttribute('aria-label', `Photo or video of ${v.plate}`);
  const side = choices([...Object.entries(SIDE_NAMES), ['', 'Inside, or a video']]);
  side.setAttribute('aria-label', 'Which side');
  return [p('Drivers see these when choosing a car. Up to 4 photos (5 MB each) and 1 video (20 MB). Keep people, plates and papers out of view.', 'muted'),
    side, file, filePreview(file, { label: 'Chosen file' }), box.act('Upload', async () => {
      need(file.files[0], 'Choose a file first');
      await sendFile(`/v1/company/vehicles/${v.id}/media?view=${side.value}`, file.files[0]);
      await done();
    }, 'primary')];
}

function editStep(box, v, done) {
  const brand = makePicker(v.make ?? '');
  brand.setAttribute('aria-label', 'Brand');
  const model = el('input', { value: v.model, maxLength: 40 });
  model.setAttribute('aria-label', 'Model');
  const paint = colourPicker(v.color ?? '');
  paint.setAttribute('aria-label', 'Colour');
  const has = needChecks(v.features, ['ev']);
  const fuel = choices(Object.entries(FUEL_NAMES));
  fuel.value = v.fuel ?? (v.ev ? 'ev' : 'fuel');
  fuel.setAttribute('aria-label', 'Runs on');
  return [brand, model, paint, fuel, ...has.nodes, box.act('Save changes', async () => {
    await send(`/v1/company/vehicles/${v.id}/update`, { model: model.value, make: brand.value, color: paint.value, fuel: fuel.value, features: has.values() });
    await done();
  }, 'primary')];
}

export function carCard(d, v) {
  const [label, kind] = statusOf(v);
  const driver = driverOf(d, v);
  const photo = (v.media ?? []).find((m) => m.mime.startsWith('image/'));
  const money = app.extra.report?.cars.find((c) => c.vehicleId === v.id);
  const flags = carFlags(d, v);
  const node = card(
    el('div', { className: 'carstage' }, photo ? carFile(app.token, v.id, photo) : carPicture(v.vehicleClass, v.color, null, v.model)),
    el('div', { className: 'itemhead' }, el('button', { type: 'button', className: 'rowlink', textContent: v.plate, onclick: () => openCar(v.id) }), badge(label, kind)),
    p([carTitle(v), driver?.name].filter(Boolean).join(' · '), 'muted'),
    money ? el('p', { className: 'under' }, el('span', { textContent: naira(money.receivedKobo) }), el('span', { textContent: 'last 30 days' })) : null,
    flags.length ? p(flags.length > 1 ? `${flags[0]}, and ${flags.length - 1} more` : flags[0], 'warn') : photo || v.managed ? null : p('Add a photo so drivers choose it', 'muted'));
  node.classList.add('tapcard');
  return node;
}

// ---- the page ----
const search = el('input', { type: 'search', maxLength: 40, placeholder: 'Plate, car or driver' });
search.setAttribute('aria-label', 'Search your cars');
let show = 'all';
export const showCars = (which) => (show = which);

export function cars(d) {
  const all = liveCars(d);
  const add = app.can.edit ? button('Add a car', addCar, 'primary') : null;
  if (!all.length) return [pageHead('Cars', 'Each car, what it is doing and what it brings in.', add), empty('No cars yet. Add your first car to start.')];
  const is = {
    all: () => true, out: (v) => v.status === 'ASSIGNED' && !v.offRoad, free: (v) => v.status === 'AVAILABLE' && !v.offRoad,
    attention: (v) => !!v.offRoad || carFlags(d, v).length > 0,
  };
  const list = el('div');
  const draw = () => {
    const wanted = search.value.trim().toLowerCase();
    const found = all.filter((v) => is[show](v) && (!wanted || `${v.plate} ${carTitle(v)} ${driverOf(d, v)?.name ?? ''}`.toLowerCase().includes(wanted)));
    list.replaceChildren(found.length ? el('div', { className: 'cargrid' }, ...found.map((v) => carCard(d, v)))
      : empty(show === 'attention' && !wanted ? 'Every car is in order.' : 'No car matches.'));
  };
  search.oninput = draw;
  draw();
  const names = { all: 'All', out: 'With a driver', free: 'Free', attention: 'Needs attention' };
  return [pageHead('Cars', 'Each car, what it is doing and what it brings in.', add),
    el('div', { className: 'listtools' }, all.length > 4 ? search : null,
      chips('Show', Object.entries(names).map(([id, text]) => [id, `${text} (${all.filter(is[id]).length})`]), show, (id) => { show = id; draw(); })), list];
}
export const carBoard = (d) => board(...liveCars(d).map((v) => carCard(d, v)));
