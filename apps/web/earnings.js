// The driver's Earnings page: one period at a time, seen four ways.
import { $, api, button, card, el, empty, h2, naira, p, row, stats } from '/common.js';
import { fill } from '/account.js';
import { columns, lengths, split } from '/charts.js';
import { moneyParts } from '/trips.js';
import { downloadCsv } from '/widgets.js';

const ZONE = { timeZone: 'Africa/Lagos' };
const date = (t, options) => new Date(t).toLocaleDateString('en-NG', { ...ZONE, ...options });
const RANGES = [['week', 'This week', 'the same days last week'], ['last_week', 'Last week', 'the week before'], ['month', 'Last 30 days', 'the 30 days before'], ['quarter', 'Last 13 weeks', 'the 13 weeks before']];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const HOURS = ['12 am – 4 am', '4 am – 8 am', '8 am – 12 pm', '12 pm – 4 pm', '4 pm – 8 pm', '8 pm – 12 am'];
const trips = (n) => `${n} ${n === 1 ? 'trip' : 'trips'}`;
const each = (kobo, n) => (n ? naira(Math.round(kobo / n / 100) * 100) : '–');
// Kept while the app is open, so leaving the page and returning shows the same view.
const view = { range: 'week', tab: 'Overview' };

const weekly = (d) => d.step === 7;
const pointName = (d, x) => (weekly(d) ? `${date(x.at, { day: 'numeric', month: 'short' })} – ${date(x.until, { day: 'numeric', month: 'short' })}` : date(x.at, { weekday: 'short', day: 'numeric', month: 'short' }));

function change(d) {
  const was = d.before.netKobo;
  const than = RANGES.find(([id]) => id === d.range)[2];
  if (!was) return p(d.total.netKobo ? `You had no trips in ${than}.` : 'No trips in this period yet.', 'muted');
  const by = Math.round(((d.total.netKobo - was) / was) * 100);
  // Against a period with hardly any trips, a percentage says nothing.
  if (by > 200) return p(`▲ Up from ${naira(was)} in ${than}`, 'muted');
  return p(by === 0 ? `The same as ${than}` : `${by > 0 ? '▲' : '▼'} ${Math.abs(by)}% ${by > 0 ? 'more' : 'less'} than ${than} (${naira(was)})`, 'muted');
}

const overview = (d) => {
  const t = d.total;
  const left = t.netKobo - d.dueKobo;
  return [
    el('section', { className: 'hero' }, p('You kept, after fees', 'muted'), el('div', { className: 'money', textContent: naira(t.netKobo) }), change(d)),
    card(h2(weekly(d) ? 'What you kept each week' : 'What you kept each day'), t.trips ? columns(d.points.map((x) => ({
      name: d.points.length === 7 ? date(x.at, { weekday: 'short' }) : date(x.at, { day: 'numeric', month: 'short' }),
      title: pointName(d, x), value: x.netKobo, lines: [[x.trips === 1 ? 'trip' : 'trips', x.trips]], future: x.future,
    })), weekly(d) ? 'What you kept each week' : 'What you kept each day') : empty('Complete a trip and it will show here.')),
    stats([['Trips', t.trips], ['Kept per trip', each(t.netKobo, t.trips)], ['Kept per km', each(t.netKobo, t.km)], ['Days worked', t.days]]),
    d.dueKobo ? card(h2('After your car payments'), row('You kept', naira(t.netKobo)), row('Payments that fell due', `− ${naira(d.dueKobo)}`), row(left < 0 ? 'Short by' : 'Left for you', naira(Math.abs(left))),
      p('This compares what fell due in this period, whether or not you have paid it.', 'muted')) : null,
    t.bonusKobo ? card(row('Bonuses earned', naira(t.bonusKobo)), p('Your company pays bonuses separately. They are not in the figures above.', 'muted')) : null,
  ];
};

const money = (d) => {
  const t = d.total;
  if (!t.trips) return [empty('No trips in this period, so there is nothing to split.')];
  return [
    card(h2(`Where ${naira(t.faresKobo)} in fares went`), split(moneyParts(t), 'Where your fares went')),
    card(h2('How passengers paid'), lengths([['Cash', t.cashKobo, naira(t.cashKobo)], ['Wallet and other ways', t.faresKobo - t.cashKobo, naira(t.faresKobo - t.cashKobo)]]),
      p('Cash is already in your hand, so the fees on it come out of your wallet.', 'muted')),
  ];
};

const times = (d) => {
  if (!d.total.trips) return [empty('No trips in this period yet. Your best hours will show here.')];
  const best = d.hours.reduce((a, x) => (x.netKobo > a.netKobo ? x : a));
  const long = ['month', 'quarter'].includes(d.range);
  return [
    card(h2('By time of day'), p(`You kept the most between ${HOURS[best.from / 4].replace(' – ', ' and ')}.`, 'muted'), lengths(d.hours.map((x, i) => [HOURS[i], x.netKobo, naira(x.netKobo), trips(x.trips)]))),
    long ? card(h2('A usual day'), p('What you kept on average, on the days you worked.', 'muted'),
      lengths(d.weekdays.map((x) => [WEEKDAYS[x.day], x.days ? x.netKobo / x.days : 0, each(x.netKobo, x.days), x.days ? `${x.days} ${x.days === 1 ? 'day' : 'days'}` : 'Not worked'])))
      : p('Choose 30 days or 13 weeks to compare the days of the week.', 'muted'),
  ];
};

const statement = (d) => {
  const lines = d.points.filter((x) => x.trips).reverse();
  if (!lines.length) return [empty('No trips in this period yet.')];
  const cells = (name, x) => [name, x.trips, naira(x.faresKobo), naira(x.feesKobo + x.companyKobo), naira(x.netKobo)];
  const tr = (tag, list) => el('tr', {}, ...list.map((text) => el(tag, { textContent: String(text) })));
  const save = () => downloadCsv(`junction-earnings-${d.range}.csv`, [
    [weekly(d) ? 'Week starting' : 'Day', 'Trips', 'Distance (km)', 'Fares', 'Junction fee', 'Partner share', 'Government levy', 'Company share', 'You kept', 'Fares paid in cash', 'Bonuses'],
    ...d.points.filter((x) => !x.future).map((x) => [new Date(x.at).toLocaleDateString('en-CA', ZONE), x.trips, x.km, ...[x.faresKobo, x.junctionKobo, x.partnerKobo, x.levyKobo, x.companyKobo, x.netKobo, x.cashKobo, x.bonusKobo].map((k) => k / 100)])]);
  return [card(el('div', { className: 'scroller', tabIndex: 0 }, el('table', { className: 'plain' }, el('thead', {}, tr('th', [weekly(d) ? 'Week' : 'Day', 'Trips', 'Fares', 'Fees', 'Kept'])),
    el('tbody', {}, ...lines.map((x) => tr('td', cells(weekly(d) ? date(x.at, { day: 'numeric', month: 'short' }) : date(x.at, { weekday: 'short', day: 'numeric', month: 'short' }), x)))),
    el('tfoot', {}, tr('td', cells('Total', d.total)))))),
  button('Download statement (CSV)', save)];
};

const TABS = { Overview: overview, 'Where it goes': money, 'Best times': times, Statement: statement };

export async function earningsPage(box, token) {
  await fill(box, async () => {
    let d = await api(`/v1/me/earnings?range=${view.range}`, { token });
    const body = el('div', { className: 'earnings' });
    const press = (nav, value) => { for (const b of nav.children) b.setAttribute('aria-pressed', String(b.dataset.id === value)); };
    const choose = (className, options, onPick) => {
      const nav = el('nav', { className }, ...options.map(([id, text]) => {
        const b = el('button', { type: 'button', className: className === 'chips' ? 'chip' : '', textContent: text, onclick: () => onPick(id) });
        b.dataset.id = id;
        return b;
      }));
      return nav;
    };
    const draw = () => {
      press(tabs, view.tab);
      press(ranges, view.range);
      body.replaceChildren(...TABS[view.tab](d).filter(Boolean));
    };
    const ranges = choose('chips', RANGES, async (id) => {
      view.range = id;
      press(ranges, id);
      // The old figures stay, faded, until the new ones arrive.
      body.classList.add('stale');
      try {
        const next = await api(`/v1/me/earnings?range=${id}`, { token });
        if (view.range !== id) return; // another period was chosen meanwhile
        d = next;
        draw();
      } catch (e) {
        $('error').textContent = e.message;
      }
      body.classList.remove('stale');
    });
    ranges.setAttribute('aria-label', 'Period');
    const tabs = choose('tabs', Object.keys(TABS).map((name) => [name, name]), (id) => { view.tab = id; draw(); });
    tabs.setAttribute('aria-label', 'Earnings');
    draw();
    return [el('h1', { textContent: 'Earnings' }), ranges, tabs, body];
  });
}
