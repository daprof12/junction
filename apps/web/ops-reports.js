// How the business is doing, beside the same number of days before.
import { api, button, el, h2, naira, p } from '/common.js';
import { columns, lengths } from '/charts.js';
import { downloadCsv } from '/widgets.js';
import { day, tiles } from '/ops-ui.js';

const PERIODS = [[7, '7 days'], [30, '30 days'], [91, '13 weeks']];
const PAID = { cash: 'Cash', transfer: 'Bank transfer', wallet: 'Junction wallet' };
let days = 30; // kept while the desk is open

// "Up 12% on the 30 days before". Nothing to compare with says so.
const against = (now, before, tail) => {
  if (!before) return now ? 'None in the days before' : 'No change';
  const change = Math.round(((now - before) / before) * 100);
  return change ? `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}% on the ${tail} before` : `Same as the ${tail} before`;
};
const short = (at) => new Date(at).toLocaleDateString('en-NG', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);

export async function reportsScreen(token, actions) {
  const root = el('div');
  const bar = el('div', { className: 'segment three period' }, ...PERIODS.map(([n, label]) => el('button', { type: 'button', textContent: label, onclick: () => { days = n; draw().catch((e) => root.replaceChildren(p(e.message, 'warn'))); } })));
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Period');

  const panel = (title, ...nodes) => el('section', { className: 'panel' }, h2(title), ...nodes);
  const counted = (title, rows, whenEmpty, name = (x) => x) => panel(title, rows.length ? lengths(rows.map((r) => [name(r.label), r.count, String(r.count)])) : p(whenEmpty, 'muted'));

  async function draw() {
    for (const [i, b] of [...bar.children].entries()) b.setAttribute('aria-pressed', String(PERIODS[i][0] === days));
    const r = await api(`/v1/admin/reports?days=${days}`, { token });
    const tail = PERIODS.find(([n]) => n === days)[1];
    const vs = (key) => against(r.now[key], r.before[key], tail);
    // Thirteen weeks are drawn a week at a time, so each column stays wide enough to read.
    const size = days > 31 ? 7 : 1;
    const steps = Array.from({ length: r.byDay.length / size }, (_, i) => r.byDay.slice(i * size, (i + 1) * size));
    const points = (key, lines) => steps.map((part) => ({
      name: short(part[0].at), title: size > 1 ? `Week from ${short(part[0].at)}` : short(part[0].at), value: sum(part, key), lines: lines(part),
    }));
    const { completed, cancelled, noDriver } = r.ends;
    const joined = r.now.riders + r.now.drivers + r.now.companies;

    const top = tiles([
        { label: 'Completed trips', value: r.now.completed, icon: 'Trips', sub: vs('completed') },
        { label: 'Fares', value: naira(r.now.faresKobo), icon: 'Wallet', sub: vs('faresKobo') },
        { label: 'Our fees', value: naira(r.now.feesKobo), icon: 'Earnings', sub: vs('feesKobo') },
        { label: 'Bookings completed', value: r.now.donePct === null ? 'None yet' : `${r.now.donePct}%`, icon: 'check', sub: r.before.donePct === null ? '' : `${r.before.donePct}% before` },
        { label: 'Time to get a driver', value: r.now.waitSec === null ? 'None yet' : r.now.waitSec < 90 ? `${r.now.waitSec} s` : `${Math.round(r.now.waitSec / 60)} min`, icon: 'car', sub: 'On average, after booking' },
        { label: 'New accounts', value: joined, icon: 'people', sub: `${r.now.riders} passengers, ${r.now.drivers} drivers, ${r.now.companies} companies` },
    ]);
    top.classList.add('six');
    root.replaceChildren(top,
      el('div', { className: 'panels' },
        panel(size > 1 ? 'Fares each week' : 'Fares each day', columns(points('faresKobo', (x) => [['trips', String(sum(x, 'trips'))], ['our fees', naira(sum(x, 'feesKobo'))]]), size > 1 ? 'Fares each week' : 'Fares each day')),
        panel(size > 1 ? 'Completed trips each week' : 'Completed trips each day', columns(points('trips', (x) => [['fares', naira(sum(x, 'faresKobo'))]]), size > 1 ? 'Completed trips each week' : 'Completed trips each day', { count: true })),
        panel('How bookings ended', completed + cancelled + noDriver ? lengths([['Completed', completed, String(completed)], ['Cancelled', cancelled, String(cancelled)], ['No driver found', noDriver, String(noDriver)]]) : p('No bookings in this period.', 'muted')),
        panel('Vehicle types', r.types.length ? lengths(r.types.map((t) => [t.label, t.faresKobo, naira(t.faresKobo), `${t.trips} ${t.trips === 1 ? 'trip' : 'trips'}`])) : p('No completed trips in this period.', 'muted')),
        counted('Busiest pickup areas', r.places, 'No bookings in this period.'),
        counted('How people paid', r.paidBy, 'No completed trips in this period.', (x) => PAID[x] ?? x),
        counted('Why trips were cancelled', r.reasons, 'Nobody gave a reason in this period.'),
        counted('Who drove', r.operators, 'No completed trips in this period.')));

    actions(button('Download (CSV)', () => downloadCsv(`Junction report ${tail}.csv`, [
      ['Day', 'Completed trips', 'Fares (naira)', 'Our fees (naira)'],
      ...r.byDay.map((x) => [day(x.at).replaceAll('\u00a0', ' '), x.trips, x.faresKobo / 100, x.feesKobo / 100]),
    ])));
  }
  await draw();
  return el('div', {}, bar, root);
}
