// Operations screens: live trips, prices, integrations and the audit log.
import { api, button, el, empty, h2, naira, p, row, stats } from '/common.js';
import { createMap } from '/map.js';
import { CLASS_NAMES } from '/car.js';
import { field } from '/widgets.js';
import { badge, input, popup, searchable, section, when, items, placeAndDate, select } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const STATE = { SEARCHING: 'Finding a driver', ACCEPTED: 'Driver on the way', ARRIVED: 'At pickup', IN_PROGRESS: 'On the trip' };
const call = (phone, who) => (phone ? el('a', { className: 'button', href: `tel:${phone}`, textContent: `Call ${who} ${phone}` }) : null);
const reasonInput = (label) => input(label, { maxLength: 200, placeholder: 'Reason (kept in the audit log)' });

// Sends a waiting or accepted trip to a driver the dispatcher picks.
function assignBox(sheet, token, trip, done) {
  const box = el('div');
  const reason = reasonInput('Reason for assigning by hand');
  box.append(sheet.act(trip.state === 'SEARCHING' ? 'Assign a driver' : 'Give to another driver', async () => {
    const drivers = await api(`/v1/admin/trips/${trip.id}/drivers`, { token });
    if (!drivers.length) return box.replaceChildren(empty('No free driver can take this trip right now.'));
    const pick = el('select', {}, ...drivers.map((d) => el('option', { value: d.id, textContent: `${d.name} · ${d.plate} · ${d.km} km` })));
    pick.setAttribute('aria-label', 'Driver');
    box.replaceChildren(pick, reason, sheet.act('Send request', async () => {
      await api(`/v1/admin/trips/${trip.id}/assign`, { method: 'POST', token, body: { driverId: pick.value, reason: reason.value } });
      await done();
    }, 'primary'));
    pick.focus();
  }, 'primary'));
  return box;
}

// The map is built once, so the camera and zoom stay put while numbers refresh.
function tripMap(places, trip, driver) {
  const map = createMap(places);
  map.update({
    phase: 'QUOTE', pickup: trip.pickup, dropoff: trip.dropoff,
    vehicles: driver ? [{ ...driver, role: 'assigned', label: `${driver.name}, ${driver.plate}` }] : [],
  });
  return el('div', { className: 'stage' }, map.node);
}

const STATUS = [['', 'Any status'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled'], ['NO_DRIVER', 'No driver found'], ...Object.entries(STATE)];
const TYPES = [['', 'Any type'], ['ride', 'Ride'], ['shared', 'Shared seat'], ['delivery', 'Delivery']];
const nameOf = (list, id) => list.find(([key]) => key === id)?.[1] ?? id;

export async function tripsScreen(token) {
  const places = await api('/v1/places');
  const q = input('Search trips by reference, driver, plate or place', { type: 'search', maxLength: 40, placeholder: 'Reference, driver, plate or place' });
  const status = select('Status', STATUS);
  const type = select('Type', TYPES);
  const count = el('p', { className: 'muted', role: 'status' });
  const list = el('div');
  const filters = placeAndDate(() => run());

  const open = (t) => popup(`Trip ${t.ref}`, async () => {
    const r = await api(`/v1/admin/trips/${t.id}`, { token });
    return [tripMap(places, r, r.driver?.lat ? r.driver : null),
      row('From', r.pickup.label || 'Pickup'), row('To', r.dropoff.label || 'Drop-off'), row('State', r.region), row('Distance', `${r.km} km`),
      row('Status', nameOf(STATUS, r.state)), row('Type', nameOf(TYPES, r.mode)), row('Booked', when(r.at)), r.completedAt ? row('Completed', when(r.completedAt)) : null,
      row('Fare', naira(r.fareKobo)), row('Paid by', r.payment), r.cancelFeeKobo ? row('Cancellation fee', naira(r.cancelFeeKobo)) : null,
      r.split ? row('Platform fee', naira(r.split.platform)) : null,
      row('Driver', r.driver ? `${r.driver.name} · ${r.driver.plate}` : 'None'),
      r.parcel ? row('Package', `${r.parcel.description} · ${r.parcel.weightKg} kg`) : null,
      call(r.driver?.phone, 'driver'), call(r.riderPhone, 'passenger'),
      h2('What happened'),
      el('ol', { className: 'todo' }, ...r.timeline.map((e) => el('li', { className: 'done' }, el('strong', { textContent: e.type.replaceAll('_', ' ').toLowerCase() }), el('span', { className: 'muted', textContent: when(e.at) }))))];
  });

  let asked = 0;
  async function search() {
    const mine = ++asked;
    const found = await api(`/v1/admin/trips?q=${encodeURIComponent(q.value)}&status=${status.value}&type=${type.value}&${filters.query()}`, { token });
    if (mine !== asked) return; // a later search has started
    filters.states(found.states);
    count.textContent = `${found.total} trips · ${found.completed} completed · ${naira(found.faresKobo)} in fares${found.total > found.trips.length ? ` · showing the latest ${found.trips.length}` : ''}`;
    list.replaceChildren(items(found.trips.map((t) => ({
      icon: 'car', label: `${t.from} → ${t.to}`, hint: [t.ref, when(t.at), t.region, t.driverName || 'no driver', naira(t.fareKobo)].join(' · '),
      end: badge(nameOf(STATUS, t.state), t.state === 'COMPLETED' ? 'approved' : ['CANCELLED', 'NO_DRIVER'].includes(t.state) ? 'bad' : 'pending'),
      onclick: () => open(t),
    })), 'No trips match.'));
  }
  const run = () => search().catch((e) => (count.textContent = e.message));
  q.oninput = run;
  status.onchange = run;
  type.onchange = run;
  await search();
  return el('div', {}, el('div', { className: 'filters' }, q, status, type), filters.node, count, list);
}

export function liveScreen(token, mayAssign) {
  let places = [];
  const counts = el('div');
  const list = el('div');
  const mapBox = el('div', { className: 'stage' });
  let map = null;
  let key = '';
  let data = null;

  // Search and filters apply to the cars on the map and the trip list alike.
  const q = input('Search by driver, plate or place', { type: 'search', maxLength: 40, placeholder: 'Driver, plate or place' });
  const state = select('State', [['', 'All states']]);
  const area = input('Location', { type: 'search', maxLength: 40, placeholder: 'Location, e.g. Wuse 2' });
  const type = select('Vehicle type', [['', 'All vehicles'], ...Object.entries(CLASS_NAMES)]);
  const status = select('Status', [['', 'Any status'], ['free', 'Free drivers'], ['busy', 'Busy drivers'], ...Object.entries(STATE)]);
  const shown = el('p', { className: 'muted', role: 'status' });
  const filters = el('div', { className: 'filters' }, q, state, area, type, status);
  const has = (wanted, ...values) => !wanted || values.join(' ').toLowerCase().includes(wanted.trim().toLowerCase());
  const redraw = () => {
    map?.refit();
    key = '';
    draw();
  };
  for (const box of [q, area]) box.oninput = redraw;
  for (const box of [state, type, status]) box.onchange = redraw;

  const update = async () => {
    data = await api('/v1/admin/live', { token });
    if (state.length === 1) state.append(...data.states.map((name) => el('option', { value: name, textContent: name })));
    if (!map) {
      places = await api('/v1/places');
      map = createMap(places);
      mapBox.append(map.node);
    }
    draw();
  };

  function draw() {
    if (!data || !map) return;
    const onTrip = status.value && !['free', 'busy'].includes(status.value);
    const trips = data.trips.filter((t) => (!state.value || t.region === state.value) && has(area.value, t.from, t.to, t.area)
      && has(q.value, t.from, t.to, t.driverName ?? '', t.plate ?? '') && (!onTrip || t.state === status.value)
      && (!type.value || data.drivers.find((d) => d.ref === t.driverRef)?.vehicleClass === type.value) && status.value !== 'free');
    const refs = new Set(trips.map((t) => t.driverRef));
    const drivers = data.drivers.filter((d) => (!state.value || d.region === state.value) && has(area.value, d.area)
      && has(q.value, d.name, d.plate, d.area) && (!type.value || d.vehicleClass === type.value)
      && (status.value !== 'free' || !d.busy) && (status.value !== 'busy' || d.busy) && (!onTrip || refs.has(d.ref)));
    const filtered = [q, state, area, type, status].some((box) => box.value);
    shown.textContent = filtered ? `Showing ${drivers.length} of ${data.drivers.length} drivers and ${trips.length} of ${data.trips.length} trips` : '';
    map.update({
      phase: 'IDLE',
      vehicles: drivers.map((d) => ({ ...d, role: d.busy ? 'assigned' : undefined, label: `${d.name}, ${d.plate}, ${d.busy ? 'busy' : 'free'}` })),
    });
    const c = data.counts;
    counts.replaceChildren(stats([
      ['Drivers online', c.online], ['Free drivers', c.free], ['Waiting for a driver', c.searching, c.searching > 0], ['Trips under way', c.underway],
      ['Open alerts', c.alerts, c.alerts > 0], ['Completed today', c.completedToday], ['No driver found today', c.noDriverToday],
      ['Fares today', naira(c.faresTodayKobo)], ['Platform fees today', naira(c.feesTodayKobo)]]));
    const next = JSON.stringify(trips);
    if (next === key) return;
    key = next;
    list.replaceChildren(section('Trips now', trips.map((t) => ({
      icon: 'car', label: `${t.from} → ${t.to}`, hint: `${STATE[t.state]} for ${t.stateMin} min · ${t.driverName ?? 'no driver yet'}`,
      end: t.flag ? badge(t.flag, 'bad') : badge(naira(t.fareKobo)),
      onclick: () => popup(`${t.from} → ${t.to}`, (sheet) => {
        const reason = reasonInput(`Reason for cancelling the trip to ${t.to}`);
        const done = async () => { sheet.close(); key = ''; await update(); };
        return [tripMap(places, t, data.drivers.find((d) => d.ref === t.driverRef)), t.flag ? p(t.flag, 'warn') : null,
          row('Status', `${STATE[t.state]} · ${t.stateMin} min`), row('Type', t.shared ? 'shared seat' : t.mode), row('Fare', naira(t.fareKobo)),
          row('Driver', t.driverName ? `${t.driverName} · ${t.plate}` : 'No driver yet'),
          mayAssign && !t.shared && t.state !== 'IN_PROGRESS' ? assignBox(sheet, token, t, done) : null,
          call(t.driverPhone, 'driver'), call(t.riderPhone, 'passenger'),
          t.state === 'IN_PROGRESS' ? p('A trip with someone on board cannot be cancelled here. Call them.', 'muted') : reason,
          t.state === 'IN_PROGRESS' ? null : sheet.act('Cancel trip, no fee', async () => {
            await api(`/v1/admin/trips/${t.id}/cancel`, { method: 'POST', token, body: { reason: reason.value } });
            await done();
          }, 'danger')];
      }),
    })), filtered ? 'No trip matches.' : 'No trips at the moment. Booked rides and deliveries show here as they happen.'));
  }
  return { node: el('div', {}, counts, filters, shown, mapBox, list), update };
}

const naira2kobo = (node) => Math.round(Number(node.value) * 100);
const percent = (bps) => bps / 100;
const number = (value) => el('input', { type: 'number', min: 0, step: 'any', value });

export async function pricingScreen(token, saved) {
  const t = await api('/v1/admin/pricing', { token });
  const save = async (sheet, body) => {
    await api('/v1/admin/pricing', { method: 'POST', token, body });
    sheet.close();
    await saved();
  };
  const note = () => p('Changes apply to bookings made from now on. Trips already booked keep their price and fees.', 'muted');
  const rideTypes = Object.entries(t.classes).map(([id, c]) => ({
    icon: 'car', label: c.label, hint: `from ${naira(c.min)} · ${naira(c.perKm)} a km`,
    onclick: () => popup(c.label, (sheet) => {
      const inputs = { base: number(c.base / 100), perKm: number(c.perKm / 100), perMin: number(c.perMin / 100), min: number(c.min / 100) };
      const labels = { base: 'Starting fare', perKm: 'Per km', perMin: 'Per minute', min: 'Lowest fare' };
      const reason = reasonInput('Reason for the price change');
      return [note(), ...Object.entries(inputs).flatMap(([key, box]) => field(`${id}-${key}`, `${labels[key]} in naira`, box)), reason,
        sheet.act('Save prices', () => save(sheet, { classes: { [id]: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, naira2kobo(i)])) }, reason: reason.value }), 'primary')];
    }),
  }));
  const fees = {
    icon: 'Wallet', label: 'Platform fees', hint: `${percent(t.ownFeeBps)}% own rides · ${percent(t.networkFeeBps)}% with a partner · shared seat ${t.sharePct}%`,
    onclick: () => popup('Platform fees', (sheet) => {
      const own = number(percent(t.ownFeeBps));
      const network = number(percent(t.networkFeeBps));
      const share = number(t.sharePct);
      const cancelFee = number(t.cancelFeeKobo / 100);
      const reason = reasonInput('Reason for the fee change');
      return [note(), ...field('own', `Platform fee on Junction rides, % (at most ${percent(t.capBps)})`, own),
        ...field('network', 'Platform fee when a partner is involved, %', network),
        ...field('share', 'Shared seat, % of the solo fare (30 to 80)', share),
        ...field('cancel', 'Late cancellation fee in naira', cancelFee), reason,
        sheet.act('Save fees', () => save(sheet, {
          ownFeeBps: Math.round(Number(own.value) * 100), networkFeeBps: Math.round(Number(network.value) * 100),
          sharePct: Number(share.value), cancelFeeKobo: naira2kobo(cancelFee), reason: reason.value,
        }), 'primary')];
    }),
  };
  return el('div', {}, section('Ride types', rideTypes, 'No ride types.'), section('Fees', [fees], ''));
}

// ---- integrations: fleet company systems, then partner apps ----
const connection = (x) => (!x.connected ? badge('Revoked') : !x.enabled ? badge('Switched off', 'bad') : badge('Connected', 'approved'));

export async function integrationsScreen(token, saved) {
  const list = await api('/v1/admin/integrations', { token });
  return section('Fleet company systems', list.map((x) => ({
    icon: 'car', label: x.name, hint: `${x.lastApiCall ? `last call ${when(x.lastApiCall)}` : 'no calls yet'} · ${x.waiting} messages waiting`, end: connection(x),
    onclick: () => popup(x.name, (sheet) => {
      const reason = reasonInput(`Reason for changing the connection of ${x.name}`);
      return [row('API key ends', x.keyHint || '—'), row('Connected since', when(x.createdAt)), row('Last API call', when(x.lastApiCall)),
        row('Webhook address', x.webhookUrl || 'Not set'),
        ...x.messages.map((m) => row(`${m.type} · ${when(m.at)}`, m.delivered ? 'delivered' : `waiting, ${m.tries} tries`)),
        x.connected ? reason : null,
        x.connected ? sheet.act(x.enabled ? 'Switch off' : 'Switch on', async () => {
          await api(`/v1/admin/integrations/${x.companyId}`, { method: 'POST', token, body: { enabled: !x.enabled, reason: reason.value } });
          sheet.close();
          await saved();
        }, x.enabled ? 'danger' : 'primary') : null];
    }),
  })), 'No fleet company has connected its system yet. The owner does this under Settings in their company account.',
  p('Fleet management software a company already uses, connected by API key and webhooks.', 'muted'));
}

const keyRows = (keys) => [p('Give these to the partner now. They are not shown again.', 'warn'),
  keys.secret ? p(`Signing secret: ${keys.secret}`, 'code') : null, p(`Portal key: ${keys.portalKey}`, 'code'), p('They sign in at /partner.', 'muted')].filter(Boolean);

export async function partnersScreen(token, saved) {
  const list = await api('/v1/admin/partners', { token });
  const add = button('Add a partner app', () => popup('Add a partner app', (sheet) => {
    const name = el('input', { maxLength: 60 });
    const id = el('input', { maxLength: 31, placeholder: 'e.g. abuja-cabs' });
    const supply = number(5);
    const demand = number(5);
    const reason = reasonInput('Reason for adding this partner');
    return [...field('new-name', 'Company name', name), ...field('new-id', 'Short name', id),
      ...field('new-supply', 'Share when they supply the driver, %', supply), ...field('new-demand', 'Share when they bring the order, %', demand), reason,
      sheet.act('Add partner', async () => {
        const keys = await api('/v1/admin/partners', { method: 'POST', token, body: {
          id: id.value, name: name.value, supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100), reason: reason.value,
        } });
        await saved();
        sheet.show(`Keys for ${keys.id}`, ...keyRows(keys));
      }, 'primary')];
  }), 'compact');

  // One form and one Save. Keys are separate because issuing them cannot be undone.
  const manage = (x) => popup(x.name, async (sheet) => {
    // A company managed here connects through the fleet API instead.
    const fleetLink = x.managed ? (await api('/v1/admin/integrations', { token })).find((f) => f.companyId === x.id) : null;
    const supply = number(percent(x.supplyBps));
    const demand = number(percent(x.demandBps));
    const reason = reasonInput(`Reason for changing ${x.name}`);
    const hook = el('input', { value: x.webhookUrl, placeholder: 'https://partner.example/hooks', maxLength: 200 });
    const stage = select('Stage', [['testing', 'Testing: their drivers and orders only meet each other'], ['live', 'Live']], x.testing ? 'testing' : 'live');
    const access = select('Access', [['on', 'Active'], ['off', 'Suspended: no offers, API blocked']], x.suspended ? 'off' : 'on');
    const keys = async (body) => {
      const made = await api(`/v1/admin/partners/${x.id}/keys`, { method: 'POST', token, body: { ...body, reason: reason.value } });
      sheet.show(`Keys for ${x.name}`, ...keyRows(made));
    };
    const group = (title, ...nodes) => el('section', { className: 'part' }, el('h3', { textContent: title }), ...nodes);
    const shares = x.managed ? [] : [...field(`s-${x.id}`, 'Share when they supply the driver, %', supply), ...field(`d-${x.id}`, 'Share when they bring the order, %', demand)];
    return [
      group('Activity', row('Drivers', `${x.drivers} (${x.online} online)`), row('Trips their drivers completed', String(x.tripsSupplied)),
        row('Completed orders they brought', String(x.ordersBrought)), row('Their share so far', naira(x.earnedKobo))),
      x.managed ? group('API connection', p('A company managed on Junction. Its cars and drivers are under Users.', 'muted'),
        row('Fleet system', fleetLink?.connected ? (fleetLink.enabled ? 'Connected' : 'Switched off') : 'Not connected'),
        ...(fleetLink ? [row('Last API call', fleetLink.lastApiCall ? when(fleetLink.lastApiCall) : 'Never'), row('Webhook address', fleetLink.webhookUrl || 'Not set'), row('Messages waiting', String(fleetLink.waiting))] : []))
        : group('API connection', row('Short name', x.id), row('Last API call', x.lastApiCall ? when(x.lastApiCall) : 'Never'),
          row('Signed API', '/v1/partner/ (drivers, presence, orders, events)'), row('Their portal', '/partner')),
      group('Settings', ...shares,
        ...(x.managed ? [] : [...field(`h-${x.id}`, 'Webhook address for messages', hook), ...field(`t-${x.id}`, 'Stage', stage)]),
        ...field(`a-${x.id}`, 'Access', access), ...field(`r-${x.id}`, 'Reason for the change (kept in the audit log)', reason),
        sheet.act('Save changes', async () => {
          await api(`/v1/admin/partners/${x.id}/save`, { method: 'POST', token, body: {
            reason: reason.value, suspended: access.value === 'off',
            ...(!x.managed && { supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100), webhookUrl: hook.value.trim(), testing: stage.value === 'testing' }),
          } });
          sheet.close();
          await saved();
        }, 'primary')),
      sendMessageButton(token, { kind: x.managed ? 'company' : 'partner', id: x.id, name: x.name }),
      x.managed ? null : group('Keys', p('New keys stop the old ones at once. Give the reason above first.', 'muted'),
        el('div', { className: 'actions' }, sheet.act('New portal key', () => keys({ portalOnly: true }), 'compact'), sheet.act('Replace all keys', () => keys({}), 'compact danger'))),
    ];
  });

  return section('Partner apps', list.map((x) => ({
    icon: 'Account', label: x.name, hint: `${x.drivers} drivers · ${x.tripsSupplied} trips · share ${naira(x.earnedKobo)}`,
    end: x.suspended ? badge('Suspended', 'bad') : x.testing ? badge('Testing', 'pending') : badge(x.managed ? 'Managed' : 'Live', 'approved'),
    onclick: () => manage(x),
  })), 'No partner apps yet.', p('Ride apps that send orders or supply drivers. Suspending stops new offers and blocks their API.', 'muted'), add);
}

export async function auditScreen(token) {
  const entries = await api('/v1/admin/audit', { token });
  const box = el('div');
  const dates = placeAndDate(() => draw(), { place: false });
  draw();
  return el('div', {}, p('The latest 200 entries. Entries cannot be edited here.', 'muted'), dates.node, box);
  function draw() {
    const { from, to } = dates.values();
    const on = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
    box.replaceChildren(searchable('Search the audit log', entries.filter((x) => (!from || on(x.at) >= from) && (!to || on(x.at) <= to)), (x) => ({
    icon: 'doc', label: `${x.action} ${x.kind}${x.about ? ` · ${x.about}` : ''}`, hint: `${when(x.at)} · ${x.by}`,
    onclick: () => popup('Log entry', () => [h2(`${x.action} ${x.kind}`), row('About', x.about || '—'), row('By', x.by), row('When', when(x.at)),
      x.detail ? p(x.detail) : null, x.reason ? p(`Reason: ${x.reason}`, 'muted') : null]),
    }), 'Nothing matches.'));
  }
}
