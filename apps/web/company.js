// The dashboard for car owners and companies. Every action opens a short pop-up flow;
// the pages underneath only show where things stand.
import { $, api, board, button, card, el, empty, h2, modal, naira, p, render, row, skeleton, stats, backStep, menu, screenRow } from '/common.js';
import { agreedText, termsLink } from '/plans.js';
import { cameBack, walletCard } from '/wallet.js';
import { carPicture, colourPicker, makePicker, CLASS_NAMES, FUEL_NAMES, SIDE_NAMES } from '/car.js';
import { car3dPicture } from '/car3d.js';
import { signInCard } from '/account.js';
import { addStaffForm, companyDetails, documentsCard, teamCard } from '/profile.js';
import { connectionScreen } from '/connect.js';
import { assistantPanel, choices, field, needChecks, needsText, carFile, planTerms, signUpRows, ticketCard, filePreview } from '/widgets.js';
import { ARRANGEMENTS, TYPES, USAGES, carForm, carTitle, nameOf, pick, sendShots, signUpCompany } from '/company-signup.js';
import { inboxCard, pushOff } from '/messaging.js';

let token = localStorage.getItem('company');
const TABS = ['Home', 'Cars', 'Drivers', 'Trips', 'Earnings', 'Wallet', 'Junction service', 'Support', 'Settings'];
let tab = cameBack ? 'Wallet' : 'Home';
const DRIVER_VIEWS = ['Applications', 'On contract', 'Offers', 'Bonuses'];
let view = 'Applications';
// Set from the signed-in staff role on every load. The server enforces the same rules.
const can = { edit: false, pay: false, owner: false };
let data = null; // the last dashboard
let extra = null; // what only the open tab needs

const kobo = (input) => (input.value ? Math.round(Number(input.value) * 100) : 0);
const amount = (value = '') => el('input', { type: 'number', min: 0, inputMode: 'numeric', value });
const words = (s) => s.replaceAll('_', ' ').toLowerCase();
const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};
const send = (path, body) => api(path, { method: 'POST', token, body });
const sendFile = async (path, file) => {
  const res = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file });
  if (!res.ok) throw new Error((await res.json()).error.message);
};
const refresh = () => load().catch((e) => ($('error').textContent = e.message));
const go = (to, sub) => {
  tab = to;
  if (sub) view = sub;
  return load();
};
const badge = (text, kind = '') => el('span', { className: `badge ${kind}`, textContent: text });
const heading = (title, action) => el('div', { className: 'pagehead' }, h2(title), action);
const item = (title, note, status, ...rest) => card(el('div', { className: 'itemhead' }, el('strong', { textContent: title }), status), p(note, 'muted'), ...rest);

// A last "are you sure", in the same pop-up style as everything else.
function confirmBox(title, text, action, yes = 'Yes', kind = 'danger') {
  const box = modal(title, refresh);
  box.show(title, p(text), box.act(yes, async () => {
    await action();
    box.close();
  }, kind), box.act('Cancel', () => box.close(), 'link'));
}

async function signOut() {
  await pushOff(token);
  localStorage.removeItem('company');
  location.reload();
}

// ---- sign in and register ----
function askSignIn() {
  $('extra').replaceChildren();
  $('view').replaceChildren(p('Put your parked cars to work.'),
    signInCard('company', (res) => {
      if (res.registered) {
        localStorage.setItem('company', res.token);
        return location.reload();
      }
      $('view').replaceChildren(signUpCompany(res.token));
    }));
}

// ---- cars ----
const liveCars = (d) => d.vehicles.filter((v) => v.status !== 'RETIRED');
const driverOf = (d, v) => d.drivers.find((x) => x.contract.status === 'ACTIVE' && x.contract.plate === v.plate);
const CAR_STATUS = { AVAILABLE: ['Free', 'approved'], ASSIGNED: ['With a driver', ''], OWNED_BY_DRIVER: ['Now the driver’s', ''] };

function addCar() {
  const box = modal('Add a car', refresh);
  const form = carForm();
  box.show('Add a car', ...form.nodes, box.act('Save car', async () => {
    const car = await send('/v1/company/vehicles', form.read());
    const failed = await sendShots(token, car.id, form.files());
    await load();
    showCar(box, car.id);
    if (failed.length) $('error').textContent = `Some files were not sent. ${failed[0]}`;
  }, 'primary'));
}

// One car: what it is, its photos, and changing it.
function showCar(box, id) {
  const v = data.vehicles.find((x) => x.id === id);
  if (!v) return box.close();
  const media = v.media ?? [];
  const driver = driverOf(data, v);
  const again = async () => {
    await load();
    showCar(box, id);
  };
  box.show(v.plate,
    el('div', { className: 'carstage' }, carPicture(v.vehicleClass, v.color)),
    row('Car', carTitle(v)), row('Type', CLASS_NAMES[v.vehicleClass]), row('Runs on', FUEL_NAMES[v.fuel ?? (v.ev ? 'ev' : 'fuel')]), row('Status', (CAR_STATUS[v.status] ?? [words(v.status)])[0]),
    driver ? row('Driver', driver.name) : null,
    v.features.length ? row('Extras', needsText(v.features)) : null,
    media.length ? el('div', { className: 'gallery' }, ...media.map((m) => el('figure', { className: `removable${m.mime.startsWith('video/') ? ' wide' : ''}` },
      carFile(token, v.id, m),
      m.view ? el('figcaption', { className: 'muted', textContent: SIDE_NAMES[m.view] }) : null,
      can.edit ? box.act('✕', async () => {
        await send(`/v1/company/vehicles/${v.id}/media/remove`, { mediaId: m.id });
        await again();
      }, 'x') : null))) : p('No photos yet. Cars with photos get chosen first.', 'warn'),
    can.edit ? box.act('Add photo or video', () => photoStep(box, v), 'primary') : null,
    can.edit ? box.act('Edit details', () => editStep(box, v)) : null,
    can.edit && v.status === 'AVAILABLE' ? box.act('Remove from fleet', () => removeStep(box, v), 'danger') : null);
}

function photoStep(box, v) {
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,video/mp4,video/quicktime,video/webm' });
  file.setAttribute('aria-label', `Photo or video of ${v.plate}`);
  const side = choices([...Object.entries(SIDE_NAMES), ['', 'Inside, or a video']]);
  side.setAttribute('aria-label', 'Which side');
  box.show('Add a photo or video',
    p('Drivers see these when choosing a car. Up to 4 photos (5 MB each) and 1 video (20 MB). Keep people, plates and papers out of view.', 'muted'),
    side, file, filePreview(file, { label: 'Chosen file' }), box.act('Upload', async () => {
      need(file.files[0], 'Choose a file first');
      await sendFile(`/v1/company/vehicles/${v.id}/media?view=${side.value}`, file.files[0]);
      await load();
      showCar(box, v.id);
    }, 'primary'), box.act('Back', () => showCar(box, v.id), 'link'));
}

function editStep(box, v) {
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
  box.show(`Edit ${v.plate}`, brand, model, paint, fuel, ...has.nodes, box.act('Save changes', async () => {
    await send(`/v1/company/vehicles/${v.id}/update`, { model: model.value, make: brand.value, color: paint.value, fuel: fuel.value, features: has.values() });
    await load();
    showCar(box, v.id);
  }, 'primary'), box.act('Back', () => showCar(box, v.id), 'link'));
}

function removeStep(box, v) {
  box.show(`Remove ${v.plate}?`, p('It leaves your fleet and drivers can no longer ask for it. Past records are kept.'),
    box.act('Remove from fleet', async () => {
      await send(`/v1/company/vehicles/${v.id}/retire`);
      box.close();
    }, 'danger'), box.act('Keep it', () => showCar(box, v.id), 'link'));
}

function carCard(d, v) {
  const [label, kind] = CAR_STATUS[v.status] ?? [words(v.status), ''];
  const driver = driverOf(d, v);
  const photo = (v.media ?? []).find((m) => m.mime.startsWith('image/'));
  return card(
    el('div', { className: 'carstage' }, photo ? carFile(token, v.id, photo) : carPicture(v.vehicleClass, v.color)),
    el('div', { className: 'itemhead' }, el('strong', { textContent: v.plate }), badge(label, kind)),
    p([carTitle(v), driver?.name].filter(Boolean).join(' · '), 'muted'),
    photo ? null : p('Needs a photo', 'warn'),
    button('Open', () => {
      const box = modal(v.plate, refresh);
      showCar(box, v.id);
    }));
}

function cars(d) {
  const list = liveCars(d);
  return [
    heading(`Your cars (${list.length})`, can.edit ? button('Add a car', addCar, 'primary') : null),
    list.length ? board(...list.map((v) => carCard(d, v))) : empty('No cars yet. Add your first car to start.'),
  ];
}

// ---- home ----
// What is left to do, in order. The first unfinished step carries the button.
function todoList(steps) {
  const current = steps.findIndex((s) => !s.done);
  return el('ol', { className: 'todo' }, ...steps.map((s, i) => el('li', { className: s.done ? 'done' : i === current ? 'now' : '' },
    el('strong', { textContent: s.title }), el('span', { className: 'muted', textContent: s.hint }),
    i === current && s.action ? button(s.label, s.action, 'primary') : null)));
}

function home(d) {
  const c = d.company;
  const list = liveCars(d);
  const agreement = extra.managed.agreement;
  const served = ['managed', 'recruit'].includes(c.usage) || ['REQUESTED', 'ACTIVE'].includes(agreement?.status);
  const owed = d.drivers.reduce((sum, x) => sum + x.contract.arrearsKobo, 0);
  const received = d.drivers.reduce((sum, x) => sum + x.contract.paidKobo, 0);
  const steps = [
    { title: 'Registered and verified', hint: 'Your documents were checked.', done: true },
    { title: 'Add your cars', hint: list.length ? `${list.length} added` : 'Nothing can happen without a car.', done: list.length > 0, label: 'Add a car', action: can.edit && addCar },
    { title: 'Add photos of each car', hint: 'Drivers choose with their eyes.', done: list.length > 0 && list.every((v) => v.media?.length), label: 'Go to cars', action: () => go('Cars') },
    served
      ? { title: 'Agree terms with our team', hint: agreement?.status === 'ACTIVE' ? 'Agreed.' : agreement?.status === 'DECLINED' ? `Declined: ${agreement.reason}` : 'Our team will confirm the fees with you.', done: agreement?.status === 'ACTIVE', label: 'See the request', action: () => go('Junction service') }
      : { title: 'Publish your offer to drivers', hint: 'The terms drivers accept when they apply.', done: d.plans.length > 0, label: 'Create an offer', action: can.edit && (() => newPlan()) },
    { title: served && c.usage !== 'recruit' ? 'We place your first driver' : 'Approve your first driver', hint: d.applications.length ? `${d.applications.length} waiting` : 'Applications show here as drivers apply.', done: d.drivers.length > 0, label: 'See applications', action: d.applications.length ? () => go('Drivers', 'Applications') : null },
    { title: 'Add your bank account', hint: 'So you can withdraw your money.', done: !!extra.wallet.bank, label: 'Open wallet', action: () => go('Wallet') },
  ];
  const open = d.incidents.filter((i) => i.status === 'OPEN').length;
  // An owner who handed us the cars does not set the offer to drivers.
  const handedOver = served && c.usage !== 'recruit' && agreement?.service !== 'recruitment';
  return [
    el('p', { className: 'muted', textContent: `Service: ${nameOf(USAGES, c.usage || 'self')}` }),
    open ? card(el('div', { className: 'itemhead' }, el('strong', { textContent: `${open} open safety alert${open > 1 ? 's' : ''}` }), badge('Urgent', 'bad')), button('See alerts', () => go('Support'), 'danger')) : null,
    steps.every((s) => s.done) ? null : card(h2('Get your cars earning'), p(`${steps.filter((s) => s.done).length} of ${steps.length} done`, 'muted'), todoList(steps)),
    stats([
      ['Cars', list.length],
      ['Free', list.filter((v) => v.status === 'AVAILABLE').length],
      ['Drivers on contract', d.drivers.filter((x) => x.contract.status === 'ACTIVE').length],
      ['Online now', d.drivers.filter((x) => x.online).length],
      ['Trips completed', d.drivers.reduce((sum, x) => sum + x.trips, 0)],
      ['Applications waiting', d.applications.length, d.applications.length > 0],
      ['Received from drivers', naira(received)],
      ['Still owed to you', naira(owed), owed > 0],
    ]),
    can.edit ? el('div', { className: 'actions' }, button('Add a car', addCar), handedOver ? null : button('Create an offer', () => newPlan())) : null,
  ];
}

// ---- offers (work plans) ----
const PLAN_NAMES = [...ARRANGEMENTS.slice(1), ['other', 'Other offer', 'Describe your own arrangement.']];

function newPlan() {
  const box = modal('New offer', refresh);
  const plan = { type: data.company.arrangement || '', title: '', description: '' };
  const total = amount();
  const deposit = amount();
  const each = amount();
  const period = choices([['week', 'Every week'], ['day', 'Every day']]);
  const commission = el('input', { type: 'number', min: 1, max: 40 });
  const title = el('input', { maxLength: 80 });
  const description = el('textarea', { maxLength: 500, rows: 3 });
  const recurring = () => ['drive_to_own', 'rent_to_drive', 'salary'].includes(plan.type);
  const body = () => ({
    type: plan.type, title: title.value, description: description.value, totalKobo: plan.type === 'drive_to_own' ? kobo(total) : undefined,
    depositKobo: kobo(deposit), periodKobo: recurring() ? kobo(each) : undefined, period: period.value,
    commissionBps: plan.type === 'commission' ? Math.round(Number(commission.value) * 100) : 0,
  });

  function typeStep() {
    box.show('What kind of offer?', pick('Choose one', 'plan', PLAN_NAMES, plan.type, (v) => (plan.type = v)),
      box.act('Continue', () => {
        need(plan.type, 'Choose a kind of offer');
        moneyStep();
      }, 'primary'));
  }

  function moneyStep() {
    const fields = {
      drive_to_own: [...field('total', 'Total price in naira', total), ...field('deposit', 'Deposit in naira (optional)', deposit), ...field('each', 'Instalment in naira', each), ...field('period', 'Paid', period)],
      rent_to_drive: [...field('deposit', 'Deposit in naira (optional)', deposit), ...field('each', 'Rent in naira', each), ...field('period', 'Paid', period)],
      salary: [...field('each', 'Salary in naira', each), ...field('period', 'Paid', period)],
      commission: [...field('commission', 'Your share of each fare, in %', commission)],
      other: [p('Describe the money terms in words on the next step.', 'muted')],
    }[plan.type];
    box.show('The money', ...fields, box.act('Continue', () => {
      if (plan.type === 'drive_to_own') need(kobo(total) > 0 && kobo(each) > 0, 'Give the total price and the instalment');
      if (['rent_to_drive', 'salary'].includes(plan.type)) need(kobo(each) > 0, 'Give the amount');
      if (plan.type === 'commission') need(Number(commission.value) > 0 && Number(commission.value) <= 40, 'Your share must be above 0 and at most 40%');
      wordsStep();
    }, 'primary'), box.act('Back', typeStep, 'link'));
  }

  // The standard terms leave these to the offer, so each one has to be answered.
  const answer = (placeholder) => el('input', { maxLength: 100, placeholder });
  const costs = answer('e.g. You pay fuel. We pay servicing and insurance.');
  const notice = answer('e.g. 7 days, from either side');
  const deposited = answer('e.g. Within 7 days, less unpaid rent and damage');
  const early = answer('e.g. Nothing, or half of what you paid');
  const papers = answer('e.g. We pay');
  const asked = () => ({
    rent_to_drive: [['Fuel, repairs and insurance', costs], ['Notice to end', notice], ['Deposit back', deposited]],
    drive_to_own: [['Fuel, repairs and insurance', costs], ['Notice to end', notice], ['Money back if it ends early', early], ['Registration when it becomes yours', papers]],
  }[plan.type] ?? []);
  function termsStep() {
    if (!title.value) title.value = nameOf(PLAN_NAMES, plan.type);
    const questions = asked();
    box.show('Your conditions', p('Drivers also accept Junction’s standard terms. Those leave these points to you.', 'muted'), termsLink(plan.type, 'Read the standard terms'),
      ...field('title', 'Title drivers see', title), ...questions.flatMap(([label, node], i) => field(`cond${i}`, label, node)),
      box.act('Continue', () => {
        need(title.value.trim() && questions.every(([, node]) => node.value.trim()), 'Answer each one, so drivers know what they are accepting');
        description.value = questions.map(([label, node]) => `${label}: ${node.value.trim().replace(/\.$/, '')}.`).join(' ');
        checkStep();
      }, 'primary'), box.act('Back', moneyStep, 'link'));
  }

  function wordsStep() {
    if (asked().length) return termsStep();
    if (!title.value) title.value = nameOf(PLAN_NAMES, plan.type);
    box.show('Describe it', ...field('title', 'Title drivers see', title), ...field('desc', 'Terms in plain words: hours, fuel, repairs, days off', description),
      box.act('Continue', () => {
        need(title.value.trim() && description.value.trim(), 'Give a title and describe the terms');
        checkStep();
      }, 'primary'), box.act('Back', moneyStep, 'link'));
  }

  function checkStep() {
    box.show('Check your offer', h2(title.value), p(description.value), ...planTerms({ ...body(), depositKobo: body().depositKobo || 0 }),
      p('Drivers accept these terms exactly. You can close an offer later, but not change one that is signed.', 'muted'),
      box.act('Publish offer', async () => {
        await send('/v1/company/plans', body());
        tab = 'Drivers';
        view = 'Offers';
        box.close();
      }, 'primary'), box.act('Back', wordsStep, 'link'));
  }

  typeStep();
}

function offers(d) {
  return [
    heading('Offers to drivers', can.edit ? button('Create an offer', () => newPlan(), 'primary') : null),
    d.plans.length ? board(...d.plans.map((plan) => item(plan.title, plan.description, badge(plan.open ? 'Open' : 'Closed', plan.open ? 'approved' : ''), ...planTerms(plan),
      plan.open && can.edit ? button('Close to new applications', () => confirmBox('Close this offer?', 'Drivers can no longer apply. Signed contracts keep their terms.',
        () => send(`/v1/company/plans/${plan.id}/close`), 'Close offer'), 'danger') : null)))
      : empty('No offers yet. Drivers can only apply once you publish one.'),
  ];
}

// ---- applications ----
function review(a) {
  const box = modal(a.driver.name, refresh);
  const free = data.vehicles.filter((v) => v.status === 'AVAILABLE');
  const vehicle = choices(free.map((v) => [v.id, `${v.plate} · ${carTitle(v)}`]));
  vehicle.setAttribute('aria-label', 'Car to give');
  const wanted = free.find((v) => v.id === a.vehicleId);
  if (wanted) vehicle.value = wanted.id;
  const decide = async (approve) => {
    await send(`/v1/company/applications/${a.id}`, { approve, vehicleId: vehicle.value });
    box.close();
  };
  box.show(a.driver.name, row('Applied for', a.terms.title), row('Terms accepted', agreedText(a.agreed, a.terms.type)), ...signUpRows(a.driver.signUp),
    wanted ? row('Car they chose', `${wanted.plate} · ${wanted.model}`) : null,
    p(a.driver.verified ? 'Identity checked by Junction.' : 'Junction is still checking their identity. You can approve once that is done.', a.driver.verified ? 'muted' : 'warn'),
    a.screening ? p(`Junction screening: ${words(a.screening.verdict)}. ${a.screening.note}`, a.screening.verdict === 'recommended' ? 'muted' : 'warn') : null,
    can.edit && !free.length ? p('You have no free car. Add one first.', 'warn') : null,
    can.edit && free.length ? vehicle : null,
    can.edit && a.driver.verified && a.terms.depositKobo ? p(`Approving records the ${naira(a.terms.depositKobo)} deposit as received.`, 'muted') : null,
    can.edit && a.driver.verified && free.length ? box.act('Approve and give the car', () => decide(true), 'primary') : null,
    can.edit ? box.act('Decline', () => box.show('Decline this driver?', p(`${a.driver.name} will not get this offer.`), box.act('Decline', () => decide(false), 'danger'), box.act('Cancel', () => box.close(), 'link')), 'danger') : null);
}

const applications = (d) => [
  heading('Applications'),
  d.applications.length ? board(...d.applications.map((a) => item(a.driver.name, `Applied for “${a.terms.title}”`,
    badge(a.driver.verified ? 'Ready to decide' : 'Being checked', a.driver.verified ? 'approved' : 'pending'), button('Review', () => review(a), 'primary'))))
    : empty('No applications waiting. Drivers apply to your open offers.'),
];

// ---- drivers on contract ----
function showDriver(box, contractId) {
  const x = data.drivers.find((y) => y.contract.contractId === contractId);
  if (!x) return box.close();
  const c = x.contract;
  box.show(x.name, row('Car', c.plate), row('Contract', words(c.status)), row('Now', x.onTrip ? 'On a trip' : x.online ? 'Online' : 'Offline'), row('Trips', String(x.trips)),
    ...planTerms(c.terms), row('Terms accepted', agreedText(c.agreed, c.terms.type)),
    row('Charged so far', naira(c.chargedKobo)), row(c.terms.type === 'salary' ? 'Salary paid' : 'Received', naira(c.paidKobo)), row('Owed to you', naira(c.arrearsKobo)),
    c.toOwnKobo !== null ? row('Left before the car is theirs', naira(c.toOwnKobo)) : null,
    c.payments.length ? h2('Payments') : null,
    ...c.payments.map((y) => row(`${day(y.at)} · ${y.ref}`, naira(y.amountKobo))),
    x.notes.length ? h2('Your private notes') : null,
    ...x.notes.map((n) => p(n.text, 'muted')),
    can.pay && c.status !== 'COMPLETED' ? box.act(c.terms.type === 'salary' ? 'Record salary paid' : 'Record a payment', () => payStep(box, x), 'primary') : null,
    can.edit ? box.act('Add a note', () => noteStep(box, x)) : null,
    can.edit && c.status === 'ACTIVE' ? box.act('End contract and take back the car', () => endStep(box, x), 'danger') : null);
}

const reopen = async (box, x) => {
  await load();
  showDriver(box, x.contract.contractId);
};

function payStep(box, x) {
  const pay = amount();
  const ref = el('input', { maxLength: 40 });
  box.show('Record a payment', p('Record money that has already changed hands. This does not move money.', 'muted'),
    ...field('pay', 'Amount in naira', pay), ...field('pref', 'Payment reference', ref),
    box.act('Continue', () => {
      need(kobo(pay) > 0 && ref.value.trim(), 'Give the amount and the reference');
      box.show('Check the payment', row('Driver', x.name), row('Amount', naira(kobo(pay))), row('Reference', ref.value.trim()),
        box.act('Record payment', async () => {
          await send(`/v1/company/contracts/${x.contract.contractId}/payments`, { amountKobo: kobo(pay), ref: ref.value.trim() });
          await reopen(box, x);
        }, 'primary'), box.act('Back', () => payStep(box, x), 'link'));
    }, 'primary'), box.act('Back', () => showDriver(box, x.contract.contractId), 'link'));
}

function noteStep(box, x) {
  const note = el('input', { maxLength: 500 });
  box.show(`Note about ${x.name}`, p('Only your team sees this.', 'muted'), ...field('note', 'Note', note),
    box.act('Save note', async () => {
      need(note.value.trim(), 'Write the note first');
      await send('/v1/company/notes', { driverId: x.driverId, text: note.value });
      await reopen(box, x);
    }, 'primary'), box.act('Back', () => showDriver(box, x.contract.contractId), 'link'));
}

function endStep(box, x) {
  box.show('End this contract?', p(`${x.name} will go offline and the car becomes free. This cannot be undone.`),
    x.contract.arrearsKobo ? p(`${naira(x.contract.arrearsKobo)} is still owed to you.`, 'warn') : null,
    box.act('End contract', async () => {
      await send(`/v1/company/contracts/${x.contract.contractId}/end`);
      await reopen(box, x);
    }, 'danger'), box.act('Keep it', () => showDriver(box, x.contract.contractId), 'link'));
}

const onContract = (d) => [
  heading('Drivers on contract'),
  d.drivers.length ? board(...d.drivers.map((x) => item(x.name, `${x.contract.plate} · ${x.trips} trips`,
    badge(x.contract.status === 'ACTIVE' ? (x.online ? 'Online' : 'Offline') : words(x.contract.status), x.online ? 'approved' : ''),
    row('Owed to you', naira(x.contract.arrearsKobo)),
    button('Open', () => showDriver(modal(x.name, refresh), x.contract.contractId)))))
    : empty('No drivers yet. Publish an offer and approve an application.'),
];

// ---- bonuses (campaigns) ----
// Starting points only; every value can be changed. Amounts are examples in naira.
const BONUSES = [
  ['quest', 'Trip quest', 'A reward for finishing a number of trips.', { name: 'Complete 20 trips', rewardType: 'target', target: 20, reward: 10000, repeat: 'weekly' }],
  ['fuel', 'Fuel support', 'Help with fuel for steady drivers.', { name: 'Fuel support', rewardType: 'target', target: 10, reward: 5000, repeat: 'daily', vehicle: 'non_ev' }],
  ['charge', 'EV charging bonus', 'The same, for electric cars.', { name: 'Charging bonus', rewardType: 'target', target: 10, reward: 4000, repeat: 'daily', vehicle: 'ev' }],
  ['weekend', 'Weekend bonus', 'Extra on each weekend trip.', { name: 'Weekend bonus', rewardType: 'per_trip', reward: 300, days: [0, 6] }],
  ['peak', 'Peak hour bonus', 'Extra on each morning rush trip.', { name: 'Morning peak', rewardType: 'per_trip', reward: 250, days: [1, 2, 3, 4, 5], from: 6, to: 10 }],
  ['custom', 'My own', 'Start from a blank bonus.', { name: '', rewardType: 'target', target: 5, reward: 1000 }],
];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function newBonus() {
  const box = modal('New bonus', refresh);
  let template = '';
  const name = el('input', { maxLength: 80 });
  const rewardType = choices([['target', 'Once a trip target is reached'], ['per_trip', 'On every qualifying trip']]);
  const target = amount(); const reward = amount(); const budget = amount();
  const start = el('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const end = el('input', { type: 'date', value: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10) });
  const from = amount(0); const to = amount(24); const minKm = amount(1); const cap = amount(2);
  const vehicle = choices([['any', 'Any vehicle'], ['ev', 'Electric only'], ['non_ev', 'Fuel vehicles only']]);
  const orderType = choices([['any', 'Rides and deliveries'], ['ride', 'Rides only'], ['delivery', 'Deliveries only']]);
  const repeat = choices([['once', 'Once in the whole period'], ['daily', 'Every day'], ['weekly', 'Every week']]);
  const days = WEEK.map((label) => {
    const tick = el('input', { type: 'checkbox' });
    return { tick, node: el('label', { className: 'check' }, tick, ` ${label}`) };
  });
  const whole = (node) => Math.round(Number(node.value));

  function fill(id) {
    template = id;
    const t = BONUSES.find(([key]) => key === id)[3];
    name.value = t.name; rewardType.value = t.rewardType; target.value = t.target ?? ''; reward.value = t.reward;
    budget.value = t.reward * 20; repeat.value = t.repeat ?? 'once'; vehicle.value = t.vehicle ?? 'any';
    from.value = t.from ?? 0; to.value = t.to ?? 24;
    days.forEach((x, i) => (x.tick.checked = !!t.days?.includes(i)));
  }

  function kindStep() {
    box.show('What kind of bonus?', pick('Start from', 'bonus', BONUSES, template, fill), box.act('Continue', () => {
      need(template, 'Choose a starting point');
      rewardStep();
    }, 'primary'));
  }

  function rewardStep() {
    box.show('The reward', ...field('cname', 'Name drivers see', name), ...field('rtype', 'Paid', rewardType), ...field('target', 'Trip target (for target rewards)', target),
      ...field('reward', 'Reward in naira', reward), ...field('budget', 'Most you will spend in naira', budget), ...field('repeat', 'Repeats', repeat),
      box.act('Continue', () => {
        need(name.value.trim() && kobo(reward) > 0 && kobo(budget) >= kobo(reward), 'Give a name, a reward, and a budget at least as large as the reward');
        whenStep();
      }, 'primary'), box.act('Back', kindStep, 'link'));
  }

  function whenStep() {
    box.show('When and which trips', ...field('start', 'Starts', start), ...field('end', 'Ends', end),
      p('Days (none ticked means every day)', 'muted'), el('div', { className: 'quick' }, ...days.map((x) => x.node)),
      el('details', {}, el('summary', { textContent: 'More conditions' }), ...field('from', 'From hour (0 to 23, Lagos time)', from), ...field('to', 'To hour (1 to 24)', to),
        ...field('vehicle', 'Vehicles', vehicle), ...field('otype', 'Jobs', orderType), ...field('minkm', 'Shortest trip counted, km', minKm), ...field('cap', 'Trips counted per rider', cap)),
      box.act('Continue', checkStep, 'primary'), box.act('Back', rewardStep, 'link'));
  }

  function checkStep() {
    box.show('Check the bonus', row('Name', name.value.trim()),
      row('Reward', naira(kobo(reward)) + (rewardType.value === 'target' ? ` for ${target.value} trips` : ' per trip')),
      row('Most you will spend', naira(kobo(budget))), row('Runs', `${day(start.value)} to ${day(end.value)}`),
      p('Terms cannot be edited after publishing. You can stop a bonus, and rewards already earned stay owed.', 'muted'),
      box.act('Publish bonus', async () => {
        await send('/v1/company/campaigns', {
          name: name.value, rewardType: rewardType.value, targetTrips: whole(target), rewardKobo: kobo(reward), budgetKobo: kobo(budget),
          startDate: start.value, endDate: end.value, days: days.flatMap((x, i) => (x.tick.checked ? [i] : [])),
          fromHour: whole(from), toHour: whole(to), vehicle: vehicle.value, orderType: orderType.value, repeat: repeat.value,
          minKm: whole(minKm), perRiderCap: whole(cap),
        });
        box.close();
      }, 'primary'), box.act('Back', whenStep, 'link'));
  }

  kindStep();
}

function payAward(a) {
  const box = modal('Pay a bonus', refresh);
  const ref = el('input', { maxLength: 40 });
  box.show('Mark as paid', row('Driver', a.driverName), row('Bonus', a.campaignName), row('Amount', naira(a.amountKobo)),
    p('Pay the driver first, then enter the reference of that payment.', 'muted'), ...field('aref', 'Payment reference', ref),
    box.act('Mark as paid', async () => {
      need(ref.value.trim(), 'Enter the payment reference');
      await send(`/v1/company/awards/${a.id}/pay`, { ref: ref.value.trim() });
      box.close();
    }, 'primary'));
}

function bonuses(d) {
  const unpaid = d.awards.filter((a) => !a.paidAt);
  return [
    heading('Bonuses', can.edit ? button('Create a bonus', newBonus, 'primary') : null),
    unpaid.length ? card(h2('Earned, not yet paid'), ...unpaid.map((a) => el('div', {}, row(`${a.driverName} · ${a.campaignName}`, naira(a.amountKobo)),
      can.pay ? button('Pay', () => payAward(a)) : null))) : null,
    d.campaigns.length ? board(...d.campaigns.map((c) => item(c.name, naira(c.rewardKobo) + (c.rewardType === 'target' ? ` for ${c.targetTrips} trips` : ' per trip'),
      badge(words(c.status), c.status === 'ACTIVE' ? 'approved' : ''), row('Spent of budget', `${naira(c.spentKobo)} of ${naira(c.budgetKobo)}`),
      c.status === 'ACTIVE' && can.edit ? button('Stop bonus', () => confirmBox('Stop this bonus?', 'No new rewards are earned. Rewards already earned stay owed.',
        () => send(`/v1/company/campaigns/${c.id}/stop`), 'Stop bonus'), 'danger') : null)))
      : empty('No bonuses. They are optional rewards for your drivers.'),
  ];
}

const DRIVER_PAGES = { Applications: applications, 'On contract': onContract, Offers: offers, Bonuses: bonuses };

function drivers(d) {
  const chips = el('div', { className: 'chips' }, ...DRIVER_VIEWS.map((name) => {
    const b = el('button', { type: 'button', className: 'chip', textContent: name === 'Applications' && d.applications.length ? `${name} (${d.applications.length})` : name, onclick: () => go('Drivers', name) });
    b.setAttribute('aria-pressed', String(name === view));
    return b;
  }));
  return [chips, ...DRIVER_PAGES[view](d)];
}

// ---- earnings ----
function earnings(d) {
  const trips = extra.orders;
  const done = trips.filter((o) => o.state === 'COMPLETED');
  return [
    heading('Earnings'),
    stats([
      ['Received from drivers', naira(d.drivers.reduce((n, x) => n + x.contract.paidKobo, 0))],
      ['Still owed to you', naira(d.drivers.reduce((n, x) => n + x.contract.arrearsKobo, 0))],
      ['Trips completed', done.length], ['Fares', naira(done.reduce((n, o) => n + o.fareKobo, 0))],
      ['Your commission', naira(done.reduce((n, o) => n + o.commissionKobo, 0))],
    ]),
    h2('Trips by your drivers'),
    trips.length ? board(...trips.map((o) => card(row(`${o.driverName} · ${o.plate}`, naira(o.fareKobo)),
      p(`${o.id} · ${o.mode} · ${o.km} km · ${words(o.state)} · ${new Date(o.at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' })}`, 'muted'))))
      : empty('No trips yet. They appear once your drivers hold your cars and take work.'),
  ];
}

// Built once and kept, so a refresh does not rebuild it under the person's hands.
let walletNode = null;
function wallet() {
  if (!walletNode) {
    walletNode = el('div', {}, skeleton());
    const box = walletNode;
    const draw = () => walletCard(token, draw).then((node) => box.replaceChildren(node)).catch((e) => box.replaceChildren(p(e.message, 'error')));
    draw();
  }
  return [walletNode];
}

// ---- Junction service ----
function askService() {
  const box = modal('Junction service', refresh);
  let service = '';
  const note = el('input', { maxLength: 500 });
  box.show('What do you need?', pick('Choose a service', 'service', [['full', USAGES[1][1], USAGES[1][2]], ['recruitment', USAGES[2][1], USAGES[2][2]]], service, (v) => (service = v)),
    ...field('mnote', 'Anything we should know (optional)', note),
    box.act('Send request', async () => {
      need(service, 'Choose a service');
      await send('/v1/company/managed', { service, note: note.value });
      box.show('Request sent', p('Our team will confirm the fees and who pays for insurance and repairs. Nothing starts before that.'), box.act('Done', () => box.close(), 'primary'));
    }, 'primary'));
}

function service() {
  const { agreement, statement, cars: managed } = extra.managed;
  const current = agreement && ['REQUESTED', 'ACTIVE'].includes(agreement.status);
  const money = () => (agreement.service === 'full'
    ? [row('Our fee', `${agreement.feeBps / 100}% of money collected`), row('Insurance and repairs paid by', agreement.costsBy === 'owner' ? 'You' : 'Junction'),
      row('Collected from drivers', naira(statement.collectedKobo)), row('Our fee so far', naira(statement.feeKobo)), row('Costs charged to you', naira(statement.costsKobo)),
      row('Already paid to you', naira(statement.paidKobo)), row(statement.owedToOwnerKobo < 0 ? 'You owe Junction' : 'Junction owes you', naira(Math.abs(statement.owedToOwnerKobo))),
      row('You have paid Junction', naira(statement.receivedKobo)),
      ...statement.payments.map((x) => row(`Paid to you ${day(x.at)} · ${x.ref}`, naira(x.amountKobo))),
      ...statement.receipts.map((x) => row(`You paid ${day(x.at)} · ${x.ref}`, naira(x.amountKobo)))]
    : [row('Fee per driver placed', naira(agreement.placementFeeKobo)), row('Drivers placed', String(statement.driversPlaced)), row('You have paid Junction', naira(statement.receivedKobo)), row('You owe Junction', naira(statement.owedToJunctionKobo)),
      ...statement.receipts.map((x) => row(`You paid ${day(x.at)} · ${x.ref}`, naira(x.amountKobo)))]);
  const flow = [['Ask', 'Tell us what you need.', !!current], ['Agree terms', 'Fees and who pays costs.', agreement?.status === 'ACTIVE'], ['We run it', 'Drivers, insurance and maintenance.', agreement?.status === 'ACTIVE' && managed.length > 0]];
  return [
    heading('Junction service', !current && can.owner ? button('Ask for this service', askService, 'primary') : null),
    agreement?.status === 'ENDED' ? null : card(h2('How it works'), todoList(flow.map(([title, hint, done]) => ({ title, hint, done })))),
    agreement?.status === 'DECLINED' ? card(p(`Your last request was declined: ${agreement.reason}`, 'warn')) : null,
    agreement?.status === 'REQUESTED' ? card(p('Your request is with our team. We will confirm the terms.', 'warn')) : null,
    agreement?.status === 'ACTIVE' ? card(h2(agreement.service === 'full' ? 'We manage your fleet' : 'We recruit drivers for you'), ...money()) : null,
    agreement?.status === 'ENDED' && statement ? card(h2('Your ended agreement'), ...money()) : null,
    managed.length ? board(...managed.map((c) => card(h2(`${c.plate} · ${c.model}`),
      row('Driver', c.driver ?? 'being recruited'), row('Insurance', c.insured ? `until ${day(c.insuredUntil)}` : 'being arranged'),
      row('Odometer', `${c.odometerKm.toLocaleString('en-NG')} km`), row('Workshop', c.jobStatus ? words(c.jobStatus) : 'no open job'),
      c.serviceOverdue ? p('Service due', 'warn') : null))) : null,
  ];
}

// ---- support ----
// What the company's drivers are doing now, what they have done, and what was reported about it.
function tripsTab(d) {
  const at = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
  const live = extra.orders.filter((o) => ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'].includes(o.state));
  const past = extra.orders.filter((o) => !live.includes(o));
  const line = (o) => card(row(`${o.driverName} · ${o.plate}`, naira(o.fareKobo)), p(`${o.from} → ${o.to}`), p(`${o.id} · ${words(o.state)} · ${at(o.at)}`, 'muted'));
  const reports = [...d.incidents.map((i) => [i.at, 'SOS alert', i.driverName, i.status]), ...d.disputes.map((x) => [x.at, words(x.reason), x.driverName, x.status])].sort((a, b) => b[0] - a[0]);
  const download = () => {
    const cell = (v) => `"${String(v).replace(/^([=+\-@])/, "'$1").replaceAll('"', '""')}"`;
    const table = [['Trip', 'Date', 'Driver', 'Plate', 'From', 'To', 'State', 'Km', 'Fare', 'Your commission'],
      ...extra.orders.map((o) => [o.id, at(o.at), o.driverName, o.plate, o.from, o.to, o.state, o.km, o.fareKobo / 100, o.commissionKobo / 100])];
    el('a', { href: URL.createObjectURL(new Blob([table.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' })), download: 'trips.csv' }).click();
  };
  return [
    heading('Trips and reports'),
    h2(`Live now (${live.length})`), live.length ? board(...live.map(line)) : empty('No driver is on a trip at the moment.'),
    h2(`Finished (${past.length})`), past.length ? board(...past.map(line)) : empty('Completed and cancelled trips show here.'),
    h2(`Reports (${reports.length})`), reports.length ? card(...reports.map(([t, what, who, status]) => row(`${at(t)} · ${what} · ${who}`, words(status)))) : empty('No alerts or trip reports.'),
    extra.orders.length ? button('Download trips (CSV)', download) : null,
  ];
}

function support(d) {
  const quiet = !d.incidents.length && !d.tickets.length && !d.disputes.length;
  return [
    heading('Safety and support'),
    quiet ? empty('Nothing needs you. Alerts, requests and trip reports from your drivers show here.') : board(
      ...d.incidents.map((i) => card(h2('SOS alert'), p(`${i.driverName} · raised by ${i.raisedBy} · ${new Date(i.at).toLocaleString('en-NG')} · ${words(i.status)}`, i.status === 'OPEN' ? 'warn' : 'muted'))),
      ...d.tickets.map((t) => ticketCard(t, () => token, load, can.edit, can.edit)),
      ...d.disputes.map((x) => card(h2('Trip report'), p(`${x.driverName} · ${words(x.reason)} · from the ${x.raisedBy}`),
        p(`${words(x.status)} · ${new Date(x.at).toLocaleString('en-NG')} · Junction decides these.`, 'muted')))),
  ];
}

// ---- settings ----
// How this company's cars look on the rider's map.
function brandCard(company) {
  if (company.type === 'dealer' || company.type === 'private_owner') return card(h2('Brand on the map'), p('Your cars are looked after under the Junction brand, so riders see Junction colours.', 'muted'));
  const colour = el('input', { type: 'color', value: company.brand?.color ?? '#1f5fbf' });
  colour.setAttribute('aria-label', 'Brand colour');
  const logo = el('input', { type: 'file', accept: 'image/png,image/jpeg' });
  logo.setAttribute('aria-label', 'Logo');
  const initials = company.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const stage = el('div', { className: 'carstage' });
  let picture = company.brand?.logo ? `/v1/brands/${company.id}/logo?v=${company.brand.logo.id}` : undefined;
  const draw = () => stage.replaceChildren(car3dPicture({ vehicleClass: 'economy', brand: { name: company.name, color: colour.value, letters: initials, logo: picture } }));
  colour.oninput = draw;
  draw();
  return card(h2('Brand on the map'), p('Riders see your cars in this colour with your logo. Use a square logo you own, up to 1 MB.', 'muted'), stage,
    ...(can.owner ? [el('p', { className: 'muted', textContent: 'Colour' }), colour, el('p', { className: 'muted', textContent: 'Logo' }), logo, filePreview(logo, { label: 'Logo' }),
      button('Save brand', async () => {
        await send('/v1/company/brand', { color: colour.value });
        if (logo.files[0]) {
          await sendFile('/v1/company/brand/logo', logo.files[0]);
          picture = URL.createObjectURL(logo.files[0]);
          draw();
        }
      }, 'primary')] : [p('Only the owner can change this.', 'muted')]));
}

let settingsNode = null;
function settings(d) {
  const c = d.company;
  const mine = c.type === 'private_owner' ? 'Your details' : 'Company details';
  settingsNode ??= el('div', {},
    menu('Account',
      screenRow({ icon: 'Account', label: mine, hint: c.contactName, build: () => companyDetails(token, c, can.owner) }),
      screenRow({ icon: 'car', label: 'Brand on the map', hint: 'Colour and logo riders see', build: () => brandCard(c) }),
      screenRow({ icon: 'inApp', label: 'Team and activity', hint: 'Who can sign in, and what they did', build: () => teamCard(token) }),
      can.owner ? screenRow({ icon: 'Account', label: 'Add a staff member', hint: 'Give someone their own sign-in', build: () => addStaffForm(token, () => document.querySelector('dialog.modal')?.close()) }) : null,
      can.owner ? screenRow({ icon: 'doc', label: 'System connection', hint: 'API key and webhooks for your fleet software', build: () => connectionScreen(token) }) : null),
    documentsCard(token, can.edit), button('Sign out', signOut));
  return [settingsNode];
}

// ---- waiting for verification ----
let waitingDocs = null;
function waiting(d, docs) {
  const c = d.company;
  if (c.status === 'REJECTED') {
    return [card(h2('We could not approve you yet'), p(c.reason, 'warn'), p('Fix what is described, replace any document below, then send it again.', 'muted'),
      button('Send for review again', async () => {
        await send('/v1/company/resubmit');
        await load();
      }, 'primary')), ...shared()];
  }
  const sent = docs.filter((x) => x.required).every((x) => !['MISSING', 'REJECTED', 'EXPIRED'].includes(x.status));
  return [card(h2('Your registration'), todoList([
    { title: 'Registered', hint: `${nameOf(TYPES, c.type)} · ${nameOf(USAGES, c.usage || 'self')}`, done: true },
    { title: 'Upload your documents', hint: sent ? 'All sent.' : 'See the list below.', done: sent },
    { title: 'Junction checks them', hint: sent ? 'A person is reviewing your details.' : 'Starts once your documents are in.', done: false },
    { title: 'Start earning', hint: c.usage === 'self' ? 'Publish your offer and choose drivers.' : 'We agree the terms with you.', done: false },
  ])), ...shared()];

  function shared() {
    waitingDocs ??= documentsCard(token, can.edit, 'Your documents');
    const list = liveCars(d);
    return [waitingDocs,
      heading(`Your cars (${list.length})`, can.edit && c.status === 'PENDING' ? button('Add a car', addCar) : null),
      list.length ? board(...list.map((v) => carCard(d, v))) : empty('No cars added yet.'),
      button('Sign out', signOut)];
  }
}

const PAGES = { Home: home, Cars: cars, Drivers: drivers, Trips: tripsTab, Earnings: earnings, Wallet: wallet, 'Junction service': service, Support: support, Settings: settings };

// What a tab needs beyond the dashboard itself.
async function extras() {
  if (tab === 'Home') {
    const [managed, money] = await Promise.all([api('/v1/company/managed', { token }), api('/v1/wallet', { token })]);
    return { managed, wallet: money };
  }
  if (tab === 'Junction service') return { managed: await api('/v1/company/managed', { token }) };
  if (tab === 'Earnings' || tab === 'Trips') return { orders: await api('/v1/company/orders', { token }) };
  return {};
}

async function load() {
  const d = await api('/v1/company/dashboard', { token });
  const verified = d.company.status === 'VERIFIED';
  const opened = tab;
  const more = verified ? await extras() : { docs: await api('/v1/documents', { token }) };
  if (opened !== tab) return; // another tab was opened while this one was loading
  data = d;
  extra = more;
  Object.assign(can, { owner: d.you === 'owner', edit: ['owner', 'manager'].includes(d.you), pay: ['owner', 'finance'].includes(d.you) });
  const key = !verified ? `wait:${JSON.stringify([d.company, d.vehicles, more.docs.map((x) => x.status)])}`
    : ['Settings', 'Wallet'].includes(tab) ? tab : `${tab}:${view}:${JSON.stringify([d, more])}`;
  render(key, () => {
    const c = d.company;
    const head = el('div', { className: 'who' }, el('h2', { textContent: c.name }),
      badge(verified ? 'Verified' : c.status === 'PENDING' ? 'Being checked' : 'Not approved', verified ? 'approved' : c.status === 'PENDING' ? 'pending' : 'bad'));
    if (!verified) return [head, ...waiting(d, more.docs)];
    const nav = el('nav', { className: 'tabs' }, ...TABS.map((name) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => {
        if (name === 'Settings') settingsNode = null;
        if (name === 'Wallet') walletNode = null;
        go(name);
      } });
      b.setAttribute('aria-pressed', String(name === tab));
      if (name === TABS[0] && tab !== name) backStep(b);
      return b;
    }));
    return [head, nav, tab === 'Home' ? inboxCard(token) : null, ...PAGES[tab](d).filter(Boolean)].filter(Boolean);
  }, verified ? tab : 'wait');
}

async function poll() {
  // Do not redraw while someone is filling in a form.
  const typing = document.activeElement?.matches('input, select, textarea');
  if (token && !typing) {
    try { await load(); } catch (e) {
      if (e.status === 401 || e.status === 404) { token = null; localStorage.removeItem('company'); askSignIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 4000);
}

$('error').textContent = sessionStorage.getItem('signupNote') ?? '';
sessionStorage.removeItem('signupNote');
if (token) $('extra').replaceChildren(menu('Help', screenRow({ icon: 'chat', label: 'Ask the assistant', hint: 'Quick answers about using Junction', build: () => assistantPanel(() => token) })));
else askSignIn();
poll();
