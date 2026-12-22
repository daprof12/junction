// Trip history for passengers and drivers: filters, trips by day, and one trip with its money and timeline.
import { api, backStep, button, card, el, empty, h2, modal, naira, p, row } from '/common.js';
import { fill, ratingCard } from '/account.js';
import { split } from '/charts.js';

const ZONE = { timeZone: 'Africa/Lagos' };
const when = (t) => new Date(t).toLocaleString('en-NG', { ...ZONE, dateStyle: 'medium', timeStyle: 'short' });
const time = (t) => new Date(t).toLocaleTimeString('en-NG', { ...ZONE, timeStyle: 'short' });
const dayKey = (t) => new Date(t).toLocaleDateString('en-CA', ZONE);
const dayName = (t) => {
  if (dayKey(t) === dayKey(Date.now())) return 'Today';
  if (dayKey(t) === dayKey(Date.now() - 86_400_000)) return 'Yesterday';
  return new Date(t).toLocaleDateString('en-NG', { ...ZONE, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
};
const STATES = {
  SEARCHING: 'Searching', ACCEPTED: 'Accepted', ARRIVED: 'At pickup', IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed', CANCELLED: 'Cancelled', NO_DRIVER: 'No driver found',
};
const EVENTS = { ...STATES, created: 'Requested', price_raised: 'Price raised', sos: 'SOS raised', IN_PROGRESS: 'Trip started', ARRIVED: 'Driver arrived' };
const PAID = { cash: 'Cash', wallet: 'Wallet', card: 'Card', transfer: 'Bank transfer' };
const REASONS = [['overcharged', 'I was charged wrongly'], ['wrong_route', 'Wrong route'], ['behaviour', 'Behaviour'], ['safety', 'Safety problem'], ['lost_item', 'Lost item'], ['damaged_package', 'Damaged package'], ['not_paid', 'I was not paid'], ['co_passenger', 'Another passenger'], ['other', 'Something else']];
const tone = { COMPLETED: 'approved', CANCELLED: 'bad', NO_DRIVER: 'bad' };
const badge = (state) => el('span', { className: `badge ${tone[state] ?? 'pending'}`, textContent: STATES[state] });

// Where a fare goes. The same part always has the same colour, here and on the Earnings page.
export const moneyParts = (x) => [
  { key: 1, label: 'You keep', value: x.netKobo }, { key: 2, label: 'Junction’s fee', value: x.junctionKobo }, { key: 3, label: 'Partner share', value: x.partnerKobo },
  { key: 4, label: 'Government levy', value: x.levyKobo }, { key: 5, label: 'Company share', value: x.companyKobo },
];

const route = (t) => el('div', { className: 'route' }, el('span', { textContent: t.from }), el('span', { textContent: t.to }));

function disputeForm(token, orderId, done) {
  const title = 'Report a problem with this trip';
  return button(title, () => {
    const reason = el('select', {}, ...REASONS.map(([value, textContent]) => el('option', { value, textContent })));
    reason.setAttribute('aria-label', 'Reason');
    const details = el('textarea', { maxLength: 1000, rows: 3, placeholder: 'What happened?' });
    details.setAttribute('aria-label', 'What happened');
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
  window.scrollTo(0, 0);
  await fill(box, async () => {
    const t = await api(`/v1/me/trips/${orderId}`, { token });
    const s = t.split;
    return [
      backStep(Object.assign(button('All trips', back), { hidden: true })),
      card(el('div', { className: 'itemhead' }, el('span', { className: 'muted', textContent: when(t.at) }), badge(t.state)),
        el('div', { className: 'money', textContent: naira(t.netKobo ?? t.fareKobo) }), s ? p('You keep', 'muted') : null, route(t),
        row('Distance', `${t.km} km`), row('Fare', naira(t.fareKobo)), row('Paid by', PAID[t.payment] ?? t.payment),
        t.mode === 'delivery' ? row('Kind', 'Delivery') : null,
        t.driverName ? row('Driver', `${t.driverName} · ${t.plate}`) : null,
        t.cancelFeeKobo ? row('Cancellation fee', naira(t.cancelFeeKobo)) : null,
        t.parcel ? row('Package', t.parcel.description) : null,
        t.myStars ? row('Your rating', '★'.repeat(t.myStars)) : null),
      s ? card(h2('Where the fare went'), split(moneyParts({ netKobo: t.netKobo, junctionKobo: s.platform, partnerKobo: s.supplyPartner + s.demandPartner, levyKobo: s.levy, companyKobo: s.companyShare }), 'Where the fare went'),
        t.payment === 'cash' ? p('You collected this fare in cash. The fees came out of your wallet.', 'muted') : null) : null,
      t.canRate ? ratingCard(token, orderId, 'Rate this trip', again) : null,
      card(h2('Timeline'), el('ol', { className: 'timeline' }, ...t.timeline.map((e) => el('li', {}, el('strong', { textContent: EVENTS[e.type] ?? e.type }), el('span', { className: 'muted', textContent: ` ${time(e.at)}` }))))),
      t.dispute ? card(h2('Your report'), p(`Status: ${t.dispute.status.toLowerCase()}`, t.dispute.status === 'OPEN' ? 'warn' : ''), t.dispute.note ? p(t.dispute.note) : null) : null,
      t.canDispute ? disputeForm(token, orderId, again) : null,
    ];
  });
}

const KINDS = [['All', () => true], ['Completed', (t) => t.state === 'COMPLETED'], ['Cancelled', (t) => ['CANCELLED', 'NO_DRIVER'].includes(t.state)], ['Deliveries', (t) => t.mode === 'delivery'], ['Reported', (t) => !!t.disputeStatus]];
// Kept while the app is open, so coming back from a trip shows the same list.
const filter = { kind: 'All', text: '', days: '' };

export async function tripsPage(box, token) {
  const back = () => tripsPage(box, token);
  await fill(box, async () => {
    const trips = await api('/v1/me/trips', { token });
    const title = el('h1', { textContent: 'Trips' });
    if (!trips.length) return [title, empty('No trips yet. Your trips and receipts will show here.')];
    const search = el('input', { type: 'search', value: filter.text, maxLength: 40, placeholder: 'Search a place, driver or plate' });
    search.setAttribute('aria-label', 'Search trips');
    const period = el('select', {}, ...[['', 'Any time'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']].map(([value, textContent]) => el('option', { value, textContent })));
    period.setAttribute('aria-label', 'Period');
    period.value = filter.days;
    const chips = el('div', { className: 'chips' });
    const list = el('div', { className: 'daylist' });
    let shown = 20;

    const line = (t) => el('button', { type: 'button', className: 'option', onclick: () => tripDetail(box, token, t.id, back) },
      el('span', {}, el('strong', { textContent: `${t.from} → ${t.to}` }),
        el('span', { className: 'muted', textContent: [time(t.at), `${t.km} km`, t.mode === 'delivery' ? 'Delivery' : '', t.state === 'COMPLETED' ? PAID[t.payment] ?? t.payment : STATES[t.state], t.disputeStatus ? `Report ${t.disputeStatus.toLowerCase()}` : ''].filter(Boolean).join(' · ') })),
      el('strong', { className: t.state === 'COMPLETED' ? '' : 'muted', textContent: naira(t.state === 'COMPLETED' ? t.netKobo ?? t.fareKobo : t.cancelFeeKobo ?? 0) }));

    function draw() {
      const words = filter.text.trim().toLowerCase();
      const base = trips.filter((t) => (!filter.days || t.at >= Date.now() - filter.days * 86_400_000)
        && (!words || [t.from, t.to, t.driverName, t.plate].join(' ').toLowerCase().includes(words)));
      chips.replaceChildren(...KINDS.map(([name, test]) => {
        const count = base.filter(test).length;
        if (!count && !['All', filter.kind].includes(name)) return null;
        const b = el('button', { type: 'button', className: 'chip', textContent: `${name} (${count})`, onclick: () => { filter.kind = name; shown = 20; draw(); } });
        b.setAttribute('aria-pressed', String(filter.kind === name));
        return b;
      }).filter(Boolean));
      const found = base.filter(KINDS.find(([name]) => name === filter.kind)[1]);
      const days = new Map();
      for (const t of found.slice(0, shown)) days.set(dayKey(t.at), [...(days.get(dayKey(t.at)) ?? []), t]);
      list.replaceChildren(...(found.length ? [...days].flatMap(([key, some]) => {
        // The day's total counts every trip that day which matches, not only the ones on screen.
        const total = found.filter((t) => t.state === 'COMPLETED' && dayKey(t.at) === key).reduce((n, t) => n + (t.netKobo ?? t.fareKobo), 0);
        return [el('h3', {}, el('span', { textContent: dayName(some[0].at) }), el('span', { textContent: total ? naira(total) : '' })), ...some.map(line)];
      }) : [empty('Nothing matches. Try another search or filter.')]),
      ...(found.length > shown ? [button('Show more', () => { shown += 20; draw(); })] : []));
    }
    const change = () => {
      Object.assign(filter, { text: search.value, days: period.value });
      shown = 20;
      draw();
    };
    search.oninput = change;
    period.onchange = change;
    draw();
    return [title, el('div', { className: 'filters' }, search, period), chips, list,
      trips.length === 200 ? p('Showing your last 200 trips.', 'muted') : null];
  });
}
