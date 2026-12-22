// Operations pages: live trips, trip records, prices, integrations and the audit log.
import { ask, sure } from '/confirm.js';
import { api, button, el, empty, naira, p, row } from '/common.js';
import { createMap } from '/map.js';
import { CLASS_NAMES } from '/car.js';
import { downloadCsv, field } from '/widgets.js';
import { badge, between, dateBoxes, facts, filterBar, footbar, headline, input, part, placeBoxes, popup, secret, section, select, tabbed, table, tableSection, tiles, toast, when, withReason, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const STATE = { SEARCHING: 'Finding a driver', ACCEPTED: 'Driver on the way', ARRIVED: 'At pickup', IN_PROGRESS: 'On the trip' };
const call = (phone, who) => (phone ? el('a', { className: 'button', href: `tel:${phone}`, textContent: `Call the ${who}` }) : null);
const reasonInput = () => input('Reason, kept in the audit log', { maxLength: 200, placeholder: '' });
const CANCEL_REASONS = ['The passenger asked us to', 'The driver cannot reach them', 'Safety concern', 'Booked by mistake'];

// Sends a waiting or accepted trip to a driver the dispatcher picks.
const assign = (sheet, token, trip, done) => sheet.act(trip.state === 'SEARCHING' ? 'Assign a driver' : 'Change driver', async () => {
  const drivers = await api(`/v1/admin/trips/${trip.id}/drivers`, { token });
  if (!drivers.length) return sheet.push('Assign a driver', empty('No free driver can take this trip right now.'));
  const pick = select('Driver, nearest first', drivers.map((d) => [d.id, `${d.name} · ${d.plate} · ${d.km} km away`]));
  const reason = reasonInput();
  sheet.push('Assign a driver', pick, reason, footbar(sheet.act('Send request', async () => {
    if (!(await ask({ title: 'Send this trip to them?', danger: trip.state !== 'SEARCHING', glyph: 'car', text: trip.state === 'SEARCHING' ? 'The driver is asked now.' : 'The present driver loses the trip and is told.', facts: [['Driver', pick.selectedOptions?.[0]?.textContent ?? '']], yes: 'Send request' }))) return;
    await api(`/v1/admin/trips/${trip.id}/assign`, { method: 'POST', token, body: { driverId: pick.value, reason: reason.value } });
    await done('Request sent to the driver');
  }, 'primary')));
}, 'primary');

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
const KIND_ICONS = { ride: 'car', shared: 'people', delivery: 'bag' };
const nameOf = (list, id) => list.find(([key]) => key === id)?.[1] ?? id;
const stateBadge = (state) => badge(nameOf(STATUS, state), state === 'COMPLETED' ? 'approved' : ['CANCELLED', 'NO_DRIVER'].includes(state) ? 'bad' : 'pending');

export async function tripsScreen(token, actions, may = () => false, go = () => {}) {
  const places = await api('/v1/places');
  const list = el('div');
  const totals = el('div');

  const open = (t) => popup(`Trip ${t.ref}`, async () => {
    const r = await api(`/v1/admin/trips/${t.id}`, { token });
    return [headline(`${r.pickup.label || 'Pickup'} → ${r.dropoff.label || 'Drop-off'}`, stateBadge(r.state)),
      tabbed([
        ['Overview', [tripMap(places, r, r.driver?.lat ? r.driver : null),
          facts(['From', r.pickup.label || 'Pickup'], ['To', r.dropoff.label || 'Drop-off'], ['State', r.region], ['Distance', `${r.km} km`], ['Type', nameOf(TYPES, r.mode)], ['Booked', when(r.at)],
            r.completedAt ? ['Completed', when(r.completedAt)] : null, r.endedAwayKm > 0.4 ? ['Ended', `${r.endedAwayKm} km from the drop-off`] : null, ...(r.cancelReasons ?? []).map((x) => [`Cancelled by the ${x.by}`, x.reason]), r.parcel ? ['Package', `${r.parcel.description} · ${r.parcel.weightKg} kg`] : null)]],
        ['People', [facts(['Driver', r.driver ? `${r.driver.name} · ${r.driver.plate}` : 'None'], r.driver?.phone ? ['Driver’s phone', r.driver.phone] : null, ['Passenger’s phone', r.riderPhone ?? 'None']),
          el('div', { className: 'actions' }, call(r.driver?.phone, 'driver'), call(r.riderPhone, 'passenger'),
            may('users') && r.driver ? button('Driver’s record', () => go('Users', `driver:${r.driver.id}`)) : null, may('users') && r.riderId ? button('Passenger’s record', () => go('Users', `rider:${r.riderId}`)) : null)]],
        ['Money', [facts(['Fare', naira(r.fareKobo)], ['Paid by', r.payment], r.split ? ['Platform fee', naira(r.split.platform)] : null, r.cancelFeeKobo ? ['Cancellation fee', naira(r.cancelFeeKobo)] : null)]],
        ['Timeline', [el('ol', { className: 'todo' }, ...r.timeline.map((e) => el('li', { className: 'done' }, el('strong', { textContent: words(e.type) }), el('span', { className: 'muted', textContent: when(e.at) }))))]],
      ])];
  });

  let asked = 0;
  let page = 0;
  async function search() {
    const mine = ++asked;
    const found = await api(`/v1/admin/trips?${filters.query({ page })}`, { token });
    if (mine !== asked) return; // a later search has started
    page = found.page;
    filters.states(found.states);
    totals.replaceChildren(tiles([{ label: 'Trips', value: found.total, icon: 'Trips' }, { label: 'Completed', value: found.completed, icon: 'check' }, { label: 'Fares collected', value: naira(found.faresKobo), icon: 'Wallet' }]));
    list.replaceChildren(table('Trips', ['Trip', 'Booked', 'State', 'Driver', '#Fare', 'Status'], found.trips.map((t) => ({
      id: t.id, icon: 'car', onclick: () => open(t),
      cells: [{ text: `${t.from} → ${t.to}`, sub: t.ref }, when(t.at), t.region, t.driverName ? { text: t.driverName, sub: t.plate } : 'No driver', naira(t.fareKobo), stateBadge(t.state)],
    })), filters.any() ? 'No trips match these filters.' : 'No trips yet. Every booking is listed here.', { page, size: found.size, total: found.total, go: (to) => { page = to; search(); } }));
  }
  const filters = filterBar(() => { page = 0; return search(); }, {
    q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Reference, driver, plate or place' }), status: select('Status', STATUS), type: select('Type', TYPES), ...placeBoxes(), ...dateBoxes(),
  });
  await search();
  actions(button('Download (CSV)', async () => {
    const all = await api(`/v1/admin/trips?${filters.query({ size: 2000 })}`, { token });
    downloadCsv('Junction trips.csv', [['Reference', 'Booked', 'From', 'To', 'State', 'Type', 'Driver', 'Plate', 'Fare (naira)', 'Status'],
      ...all.trips.map((t) => [t.ref, when(t.at), t.from, t.to, t.region, nameOf(TYPES, t.mode), t.driverName, t.plate, t.fareKobo / 100, nameOf(STATUS, t.state)])]);
    toast(all.total > all.trips.length ? `Downloaded the latest ${all.trips.length} of ${all.total} trips` : `Downloaded ${all.total} trips`);
  }));
  const root = el('div', {}, totals, filters.node, list);
  // Any trip opens by its id, even one that is not on the page of the list being shown.
  root.openRecord = (id) => open({ id, ref: id.slice(0, 8).toUpperCase() });
  return root;
}

export function liveScreen(token, mayAssign, go) {
  let places = [];
  const counts = el('div');
  const list = el('div', { className: 'livelist' });
  const mapBox = el('div', { className: 'stage' });
  let map = null;
  let key = '';
  let data = null;

  // Search and filters apply to the cars on the map and the trip list alike.
  const shown = el('p', { className: 'muted', role: 'status' });
  const has = (wanted, ...values) => !wanted || values.join(' ').toLowerCase().includes(wanted.toLowerCase());
  const filters = filterBar(() => {
    map?.refit();
    key = '';
    draw();
  }, {
    q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Driver, plate or place' }), ...placeBoxes(),
    kind: select('Trip type', TYPES),
    status: select('Status', [['', 'Any status'], ['free', 'Free drivers'], ['busy', 'Busy drivers'], ...Object.entries(STATE)]),
    type: select('Vehicle', [['', 'All vehicles'], ...Object.entries(CLASS_NAMES)]),
  });

  const update = async () => {
    data = await api('/v1/admin/live', { token });
    filters.states(data.states);
    if (!map) {
      places = await api('/v1/places');
      map = createMap(places);
      mapBox.append(map.node);
    }
    draw();
  };

  const openTrip = (t) => popup(`${t.from} → ${t.to}`, (sheet) => {
    const done = async (text) => {
      sheet.close();
      toast(text);
      key = '';
      await update();
    };
    const riding = t.state === 'IN_PROGRESS';
    return [headline(STATE[t.state], t.flag ? badge(t.flag, 'bad') : badge(`${t.stateMin} min`)),
      tripMap(places, t, data.drivers.find((d) => d.ref === t.driverRef)),
      facts(['Type', nameOf(TYPES, t.type)], ['Vehicle', CLASS_NAMES[t.vehicleClass]], ['Fare', naira(t.fareKobo)], ['Driver', t.driverName ? `${t.driverName} · ${t.plate}` : 'No driver yet'],
        t.driverPhone ? ['Driver’s phone', t.driverPhone] : null, t.riderPhone ? ['Passenger’s phone', t.riderPhone] : null),
      call(t.driverPhone, 'driver'), call(t.riderPhone, 'passenger'),
      riding ? p('A trip with someone on board cannot be cancelled here. Call them.', 'muted') : null,
      !mayAssign || riding ? null : footbar(
        withReason(sheet, 'Cancel trip', { note: 'No one is charged a fee.', reasons: CANCEL_REASONS, yes: 'Cancel this trip' }, async (reason) => {
          await api(`/v1/admin/trips/${t.id}/cancel`, { method: 'POST', token, body: { reason } });
          await done('Trip cancelled');
        }), t.type === 'shared' ? null : assign(sheet, token, t, done))];
  });

  function draw() {
    if (!data || !map) return;
    const [q, state, area, type, status, kind] = ['q', 'state', 'area', 'type', 'status', 'kind'].map(filters.value);
    const onTrip = status && !['free', 'busy'].includes(status);
    const trips = data.trips.filter((t) => (!state || t.region === state) && has(area, t.from, t.to, t.area)
      && has(q, t.from, t.to, t.driverName ?? '', t.plate ?? '') && (!onTrip || t.state === status)
      && (!type || t.vehicleClass === type) && (!kind || t.type === kind) && status !== 'free');
    const refs = new Set(trips.map((t) => t.driverRef));
    const drivers = data.drivers.filter((d) => (!state || d.region === state) && has(area, d.area)
      && has(q, d.name, d.plate, d.area) && (!type || d.vehicleClass === type)
      // With a trip type: the drivers on those trips, and the free ones who take them.
      && (!kind || (d.busy ? refs.has(d.ref) : d.takes.includes(kind)))
      && (status !== 'free' || !d.busy) && (status !== 'busy' || d.busy) && (!onTrip || refs.has(d.ref)));
    shown.textContent = filters.any() ? `Showing ${drivers.length} of ${data.drivers.length} drivers and ${trips.length} of ${data.trips.length} trips` : '';
    map.update({
      phase: 'IDLE',
      vehicles: drivers.map((d) => ({ ...d, role: d.busy ? 'assigned' : undefined, label: `${d.name}, ${d.plate}, ${d.busy ? 'busy' : 'free'}` })),
    });
    const c = data.counts;
    const top = tiles([
      { label: 'Drivers online', value: c.online, icon: 'car', sub: `${c.free} free` },
      { label: 'Waiting for a driver', value: c.searching, icon: 'Trips', alert: c.waitMin > 0, sub: `${c.noDriverToday} found no driver today` },
      { label: 'Trips under way', value: c.underway, icon: 'pin', sub: c.flagged ? `${c.flagged} with a problem` : 'No problems' },
      { label: 'Open SOS alerts', value: c.alerts, icon: 'shield', alert: c.alerts > 0, sub: c.alerts ? 'Answer these first' : 'None open' }]);
    top.classList.add('four');
    counts.replaceChildren(top);
    const next = JSON.stringify(trips);
    if (next === key) return;
    key = next;
    list.replaceChildren(section('Trips now', trips.map((t) => ({
      id: t.id, icon: KIND_ICONS[t.type], label: `${t.from} → ${t.to}`, hint: `${nameOf(TYPES, t.type)} · ${STATE[t.state]} for ${t.stateMin} min · ${t.driverName ?? 'no driver yet'}`,
      end: t.flag ? badge(t.flag, 'bad') : badge(naira(t.fareKobo)), onclick: () => openTrip(t),
    })), filters.any() ? 'No trip matches.' : 'No trips at the moment. Booked rides and deliveries show here as they happen.'));
  }
  const node = el('div', {}, counts, filters.node, shown, el('div', { className: 'livegrid' }, mapBox, list));
  // Opened from the dashboard with a trip type, or with one trip. A trip that has ended is in the records.
  node.openRecord = (id) => {
    if (KIND_ICONS[id]) return filters.set('kind', id);
    const trip = data.trips.find((t) => t.id === id);
    return trip ? openTrip(trip) : mayAssign ? go('Trips', id) : toast('That trip has ended');
  };
  return { node, update };
}

const naira2kobo = (node) => Math.round(Number(node.value) * 100);
const percent = (bps) => bps / 100;
const number = (value) => el('input', { type: 'number', min: 0, step: 'any', value });

export async function pricingScreen(token, saved) {
  const t = await api('/v1/admin/pricing', { token });
  const save = async (sheet, body, done) => {
    await api('/v1/admin/pricing', { method: 'POST', token, body });
    sheet.close();
    toast(done);
    await saved();
  };
  const note = () => p('Changes apply to bookings made from now on. Trips already booked keep their price and fees.', 'muted');
  const LABELS = { base: 'Starting fare', perKm: 'Per km', perMin: 'Per minute', min: 'Lowest fare' };
  const editClass = (id, c) => popup(c.label, (sheet) => {
    const inputs = Object.fromEntries(Object.keys(LABELS).map((key) => [key, number(c[key] / 100)]));
    const reason = reasonInput();
    // What a typical trip would cost, worked out as the numbers are typed.
    const sample = el('p', { className: 'sample', role: 'status' });
    const show = () => {
      const [base, perKm, perMin, min] = Object.keys(LABELS).map((key) => Number(inputs[key].value) || 0);
      const was = Math.max(c.min, c.base + 10 * c.perKm + 25 * c.perMin) / 100;
      sample.textContent = `A 10 km, 25 minute trip: about ₦${Math.max(min, base + 10 * perKm + 25 * perMin).toLocaleString('en-NG')} (₦${was.toLocaleString('en-NG')} today)`;
    };
    for (const box of Object.values(inputs)) box.oninput = show;
    show();
    return [note(), el('div', { className: 'formgrid' }, ...Object.entries(inputs).map(([key, box]) => el('div', {}, ...field(`${id}-${key}`, `${LABELS[key]} (₦)`, box)))), sample, reason,
      footbar(sheet.act('Save prices', sure(() => ({ title: `Change ${c.label} prices for everyone?`, glyph: 'tag', text: 'Every new price a passenger sees uses these. Trips already booked keep their price.', facts: Object.keys(LABELS).filter((k) => naira2kobo(inputs[k]) !== c[k]).map((k) => [LABELS[k], `${naira(c[k])} → ${naira(naira2kobo(inputs[k]) || 0)}`]), yes: 'Save prices' }), () => save(sheet, { classes: { [id]: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, naira2kobo(i)])) }, reason: reason.value }, `${c.label} prices saved`)), 'primary'))];
  });
  const editFees = () => popup('Platform fees', (sheet) => {
    const own = number(percent(t.ownFeeBps));
    const network = number(percent(t.networkFeeBps));
    const share = number(t.sharePct);
    const cancelFee = number(t.cancelFeeKobo / 100);
    const reason = reasonInput();
    return [note(), ...field('own', `Fee on Junction rides, % (at most ${percent(t.capBps)})`, own),
      ...field('network', 'Fee when a partner is involved, %', network),
      ...field('share', 'Shared seat, % of the solo fare (30 to 80)', share),
      ...field('cancel', 'Late cancellation fee (₦)', cancelFee), reason,
      footbar(sheet.act('Save fees', sure(() => ({ title: 'Change our fees for everyone?', glyph: 'tag', text: 'New trips use them at once. Trips already booked keep the old ones.', facts: [['On Junction rides', `${percent(t.ownFeeBps)}% → ${own.value}%`], ['With a partner', `${percent(t.networkFeeBps)}% → ${network.value}%`], ['Shared seat', `${t.sharePct}% → ${share.value}%`], ['Late cancellation', `${naira(t.cancelFeeKobo)} → ${naira(naira2kobo(cancelFee) || 0)}`]], yes: 'Save fees' }), () => save(sheet, {
        ownFeeBps: Math.round(Number(own.value) * 100), networkFeeBps: Math.round(Number(network.value) * 100),
        sharePct: Number(share.value), cancelFeeKobo: naira2kobo(cancelFee), reason: reason.value,
      }, 'Platform fees saved')), 'primary'))];
  });
  const amount = (kobo) => ({ text: naira(kobo), sort: kobo });
  return el('div', {},
    tableSection('Ride types', ['Vehicle', '#Starting fare', '#Per km', '#Per minute', '#Lowest fare'], Object.entries(t.classes).map(([id, c]) => ({
      id, icon: 'car', onclick: () => editClass(id, c), cells: [c.label, amount(c.base), amount(c.perKm), amount(c.perMin), amount(c.min)],
    })), 'No ride types.', { note: 'Choose a vehicle to change its fares.' }),
    el('section', { className: 'group-box' }, el('header', {}, el('h2', { textContent: 'Platform fees' }), el('span', { className: 'push' }, button('Change fees', editFees, 'compact'))),
      tiles([{ label: 'On Junction rides', value: `${percent(t.ownFeeBps)}%`, icon: 'tag' }, { label: 'With a partner', value: `${percent(t.networkFeeBps)}%`, icon: 'plug' },
        { label: 'Shared seat, of the solo fare', value: `${t.sharePct}%`, icon: 'people' }, { label: 'Late cancellation', value: naira(t.cancelFeeKobo), icon: 'flag' }])));
}

// ---- integrations: partner apps, then fleet company systems ----
const connection = (x) => (!x.connected ? badge('Revoked') : !x.enabled ? badge('Switched off', 'bad') : badge('Connected', 'approved'));

export async function integrationsScreen(token, saved) {
  const list = await api('/v1/admin/integrations', { token });
  const open = (x) => popup(x.name, (sheet) => {
    const set = async (enabled, reason) => {
      await api(`/v1/admin/integrations/${x.companyId}`, { method: 'POST', token, body: { enabled, reason } });
      sheet.close();
      toast(enabled ? 'Connection switched on' : 'Connection switched off');
      await saved();
    };
    return [headline('Fleet company system', connection(x)), tabbed([
      ['Overview', [facts(['API key ends', x.keyHint || '—'], ['Connected since', when(x.createdAt)], ['Last API call', when(x.lastApiCall)], ['Webhook address', x.webhookUrl || 'Not set'], ['Messages waiting', x.waiting])]],
      ['Deliveries', x.messages.length ? x.messages.map((m) => row(`${m.type} · ${when(m.at)}`, m.delivered ? 'Delivered' : `Waiting, ${m.tries} tries`)) : [empty('No messages sent yet.')]]]),
    x.connected ? footbar(withReason(sheet, x.enabled ? 'Switch off' : 'Switch on', { note: x.enabled ? 'Their system can no longer read or change anything here.' : 'Their system can connect again with the same key.' }, (reason) => set(!x.enabled, reason), x.enabled ? 'danger' : 'primary')) : null];
  });
  return tableSection('Fleet company systems', ['Company', 'Last API call', '#Messages waiting', 'Status'], list.map((x) => ({
    id: x.companyId, icon: 'building', onclick: () => open(x), cells: [x.name, { text: when(x.lastApiCall), sort: x.lastApiCall ?? 0 }, x.waiting, connection(x)],
  })), 'No fleet company has connected its system yet. The owner does this under Settings in their company account.', { note: 'Fleet software a company already uses, connected by API key and webhooks.' });
}

const keyRows = (keys) => [p('Give these to the partner now. They are not shown again. They sign in at /partner.', 'warn'),
  ...(keys.secret ? secret('Signing secret', keys.secret) : []), ...secret('Portal key', keys.portalKey)];

export async function partnersScreen(token, saved, actions) {
  const list = await api('/v1/admin/partners', { token });
  actions(button('Add a partner app', () => popup('Add a partner app', (sheet) => {
    const name = el('input', { maxLength: 60 });
    const id = el('input', { maxLength: 31, placeholder: 'e.g. abuja-cabs' });
    const supply = number(5);
    const demand = number(5);
    const reason = reasonInput();
    return [...field('new-name', 'Company name', name), ...field('new-id', 'Short name', id),
      ...field('new-supply', 'Share when they supply the driver, %', supply), ...field('new-demand', 'Share when they bring the order, %', demand), reason,
      footbar(sheet.act('Add partner', async () => {
        const keys = await api('/v1/admin/partners', { method: 'POST', token, body: {
          id: id.value, name: name.value, supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100), reason: reason.value,
        } });
        await saved();
        sheet.show(`Keys for ${name.value}`, ...keyRows(keys));
      }, 'primary'))];
  }, { small: true }), 'primary'));

  const status = (x) => (x.suspended ? badge('Suspended', 'bad') : x.testing ? badge('Testing', 'pending') : badge(x.managed ? 'Managed' : 'Live', 'approved'));
  // One form and one Save. Keys are separate because issuing them cannot be undone.
  const manage = (x) => popup(x.name, async (sheet) => {
    // A company managed here connects through the fleet API instead.
    const fleetLink = x.managed ? (await api('/v1/admin/integrations', { token })).find((f) => f.companyId === x.id) : null;
    const supply = number(percent(x.supplyBps));
    const demand = number(percent(x.demandBps));
    const reason = reasonInput();
    const hook = el('input', { value: x.webhookUrl, placeholder: 'https://partner.example/hooks', maxLength: 200 });
    const stage = select('Stage', [['testing', 'Testing: their drivers and orders only meet each other'], ['live', 'Live']], x.testing ? 'testing' : 'live');
    const access = select('Access', [['on', 'Active'], ['off', 'Suspended: no offers, API blocked']], x.suspended ? 'off' : 'on');
    const keys = (body) => async (why) => {
      const made = await api(`/v1/admin/partners/${x.id}/keys`, { method: 'POST', token, body: { ...body, reason: why } });
      sheet.show(`Keys for ${x.name}`, ...keyRows(made));
    };
    return [headline(x.managed ? 'Company on Junction' : 'Partner app', status(x)),
      el('div', { className: 'actions' }, sendMessageButton(token, { kind: x.managed ? 'company' : 'partner', id: x.id, name: x.name })),
      tabbed([
        ['Overview', [
          facts(['Drivers', `${x.drivers} (${x.online} online)`], ['Trips their drivers completed', x.tripsSupplied], ['Completed orders they brought', x.ordersBrought], ['Their share so far', naira(x.earnedKobo)]),
          x.managed ? p('This company is managed on Junction. Its cars and drivers are under Users.', 'muted') : null]],
        ['Connection', x.managed
          ? [facts(['Fleet system', fleetLink?.connected ? (fleetLink.enabled ? 'Connected' : 'Switched off') : 'Not connected'],
            ...(fleetLink ? [['Last API call', when(fleetLink.lastApiCall)], ['Webhook address', fleetLink.webhookUrl || 'Not set'], ['Messages waiting', fleetLink.waiting]] : []))]
          : [facts(['Short name', x.id], ['Last API call', when(x.lastApiCall)], ['Webhook address', x.webhookUrl || 'Not set'], ['Signed API', '/v1/partner/'], ['Their portal', '/partner'])]],
        ['Settings', [
          ...(x.managed ? [] : [...field(`s-${x.id}`, 'Share when they supply the driver, %', supply), ...field(`d-${x.id}`, 'Share when they bring the order, %', demand),
            ...field(`h-${x.id}`, 'Webhook address for messages', hook), stage]), access, reason,
          footbar(sheet.act('Save changes', async () => {
            const off = access.value === 'off';
            if (!(await ask({ title: off && !x.suspended ? `Suspend ${x.name}?` : `Save changes to ${x.name}?`, danger: off, text: off ? 'New offers stop now and their system is blocked.' : 'Their shares and connection change at once.', yes: off ? 'Suspend' : 'Save changes' }))) return;
            await api(`/v1/admin/partners/${x.id}/save`, { method: 'POST', token, body: {
              reason: reason.value, suspended: access.value === 'off',
              ...(!x.managed && { supplyBps: Math.round(Number(supply.value) * 100), demandBps: Math.round(Number(demand.value) * 100), webhookUrl: hook.value.trim(), testing: stage.value === 'testing' }),
            } });
            sheet.close();
            toast(`${x.name} saved`);
            await saved();
          }, 'primary'))]],
        ['Keys', x.managed ? [] : [part('Portal key', p('How their team signs in at /partner.', 'muted'),
          withReason(sheet, 'New portal key', { note: 'The old portal key stops working at once.', yes: 'Make a new key' }, keys({ portalOnly: true }))),
        part('All keys', p('The portal key and the secret that signs their API calls.', 'muted'),
          withReason(sheet, 'Replace all keys', { note: 'Their app stops working until they use the new secret.', yes: 'Replace all keys' }, keys({})))]],
      ])];
  });

  return tableSection('Partner apps', ['Partner', '#Drivers', '#Online', '#Trips supplied', '#Orders brought', '#Their share', 'Status'], list.map((x) => ({
    id: x.id, icon: 'plug', onclick: () => manage(x),
    cells: [x.name, x.drivers, x.online, x.tripsSupplied, x.ordersBrought, { text: naira(x.earnedKobo), sort: x.earnedKobo }, status(x)],
  })), 'No partner apps yet.', { note: 'Ride apps that send orders or supply drivers. Suspending one stops new offers and blocks its API.' });
}

export async function auditScreen(token, actions) {
  const entries = await api('/v1/admin/audit', { token });
  const list = el('div');
  const about = (x) => `${x.action} ${x.kind}`;
  let shown = entries;
  const draw = () => {
    const wanted = filters.value('q').toLowerCase();
    shown = entries.filter((x) => between(x.at, filters.value('from'), filters.value('to')) && (!filters.value('by') || x.by === filters.value('by'))
      && (!wanted || [about(x), x.about, x.by, x.detail, x.reason].join(' ').toLowerCase().includes(wanted)));
    list.replaceChildren(table('Audit log', ['Action', 'About', 'By', 'When', 'Reason'], shown.map((x) => ({
      icon: 'doc', cells: [about(x), x.about, x.by, { text: when(x.at), sort: x.at }, x.reason],
      onclick: () => popup('Log entry', () => [facts(['Action', about(x)], ['About', x.about || '—'], ['By', x.by], ['When', when(x.at)], x.detail ? ['Details', x.detail] : null, x.reason ? ['Reason', x.reason] : null)], { small: true }),
    })), 'No entries match.'));
  };
  const filters = filterBar(draw, { q: input('Search', { type: 'search', maxLength: 60, placeholder: 'Action, name or reason' }), by: select('Done by', [['', 'Anyone'], ...[...new Set(entries.map((x) => x.by))].sort().map((name) => [name, name])]), ...dateBoxes() });
  draw();
  actions(button('Download (CSV)', () => downloadCsv('Junction audit log.csv', [['When', 'By', 'Action', 'About', 'Details', 'Reason'], ...shown.map((x) => [when(x.at), x.by, about(x), x.about, x.detail, x.reason])])));
  return el('div', {}, filters.node, p(entries.length >= 200 ? 'The latest 200 entries.' : `${entries.length} entries.`, 'muted'), list);
}
