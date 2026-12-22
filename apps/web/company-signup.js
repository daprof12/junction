// Registration for car owners and companies, one short step at a time: who you are, how you want
// to use Junction, your details, your cars, then a last check.
import { api, backStep, button, card, el, h2, modal, p, row } from '/common.js';
import { CLASS_NAMES, FUEL_NAMES, carPicture, colourPicker, makePicker } from '/car.js';
import { registrationComplete } from '/complete.js';
import { car3dPicture } from '/car3d.js';
import { carShots, choices, field, needChecks } from '/widgets.js';

export const TYPES = [
  ['private_owner', 'I own one or a few cars', 'Up to 5 cars. No business papers needed.'],
  ['dealer', 'Car dealer or car lot', 'Put unsold or parked stock to work.'],
  ['fleet', 'Fleet owner', 'A registered business with several vehicles.'],
  ['operator', 'Taxi operator', 'You already run drivers and want more trips for them.'],
];
export const USAGES = [
  ['self', 'I will manage my cars and drivers', 'You set the offer, choose drivers and record what they pay.'],
  ['managed', 'Junction manages everything for me', 'We recruit drivers, run the cars and arrange insurance and repairs. Fees are agreed first.'],
  ['recruit', 'Just find me drivers', 'We find and screen them. You manage them yourself.'],
];
export const ARRANGEMENTS = [
  ['', 'I have not decided', 'You can choose when you publish an offer.'],
  ['drive_to_own', 'Drive to own', 'The driver pays in instalments and owns the car at the end.'],
  ['rent_to_drive', 'Rent to drive', 'The driver pays you a fixed amount each day or week.'],
  ['commission', 'Commission', 'You take a share of each fare.'],
  ['salary', 'Salary', 'You pay the driver and keep the fares.'],
];
export const nameOf = (list, id) => list.find(([key]) => key === id)?.[1] ?? '';

const need = (ok, message) => {
  if (!ok) throw new Error(message);
};

// A set of large radio choices.
export function pick(legend, name, list, value, onchange) {
  return el('fieldset', { className: 'choices' }, el('legend', { textContent: legend }), ...list.map(([id, title, hint]) => el('label', { className: 'choice' },
    el('input', { type: 'radio', name, value: id, checked: id === value, onchange: () => onchange(id) }),
    el('span', {}, el('strong', { textContent: title }), el('span', { className: 'muted', textContent: hint })))));
}

// The fields that describe one car. Used at sign-up and by "Add a car" on the dashboard.
export function carForm(start = {}) {
  const plate = el('input', { maxLength: 12, value: start.plate ?? '', autocapitalize: 'characters' });
  const make = makePicker(start.make ?? '');
  const model = el('input', { maxLength: 40, value: start.model ?? '', placeholder: 'e.g. Corolla' });
  const year = el('input', { type: 'number', min: 1990, value: start.year ?? '', inputMode: 'numeric' });
  const colour = colourPicker(start.color ?? '');
  const type = choices(Object.entries(CLASS_NAMES));
  type.value = start.vehicleClass ?? 'economy';
  const range = el('input', { type: 'number', min: 0, inputMode: 'numeric', value: start.rangeKm || '', placeholder: 'Leave empty if not electric' });
  const extras = needChecks(start.features ?? [], ['ev']);
  const fuel = choices(Object.entries(FUEL_NAMES));
  fuel.value = start.fuel ?? 'fuel';
  const electric = el('div', {}, ...field('range', 'Electric range in km', range));
  fuel.onchange = () => (electric.hidden = fuel.value !== 'ev');
  fuel.onchange();
  const shots = carShots();
  return {
    files: shots.files,
    nodes: [...field('plate', 'Plate number', plate), ...field('make', 'Brand', make), ...field('model', 'Model', model), ...field('year', 'Year (optional)', year),
      ...field('colour', 'Colour', colour), ...field('vclass', 'Type', type), ...field('fuel', 'Runs on', fuel), electric,
      el('details', {}, el('summary', { textContent: 'Extras' }), ...extras.nodes), ...shots.nodes],
    read() {
      need(plate.value.trim() && make.value && model.value.trim() && colour.value, 'Give the plate, brand, model and colour');
      need(shots.complete(), 'Add a photo of each side of the car: front, back, left and right');
      return {
        plate: plate.value.trim().toUpperCase(), make: make.value, model: model.value.trim(), year: year.value ? Number(year.value) : undefined, color: colour.value,
        vehicleClass: type.value, fuel: fuel.value, rangeKm: fuel.value === 'ev' ? Number(range.value) : 0, features: extras.values(),
      };
    },
  };
}

// Sends a car's photos and video, and returns what could not be sent.
export async function sendShots(token, vehicleId, files) {
  const failed = [];
  for (const [view, file] of files) {
    const res = await fetch(`/v1/company/vehicles/${vehicleId}/media?view=${view}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file });
    if (!res.ok) failed.push(`${view}: ${(await res.json()).error.message}`);
  }
  return failed;
}

export const carTitle = (v) => [v.color, v.make === 'Other' ? '' : v.make, v.model, v.year].filter(Boolean).join(' ');

export function signUpCompany(token) {
  const chosen = { type: '', usage: '', arrangement: '', cars: [] };
  const own = () => chosen.type === 'private_owner';
  const input = (props = {}) => el('input', props);
  const name = input({ autocomplete: 'organization', maxLength: 80 });
  const regNo = input({ maxLength: 30 });
  const contact = input({ autocomplete: 'name', maxLength: 80 });
  const area = input({ maxLength: 60, placeholder: 'e.g. Wuse, Abuja' });
  const email = input({ type: 'email', autocomplete: 'email', maxLength: 80 });
  const LABELS = ['You', 'Service', 'Details', 'Cars', 'Check'];
  let step = 0;

  const typePanel = () => pick('Who are you?', 'type', TYPES, chosen.type, (v) => (chosen.type = v));

  const usePanel = () => {
    const more = el('div');
    const arrange = () => more.replaceChildren(...(chosen.usage === 'self'
      ? [pick('What will you offer drivers?', 'arrangement', ARRANGEMENTS, chosen.arrangement, (v) => (chosen.arrangement = v))] : []));
    arrange();
    return el('div', {}, pick('How do you want to use Junction?', 'usage', USAGES, chosen.usage, (v) => {
      chosen.usage = v;
      arrange();
    }), more);
  };

  const detailsPanel = () => el('div', {}, h2(own() ? 'About you' : 'About your business'),
    ...field('cname', own() ? 'Your full name' : 'Company name', name),
    ...(own() ? [p('Riders and drivers do not see your name.', 'muted')] : [...field('regNo', 'CAC registration number', regNo), ...field('contact', 'Contact person', contact)]),
    ...field('area', 'Where are the cars kept?', area), ...field('email', 'Email (optional)', email));

  const carsPanel = () => {
    const box = el('div');
    const draw = () => box.replaceChildren(h2('Your cars'),
      p(own() ? 'Add each car you want to put to work, up to 5.' : 'Add at least one now. You can add the rest from your dashboard.', 'muted'),
      ...chosen.cars.map((car, i) => el('div', { className: 'carline' }, carPicture(car.vehicleClass, car.color, null, car.model),
        el('span', { className: 'cartext' }, el('strong', { textContent: carTitle(car) }), el('span', { className: 'muted', textContent: `${car.plate} · ${CLASS_NAMES[car.vehicleClass]} · ${FUEL_NAMES[car.fuel].split(' ')[0]}` })),
        button('Remove', () => {
          chosen.cars.splice(i, 1);
          draw();
        }, 'compact'))),
      chosen.cars.length >= (own() ? 5 : 20) ? p('That is the most you can add at sign-up.', 'muted')
        : button(chosen.cars.length ? 'Add another car' : 'Add a car', () => {
          const pop = modal('Add a car', draw);
          const form = carForm();
          pop.show('Add a car', ...form.nodes, pop.act('Save car', () => {
            const car = form.read();
            need(!chosen.cars.some((c) => c.plate === car.plate), 'You have already added that plate');
            chosen.cars.push({ ...car, files: form.files() });
            pop.close();
          }, 'primary'));
        }, chosen.cars.length ? '' : 'primary'));
    draw();
    return box;
  };

  const checkPanel = () => el('div', {}, h2('Check and send'),
    row('You are', nameOf(TYPES, chosen.type)),
    row('Service', nameOf(USAGES, chosen.usage)),
    chosen.usage === 'self' ? row('Offer to drivers', nameOf(ARRANGEMENTS, chosen.arrangement)) : null,
    row(own() ? 'Name' : 'Company', name.value.trim()),
    own() ? null : row('CAC number', regNo.value.trim()),
    own() ? null : row('Contact', contact.value.trim()),
    area.value.trim() ? row('Cars kept at', area.value.trim()) : null,
    ...chosen.cars.map((car) => row(car.plate, carTitle(car))),
    h2('What happens next'),
    el('ol', { className: 'todo' }, ...[
      ['Upload your documents', own() ? 'Your ID, a photo of your face and proof you own the car.' : 'CAC certificate and the director’s ID.'],
      ['We check them', 'A person at Junction reviews each one.'],
      [chosen.usage === 'self' ? 'Publish your offer and choose drivers' : 'We agree the terms with you', chosen.usage === 'self' ? 'Drivers apply and you approve them.' : 'Nothing starts until you have seen the fees.'],
    ].map(([title, hint]) => el('li', {}, el('strong', { textContent: title }), el('span', { className: 'muted', textContent: hint })))));

  const PANELS = [typePanel, usePanel, detailsPanel, carsPanel, checkPanel];
  const CHECKS = [
    () => need(chosen.type, 'Choose who you are'),
    () => need(chosen.usage, 'Choose how you want to use Junction'),
    () => {
      need(name.value.trim(), own() ? 'Enter your full name' : 'Enter your company name');
      if (!own()) need(regNo.value.trim() && contact.value.trim(), 'Enter your CAC number and a contact person');
    },
    () => {
      need(chosen.cars.length, 'Add at least one car');
      need(!own() || chosen.cars.length <= 5, 'A private owner can list up to 5 cars. Remove some, or register as a business.');
    },
  ];

  const bar = el('ol', { className: 'steps progress' }, ...LABELS.map((textContent) => el('li', { textContent })));
  const body = el('div');
  const next = button('Continue', async () => {
    if (step < CHECKS.length) {
      CHECKS[step]();
      return go(step + 1);
    }
    const res = await api('/v1/auth/register-company', {
      method: 'POST', token,
      body: { name: name.value, type: chosen.type, regNo: regNo.value, contactName: contact.value, usage: chosen.usage, arrangement: chosen.arrangement, area: area.value, email: email.value, cars: chosen.cars.map(({ files, ...car }) => car) },
    });
    localStorage.setItem('company', res.token);
    // Files need the new account, so they follow registration.
    const mine = await api('/v1/company/dashboard', { token: res.token });
    const failed = [];
    for (const car of chosen.cars) {
      const made = mine.vehicles.find((v) => v.plate === car.plate);
      failed.push(...await sendShots(res.token, made.id, car.files));
    }
    if (failed.length) sessionStorage.setItem('signupNote', `You are registered, but some car files were not sent. ${failed[0]} Add them under Cars once verified.`);
    registrationComplete({
      text: 'Your details and cars are with our team. You can look around your dashboard while we check them.',
      action: 'Go to my dashboard',
      art: car3dPicture(chosen.cars[0]),
      onGo: () => location.reload(),
    });
  }, 'primary');
  const back = backStep(Object.assign(button('Back', () => (step ? go(step - 1) : location.reload())), { hidden: true }));

  function go(to) {
    const way = to < step ? 'backward' : 'forward'; // not 'back': that class is the corner arrow
    step = to;
    [...bar.children].forEach((li, i) => (li.className = i < step ? 'past' : i === step ? 'now' : ''));
    bar.setAttribute('aria-label', `Step ${step + 1} of ${LABELS.length}`);
    body.replaceChildren(PANELS[step]());
    body.className = '';
    void body.offsetWidth;
    body.className = `slide ${way}`;
    next.textContent = step === CHECKS.length ? 'Send for review' : 'Continue';
    window.scrollTo(0, 0);
  }

  go(0);
  return el('div', { className: 'signup' }, card(bar, body, next, back));
}
