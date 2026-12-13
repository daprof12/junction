// Operations screens: live trips, prices, partners and the audit log.
import { $, api, button, card, el, h2, naira, p, row } from '/common.js';
import { createMap, roadKm } from '/map.js';
import { field } from '/widgets.js';

const STATE = { SEARCHING: 'Finding a driver', ACCEPTED: 'Driver on the way', ARRIVED: 'At pickup', IN_PROGRESS: 'On the trip' };
const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const call = (phone, who) => (phone ? el('a', { className: 'button', href: `tel:${phone}`, textContent: `Call ${who} ${phone}` }) : null);
const reasonInput = (label) => {
  const input = el('input', { maxLength: 200, placeholder: 'Reason (kept in the audit log)' });
  input.setAttribute('aria-label', label);
  return input;
};

// The map is built once, so the camera and zoom stay put while numbers refresh.
export function liveScreen(token) {
  const counts = el('div');
  const list = el('div');
  const mapBox = el('div', { className: 'stage' });
  let map = null;
  let key = '';
  const update = async () => {
    const data = await api('/v1/admin/live', { token });
    if (!map) {
      map = createMap(await api('/v1/places'));
      mapBox.append(map.node);
    }
    map.update({
      phase: 'IDLE',
      vehicles: data.drivers.map((d) => ({ ...d, role: d.busy ? 'assigned' : undefined, label: `${d.name}, ${d.plate}, ${d.busy ? 'busy' : 'free'}` })),
    });
    const c = data.counts;
    counts.replaceChildren(card(
      row('Drivers online', `${c.online} (${c.free} free)`), row('Waiting for a driver', String(c.searching)), row('Trips under way', String(c.underway)),
      row('Open alerts', String(c.alerts)), row('Completed today', String(c.completedToday)), row('No driver found today', String(c.noDriverToday)),
      row('Fares today', naira(c.faresTodayKobo)), row('Platform fees today', naira(c.feesTodayKobo))));
    // Redraw the list only when it changes, so a typed reason is not lost.
    const next = JSON.stringify(data.trips);
    if (next === key || list.contains(document.activeElement) && document.activeElement.matches('input')) return;
    key = next;
    list.replaceChildren(h2(`Trips now (${data.trips.length})`), ...(data.trips.length ? data.trips.map((t) => {
      const reason = reasonInput(`Reason for cancelling the trip to ${t.to}`);
      return card(h2(`${t.from} → ${t.to}`), t.flag ? p(t.flag, 'warn') : null,
        p(`${STATE[t.state]} for ${t.stateMin} min · ${t.shared ? 'shared seat' : t.mode} · ${naira(t.fareKobo)}`, 'muted'),
        p(t.driverName ? `${t.driverName} · ${t.plate}` : 'No driver yet'),
        el('details', {}, el('summary', { textContent: 'Contact or cancel' }), call(t.driverPhone, 'driver'), call(t.riderPhone, 'rider'),
          t.state === 'IN_PROGRESS' ? p('A trip with someone on board cannot be cancelled here. Call them.', 'muted') : reason,
          t.state === 'IN_PROGRESS' ? null : button('Cancel trip, no fee', async () => {
            await api(`/v1/admin/trips/${t.id}/cancel`, { method: 'POST', token, body: { reason: reason.value } });
            await update();
          }, 'danger')));
    }) : [card(p('No trips at the moment.', 'muted'))]));
  };
  return { node: el('div', {}, mapBox, counts, list), update };
}

const naira2kobo = (input) => Math.round(Number(input.value) * 100);
const percent = (bps) => bps / 100;
const number = (value) => el('input', { type: 'number', min: 0, step: 'any', value });

export async function pricingScreen(token, saved) {
  const t = await api('/v1/admin/pricing', { token });
  const fields = Object.entries(t.classes).map(([id, c]) => {
    const inputs = { base: number(c.base / 100), perKm: number(c.perKm / 100), perMin: number(c.perMin / 100), min: number(c.min / 100) };
    const labels = { base: 'Starting fare', perKm: 'Per km', perMin: 'Per minute', min: 'Lowest fare' };
    return { id, inputs, node: el('details', { className: 'card' }, el('summary', { textContent: `${c.label} · from ${naira(c.min)}, ${naira(c.perKm)} a km` }),
      ...Object.entries(inputs).flatMap(([key, input]) => field(`${id}-${key}`, `${labels[key]} in naira`, input))) };
  });
  const own = number(percent(t.ownFeeBps));
  const network = number(percent(t.networkFeeBps));
  const share = number(t.sharePct);
  const cancelFee = number(t.cancelFeeKobo / 100);
  const reason = reasonInput('Reason for the price change');
  return el('div', {},
    p('Changes apply to bookings made from now on. Trips already booked keep their price and fees.', 'muted'),
    ...fields.map((f) => f.node),
    card(h2('Fees'),
      ...field('own', `Platform fee on Junction rides, % (at most ${percent(t.capBps)})`, own),
      ...field('network', 'Platform fee when a partner is involved, %', network),
      ...field('share', 'Shared seat, % of the solo fare (30 to 80)', share),
      ...field('cancel', 'Late cancellation fee in naira', cancelFee),
      reason,
      button('Save prices', async () => {
        await api('/v1/admin/pricing', { method: 'POST', token, body: {
          classes: Object.fromEntries(fields.map((f) => [f.id, Object.fromEntries(Object.entries(f.inputs).map(([k, i]) => [k, naira2kobo(i)]))])),
          ownFeeBps: Math.round(Number(own.value) * 100), networkFeeBps: Math.round(Number(network.value) * 100),
          sharePct: Number(share.value), cancelFeeKobo: naira2kobo(cancelFee), reason: reason.value,
        } });
        await saved();
      }, 'primary')));
}

let shownKeys = null;
const keysBox = () => shownKeys && card(h2(`Keys for ${shownKeys.id}`), p('Give these to the partner now. They are not shown again.', 'warn'),
  shownKeys.secret ? p(`Signing secret: ${shownKeys.secret}`, 'code') : null, p(`Portal key: ${shownKeys.portalKey}`, 'code'), p('They sign in at /partner.', 'muted'));

function addPartnerForm(token, saved) {
  const name = el('input', { maxLength: 60 });
  const id = el('input', { maxLength: 31, placeholder: 'e.g. abuja-cabs' });
  const supply = number(5);
  const demand = number(5);
  const reason = reasonInput('Reason for adding this partner');
  return el('details', { className: 'card' }, el('summary', { textContent: 'Add a partner app' }),
    ...field('new-name', 'Company name', name), ...field('new-id', 'Short name', id),
    ...field('new-supply', 'Share when they supply the driver, %', supply), ...field('new-demand', 'Share when they bring the order, %', demand), reason,
    button('Add partner', async () => {
      const keys = await api('/v1/admin/partners', { method: 'POST', token, body: {
        id: id.value, name: name.value, supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100), reason: reason.value,
      } });
      shownKeys = keys;
      await saved();
    }, 'primary'));
}

export async function partnersScreen(token, saved) {
  const list = await api('/v1/admin/partners', { token });
  return el('div', {},
    p('Suspending stops new offers to their drivers and blocks their API. Trips already under way finish.', 'muted'),
    keysBox(), addPartnerForm(token, saved),
    ...list.map((x) => {
      const supply = number(percent(x.supplyBps));
      const demand = number(percent(x.demandBps));
      const reason = reasonInput(`Reason for changing ${x.name}`);
      const post = async (path, body = {}) => {
        const result = await api(`/v1/admin/partners/${x.id}${path}`, { method: 'POST', token, body: { ...body, reason: reason.value } });
        if (result.portalKey) shownKeys = { id: x.id, ...result };
        await saved();
      };
      const send = (body) => post('', body);
      const hook = el('input', { value: x.webhookUrl, placeholder: 'https://partner.example/hooks', maxLength: 200 });
      return card(h2(x.name),  p(`${x.managed ? 'Company managed on Junction' : 'Connected partner'}${x.testing ? ' · TESTING' : ''}${x.suspended ? ' · SUSPENDED' : ''}`, x.suspended || x.testing ? 'warn' : 'muted'),
        row('Drivers', `${x.drivers} (${x.online} online)`), row('Trips their drivers completed', String(x.tripsSupplied)),
        row('Completed orders they brought', String(x.ordersBrought)), row('Their share so far', naira(x.earnedKobo)),
        x.managed ? null : row('Last API call', x.lastApiCall ? when(x.lastApiCall) : 'Never'),
        el('details', {}, el('summary', { textContent: 'Manage' }),
          ...(x.managed ? [] : [...field(`s-${x.id}`, 'Share when they supply the driver, %', supply), ...field(`d-${x.id}`, 'Share when they bring the order, %', demand)]),
          reason,
          x.managed ? null : button('Save shares', () => send({ supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100) }), 'primary'),
          ...(x.managed ? [] : [...field(`h-${x.id}`, 'Send messages to this address', hook),
            button('Save address', () => post('/connection', { webhookUrl: hook.value.trim() })),
            button(x.testing ? 'Go live' : 'Back to testing', () => post('/connection', { testing: !x.testing })),
            button('New portal key', () => post('/keys', { portalOnly: true })),
            button('Replace all keys', () => post('/keys'), 'danger')]),
          button(x.suspended ? 'Resume' : 'Suspend', () => send({ suspended: !x.suspended }), x.suspended ? '' : 'danger')));
    }));
}

export async function auditScreen(token) {
  const entries = await api('/v1/admin/audit', { token });
  const search = el('input', { type: 'search', placeholder: 'Search the log' });
  search.setAttribute('aria-label', 'Search the audit log');
  const list = el('div');
  const draw = () => {
    const words = search.value.toLowerCase();
    const found = entries.filter((x) => `${x.by} ${x.action} ${x.kind} ${x.about} ${x.detail} ${x.reason}`.toLowerCase().includes(words));
    list.replaceChildren(...(found.length ? found.map((x) => card(
      el('strong', { textContent: `${x.action} ${x.kind}${x.about ? ` · ${x.about}` : ''}` }),
      p(`${when(x.at)} · ${x.by}`, 'muted'), x.detail ? p(x.detail) : null, x.reason ? p(`Reason: ${x.reason}`, 'muted') : null))
      : [card(p('Nothing matches.', 'muted'))]));
  };
  search.oninput = draw;
  draw();
  return el('div', {}, p('The latest 200 entries. Entries cannot be edited here.', 'muted'), search, list);
}
