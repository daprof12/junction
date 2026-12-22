// What an owner offers drivers: the work plans they apply to, and bonuses on top.
import { ask } from '/confirm.js';
import { board, button, card, el, empty, h2, modal, naira, p, row } from '/common.js';
import { termsLink } from '/plans.js';
import { choices, field, planTerms } from '/widgets.js';
import { ARRANGEMENTS, nameOf, pick } from '/company-signup.js';
import { amount, app, badge, confirmBox, day, heading, item, kobo, need, refresh, send, words } from '/company-core.js';

// ---- offers (work plans) ----
const PLAN_NAMES = [...ARRANGEMENTS.slice(1), ['other', 'Other offer', 'Describe your own arrangement.']];

export function newPlan() {
  const box = modal('New offer', refresh);
  const plan = { type: app.data.company.arrangement || '', title: '', description: '' };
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
        app.tab = 'Drivers';
        app.view = 'Offers';
        box.close();
      }, 'primary'), box.act('Back', wordsStep, 'link'));
  }

  typeStep();
}

export function offers(d) {
  return [
    heading('Offers to drivers', app.can.edit ? button('Create an offer', () => newPlan(), 'primary') : null),
    d.plans.length ? board(...d.plans.map((plan) => item(plan.title, plan.description, badge(plan.open ? 'Open' : 'Closed', plan.open ? 'approved' : ''), ...planTerms(plan),
      plan.open && app.can.edit ? button('Close to new applications', () => confirmBox('Close this offer?', 'Drivers can no longer apply. Signed contracts keep their terms.',
        () => send(`/v1/company/plans/${plan.id}/close`), 'Close offer'), 'danger') : null)))
      : empty('No offers yet. Drivers can only apply once you publish one.'),
  ];
}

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
      if (!(await ask({ title: `Did you pay ${a.driverName}?`, danger: false, glyph: 'Wallet', text: 'They are told the bonus is paid.', facts: [['Amount', naira(a.amountKobo)], ['Reference', ref.value.trim()]], yes: 'Yes, paid', no: 'Not yet' }))) return;
      await send(`/v1/company/awards/${a.id}/pay`, { ref: ref.value.trim() });
      box.close();
    }, 'primary'));
}

export function bonuses(d) {
  const unpaid = d.awards.filter((a) => !a.paidAt);
  return [
    heading('Bonuses', app.can.edit ? button('Create a bonus', newBonus, 'primary') : null),
    unpaid.length ? card(h2('Earned, not yet paid'), ...unpaid.map((a) => el('div', {}, row(`${a.driverName} · ${a.campaignName}`, naira(a.amountKobo)),
      app.can.pay ? button('Pay', () => payAward(a)) : null))) : null,
    d.campaigns.length ? board(...d.campaigns.map((c) => item(c.name, naira(c.rewardKobo) + (c.rewardType === 'target' ? ` for ${c.targetTrips} trips` : ' per trip'),
      badge(words(c.status), c.status === 'ACTIVE' ? 'approved' : ''), row('Spent of budget', `${naira(c.spentKobo)} of ${naira(c.budgetKobo)}`),
      c.status === 'ACTIVE' && app.can.edit ? button('Stop bonus', () => confirmBox('Stop this bonus?', 'No new rewards are earned. Rewards already earned stay owed.',
        () => send(`/v1/company/campaigns/${c.id}/stop`), 'Stop bonus'), 'danger') : null)))
      : empty('No bonuses. They are optional rewards for your drivers.'),
  ];
}
