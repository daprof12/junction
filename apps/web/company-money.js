// The owner's earnings for a period: what came in, where it went, and which cars and drivers brought it.
import { $, button, card, el, empty, h2, naira, p, row, skeleton, stats } from '/common.js';
import { columns, lengths, split } from '/charts.js';
import { downloadCsv } from '/widgets.js';
import { chips, count, get, pageHead } from '/company-core.js';

const ZONE = { timeZone: 'Africa/Lagos' };
const date = (t, options) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, ...options });
const RANGES = [['week', 'This week', 'the same days last week'], ['last_week', 'Last week', 'the week before'], ['month', 'Last 30 days', 'the 30 days before'], ['quarter', 'Last 13 weeks', 'the 13 weeks before']];
const TYPES = { rent_to_drive: 'Rent', drive_to_own: 'Drive to own', commission: 'Share of fares', salary: 'Salary', other: 'Other' };
// Kept while the app is open, so leaving the page and returning shows the same view.
const view = { range: 'month', tab: 'Overview' };

const weekly = (r) => r.step === 7;
const short = (r, x) => (r.points.length === 7 ? date(x.at, { weekday: 'short' }) : date(x.at, { day: 'numeric', month: 'short' }));
const long = (r, x) => (weekly(r) ? `${date(x.at, { day: 'numeric', month: 'short' })} – ${date(x.until, { day: 'numeric', month: 'short' })}` : date(x.at, { weekday: 'short', day: 'numeric', month: 'short' }));

// The same comparison on Home and here.
export function change(r) {
  const than = RANGES.find(([id]) => id === r.range)[2];
  const [is, was] = [r.total.receivedKobo, r.before.receivedKobo];
  if (!was) return p(is ? `Nothing was received in ${than}.` : 'Nothing received in this period yet.', 'muted');
  const by = Math.round(((is - was) / was) * 100);
  if (by > 200) return p(`▲ Up from ${naira(was)} in ${than}`, 'muted');
  return p(by === 0 ? `The same as ${than}` : `${by > 0 ? '▲' : '▼'} ${Math.abs(by)}% ${by > 0 ? 'more' : 'less'} than ${than} (${naira(was)})`, 'muted');
}
export const moneyChart = (r) => columns(r.points.map((x) => ({ name: short(r, x), title: long(r, x), value: x.receivedKobo, lines: [[x.trips === 1 ? 'trip' : 'trips', x.trips]], future: x.future })), weekly(r) ? 'Received each week' : 'Received each day');

const overview = (r) => {
  const t = r.total;
  const spent = t.feesKobo + t.costsKobo + t.salariesKobo + t.bonusesKobo + t.depositsKobo;
  const parts = [{ key: 1, label: 'Left for you', value: t.leftKobo }, { key: 2, label: 'Junction fees', value: t.feesKobo }, { key: 3, label: 'Insurance and repairs', value: t.costsKobo }, { key: 4, label: 'Salaries', value: t.salariesKobo }, { key: 5, label: 'Bonuses', value: t.bonusesKobo }, { key: 6, label: 'Deposits settled', value: t.depositsKobo }];
  const gap = t.dueKobo - t.receivedKobo;
  return [
    el('section', { className: 'hero' }, p('Received from drivers', 'muted'), el('div', { className: 'money', textContent: naira(t.receivedKobo) }), change(r)),
    el('div', { className: 'homegrid' }, card(h2(weekly(r) ? 'Received each week' : 'Received each day'), t.receivedKobo ? moneyChart(r) : empty('Payments you record will show here.')),
      card(h2('Where it went'), t.leftKobo < 0 ? el('div', {}, ...parts.slice(1).filter((x) => x.value).map((x) => row(x.label, naira(x.value))), row('Short by', naira(-t.leftKobo)))
        : spent || t.leftKobo ? split(parts, 'Where the money received went') : empty('Nothing to split yet.'))),
    card(h2('Due and received'), row('Fell due in this period', naira(t.dueKobo)), row('Received in this period', naira(t.receivedKobo)), row(gap > 0 ? 'Behind by' : 'Ahead by', naira(Math.abs(gap))),
        p('Rent, instalments, deposits and your share of fares. A late payment counts on the day it arrives.', 'muted')),
    stats([['Trips', t.trips], ['Fares your drivers took', naira(t.faresKobo)], ['Distance', `${t.km.toLocaleString('en-NG')} km`], ['Cars that earned', `${r.cars.filter((c) => c.receivedKobo).length} of ${r.cars.length}`]]),
  ];
};

const tableOf = (heads, rows, total) => {
  const tr = (tag, list) => el('tr', {}, ...list.map((text) => el(tag, { textContent: String(text) })));
  return el('div', { className: 'scroller', tabIndex: 0 }, el('table', { className: 'plain' }, el('thead', {}, tr('th', heads)), el('tbody', {}, ...rows.map((x) => tr('td', x))), total ? el('tfoot', {}, tr('td', total)) : null));
};

const byCar = (r) => {
  if (!r.cars.length) return [empty('Add a car and it will show here.')];
  const idle = r.cars.filter((c) => !c.heldDays && c.status === 'AVAILABLE');
  return [
    card(h2('Received from each car'), lengths(r.cars.map((c) => [`${c.plate} · ${c.model}`, c.receivedKobo, naira(c.receivedKobo), `with a driver ${c.heldDays} of ${count(r.days, 'day')}`]))),
    idle.length ? card(h2(`${count(idle.length, 'car')} without a driver all period`), p(`${idle.map((c) => c.plate).join(', ')}. Photos and an open offer bring applications.`, 'muted')) : null,
    card(h2('Compared'), tableOf(['Car', 'Due', 'Received', 'Trips', 'Fares'], r.cars.map((c) => [c.plate, naira(c.dueKobo), naira(c.receivedKobo), c.trips, naira(c.faresKobo)]))),
  ];
};

const byDriver = (r) => {
  if (!r.drivers.length) return [empty('No one held your cars in this period.')];
  const paying = r.drivers.filter((x) => x.type !== 'salary');
  return [
    paying.length ? card(h2('Received from each driver'), lengths(paying.map((x) => [`${x.name} · ${x.plate}`, x.receivedKobo, naira(x.receivedKobo), `${naira(x.dueKobo)} fell due`]))) : null,
    card(h2('Compared'), tableOf(['Driver', 'Car', 'Terms', 'Due', 'Received', 'Trips', 'Fares'], r.drivers.map((x) => [x.name, x.plate, TYPES[x.type], naira(x.dueKobo), naira(x.receivedKobo), x.trips, naira(x.faresKobo)]))),
  ];
};

const statement = (r) => {
  const t = r.total;
  const lines = r.points.filter((x) => x.receivedKobo || x.trips).reverse();
  const save = () => downloadCsv(`junction-cars-${r.range}.csv`, [
    [`${date(r.from, { dateStyle: 'medium' })} to ${date(r.to, { dateStyle: 'medium' })}`], [],
    [weekly(r) ? 'Week starting' : 'Day', 'Received', 'Trips'], ...r.points.filter((x) => !x.future).map((x) => [new Date(x.at).toLocaleDateString('en-CA', ZONE), x.receivedKobo / 100, x.trips]), [],
    ['Car', 'Days with a driver', 'Due', 'Received', 'Trips', 'Fares'], ...r.cars.map((c) => [c.plate, c.heldDays, c.dueKobo / 100, c.receivedKobo / 100, c.trips, c.faresKobo / 100]), [],
    ['Driver', 'Car', 'Due', 'Received', 'Trips', 'Fares'], ...r.drivers.map((x) => [x.name, x.plate, x.dueKobo / 100, x.receivedKobo / 100, x.trips, x.faresKobo / 100]), [],
    ['Received', t.receivedKobo / 100], ['Junction fees', -t.feesKobo / 100], ['Insurance and repairs', -t.costsKobo / 100], ['Salaries', -t.salariesKobo / 100], ['Bonuses', -t.bonusesKobo / 100], ['Deposits sent back or used for rent', -t.depositsKobo / 100], ['Left for you', t.leftKobo / 100]]);
  return [
    card(h2('Summary'), row('Received from drivers', naira(t.receivedKobo)), ...[['Junction fees', t.feesKobo], ['Insurance and repairs', t.costsKobo], ['Salaries', t.salariesKobo], ['Bonuses', t.bonusesKobo], ['Deposits sent back or used for rent', t.depositsKobo]].filter(([, v]) => v).map(([name, v]) => row(name, `− ${naira(v)}`)),
      row(t.leftKobo < 0 ? 'Short by' : 'Left for you', naira(Math.abs(t.leftKobo)))),
    card(h2(weekly(r) ? 'Week by week' : 'Day by day'), lines.length ? tableOf([weekly(r) ? 'Week' : 'Day', 'Trips', 'Received'], lines.map((x) => [long(r, x), x.trips, naira(x.receivedKobo)]), ['Total', t.trips, naira(t.receivedKobo)]) : empty('Nothing in this period yet.')),
    button('Download statement (CSV)', save)];
};

const TABS = { Overview: overview, 'By car': byCar, 'By driver': byDriver, Statement: statement };

export function earningsPage() {
  const body = el('div', { className: 'earnings' }, skeleton());
  let r = null;
  const draw = () => {
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.textContent === view.tab));
    if (r) body.replaceChildren(...TABS[view.tab](r).filter(Boolean));
  };
  const load = async () => {
    const asked = view.range;
    // The old figures stay, faded, until the new ones arrive.
    body.classList.add('stale');
    try {
      const next = await get(`/v1/company/report?range=${asked}`);
      if (view.range !== asked) return; // another period was chosen meanwhile
      r = next;
      draw();
    } catch (e) {
      $('error').textContent = e.message;
    }
    body.classList.remove('stale');
  };
  const tabs = el('nav', { className: 'tabs' }, ...Object.keys(TABS).map((name) => el('button', { type: 'button', textContent: name, onclick: () => { view.tab = name; draw(); } })));
  tabs.setAttribute('aria-label', 'Earnings');
  draw();
  load();
  return el('div', {}, pageHead('Earnings', 'What your cars brought in, and what is left after costs.'), chips('Period', RANGES.map(([id, text]) => [id, text]), view.range, (id) => { view.range = id; load(); }), tabs, body);
}
