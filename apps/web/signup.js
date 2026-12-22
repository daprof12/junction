// A new driver's sign-up, one short step at a time. The corner arrow goes back a step.
import { $, api, backStep, button, card, el, h2, p, row } from '/common.js';
import { CLASS_NAMES, carName, carPicture, colourPicker, makePicker, FUEL_NAMES } from '/car.js';
import { registrationComplete } from '/complete.js';
import { car3dPicture } from '/car3d.js';
import { agreeTo, loadTerms, termsLink } from '/plans.js';
import { carFile, checkbox, choices, field, needChecks, planTerms, WAYS, carShots } from '/widgets.js';

const OFFERS = { company_car: ['commission', 'salary', 'other'], drive_to_own: ['drive_to_own'], rent_to_drive: ['rent_to_drive'] };
const LABELS = { way: 'Join', type: 'Vehicle', own: 'Your car', car: 'Choose car', you: 'About you', check: 'Check' };

const title = (car) => carName(car) || CLASS_NAMES[car.vehicleClass];
const radio = (name, value, checked, onchange, disabled = false) => el('input', { type: 'radio', name, value, checked, disabled, onchange });
const need = (ok, message) => {
  if (!ok) throw new Error(message);
};

// A file chooser that shows what was picked before anything is sent.
export async function signUpForm(token) {
  const [{ cars, fleets }, plans, terms] = await Promise.all([api('/v1/onboarding/cars', { token }), api('/v1/plans', { token }), loadTerms()]);
  const chosen = { way: null, type: null, car: null, plan: null };
  let step = 0;

  const offersFor = (car) => plans.filter((x) => x.companyId === car.companyId && OFFERS[chosen.way].includes(x.type));
  const carsOfType = (type) => cars.filter((c) => c.vehicleClass === type && offersFor(c).length);
  const theCar = () => cars.find((c) => c.id === chosen.car);
  const thePlan = () => plans.find((x) => x.id === chosen.plan);

  // ---- how ----
  const wayPanel = el('fieldset', { className: 'choices' }, el('legend', { textContent: 'How do you want to drive?' }),
    ...WAYS.map(([id, name, hint]) => el('label', { className: 'choice' },
      radio('way', id, false, () => Object.assign(chosen, { way: id, type: null, car: null, plan: null })),
      el('span', {}, el('strong', { textContent: name }), el('span', { className: 'muted', textContent: hint }),
        terms.types[id] ? termsLink(id, 'How it works') : null))));

  // ---- vehicle type, with a picture of each ----
  const typePanel = el('fieldset', { className: 'choices' });
  function fillTypes() {
    // With no particular car in mind, every type is open.
    const own = chosen.way === 'own' || chosen.way === 'find_car';
    typePanel.replaceChildren(el('legend', { textContent: chosen.way === 'own' ? 'What do you drive?' : 'What would you like to drive?' }),
      el('div', { className: 'types' }, ...Object.entries(CLASS_NAMES).map(([id, name]) => {
        const count = own ? null : carsOfType(id).length;
        return el('label', { className: 'choice type' },
          radio('type', id, chosen.type === id, () => Object.assign(chosen, { type: id, car: null, plan: null }), count === 0),
          carPicture(id, ''), el('strong', { textContent: name }),
          own ? null : el('span', { className: 'muted', textContent: count ? `${count} available` : 'None now' }));
      })),
      !own && !Object.keys(CLASS_NAMES).some((id) => carsOfType(id).length) ? p('No company is offering this right now. Go back and choose another way.', 'warn') : '');
  }

  // ---- a company's car: see it, then its owner's offer ----
  const carList = el('div');
  const detail = el('div');
  let agree = agreeTo('other', terms);
  const livery = (car) => carPicture(car.vehicleClass, car.color, car.brand, car.model);
  const stageOf = (car) => el('div', {}, el('div', { className: 'carstage' }, livery(car)),
    p(`In ${car.brand.name} colours. Body colour: ${car.color}.`, 'muted'));
  function showCar() {
    const car = theCar();
    if (!car) return detail.replaceChildren();
    const offers = offersFor(car);
    if (offers.length === 1) chosen.plan = offers[0].id;
    // Everything on offer here is the same kind, or has no standard terms.
    agree = agreeTo(offers[0].type, terms);
    detail.replaceChildren(
      el('h2', { textContent: title(car) }),
      stageOf(car),
      car.media.length
        ? el('div', { className: 'gallery' }, ...car.media.map((m) => carFile(token, car.id, m)))
        : p(`${car.companyName} has not added photos or video of this car yet.`, 'muted'),
      el('h2', { textContent: `Offer from ${car.companyName}` }),
      ...offers.map((plan) => el('label', { className: 'choice' },
        radio('plan', plan.id, chosen.plan === plan.id, () => {
          chosen.plan = plan.id;
          agree.box.checked = false; // a different offer needs its own yes
        }),
        el('span', {}, el('strong', { textContent: plan.title }), el('span', { className: 'muted', textContent: plan.description }), ...planTerms(plan)))),
      agree.node);
  }
  function fillCars() {
    carList.replaceChildren(el('fieldset', { className: 'choices' }, el('legend', { textContent: `${CLASS_NAMES[chosen.type]}s available` }),
      ...carsOfType(chosen.type).map((car) => {
        const photo = car.media.find((m) => m.mime.startsWith('image/'));
        return el('label', { className: 'choice car' },
          radio('car', car.id, chosen.car === car.id, () => {
            Object.assign(chosen, { car: car.id, plan: null });
            showCar();
          }),
          el('span', { className: 'thumb' }, photo ? carFile(token, car.id, photo) : livery(car)),
          el('span', {}, el('strong', { textContent: title(car) }),
            el('span', { className: 'muted', textContent: `${car.companyName}${car.ev ? ' · Electric' : ''}` })));
      })));
    showCar();
  }

  // ---- your own car ----
  const plate = el('input', { maxLength: 12 });
  const stage = el('div', { className: 'carstage' });
  const make = makePicker();
  const model = el('input', { maxLength: 30, placeholder: 'e.g. Corolla' });
  const colour = colourPicker();
  const draw = () => stage.replaceChildren(carPicture(chosen.type, colour.value, null, model.value));
  colour.onchange = draw;
  model.onchange = draw;
  const fleetPick = el('select', {}, ...[{ id: '', name: 'No fleet, I work for myself' }, ...fleets].map((x) => el('option', { value: x.id, textContent: x.name })));
  const range = el('input', { type: 'number', min: 0, placeholder: 'Leave empty for petrol or gas' });
  const extras = needChecks([], ['ev']);
  const parcels = checkbox('I also accept package deliveries', true);
  const shots = carShots();
  const fuel = choices(Object.entries(FUEL_NAMES));
  const electric = el('div', {}, ...field('range', 'Electric range left (km)', range));
  fuel.onchange = () => (electric.hidden = fuel.value !== 'ev');
  fuel.onchange();
  const ownPanel = el('div', {}, h2('Your car'), stage,
    ...field('plate', 'Plate number', plate), ...field('make', 'Brand', make), ...field('carmodel', 'Model', model), ...field('colour', 'Colour', colour),
    ...field('fuel', 'Runs on', fuel), electric, ...shots.nodes,
    ...field('fleet', 'Fleet you drive with', fleetPick),
    el('details', {}, el('summary', { textContent: 'Extras' }), ...extras.nodes, parcels.node));

  // ---- about you ----
  const name = el('input', { autocomplete: 'name', maxLength: 40 });
  const licence = el('input', { maxLength: 30 });
  const nin = el('input', { maxLength: 4, inputMode: 'numeric' });
  const years = el('input', { type: 'number', min: 0, max: 60, inputMode: 'numeric' });
  const address = el('input', { maxLength: 120, autocomplete: 'street-address' });
  const gName = el('input', { maxLength: 60 });
  const gPhone = el('input', { type: 'tel', placeholder: '0803 000 0000' });
  const eName = el('input', { maxLength: 40 });
  const ePhone = el('input', { type: 'tel', placeholder: '0803 000 0000' });
  const staffNo = el('input', { maxLength: 30, placeholder: 'Only if the company already hired you' });
  const staffRows = el('div', {}, ...field('staffno', 'Staff number (optional)', staffNo));
  const guarantor = el('div', {}, ...field('years', 'Years you have been driving', years), ...field('address', 'Home address', address),
    ...field('gname', 'Guarantor’s name', gName), ...field('gphone', 'Guarantor’s phone', gPhone), staffRows);
  const youPanel = el('div', {}, h2('About you'), ...field('name', 'Your name', name), ...field('licence', 'Driver’s licence number', licence),
    ...field('nin', 'Last 4 digits of NIN', nin), ...field('ename', 'Emergency contact’s name', eName), ...field('ephone', 'Emergency contact’s phone', ePhone),
    p('Our safety team may call or text them if there is an SOS on one of your trips.', 'muted'), guarantor);

  // ---- check and send ----
  const checkPanel = el('div');
  function fillCheck() {
    const own = chosen.way === 'own';
    const find = chosen.way === 'find_car';
    const car = theCar();
    checkPanel.replaceChildren(h2('Check your details'), ...(!own && car ? [stageOf(car)] : []),
      row('Joining with', WAYS.find(([id]) => id === chosen.way)[1]),
      row('Vehicle type', CLASS_NAMES[chosen.type]),
      ...(own
        ? [row('Car', `${[colour.value, make.value, model.value.trim()].filter(Boolean).join(' ')} · ${plate.value.trim().toUpperCase()}`),
          row('Runs on', FUEL_NAMES[fuel.value]), row('Photos and video', `${shots.files().length} files`)]
        : find ? [row('Car', 'We will match you with one')] : [row('Car', title(car)), row('Company', car.companyName), row('Offer', thePlan().title)]),
      row('Name', name.value.trim()), row('Licence', licence.value.trim()), row('NIN ends', nin.value), row('Emergency contact', `${eName.value.trim()} · ${ePhone.value.trim()}`),
      ...(own ? [] : [row('Guarantor', `${gName.value.trim()} · ${gPhone.value.trim()}`), p(`${find ? 'The company whose car you accept' : car.companyName} will see your address and your guarantor.`, 'muted')]),
      p('Our team reviews your details before you can drive. Demo: use made-up numbers only.', 'muted'));
  }

  // Sending a file needs the new driver's sign-in, so it follows registration.
  async function sendFile(driver, type, file) {
    const res = await fetch(`/v1/documents?type=${type}&expires=`, { method: 'POST', headers: { authorization: `Bearer ${driver}` }, body: file });
    if (!res.ok) throw new Error((await res.json()).error.message);
  }

  async function send() {
    const own = chosen.way === 'own';
    const body = {
      onboarding: chosen.way, name: name.value, licenceNo: licence.value, ninLast4: nin.value, emergencyName: eName.value, emergencyPhone: ePhone.value,
      ...(own
        ? { plate: plate.value, make: make.value, model: model.value, color: colour.value, vehicleClass: chosen.type, partnerId: fleetPick.value, fuel: fuel.value, rangeKm: fuel.value === 'ev' ? Number(range.value) : 0, features: extras.values(), deliveries: parcels.box.checked }
        : chosen.way === 'find_car' ? { vehicleClass: chosen.type, yearsDriving: years.value, address: address.value, guarantorName: gName.value, guarantorPhone: gPhone.value }
        : { vehicleId: chosen.car, planId: chosen.plan, ...agree.value(), yearsDriving: years.value, address: address.value, guarantorName: gName.value, guarantorPhone: gPhone.value, staffNo: staffNo.value }),
    };
    const res = await api('/v1/auth/register-driver', { method: 'POST', token, body });
    localStorage.setItem('driver', res.token);
    if (own) {
      try {
        const TYPE = { front: 'vehicle_photo', back: 'vehicle_back', left: 'vehicle_left', right: 'vehicle_right', video: 'vehicle_video' };
        for (const [view, file] of shots.files()) await sendFile(res.token, TYPE[view], file);
      } catch (e) {
        sessionStorage.setItem('signupNote', `You are signed up, but a car file was not sent: ${e.message} Add it under Account.`);
      }
    }
    registrationComplete({
      text: own || chosen.way === 'company_car' ? 'Your details are with our team. We will check them before you can take rides.' : 'Your details are with our team. We will match you with a car.',
      action: 'Go to my home screen',
      art: car3dPicture({ vehicleClass: chosen.type, color: own ? colour.value : 'Yellow' }),
      onGo: () => location.reload(),
    });
  }

  // ---- the steps ----
  const PANELS = { way: wayPanel, type: typePanel, own: ownPanel, car: el('div', {}, carList, detail), you: youPanel, check: checkPanel };
  const CHECKS = {
    way: () => need(chosen.way, 'Choose how you want to drive'),
    type: () => need(chosen.type, 'Choose a vehicle type'),
    own: () => {
      need(plate.value.trim() && make.value && model.value.trim() && colour.value, 'Give the plate, brand, model and colour so riders can find you');
      need(shots.complete(), 'Add a photo of each side of your car: front, back, left and right');
    },
    car: () => {
      need(chosen.car, 'Choose a car');
      need(chosen.plan, 'Choose the offer you want');
      need(agree.box.checked, 'Accept the terms to apply');
    },
    you: () => {
      need(name.value.trim() && licence.value.trim(), 'Enter your name and licence number');
      need(/^\d{4}$/.test(nin.value), 'Enter the last 4 digits of your NIN');
      need(eName.value.trim() && ePhone.value.trim(), 'Add an emergency contact and their phone number');
      if (chosen.way === 'own') return;
      need(years.value !== '' && address.value.trim() && gName.value.trim() && gPhone.value.trim(), 'Fill in your driving years, address and guarantor');
    },
  };
  const order = () => (chosen.way === 'find_car' ? ['way', 'type', 'you', 'check'] : ['way', 'type', chosen.way === 'own' ? 'own' : 'car', 'you', 'check']);

  const bar = el('ol', { className: 'steps progress' });
  const body = el('div');
  const next = button('Continue', async () => {
    const at = order()[step];
    if (at === 'check') return send();
    CHECKS[at]();
    go(step + 1);
  }, 'primary');
  const back = backStep(Object.assign(button('Back', () => (step ? go(step - 1) : location.reload())), { hidden: true }));

  function go(to) {
    const way = to < step ? 'backward' : 'forward'; // not 'back': that class is the corner arrow
    step = to;
    const names = order();
    const at = names[step];
    if (at === 'type') fillTypes();
    if (at === 'own') draw();
    if (at === 'car') fillCars();
    if (at === 'you') {
      guarantor.hidden = chosen.way === 'own';
      staffRows.hidden = chosen.way !== 'company_car';
    }
    if (at === 'check') fillCheck();
    // The same bars are kept, so each one fills or empties smoothly.
    if (bar.children.length !== names.length) bar.replaceChildren(...names.map(() => el('li')));
    [...bar.children].forEach((li, i) => Object.assign(li, { className: i < step ? 'past' : i === step ? 'now' : '', textContent: LABELS[names[i]] }));
    bar.setAttribute('aria-label', `Step ${step + 1} of ${names.length}`);
    body.replaceChildren(PANELS[at]);
    body.className = '';
    void body.offsetWidth;
    body.className = `slide ${way}`;
    next.textContent = at === 'check' ? (chosen.way === 'own' ? 'Send for review' : 'Sign up and apply') : 'Continue';
    window.scrollTo(0, 0);
  }

  go(0);
  return card(bar, body, next, back);
}
