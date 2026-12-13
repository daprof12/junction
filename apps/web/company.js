import { $, api, board, button, card, el, empty, h2, naira, p, render, row, skeleton, stats, backStep } from '/common.js';
import { cameBack, walletCard } from '/wallet.js';
import { carPicture, colourPicker, makePicker } from '/car.js';
import { car3dPicture } from '/car3d.js';
import { signInCard } from '/account.js';
import { companyDetails, documentsCard, teamCard } from '/profile.js';
import { assistantPanel, choices, field, needChecks, needsText, carFile, planTerms, signUpRows, ticketCard } from '/widgets.js';

let token = localStorage.getItem('company');
let signup = null;
let tab = cameBack ? 'Wallet' : 'Overview';
// Set from the signed-in staff role on every load. The server enforces the same rules.
const can = { edit: false, pay: false, owner: false };
const TABS = ['Overview', 'Managed by Junction', 'Vehicles', 'Orders', 'Wallet', 'Plans', 'Campaigns', 'Applications', 'Drivers', 'Safety and support', 'Settings'];
const kobo = (input) => (input.value ? Math.round(Number(input.value) * 100) : 0);
const post = (path, body) => api(path, { method: 'POST', token, body }).then(load);
const amount = () => el('input', { type: 'number', min: 0, inputMode: 'numeric' });

function signOut() {
  localStorage.removeItem('company');
  location.reload();
}

function askSignIn() {
  $('extra').replaceChildren();
  $('view').replaceChildren(p('Put your parked cars to work. Sign in or register with your business phone number.'),
    signInCard('company', (res) => {
      if (res.registered) {
        localStorage.setItem('company', res.token);
        return location.reload();
      }
      signup = res.token;
      register();
    }));
}

function register() {
  render('register', () => {
    const name = el('input');
    const type = choices([['private_owner', 'I own one or a few cars myself'], ['dealer', 'Car dealer or car lot'], ['fleet', 'Fleet owner'], ['operator', 'Taxi operator']]);
    const regNo = el('input');
    const contact = el('input', { autocomplete: 'name' });
    // A private owner gives their own name; a business gives its name, CAC number and a contact.
    const nameLabel = el('label', { htmlFor: 'name' });
    name.id = 'name';
    const business = el('div', {}, ...field('regNo', 'CAC registration number', regNo), ...field('contact', 'Contact person', contact));
    const hint = el('p', { className: 'muted' });
    const submit = button('', async () => {
        const res = await api('/v1/auth/register-company', {
          method: 'POST', token: signup, body: { name: name.value, type: type.value, regNo: regNo.value, contactName: contact.value },
        });
        localStorage.setItem('company', res.token);
        location.reload();
    }, 'primary');
    const choose = () => {
      const own = type.value === 'private_owner';
      business.hidden = own;
      nameLabel.textContent = own ? 'Your full name' : 'Company name';
      hint.textContent = own ? 'No business papers needed. You will send your ID, a photo of your face and proof that you own the car. Up to 5 cars.' : '';
      submit.textContent = own ? 'Register as a car owner' : 'Register company';
    };
    type.onchange = choose;
    choose();
    return [card(
      p('Put your parked cars to work. Register once, add vehicles, publish your terms, and manage drivers without building an app.'),
      ...field('type', 'Who are you?', type), hint, nameLabel, name, business, submit,
      // Not shown: the back arrow uses it to return to the phone number step.
      backStep(Object.assign(button('Use a different number', () => location.reload()), { hidden: true })),
    )];
  });
}

function overview(d) {
  const owed = d.drivers.reduce((sum, x) => sum + x.contract.arrearsKobo, 0);
  const steps = [
    ['Add your vehicles', d.vehicles.some((v) => v.status !== 'RETIRED'), 'Vehicles'],
    ['Publish a work plan so drivers can apply', d.plans.length > 0, 'Plans'],
  ];
  return [steps.some(([, done]) => !done) && card(h2('Get started'),
    ...steps.map(([text, done, to]) => (done ? row(text, '✓ Done') : button(text, () => { tab = to; return load(); }))),
    button('Or let our team run your fleet', () => { tab = 'Managed by Junction'; return load(); })),
  stats([
    ['Vehicles', d.vehicles.filter((v) => v.status !== 'RETIRED').length],
    ['Parked and available', d.vehicles.filter((v) => v.status === 'AVAILABLE').length],
    ['Drivers on contract', d.drivers.filter((x) => x.contract.status === 'ACTIVE').length],
    ['Online now', d.drivers.filter((x) => x.online).length],
    ['Trips completed', d.drivers.reduce((sum, x) => sum + x.trips, 0)],
    ['Applications waiting', d.applications.length, d.applications.length > 0],
    ['Money owed to you', naira(owed)],
    ['Open alerts', d.incidents.filter((i) => i.status === 'OPEN').length, d.incidents.some((i) => i.status === 'OPEN')],
  ])];
}

function vehicles(d) {
  const plate = el('input', { maxLength: 12 });
  const model = el('input', { maxLength: 40 });
  const make = makePicker();
  const colour = colourPicker();
  const cls = choices([['economy', 'Economy car'], ['comfort', 'Comfort car'], ['keke', 'Keke'], ['bike', 'Motorbike'], ['van', 'Van']]);
  const range = amount();
  const extras = needChecks([], ['ev']);
  return [can.edit && card(h2('Add a vehicle'),
    ...field('plate', 'Plate number', plate), ...field('make', 'Brand', make), ...field('model', 'Model', model), ...field('colour', 'Colour', colour), ...field('class', 'Class', cls),
    ...field('range', 'Electric range in km (empty if not electric)', range), ...extras.nodes,
    button('Add vehicle', () => post('/v1/company/vehicles', {
      plate: plate.value, model: model.value, make: make.value, color: colour.value, vehicleClass: cls.value, ev: !!range.value, rangeKm: Number(range.value), features: extras.values(),
    }), 'primary'),
  ), ...d.vehicles.filter((v) => v.status !== 'RETIRED').map((v) => {
    const rename = el('input', { value: v.model, maxLength: 40 });
    rename.setAttribute('aria-label', `Model of ${v.plate}`);
    const brand = makePicker(v.make ?? '');
    brand.setAttribute('aria-label', `Brand of ${v.plate}`);
    const paint = colourPicker(v.color ?? '');
    paint.setAttribute('aria-label', `Colour of ${v.plate}`);
    const has = needChecks(v.features, ['ev']);
    return card(row(`${v.plate} · ${[v.color, v.make, v.model].filter(Boolean).join(' ')}`, v.status.replaceAll('_', ' ').toLowerCase()),
      carPicture(v.vehicleClass, v.color),
      vehicleMedia(v),
      v.features.length ? p(needsText(v.features), 'muted') : null,
      can.edit && el('details', {}, el('summary', { textContent: 'Edit' }), brand, rename, paint, ...has.nodes,
        button('Save', () => post(`/v1/company/vehicles/${v.id}/update`, { model: rename.value, make: brand.value, color: paint.value, features: has.values() })),
        v.status === 'AVAILABLE' ? button('Remove from fleet', async () => {
          if (window.confirm(`Remove ${v.plate}? Past records are kept.`)) await post(`/v1/company/vehicles/${v.id}/retire`);
        }, 'danger') : null));
  })];
}

// Photos and a short video that drivers look through before applying for a car.
function vehicleMedia(v) {
  const media = v.media ?? [];
  const shown = el('div', { className: 'gallery' }, ...media.map((m) => el('figure', { className: m.mime.startsWith('video/') ? 'wide' : '' },
    carFile(token, v.id, m),
    can.edit ? button('Remove', () => post(`/v1/company/vehicles/${v.id}/media/remove`, { mediaId: m.id })) : null)));
  if (!can.edit) return shown;
  const file = el('input', { type: 'file', accept: 'image/jpeg,image/png,video/mp4,video/quicktime,video/webm' });
  file.setAttribute('aria-label', `Photo or video of ${v.plate}`);
  return el('div', {}, shown, el('details', {}, el('summary', { textContent: `Add a photo or video (${media.length} added)` }),
    p('Drivers see these when choosing a car. Up to 4 photos (5 MB each) and 1 video (20 MB). Keep people, plates and papers out of view.', 'muted'),
    file, button('Upload', async () => {
      if (!file.files[0]) throw new Error('Choose a file first');
      const res = await fetch(`/v1/company/vehicles/${v.id}/media`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file.files[0] });
      if (!res.ok) throw new Error((await res.json()).error.message);
      await load();
    }, 'primary')));
}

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
    ...(can.owner ? [el('p', { className: 'muted', textContent: 'Colour' }), colour, el('p', { className: 'muted', textContent: 'Logo' }), logo,
      button('Save brand', async () => {
        await api('/v1/company/brand', { method: 'POST', token, body: { color: colour.value } });
        if (logo.files[0]) {
          const res = await fetch('/v1/company/brand/logo', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: logo.files[0] });
          if (!res.ok) throw new Error((await res.json()).error.message);
          picture = URL.createObjectURL(logo.files[0]);
          draw();
        }
        $('error').textContent = '';
      }, 'primary')] : [p('Only the owner can change this.', 'muted')]));
}

function plans(d) {
  const type = choices([['drive_to_own', 'Drive to own'], ['rent_to_drive', 'Rent to drive'], ['commission', 'Commission'], ['salary', 'Salary'], ['other', 'Other offer']]);
  const title = el('input', { maxLength: 80 });
  const description = el('input', { maxLength: 500 });
  const total = amount();
  const deposit = amount();
  const each = amount();
  const period = choices([['week', 'Week'], ['day', 'Day']]);
  const commission = el('input', { type: 'number', min: 0, max: 40 });
  return [can.edit && card(h2('Publish a work plan'),
    p('Drivers see these terms exactly and accept them when they apply.', 'muted'),
    ...field('type', 'Plan type', type), ...field('title', 'Title', title), ...field('desc', 'Terms in plain words', description),
    ...field('total', 'Total price in naira (drive to own)', total), ...field('deposit', 'Deposit in naira (optional)', deposit),
    ...field('each', 'Amount per period in naira (own, rent, salary)', each), ...field('period', 'Period', period),
    ...field('commission', 'Your share of each fare in % (commission plan)', commission),
    button('Publish plan', () => post('/v1/company/plans', {
      type: type.value, title: title.value, description: description.value, totalKobo: kobo(total) || undefined,
      depositKobo: kobo(deposit), periodKobo: kobo(each) || undefined, period: period.value,
      commissionBps: Math.round(Number(commission.value) * 100),
    }), 'primary'),
  ), ...d.plans.map((plan) => card(h2(plan.title), p(plan.open ? 'Open to applications' : 'Closed', 'muted'), p(plan.description), ...planTerms(plan),
    plan.open && can.edit ? button('Close to new applications', () => post(`/v1/company/plans/${plan.id}/close`), 'danger') : null))];
}

// Starting points only; every field can be changed. Amounts are examples in naira.
const TEMPLATES = {
  quest: { label: 'Trip quest', name: 'Complete 20 trips', rewardType: 'target', target: 20, reward: 10000, repeat: 'weekly' },
  fuel: { label: 'Fuel support', name: 'Fuel support', rewardType: 'target', target: 10, reward: 5000, repeat: 'daily', vehicle: 'non_ev' },
  charge: { label: 'EV charging bonus', name: 'Charging bonus', rewardType: 'target', target: 10, reward: 4000, repeat: 'daily', vehicle: 'ev' },
  weekend: { label: 'Weekend bonus', name: 'Weekend bonus', rewardType: 'per_trip', reward: 300, days: [0, 6] },
  peak: { label: 'Peak hour bonus', name: 'Morning peak', rewardType: 'per_trip', reward: 250, days: [1, 2, 3, 4, 5], from: 6, to: 10 },
  custom: { label: 'Custom', name: '', rewardType: 'target', target: 5, reward: 1000 },
};
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function campaigns(d) {
  const template = choices(Object.entries(TEMPLATES).map(([id, t]) => [id, t.label]));
  const name = el('input', { maxLength: 80 });
  const rewardType = choices([['target', 'Once a trip target is reached'], ['per_trip', 'On every qualifying trip']]);
  const num = (value = '') => el('input', { type: 'number', min: 0, value });
  const target = num(); const reward = num(); const budget = num();
  const start = el('input', { type: 'date' }); const end = el('input', { type: 'date' });
  const from = num(0); const to = num(24); const minKm = num(1); const cap = num(2);
  const vehicle = choices([['any', 'Any vehicle'], ['ev', 'Electric only'], ['non_ev', 'Fuel vehicles only']]);
  const orderType = choices([['any', 'Rides and deliveries'], ['ride', 'Rides only'], ['delivery', 'Deliveries only']]);
  const repeat = choices([['once', 'Once in the whole period'], ['daily', 'Every day'], ['weekly', 'Every week']]);
  const days = WEEK.map((label) => { const box = el('input', { type: 'checkbox' }); return { box, node: el('label', { className: 'check' }, box, ` ${label}`) }; });
  const fill = () => {
    const t = TEMPLATES[template.value];
    name.value = t.name; rewardType.value = t.rewardType; target.value = t.target ?? ''; reward.value = t.reward;
    budget.value = t.reward * 20; repeat.value = t.repeat ?? 'once'; vehicle.value = t.vehicle ?? 'any';
    from.value = t.from ?? 0; to.value = t.to ?? 24;
    days.forEach((x, i) => (x.box.checked = !!t.days?.includes(i)));
  };
  template.onchange = fill;
  const today = new Date().toISOString().slice(0, 10);
  start.value = today;
  end.value = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  fill();
  const whole = (input) => Math.round(Number(input.value));
  return [can.edit && card(h2('New campaign'), p('For your contracted drivers. Terms cannot be edited after publishing; you can stop a campaign and earned rewards stay owed.', 'muted'),
    ...field('template', 'Start from', template), ...field('cname', 'Name shown to drivers', name), ...field('rtype', 'Reward is paid', rewardType),
    ...field('target', 'Trip target (for target rewards)', target), ...field('reward', 'Reward in naira', reward),
    ...field('budget', 'Total budget in naira', budget), ...field('repeat', 'Repeats', repeat),
    ...field('start', 'Starts', start), ...field('end', 'Ends', end),
    el('p', { textContent: 'Days (none ticked means every day)', className: 'muted' }), ...days.map((x) => x.node),
    ...field('from', 'From hour (0 to 23, Lagos time)', from), ...field('to', 'To hour (1 to 24)', to),
    ...field('vehicle', 'Vehicles', vehicle), ...field('otype', 'Jobs', orderType),
    ...field('minkm', 'Minimum trip distance in km', minKm), ...field('cap', 'Trips counted per rider', cap),
    button('Publish campaign', () => post('/v1/company/campaigns', {
      name: name.value, rewardType: rewardType.value, targetTrips: whole(target), rewardKobo: kobo(reward), budgetKobo: kobo(budget),
      startDate: start.value, endDate: end.value, days: days.flatMap((x, i) => (x.box.checked ? [i] : [])),
      fromHour: whole(from), toHour: whole(to), vehicle: vehicle.value, orderType: orderType.value, repeat: repeat.value,
      minKm: whole(minKm), perRiderCap: whole(cap),
    }), 'primary'),
  ), ...d.campaigns.map((c) => card(h2(c.name), p(c.status.toLowerCase(), 'muted'),
    row('Reward', naira(c.rewardKobo) + (c.rewardType === 'target' ? ` for ${c.targetTrips} trips` : ' per trip')),
    row('Spent of budget', `${naira(c.spentKobo)} of ${naira(c.budgetKobo)}`),
    c.status === 'ACTIVE' && can.edit ? button('Stop campaign', () => post(`/v1/company/campaigns/${c.id}/stop`), 'danger') : null)),
  ...d.awards.filter((a) => !a.paidAt).map((a) => {
    if (!can.pay) return card(row(`${a.driverName} · ${a.campaignName}`, naira(a.amountKobo)), p('Not yet paid', 'muted'));
    const ref = el('input', { maxLength: 40, placeholder: 'Payment reference' });
    ref.setAttribute('aria-label', `Payment reference for ${a.driverName}`);
    return card(row(`${a.driverName} · ${a.campaignName}`, naira(a.amountKobo)), ref,
      button('Mark as paid', () => post(`/v1/company/awards/${a.id}/pay`, { ref: ref.value })));
  })];
}

function applications(d) {
  const free = d.vehicles.filter((v) => v.status === 'AVAILABLE');
  if (!d.applications.length) return [empty('No applications waiting. Drivers apply to your published plans.')];
  return d.applications.map((a) => {
    const vehicle = choices(free.map((v) => [v.id, `${v.plate} · ${v.model}`]));
    vehicle.setAttribute('aria-label', 'Vehicle to assign');
    const wanted = free.find((v) => v.id === a.vehicleId);
    if (wanted) vehicle.value = wanted.id;
    const decide = (approve) => post(`/v1/company/applications/${a.id}`, { approve, vehicleId: vehicle.value });
    return card(h2(a.driver.name), p(`Applied for “${a.terms.title}”`),
      ...signUpRows(a.driver.signUp),
      wanted ? row('Car they chose', `${wanted.plate} · ${wanted.model}`) : null,
      can.edit && a.driver.verified && a.terms.depositKobo ? p(`Approving records the ${naira(a.terms.depositKobo)} deposit as received.`, 'muted') : null,
      p(a.driver.verified ? 'Identity reviewed by Junction' : 'Waiting for Junction’s identity review', a.driver.verified ? 'muted' : 'warn'),
      a.screening ? p(`Junction screening: ${a.screening.verdict.replaceAll('_', ' ')}. ${a.screening.note}`, a.screening.verdict === 'recommended' ? 'muted' : 'warn') : null,
      !can.edit ? null : free.length ? vehicle : p('Add a free vehicle first.', 'warn'),
      can.edit && a.driver.verified && free.length ? button('Approve and assign vehicle', () => decide(true), 'primary') : null,
      can.edit ? button('Decline', () => decide(false)) : null);
  });
}

function drivers(d) {
  if (!d.drivers.length) return [empty('No drivers yet. Publish a plan and approve an application.')];
  return d.drivers.map((x) => {
    const c = x.contract;
    const pay = amount();
    const ref = el('input', { maxLength: 40 });
    const note = el('input', { maxLength: 500 });
    pay.setAttribute('aria-label', `Amount for ${x.name}`);
    ref.setAttribute('aria-label', `Payment reference for ${x.name}`);
    note.setAttribute('aria-label', `Note about ${x.name}`);
    pay.placeholder = 'Amount in naira';
    ref.placeholder = 'Payment reference';
    note.placeholder = 'Add a private note';
    return card(h2(`${x.name} · ${c.plate}`),
      p(`${c.status.toLowerCase()} · ${x.onTrip ? 'on a trip' : x.online ? 'online' : 'offline'} · ${x.trips} trips`, 'muted'),
      ...planTerms(c.terms),
      row('Charged so far', naira(c.chargedKobo)), row(c.terms.type === 'salary' ? 'Salary paid' : 'Received', naira(c.paidKobo)),
      row('Owed to you', naira(c.arrearsKobo)),
      c.toOwnKobo !== null ? row('Left before driver owns the car', naira(c.toOwnKobo)) : null,
      ...c.payments.map((y) => row(`${new Date(y.at).toLocaleDateString('en-NG')} · ${y.ref}`, naira(y.amountKobo))),
      ...(can.pay && c.status !== 'COMPLETED' ? [pay, ref] : []),
      can.pay && c.status !== 'COMPLETED' ? button('Record payment', () => post(`/v1/company/contracts/${c.contractId}/payments`, { amountKobo: kobo(pay), ref: ref.value })) : null,
      ...x.notes.map((n) => p(`Note: ${n.text}`, 'muted')),
      ...(can.edit ? [note, button('Save note', () => post('/v1/company/notes', { driverId: x.driverId, text: note.value }))] : []),
      c.status === 'ACTIVE' && can.edit ? button('End contract and take back vehicle', async () => {
        if (window.confirm(`End ${x.name}'s contract? They will go offline and the car becomes available.`)) await post(`/v1/company/contracts/${c.contractId}/end`);
      }, 'danger') : null);
  });
}

function safety(d) {
  return [
    ...(d.incidents.length ? d.incidents.map((i) => card(h2('SOS alert'),
      p(`${i.driverName} · raised by ${i.raisedBy} · ${new Date(i.at).toLocaleString('en-NG')} · ${i.status.toLowerCase()}`, i.status === 'OPEN' ? 'warn' : 'muted'))) : [empty('No alerts from your drivers.')]),
    ...d.tickets.map((t) => ticketCard(t, () => token, load, can.edit, can.edit)),
    ...d.disputes.map((x) => card(h2('Trip report'), p(`${x.driverName} · ${x.reason.replaceAll('_', ' ')} · from the ${x.raisedBy}`),
      p(`${x.status.toLowerCase()} · ${new Date(x.at).toLocaleString('en-NG')} · Junction decides these.`, 'muted'))),
  ];
}

// Built once, so polling never clears a chosen file or a half-typed name.
let settingsNode = null;
function settings(d) {
  settingsNode ??= el('div', {}, companyDetails(token, d.company, can.owner), ...(d.company.status === 'VERIFIED' ? [brandCard(d.company)] : []), documentsCard(token, can.edit), teamCard(token));
  return [settingsNode];
}

let managedData = null;
function managed() {
  const { agreement, statement, cars } = managedData;
  const current = agreement && ['REQUESTED', 'ACTIVE'].includes(agreement.status);
  const service = choices([['full', 'Manage my cars, drivers and daily operation'], ['recruitment', 'Only find and screen drivers for me']]);
  const note = el('input', { maxLength: 500 });
  const day = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
  const money = () => (agreement.service === 'full'
    ? [row('Our fee', `${agreement.feeBps / 100}% of money collected`), row('Insurance and repairs paid by', agreement.costsBy === 'owner' ? 'You' : 'Junction'),
      row('Collected from drivers', naira(statement.collectedKobo)), row('Our fee so far', naira(statement.feeKobo)), row('Costs charged to you', naira(statement.costsKobo)),
      row('Already paid to you', naira(statement.paidKobo)), row(statement.owedToOwnerKobo < 0 ? 'You owe Junction' : 'Junction owes you', naira(Math.abs(statement.owedToOwnerKobo))),
      row('You have paid Junction', naira(statement.receivedKobo)),
      ...statement.payments.map((x) => row(`Paid to you ${day(x.at)} · ${x.ref}`, naira(x.amountKobo))),
      ...statement.receipts.map((x) => row(`You paid ${day(x.at)} · ${x.ref}`, naira(x.amountKobo)))]
    : [row('Fee per driver placed', naira(agreement.placementFeeKobo)), row('Drivers placed', String(statement.driversPlaced)), row('You have paid Junction', naira(statement.receivedKobo)), row('You owe Junction', naira(statement.owedToJunctionKobo)),
      ...statement.receipts.map((x) => row(`You paid ${day(x.at)} · ${x.ref}`, naira(x.amountKobo)))]);
  return [
    !current && card(h2('Let our team run your fleet'),
      p('Full management: hand us your cars. We recruit drivers on drive-to-own or rent-to-drive, manage them, and arrange insurance and maintenance with our partners. Fees and who bears costs are agreed before we start.'),
      agreement?.status === 'DECLINED' ? p(`Your last request was declined: ${agreement.reason}`, 'warn') : null,
      ...(can.owner ? [...field('service', 'What you need', service), ...field('mnote', 'Anything we should know', note),
        button('Ask for this service', () => post('/v1/company/managed', { service: service.value, note: note.value }), 'primary')]
        : [p('Only the owner can ask for this.', 'muted')])),
    agreement?.status === 'REQUESTED' && card(p('Your request is with our team. We will confirm the terms.', 'warn')),
    agreement?.status === 'ACTIVE' && card(h2(agreement.service === 'full' ? 'We manage your fleet' : 'We recruit drivers for you'), ...money()),
    agreement?.status === 'ENDED' && statement && card(h2('Your ended agreement'), ...money()),
    ...cars.map((c) => card(h2(`${c.plate} · ${c.model}`),
      row('Driver', c.driver ?? 'being recruited'), row('Insurance', c.insured ? `until ${day(c.insuredUntil)}` : 'being arranged'),
      row('Odometer', `${c.odometerKm.toLocaleString('en-NG')} km`), row('Workshop', c.jobStatus ? c.jobStatus.toLowerCase().replaceAll('_', ' ') : 'no open job'),
      c.serviceOverdue ? p('Service due', 'warn') : null)),
  ];
}

// Trips by this company's drivers, fetched when the tab is opened.
function orders() {
  const box = el('div', {}, skeleton());
  api('/v1/company/orders', { token }).then((list) => {
    const done = list.filter((o) => o.state === 'COMPLETED');
    box.replaceChildren(
      stats([['Trips completed', done.length], ['Fares', naira(done.reduce((n, o) => n + o.fareKobo, 0))], ['Your commission', naira(done.reduce((n, o) => n + o.commissionKobo, 0))]]),
      ...(list.length ? list.map((o) => card(row(`${o.driverName} · ${o.plate}`, naira(o.fareKobo)),
        p(`${o.id} · ${o.mode} · ${o.km} km · ${o.state.toLowerCase().replaceAll('_', ' ')} · ${new Date(o.at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' })}`, 'muted')))
        : [card(p('No trips yet. They appear here once your drivers hold your cars and take work.', 'muted'))]));
  }).catch((e) => box.replaceChildren(p(e.message, 'error')));
  return [box];
}

function wallet() {
  const box = el('div', {}, skeleton());
  const draw = () => walletCard(token, draw).then((node) => box.replaceChildren(node)).catch((e) => box.replaceChildren(p(e.message, 'error')));
  draw();
  return [box];
}

const PAGES = { Wallet: wallet, Orders: orders, 'Managed by Junction': managed, Settings: settings, Overview: overview, Vehicles: vehicles, Plans: plans, Campaigns: campaigns, Applications: applications, Drivers: drivers, 'Safety and support': safety };

async function load() {
  const d = await api('/v1/company/dashboard', { token });
  if (tab === 'Managed by Junction') managedData = await api('/v1/company/managed', { token });
  Object.assign(can, { owner: d.you === 'owner', edit: ['owner', 'manager'].includes(d.you), pay: ['owner', 'finance'].includes(d.you) });
  render(d.company.status !== 'VERIFIED' ? `wait:${d.company.status}` : tab === 'Settings' ? 'settings' : `${tab}:${JSON.stringify(d)}:${tab === 'Managed by Junction' ? JSON.stringify(managedData) : ''}`, () => {
    const nav = el('nav', { className: 'tabs' }, ...TABS.map((name) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => { tab = name; load(); } });
      b.setAttribute('aria-pressed', String(name === tab));
      if (name === TABS[0] && tab !== name) backStep(b);
      if (name === 'Settings') b.onclick = () => { settingsNode = null; tab = name; load(); };
      return b;
    }));
    const c = d.company;
    if (c.status !== 'VERIFIED') {
      return [card(h2(c.name), p(c.status === 'PENDING' ? 'Upload your documents below. You can add vehicles once we have verified you.' : `Not approved: ${c.reason}`, 'warn')), settings(d)[0], button('Sign out', signOut)];
    }
    // Settings keeps one node between redraws; the other tabs lay their cards out side by side.
    const page = PAGES[tab](d).filter(Boolean);
    return [el('div', { className: 'who' }, el('h2', { textContent: c.name }), el('span', { className: 'badge approved', textContent: 'Verified' })), nav,
      ...(tab === 'Settings' ? page : tab === 'Overview' ? page : [board(...page)]), button('Sign out', signOut)];
  });
}

async function poll() {
  // Do not redraw while someone is filling in a form.
  const typing = document.activeElement?.matches('input, select');
  if (token && !typing) {
    try { await load(); } catch (e) {
      if (e.status === 401 || e.status === 404) { token = null; localStorage.removeItem('company'); askSignIn(); }
      else $('error').textContent = e.message;
    }
  }
  setTimeout(poll, 4000);
}

if (token) $('extra').replaceChildren(assistantPanel(() => token));
else askSignIn();
poll();
