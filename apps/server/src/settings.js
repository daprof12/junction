// The platform settings the team can change from the desk while the server runs. Each has a
// limit, a permission and a default. Every change is checked whole, then logged as old → new.
import { AppError, CLASSES, RULES } from './domain.js';

const toggle = (label, value, hint = '') => ({ kind: 'switch', label, value, hint });
const number = (label, value, min, max, unit, hint = '') => ({ kind: 'number', label, value, min, max, unit, hint });
const money = (label, value, max, hint = '') => ({ kind: 'money', label, value, min: 0, max, hint }); // kobo
const text = (label, max, hint = '', extra = {}) => ({ kind: 'text', label, value: '', max, hint, ...extra });

export const SECTIONS = {
  general: {
    label: 'Business details', area: 'settings', note: 'Who to contact. People see this under Contact support.',
    fields: {
      supportPhone: text('Support phone', 20, '', { check: 'phone' }),
      supportWhatsapp: text('WhatsApp number', 20, '', { check: 'phone' }),
      supportEmail: text('Support email', 80, '', { check: 'email' }),
      supportHours: text('Opening hours', 60, 'For example: every day, 6:00 to 22:00'),
      address: text('Office address', 120),
      regNo: text('CAC number', 20),
    },
  },
  payments: {
    label: 'Payments', area: 'money', why: true, note: 'How people pay, add money and are paid out.',
    groups: [
      ['Ways to pay for a trip', ['cashOn', 'transferOn', 'walletOn']],
      ['Account people pay into', ['bankName', 'bankNumber', 'bankAccount']],
      ['Adding money', ['topUpOn', 'topUpMinKobo', 'topUpMaxKobo']],
      ['Withdrawals', ['withdrawOn', 'withdrawMinKobo', 'withdrawMaxKobo', 'withdrawDayKobo']],
      ['Commission and debt', ['companyFeeBps', 'limitKobo']],
      ['Safety for our money', ['secondPersonKobo']],
    ],
    fields: {
      cashOn: toggle('Cash', true), transferOn: toggle('Bank transfer to the driver', true), walletOn: toggle('Junction wallet', true),
      bankName: text('Bank', 40), bankNumber: text('Account number', 10, '10 digits', { check: 'account' }), bankAccount: text('Account name', 60),
      topUpOn: toggle('People can add money', true), topUpMinKobo: money('Least at a time', 10_000, 100_000_000), topUpMaxKobo: money('Most at a time', 100_000_000, 10_000_000_000),
      withdrawOn: toggle('People can withdraw', true, 'Switch off to stop new requests. Requests already made can still be paid.'),
      withdrawMinKobo: money('Least at a time', 10_000, 100_000_000), withdrawMaxKobo: money('Most at a time', 0, 10_000_000_000, '0 means no limit'),
      withdrawDayKobo: money('Most in 24 hours for one person', 0, 10_000_000_000, '0 means no limit'),
      companyFeeBps: { kind: 'percent', label: 'Commission from companies and car owners', value: 500, min: 0, max: 3000, hint: 'Commission from drivers is under Pricing.' },
      limitKobo: money('Most a driver may owe before they cannot go online', 0, 100_000_000, '0 means no limit'),
      secondPersonKobo: money('Ask a second person from', 0, 10_000_000_000, 'Payouts, payments and corrections of this amount or more need two different team members. 0 switches it off.'),
    },
  },
  trips: {
    label: 'Trips and matching', area: 'settings', why: true, note: 'What can be booked, and how drivers are found.',
    groups: [
      ['Bookings', ['bookingsOn', 'pausedText']],
      ['Services', ['rideOn', 'sharedOn', 'deliveryOn', 'classes']],
      ['Finding a driver', ['offerSec', 'searchMin', 'radiusKm', 'maxTripKm']],
      ['Price offers and cancelling', ['offerMinPct', 'offerMaxPct', 'cancelFreeMin']],
    ],
    fields: {
      bookingsOn: toggle('Take new bookings', true, 'Switch off in an emergency. Trips already booked carry on.'),
      pausedText: { ...text('What passengers read while bookings are off', 120), value: 'We are not taking bookings right now. Please try again soon.' },
      rideOn: toggle('Rides', true), sharedOn: toggle('Shared rides', true), deliveryOn: toggle('Deliveries', true),
      classes: { kind: 'list', label: 'Vehicle types people can book', value: Object.keys(CLASSES), options: Object.entries(CLASSES).map(([id, c]) => [id, c.label]) },
      offerSec: number('Time a driver has to answer', RULES.offerMs / 1000, 10, 60, 'seconds'),
      searchMin: number('Keep looking for a driver for', RULES.searchMs / 60_000, 1, 10, 'minutes'),
      radiusKm: number('Look for drivers within', RULES.radiiKm.at(-1), 2, 30, 'km', 'Nearest drivers are asked first.'),
      maxTripKm: number('Longest trip', RULES.maxTripKm, 10, 300, 'km'),
      offerMinPct: number('Lowest price a passenger may offer', RULES.offerMinPct, 50, 100, '% of our price'),
      offerMaxPct: number('Highest price a passenger may offer', RULES.offerMaxPct, 100, 300, '% of our price'),
      cancelFreeMin: number('Free cancelling after a driver accepts', RULES.cancelFreeMs / 60_000, 0, 30, 'minutes', 'The fee after that is under Pricing.'),
    },
  },
  signups: {
    label: 'Sign-ups and documents', area: 'settings', why: true, note: 'Who can join, and what they must upload first.',
    groups: [
      ['New accounts', ['riderOn', 'driverOn', 'companyOn']],
      ['Extra documents', ['roadworthiness', 'addressProof', 'warnDays']],
    ],
    fields: {
      riderOn: toggle('Passengers can join', true, 'People who already have an account can always sign in.'),
      driverOn: toggle('Drivers can join', true), companyOn: toggle('Companies and car owners can join', true),
      roadworthiness: toggle('Drivers with their own car must have a roadworthiness certificate', false, 'Anyone without one cannot go online until it is approved.'),
      addressProof: toggle('Companies must send proof of address', false, 'Anyone without it cannot take on drivers until it is approved.'),
      warnDays: number('Warn before a document runs out', 30, 7, 90, 'days'),
    },
  },
  safety: {
    label: 'Safety', area: 'settings', why: true, note: 'Numbers people call when something is wrong.',
    fields: {
      emergency: { ...text('Emergency number', 15, 'The number behind every “Call” button in an SOS. 112 works across Nigeria.', { check: 'emergency' }), value: '112' },
      safetyPhone: text('Our safety line', 20, 'Shown to people who send an SOS. Leave empty if nobody answers it day and night.', { check: 'phone' }),
      policeName: text('Police contact', 60, 'Shown to our team when they hand a case to the police.'),
      policePhone: text('Police contact’s phone', 20, '', { check: 'phone' }),
    },
  },
  notice: {
    label: 'Notice to users', area: 'messages', note: 'A short notice at the top of the app, for example about a holiday or a flood.',
    fields: {
      noticeOn: toggle('Show the notice', false),
      noticeText: text('Notice', 160),
      noticeFor: { kind: 'list', label: 'Who sees it', value: ['rider', 'driver', 'company'], options: [['rider', 'Passengers'], ['driver', 'Drivers'], ['company', 'Companies and car owners']] },
      noticeUntil: { kind: 'date', label: 'Last day', value: '', hint: 'Empty means until you switch it off.' },
    },
  },
  security: {
    label: 'Desk security', area: 'staff', why: true, note: 'How long our own team stays signed in here.',
    fields: {
      deskHours: number('Sign in again after', 24, 1, 720, 'hours', 'Everyone on the team, however busy they are.'),
      idleMin: number('Sign out a desk nobody is using after', 0, 0, 240, 'minutes', '0 means never. Keep it at 0 on a screen that watches for SOS alerts.'),
      keyDays: number('An access key works for', 0, 0, 365, 'days', '0 means it does not run out. The owner key never does.'),
    },
  },
};
const FIELDS = Object.fromEntries(Object.values(SECTIONS).flatMap((s) => Object.entries(s.fields)));
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG')}`;

// How a value reads on screen and in the audit log.
export function shown(key, value) {
  const f = FIELDS[key];
  if (f.kind === 'switch') return value ? 'On' : 'Off';
  if (f.kind === 'money') return naira(value);
  if (f.kind === 'percent') return `${value / 100}%`;
  if (f.kind === 'number') return `${value} ${f.unit}`;
  if (f.kind === 'list') return f.options.filter(([id]) => value.includes(id)).map(([, label]) => label).join(', ') || 'None';
  return value || 'Empty';
}

const CHECKS = {
  phone: [/^\+?[\d ]{7,20}$/, 'must be a phone number'],
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'must be an email address'],
  account: [/^\d{10}$/, 'must have 10 digits'],
  emergency: [/^\+?\d{3,15}$/, 'must be a number people can call'],
};

function clean(key, value) {
  const f = FIELDS[key];
  const bad = (what) => new AppError(400, 'out_of_range', `“${f.label}” ${what}`);
  if (f.kind === 'switch') {
    if (typeof value !== 'boolean') throw bad('must be on or off');
    return value;
  }
  if (['number', 'money', 'percent'].includes(f.kind)) {
    if (!Number.isInteger(value) || value < f.min || value > f.max) throw bad(`must be from ${shown(key, f.min)} to ${shown(key, f.max)}`);
    return value;
  }
  if (f.kind === 'list') {
    const chosen = Array.isArray(value) ? f.options.map(([id]) => id).filter((id) => value.includes(id)) : [];
    if (!chosen.length) throw bad('needs at least one choice');
    return chosen;
  }
  const s = String(value ?? '').trim().slice(0, f.max ?? 10);
  if (f.kind === 'date') {
    if (s && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s)))) throw bad('must be a date');
    return s;
  }
  if (s && f.check && !CHECKS[f.check][0].test(s)) throw bad(CHECKS[f.check][1]);
  if (!s && f.check === 'emergency') throw bad(CHECKS.emergency[1]);
  return s;
}

const IN_WALLET = ['limitKobo', 'companyFeeBps']; // kept with the wallet, where they always were

export class Settings {
  #saved = {};

  constructor(platform, { wallet, documents, accounts, staff }) {
    Object.assign(this, { platform, wallet, documents, accounts, staff });
    this.changed = {}; // section -> { by, at }
    platform.mayBook = (what, vehicleClass) => this.#mayBook(what, vehicleClass);
    platform.mayPayBy = (way) => this.get(`${way}On`);
    accounts.mayJoin = (role) => this.#mayJoin(role);
    wallet.rules = { get: (key) => this.get(key) };
    staff.keyDays = () => this.get('keyDays');
    this.#apply();
  }

  // What the store keeps: only what was changed from the defaults.
  get saved() {
    return this.#saved;
  }

  set saved(values) {
    this.#saved = Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => Object.hasOwn(FIELDS, key)));
    this.#apply();
  }

  get(key) {
    if (IN_WALLET.includes(key)) return this.wallet[key];
    return this.#saved[key] ?? FIELDS[key].value;
  }

  // Hands the values to the parts that use them.
  #apply() {
    const g = (key) => this.get(key);
    const widest = g('radiusKm');
    Object.assign(this.platform.rules, {
      offerMs: g('offerSec') * 1000, searchMs: g('searchMin') * 60_000, radiiKm: [widest / 4, widest / 2, widest], maxTripKm: g('maxTripKm'),
      offerMinPct: g('offerMinPct'), offerMaxPct: g('offerMaxPct'), cancelFreeMs: g('cancelFreeMin') * 60_000,
    });
    this.documents.warnDays = g('warnDays');
    this.documents.alsoNeeded = new Set([g('roadworthiness') && 'driver:roadworthiness', g('addressProof') && 'company:address_proof'].filter(Boolean));
  }

  #mayBook(what, vehicleClass) {
    const closed = (message) => new AppError(503, 'not_available', message);
    if (!this.get('bookingsOn')) throw closed(this.get('pausedText') || FIELDS.pausedText.value);
    const on = { ride: 'rideOn', shared: 'sharedOn', delivery: 'deliveryOn' }[what];
    if (on && !this.get(on)) throw closed({ ride: 'Rides are not available right now.', shared: 'Shared rides are not available right now.', delivery: 'Deliveries are not available right now.' }[what]);
    return !vehicleClass || this.get('classes').includes(vehicleClass);
  }

  #mayJoin(role) {
    if (this.get(`${role}On`) === false) throw new AppError(403, 'closed', 'We are not taking new accounts right now. Please try again later.');
  }

  // The part anyone may know, before signing in.
  public() {
    const g = (key) => this.get(key);
    const today = new Date(this.platform.now() + 3_600_000).toISOString().slice(0, 10);
    const showing = g('noticeOn') && g('noticeText') && (!g('noticeUntil') || today <= g('noticeUntil'));
    return {
      emergency: g('emergency'), safetyPhone: g('safetyPhone'),
      support: { phone: g('supportPhone'), whatsapp: g('supportWhatsapp'), email: g('supportEmail'), hours: g('supportHours'), address: g('address') },
      pay: ['cash', 'transfer', 'wallet'].filter((way) => g(`${way}On`)),
      services: { ride: g('rideOn'), share: g('sharedOn'), delivery: g('deliveryOn') },
      paused: g('bookingsOn') ? '' : g('pausedText') || FIELDS.pausedText.value,
      offer: { minPct: g('offerMinPct'), maxPct: g('offerMaxPct') }, cancelFreeMin: g('cancelFreeMin'),
      notice: showing ? { text: g('noticeText'), for: g('noticeFor') } : null,
    };
  }

  // The sections this person may open, with today's values and limits.
  board(areas) {
    return Object.entries(SECTIONS).filter(([, s]) => areas.includes(s.area)).map(([id, s]) => ({
      id, label: s.label, note: s.note, why: !!s.why, changed: this.changed[id] ?? null,
      groups: s.groups ?? [['', Object.keys(s.fields)]],
      fields: Object.fromEntries(Object.entries(s.fields).map(([key, f]) => [key, { ...f, standard: f.value, value: this.get(key) }])),
      ...(id === 'payments' && { payInto: this.wallet.payInto }),
    }));
  }

  save(id, { values, reason }, who) {
    const section = Object.hasOwn(SECTIONS, id) ? SECTIONS[id] : null;
    if (!section) throw new AppError(404, 'not_found', 'Unknown settings');
    if (!who.areas.includes(section.area)) throw new AppError(403, 'forbidden', 'Your role cannot change this');
    const next = {};
    for (const [key, value] of Object.entries(values && typeof values === 'object' ? values : {})) {
      if (!Object.hasOwn(section.fields, key)) throw new AppError(400, 'bad_setting', 'Unknown setting');
      const wanted = clean(key, value);
      if (JSON.stringify(wanted) !== JSON.stringify(this.get(key))) next[key] = wanted;
    }
    if (!Object.keys(next).length) throw new AppError(400, 'no_change', 'Nothing was changed');
    const why = String(reason ?? '').trim().slice(0, 200);
    if (section.why && !why) throw new AppError(400, 'missing_field', 'Say why you are making this change');
    this.#together(id, (key) => (key in next ? next[key] : this.get(key)));

    const changes = Object.entries(next).map(([key, value]) => `${FIELDS[key].label}: ${shown(key, this.get(key))} → ${shown(key, value)}`);
    if (id === 'payments') this.#saveMoney(next);
    this.#saved = { ...this.#saved, ...Object.fromEntries(Object.entries(next).filter(([key]) => !IN_WALLET.includes(key))) };
    this.changed = { ...this.changed, [id]: { by: who.name, at: this.platform.now() } };
    this.#apply();
    return { action: 'changed', kind: `${section.label.toLowerCase()} settings`, id: null, reason: why, detail: changes.join(', ') };
  }

  // Values that only make sense side by side.
  #together(id, get) {
    const refuse = (message) => { throw new AppError(400, 'bad_setting', message); };
    if (id === 'payments') {
      if (!['cashOn', 'transferOn', 'walletOn'].some(get)) refuse('Leave at least one way to pay for a trip');
      const bank = ['bankName', 'bankNumber', 'bankAccount'].filter((key) => get(key)).length;
      if (bank && bank < 3) refuse('Give the bank, the account number and the account name together');
      if (get('topUpMaxKobo') < get('topUpMinKobo')) refuse('The most people can add is below the least');
      if (get('withdrawMaxKobo') && get('withdrawMaxKobo') < get('withdrawMinKobo')) refuse('The most people can withdraw is below the least');
      if (get('withdrawDayKobo') && get('withdrawDayKobo') < get('withdrawMinKobo')) refuse('The daily limit is below the least people can withdraw');
    }
    if (id === 'trips' && !['rideOn', 'sharedOn', 'deliveryOn'].some(get)) refuse('Leave at least one service on. To stop everything, switch off new bookings.');
    if (id === 'notice' && get('noticeOn') && !get('noticeText')) refuse('Write the notice first');
  }

  #saveMoney(next) {
    const get = (key) => next[key] ?? this.get(key);
    const bank = 'bankName' in next || 'bankNumber' in next || 'bankAccount' in next;
    this.wallet.configure({
      limitKobo: get('limitKobo'), companyFeeBps: get('companyFeeBps'),
      payInto: bank ? (get('bankNumber') ? `${get('bankName')} ${get('bankNumber')}, ${get('bankAccount')}` : '') : this.wallet.payInto,
    });
  }
}
