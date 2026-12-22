// The desk's Safety page: every SOS, who is in it, how to reach them, and the handover to police.
import { api, button, el, naira, p, skeleton } from '/common.js';
import { createMap } from '/map.js';
import { mapsLink } from '/widgets.js';
import { config } from '/config.js';
import { icon } from '/icons.js';
import { ago, badge, between, dateBoxes, facts, filterBar, footbar, headline, input, part, popup, select, tabbed, table, tiles, toast, when, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

// The police contact from the settings, given to our own team at sign-in.
let police = {};
export const setPolice = (contact) => { police = contact ?? {}; };

const STATUS = { OPEN: ['Needs an answer', 'bad'], ACKNOWLEDGED: ['Being handled', 'pending'], RESOLVED: ['Closed', 'approved'] };
const sosBadge = (s) => badge(...STATUS[s]);
const who = (x) => (x.raisedBy === 'driver' ? x.driverName : x.passengerName) ?? `a ${x.raisedBy}`;
const route = (x) => (x.from ? `${x.from} → ${x.to}` : 'Not on a trip');
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());

export const sosRow = (x, onclick) => ({
  id: x.id, icon: 'alert', tone: x.status === 'OPEN' ? 'risk' : '', label: `SOS from ${who(x)}`,
  hint: `${[x.from && route(x), x.plate].filter(Boolean).join(' · ') || `raised by the ${x.raisedBy}`} · ${ago(x.lastAt)}`, end: sosBadge(x.status), onclick,
});

// The face photo from the identity check. It is fetched with the desk's token.
function face(token, sos, person, name) {
  const node = el('span', { className: 'avatar photo' }, el('span', { textContent: (name || '?').slice(0, 1).toUpperCase() }));
  fetch(`/v1/admin/incidents/${sos}/photo/${person}`, { headers: { authorization: `Bearer ${token}` } }).then(async (res) => {
    const file = res.ok ? await res.blob() : null;
    if (file?.type.startsWith('image/')) node.replaceChildren(el('img', { src: URL.createObjectURL(file), alt: name }));
  }).catch(() => {}); // the first letter of the name stays
  return node;
}

export function openSos(token, id, may, changed = () => {}) {
  const path = `/v1/admin/incidents/${id}`;
  const post = (end, body) => api(`${path}${end}`, { method: 'POST', token, body });
  let tab = 'Overview';
  let places = [];

  popup('SOS', async (sheet) => {
    let x;
    let root = null;
    let map = null;
    let seen = '';
    const carText = el('strong');
    // Someone to reach on a person's behalf: call them, text them, and record whether they answered.
    function contactCard(c) {
      const log = (kind, more) => note({ kind, contact: c.key, ...more });
      const careful = ['passenger', 'driver'].includes(x.raisedBy) && c.side !== x.raisedBy;
      const care = () => (careful ? p(`Take care: the ${x.raisedBy} raised this SOS. This person may pass on what you say.`, 'warn') : null);
      const write = () => sheet.act('Text', () => {
        const box = el('textarea', { rows: 6, maxLength: 480, value: c.text });
        box.setAttribute('aria-label', 'Message');
        sheet.push(`Text ${c.name}`, care(), p('This opens your own messages app. Junction does not send it for you.', 'muted'), box,
          footbar(button('Go back', sheet.pop), button('Copy', async () => { await navigator.clipboard.writeText(box.value); toast('Message copied'); await log('message'); }),
            sheet.act('Open messages', async () => { el('a', { href: `sms:${c.phone}?body=${encodeURIComponent(box.value)}` }).click(); await log('message'); }, 'primary')));
      });
      const answer = () => sheet.act('Record answer', () => {
        const result = select('What happened', [['', 'Choose one'], ...x.answers]);
        const box = el('textarea', { rows: 3, maxLength: 500 });
        box.setAttribute('aria-label', 'What they said (optional)');
        sheet.push(`Record answer: ${c.name}`, result, box, footbar(button('Go back', sheet.pop),
          sheet.act('Save', async () => done(await post('/log', { kind: 'answer', contact: c.key, result: result.value, text: box.value }), 'Answer saved'), 'primary')));
      });
      return el('div', { className: 'contact' },
        el('div', { className: 'also' }, el('span', { className: 'menutext' }, el('strong', { textContent: c.name }), el('span', { className: 'muted', textContent: `${c.label} of ${c.person} · ${c.phone}` })),
          c.last ? badge(c.last.result, c.last.result === 'Answered' ? 'approved' : 'bad') : null),
        c.last ? p([`${c.last.by}, ${when(c.last.at)}`, c.last.note].filter(Boolean).join(' · '), 'muted') : null, care(),
        el('div', { className: 'actions' }, el('a', { className: 'button', href: `tel:${c.phone}`, onclick: () => log('call') }, icon('phone'), 'Call'), write(), answer()));
    }
    const noContact = () => ['passenger', 'driver'].filter((side) => x[side] && !x.contacts.some((c) => c.side === side)).map((side) => p(`The ${side} has no emergency contact on file.`, 'muted'));
    const mark = (d) => JSON.stringify([d.status, d.presses, d.history.length, d.location, d.trip?.stage]);

    // Kept in the history, so whoever takes over can see who was reached.
    const note = (body) => post('/log', body).then((d) => { x = d; }).catch(() => {});
    const call = (phone, person, label) => (phone ? el('a', { className: 'button', href: `tel:${phone}`, onclick: () => note({ kind: 'call', person }) }, icon('phone'), label) : null);

    function person(kind, y, lines) {
      const raised = x.raisedBy === kind;
      return el('section', { className: 'person' },
        el('header', {}, y.photo ? face(token, id, kind, y.name) : el('span', { className: 'avatar photo' }, el('span', { textContent: y.name.slice(0, 1).toUpperCase() })),
          el('span', { className: 'menutext' }, el('strong', { textContent: y.name }), el('span', { className: 'muted', textContent: `${cap(kind)} · ${y.phone ?? 'no phone number on file'}` })),
          raised ? badge('Raised this', 'bad') : null),
        facts(...lines),
        el('div', { className: 'actions' }, call(y.phone, kind, `Call ${kind}`),
          may('messages') && y.id ? sendMessageButton(token, { kind: kind === 'driver' ? 'driver' : 'rider', id: y.id, name: y.name }, '', () => note({ kind: 'message', person: kind })) : null,
          kind === 'driver' ? call(y.operatorPhone, 'company', 'Call company') : null),
        raised || !['passenger', 'driver'].includes(x.raisedBy) ? null : p(`Take care: the ${x.raisedBy} raised this and may still be with the ${kind}. Do not mention the SOS.`, 'warn'));
    }

    function drawMap() {
      map.update({
        phase: 'SOS', pickup: x.trip?.pickup, dropoff: x.trip?.dropoff, alert: x.location ?? x.moment?.car,
        vehicles: x.carNow ? [{ ...x.carNow, role: 'assigned', label: `${x.carNow.name}, ${x.carNow.plate}` }] : [],
      });
      carText.textContent = x.carNow ? `Last seen ${ago(x.carNow.at) === 'now' ? 'just now' : `${ago(x.carNow.at)} ago`}` : '';
    }
    const point = (spot, text) => (spot ? mapsLink(spot, text) : null);

    const overview = () => [
      x.presses > 1 ? p(`Pressed ${x.presses} times. Last at ${when(x.lastAt)}.`, 'warn') : null,
      facts(['Raised by', cap(x.raisedBy)], ['When', when(x.at)], x.moment?.stage ? ['Stage when pressed', x.moment.stage] : null, x.reason ? ['Reason', x.reason] : null,
        x.handler ? ['Handled by', x.handler] : null, x.outcome ? ['How it ended', x.outcome] : null),
      x.passenger ? person('passenger', x.passenger, [x.earlier.passenger ? ['Earlier SOS alerts', x.earlier.passenger] : null]) : null,
      x.driver ? person('driver', x.driver, [['Vehicle', [x.driver.plate, x.driver.vehicle || x.driver.vehicleClass].filter(Boolean).join(' · ') || 'None'], ['Works with', x.driver.operator], ['Licence number', x.driver.licenceNo || 'Not on file'],
        ['Trips and rating', `${x.driver.completed} completed · ${Number(x.driver.rating).toFixed(1)}`], x.earlier.driver ? ['Earlier SOS alerts', x.earlier.driver] : null]) : null,
      x.trip && !x.driver ? p('No driver had accepted when this was pressed.', 'muted') : null,
      ...(x.others.length ? [part('Also in the car', ...x.others.map((o) => el('div', { className: 'also' }, el('span', { className: 'menutext' }, el('strong', { textContent: o.name }), el('span', { className: 'muted', textContent: `${o.from} → ${o.to} · ${o.phone ?? 'no phone number'}` })), call(o.phone, 'other', 'Call'))))] : []),
      part('Emergency contacts', ...x.contacts.map(contactCard), ...noContact()),
      x.parcel?.recipientPhone ? part('Package', facts(['Contents', x.parcel.description], ['Going to', `${x.parcel.recipientName} · ${x.parcel.recipientPhone}`]), call(x.parcel.recipientPhone, 'recipient', 'Call recipient')) : null,
      part('Where', map ? el('div', { className: 'stage' }, map.node) : null,
        x.location ? null : p('The phone did not share its location. The car’s position is used instead.', 'warn'),
        x.carNow ? el('div', { className: 'also' }, el('span', { textContent: 'Car' }), carText) : null,
        el('div', { className: 'actions' }, point(x.location, 'Open SOS location'), point(x.moment?.car, 'Open car when pressed'), point(x.carNow, 'Open car now'))),
    ];

    const trip = () => (x.trip ? [
      facts(['Reference', x.trip.ref], ['Now', x.trip.stage], ['Type', x.trip.type], ['From', x.trip.pickup.label ?? 'Pickup'], ['To', x.trip.dropoff.label ?? 'Drop-off'], ['Distance', `${x.trip.km} km`],
        ['Fare', `${naira(x.trip.fareKobo)} · ${x.trip.payment}`], ['Booked', when(x.trip.bookedAt)], x.trip.acceptedAt ? ['Driver accepted', when(x.trip.acceptedAt)] : null, x.trip.startedAt ? ['Started', when(x.trip.startedAt)] : null,
        x.trip.completedAt ? ['Completed', when(x.trip.completedAt)] : null, x.trip.source ? ['Booked through', [x.trip.source, x.trip.sourceRef].filter(Boolean).join(' · ')] : null),
      part('Timeline', el('ol', { className: 'timeline' }, ...x.trip.timeline.map((e) => el('li', {}, e.type === 'sos' ? 'SOS' : cap(words(e.type)), el('span', { className: 'muted', textContent: ` ${when(e.at)}` }))))),
    ] : [p('This SOS was not raised on a trip.', 'muted')]);

    // Ways to get the report to an officer. Each works on its own.
    const reportTools = () => el('div', { className: 'actions' }, call(config.emergency, config.emergency, `Call ${config.emergency}`),
      call(police.phone, police.name || 'police contact', `Call ${police.name || 'our police contact'}`),
      button('Copy report', async () => { await navigator.clipboard.writeText(x.report); toast('Report copied'); }),
      navigator.share ? button('Share report', () => navigator.share({ title: 'Junction SOS report', text: x.report }).catch(() => {})) : null,
      button('Download report', () => el('a', { href: URL.createObjectURL(new Blob([x.report], { type: 'text/plain' })), download: `Junction SOS ${x.id.slice(0, 8).toUpperCase()}.txt` }).click()));
    const reportBox = () => el('pre', { className: 'report', textContent: x.report, tabIndex: 0 });
    const police = () => [
      ...(x.police.length ? x.police.map((h) => part(`Reported ${when(h.at)}`, facts(['Station', h.station], h.officer ? ['Officer', h.officer] : null, h.phone ? ['Officer’s phone', h.phone] : null, h.caseNo ? ['Case number', h.caseNo] : null, ['Recorded by', h.by], h.note ? ['Note', h.note] : null),
        h.phone ? el('a', { className: 'button', href: `tel:${h.phone}`, textContent: 'Call the officer' }) : null)) : [p('Not reported to the police yet.', 'muted')]),
      part('Report', reportTools(), reportBox())];

    const history = () => [sheet.act('Add a note', () => {
      const box = el('textarea', { rows: 4, maxLength: 500 });
      box.setAttribute('aria-label', 'What happened');
      sheet.push('Add a note', box, footbar(button('Go back', sheet.pop), sheet.act('Save note', async () => done(await post('/log', { kind: 'note', text: box.value }), 'Note added'), 'primary')));
    }), x.history.length ? el('ol', { className: 'log' }, ...x.history.map((h) => el('li', {}, el('strong', { textContent: h.action }), h.detail ? el('span', { textContent: h.detail }) : null, el('span', { className: 'muted', textContent: `${h.by} · ${when(h.at)}` })))) : p('Nothing done yet.', 'muted')];

    const forward = () => sheet.act(x.police.length ? 'Add police update' : 'Forward to police', () => {
      const boxes = { station: input('Station or control room', { maxLength: 80 }), officer: input('Officer’s name and rank', { maxLength: 80 }), phone: input('Officer’s phone', { type: 'tel', maxLength: 20 }), caseNo: input('Case number', { maxLength: 40 }), note: input('Note', { maxLength: 500 }) };
      sheet.push('Forward to police', p(`1. Call ${config.emergency} or the station and give them the report. Junction cannot send it to the police by itself.`), reportTools(), el('details', {}, el('summary', { textContent: 'Read the report' }), reportBox()),
        p('2. Record who took it.'), ...Object.values(boxes),
        footbar(button('Go back', sheet.pop), sheet.act('Save handover', async () => {
          if (!boxes.station.value.trim()) boxes.station.focus();
          tab = 'Police';
          await done(await post('/police', Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, b.value]))), 'Police handover saved');
        }, 'primary')));
    }, 'danger');
    const close = () => sheet.act('Close SOS', () => {
      const how = select('How it ended', [['', 'Choose one'], ...x.outcomes.map((o) => [o, o])]);
      const box = el('textarea', { rows: 3, maxLength: 500 });
      box.setAttribute('aria-label', 'What happened');
      sheet.push('Close SOS', p('Close this only after you have reached the person who raised it, or handed it over.', 'muted'), how, box,
        footbar(button('Go back', sheet.pop), sheet.act('Close SOS', async () => done(await post('', { status: 'RESOLVED', outcome: how.value, note: box.value }), 'SOS closed'), 'primary')));
    });
    const reopen = () => sheet.act('Open again', () => {
      const box = el('textarea', { rows: 3, maxLength: 500 });
      box.setAttribute('aria-label', 'Why it is being opened again');
      sheet.push('Open again', box, footbar(button('Go back', sheet.pop), sheet.act('Open again', async () => done(await post('', { status: 'OPEN', note: box.value }), 'SOS opened again'), 'primary')));
    });

    function build() {
      seen = mark(x);
      if (map) drawMap();
      root = tabbed([['Overview', overview()], ['Trip', trip()], ['Police', police()], ['History', history()]], tab, (name) => { tab = name; });
      return [headline(who(x), x.police.length ? badge('Police told', 'pending') : null, sosBadge(x.status)), root,
        footbar(x.status === 'RESOLVED' ? reopen() : null, x.status === 'ACKNOWLEDGED' ? close() : null, forward(),
          x.status === 'OPEN' ? sheet.act('I am handling this', async () => done(await post('', { status: 'ACKNOWLEDGED' }), 'You are handling this SOS'), 'primary') : null)];
    }
    const redraw = () => sheet.show('SOS', ...build());
    async function done(fresh, text) {
      x = fresh;
      redraw();
      toast(text);
      await changed();
    }

    [x, places] = await Promise.all([api(path, { token }), places.length ? places : api('/v1/places')]);
    if (x.location || x.moment?.car || x.trip) map = createMap(places);
    // The car keeps moving and others may be working on this, so the panel keeps up. It holds
    // still while a form is open, so nothing typed is lost.
    const timer = setInterval(async () => {
      if (!sheet.isOpen()) return clearInterval(timer);
      if (!root?.isConnected) return;
      try {
        const fresh = await api(path, { token });
        if (!sheet.isOpen() || !root.isConnected) return;
        x = fresh;
        if (mark(x) !== seen) redraw();
        else if (map) drawMap();
      } catch { /* the next turn tries again */ }
    }, 5000);
    return build();
  });
}

export function safetyScreen(token, may, changed) {
  const counts = el('div', {}, skeleton());
  const list = el('div');
  let all = [];
  let key = '';
  const draw = () => {
    const q = filters.value('q').toLowerCase();
    const shown = all.filter((x) => (!filters.value('status') || x.status === filters.value('status')) && (!filters.value('by') || x.raisedBy === filters.value('by'))
      && between(x.at, filters.value('from'), filters.value('to')) && (!q || [x.passengerName, x.driverName, x.plate, x.ref, x.from, x.to, x.region, x.area].join(' ').toLowerCase().includes(q)));
    list.replaceChildren(table('SOS alerts', ['Raised by', 'When', 'Trip', 'Driver', 'Where', 'Handled by', 'Status'], shown.map((x) => ({
      id: x.id, icon: 'alert', onclick: () => openSos(token, x.id, may, changed),
      cells: [{ text: who(x), sub: cap(x.raisedBy) }, { text: when(x.at), sort: x.at }, { text: route(x), sub: x.ref ?? '' }, x.driverName ? { text: x.driverName, sub: x.plate ?? '' } : 'No driver', [x.area, x.region].filter(Boolean).join(', ') || 'Not known',
        { text: x.handler ?? 'No one yet', sub: x.police ? 'Police told' : '' }, sosBadge(x.status)],
    })), filters.any() ? 'No SOS matches these filters.' : 'No SOS alerts. If someone presses SOS, it shows here at once.'));
  };
  const filters = filterBar(draw, { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name, plate, place or trip' }), status: select('Status', [['', 'Any status'], ...Object.entries(STATUS).map(([k, [name]]) => [k, name])]),
    by: select('Raised by', [['', 'Anyone'], ['passenger', 'Passenger'], ['driver', 'Driver'], ['partner app', 'Partner app']]), ...dateBoxes() });
  const update = async () => {
    all = await api('/v1/admin/incidents', { token });
    const next = `${Math.floor(Date.now() / 60_000)}:${JSON.stringify(all)}`;
    if (next === key) return;
    key = next;
    const count = (f) => all.filter(f).length;
    counts.replaceChildren(tiles([{ label: 'Need an answer', value: count((x) => x.status === 'OPEN'), icon: 'alert', alert: all.some((x) => x.status === 'OPEN') }, { label: 'Being handled', value: count((x) => x.status === 'ACKNOWLEDGED'), icon: 'people' },
      { label: 'Reported to police', value: count((x) => x.police), icon: 'flag' }, { label: 'Closed', value: count((x) => x.status === 'RESOLVED'), icon: 'check' }]));
    draw();
  };
  return { node: el('div', {}, counts, filters.node, list), update };
}
