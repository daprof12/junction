// The safety desk: everything known about an SOS, what was done about it, and the handover to police.
// Nothing here reaches the police by itself. A person calls 112 or a station and records it.
import { AppError } from './domain.js';
import { areaOfPoint, stateOfPoint } from './regions.js';

const RIDING = ['ACCEPTED', 'ARRIVED', 'IN_PROGRESS'];
export const OUTCOMES = ['Everyone is safe', 'Pressed by mistake', 'Handed to the police', 'Medical help arrived', 'Could not reach anyone', 'Other'];
const PEOPLE = { passenger: 'the passenger', driver: 'the driver', emergency: 'the emergency contact', recipient: 'the person receiving the package', other: 'another passenger', company: 'the company', 112: '112' };
const ANSWERS = { answered: 'Answered', no_answer: 'No answer', wrong_number: 'Wrong number' };
const STAGE = { SEARCHING: 'Looking for a driver', ACCEPTED: 'Driver on the way to pickup', ARRIVED: 'Driver at pickup', IN_PROGRESS: 'On the trip', COMPLETED: 'Trip completed', CANCELLED: 'Cancelled', NO_DRIVER: 'No driver found' };
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const need = (value, max, message) => {
  const s = text(value, max);
  if (!s) throw new AppError(400, 'missing_field', message);
  return s;
};
const when = (t) => new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const spot = (p) => (p ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : '');

export function createSafety({ platform, fleet, accounts, documents, phoneOf }) {
  const find = (id) => {
    const incident = platform.incidents.find((i) => i.id === id);
    if (!incident) throw new AppError(404, 'not_found', 'SOS not found');
    return incident;
  };
  const orderOf = (i) => platform.orders.get(i.orderId) ?? null;
  const riderIdOf = (i) => orderOf(i)?.riderId ?? (i.raisedBy === 'rider' ? i.userId : null) ?? null;
  const raiser = { rider: 'passenger', driver: 'driver', partner: 'partner app' };
  const record = (i, who, action, detail = '') => (i.history ??= []).push({ at: platform.now(), by: who.name, action, detail });
  const audit = (action, id, reason = '', detail = '') => fleet.audit.push({ action, kind: 'SOS', id, reason, detail, at: platform.now() });

  function passengerOf(i) {
    const id = riderIdOf(i);
    if (!id) return null;
    const a = accounts.byId(id);
    if (!a) return { id: null, name: 'Name not on file', phone: null };
    return { id, name: a.name || 'No name', phone: a.phone, since: a.createdAt, photo: !!documents.latest('rider', id, 'selfie') };
  }

  function driverOf(i) {
    const d = platform.drivers.get(i.driverId);
    if (!d) return null;
    const companyId = fleet.activeContract(d.id)?.companyId ?? d.partnerId;
    const company = fleet.companies.get(companyId);
    return {
      // Someone driving for a partner app has no Junction inbox.
      id: d.bot || d.viaPartnerApi ? null : d.id, name: d.name, phone: phoneOf('driver', d.id), plate: d.plate, vehicleClass: d.vehicleClass,
      vehicle: [d.color, d.make, d.model].filter(Boolean).join(' '), licenceNo: d.licenceNo, ninLast4: d.ninLast4, rating: d.rating, completed: d.completed,
      verified: d.verified, photo: !!documents.latest('driver', d.id, 'selfie'),
      operator: company?.name ?? platform.operatorName(d.partnerId), operatorPhone: company?.phone ?? null,
    };
  }

  // Everyone else in a shared car while this trip was running.
  function othersOf(order) {
    if (!order?.groupId) return [];
    return [...platform.orders.values()].filter((o) => o.id !== order.id && o.groupId === order.groupId && (RIDING.includes(o.state) || o.completedAt))
      .map((o) => ({ id: o.riderId, name: accounts.byId(o.riderId)?.name || 'No name', phone: phoneOf('rider', o.riderId), state: STAGE[o.state], from: o.pickup.label ?? 'Pickup', to: o.dropoff.label ?? 'Drop-off' }));
  }

  // Who can be reached for each person in this alert, and how the last try went.
  function contactsOf(i) {
    const list = [];
    const add = (key, side, person, label, name, phone) => {
      if (!phone) return;
      const last = i.contacted?.findLast((c) => c.key === key);
      list.push({
        key, side, person, label, name, phone, last: last ? { at: last.at, by: last.by, result: ANSWERS[last.result], note: last.note } : null,
        // Says nothing about where they are or what happened: we do not know who will read it.
        text: `Hello ${name.split(' ')[0]}, this is the Junction safety team. ${person} gave us your number. We are checking that they are safe. Have you heard from them? Please call us back on this number.`,
      });
    };
    const riderId = riderIdOf(i);
    const rider = riderId && accounts.byId(riderId);
    if (rider) add('passenger', 'passenger', rider.name || 'A passenger', 'Emergency contact', rider.emergencyName, rider.emergencyPhone);
    const d = platform.drivers.get(i.driverId);
    const account = d && accounts.forSubject('driver', d.id);
    if (account) add('driver', 'driver', d.name, 'Emergency contact', account.emergencyName, account.emergencyPhone);
    if (d?.onboarding) add('guarantor', 'driver', d.name, 'Guarantor', d.onboarding.guarantorName, d.onboarding.guarantorPhone);
    for (const o of othersOf(orderOf(i))) {
      const a = accounts.byId(o.id);
      if (a) add(`other-${o.id}`, 'other', o.name, 'Emergency contact', a.emergencyName, a.emergencyPhone);
    }
    return list;
  }

  // One line for a list. Phone numbers are only in the full record.
  function summary(i) {
    const o = orderOf(i);
    const d = platform.drivers.get(i.driverId);
    const at = i.location ?? i.moment?.car ?? o?.pickup;
    return {
      id: i.id, at: i.at, lastAt: i.lastAt ?? i.at, presses: i.presses ?? 1, status: i.status, raisedBy: raiser[i.raisedBy] ?? i.raisedBy, reason: i.reason ?? '',
      passengerName: passengerOf(i)?.name ?? null, driverName: d?.name ?? null, plate: d?.plate ?? null, ref: o ? o.id.slice(0, 8).toUpperCase() : null,
      from: o?.pickup.label ?? null, to: o?.dropoff.label ?? null, region: stateOfPoint(at), area: areaOfPoint(at),
      handler: i.handler ?? null, police: !!i.police?.length, outcome: i.outcome ?? '',
    };
  }

  function detail(i) {
    const o = orderOf(i);
    const d = platform.drivers.get(i.driverId);
    const riderId = riderIdOf(i);
    const step = (type) => o?.events.findLast((e) => e.type === type)?.at ?? null;
    const before = platform.incidents.filter((x) => x !== i);
    const out = {
      ...summary(i), location: i.location ?? null, moment: i.moment ? { ...i.moment, stage: STAGE[i.moment.state] ?? null } : null,
      passenger: passengerOf(i), driver: driverOf(i), others: othersOf(o), contacts: contactsOf(i), answers: Object.entries(ANSWERS),
      // Where the car is now matters until the alert is closed.
      carNow: d?.location && i.status !== 'RESOLVED' ? { ref: d.mapRef, name: d.name, plate: d.plate, vehicleClass: d.vehicleClass, color: d.color, lat: d.location.lat, lng: d.location.lng, at: d.lastSeen } : null,
      trip: o ? {
        id: o.id, ref: o.id.slice(0, 8).toUpperCase(), type: o.shared ? 'Shared seat' : o.mode === 'delivery' ? 'Delivery' : 'Ride', stage: STAGE[o.state], running: RIDING.includes(o.state),
        pickup: o.pickup, dropoff: o.dropoff, km: Math.round(o.km * 10) / 10, fareKobo: o.fareKobo, payment: o.payment,
        bookedAt: o.createdAt, acceptedAt: step('ACCEPTED'), startedAt: step('IN_PROGRESS'), completedAt: o.completedAt ?? null,
        source: o.sourcePartner ? platform.operatorName(o.sourcePartner) : null, sourceRef: o.partnerRef ?? null,
        timeline: o.events.map((e) => ({ type: e.type, at: e.at })),
      } : null,
      parcel: o?.parcel ? { description: o.parcel.description, weightKg: o.parcel.weightKg, recipientName: o.parcel.recipientName, recipientPhone: o.parcel.recipientPhone } : null,
      earlier: {
        passenger: riderId ? before.filter((x) => riderIdOf(x) === riderId).length : 0,
        driver: i.driverId ? before.filter((x) => x.driverId === i.driverId).length : 0,
      },
      history: [...(i.history ?? [])].reverse(), police: (i.police ?? []).map(({ report, ...x }) => x), outcomes: OUTCOMES,
    };
    return { ...out, report: report(out) };
  }

  // Plain text, so it can be read out on a call or pasted anywhere.
  function report(x) {
    const line = (label, ...values) => (values.some(Boolean) ? `${label}: ${values.filter(Boolean).join(', ')}` : null);
    const block = (title, ...lines) => (lines.some(Boolean) ? [`\n${title}`, ...lines.filter(Boolean)] : []);
    const map = (p) => (p ? `https://www.google.com/maps?q=${p.lat},${p.lng}` : '');
    return [
      'JUNCTION SOS REPORT', line('SOS number', x.id.slice(0, 8).toUpperCase()), line('Raised', when(x.at)), line('Raised by', `the ${x.raisedBy}`),
      x.presses > 1 ? line('Pressed again', `${x.presses} times in all, last at ${when(x.lastAt)}`) : null, line('Reason given', x.reason),
      ...block('WHERE', line('Phone location when pressed', spot(x.location), map(x.location)), line('Car when pressed', spot(x.moment?.car), map(x.moment?.car)),
        x.carNow ? line(`Car last seen ${when(x.carNow.at)}`, spot(x.carNow), map(x.carNow)) : null, line('Near', x.area, x.region)),
      ...block('PASSENGER', line('Name', x.passenger?.name), line('Phone', x.passenger?.phone)),
      ...block('DRIVER AND VEHICLE', line('Name', x.driver?.name), line('Phone', x.driver?.phone), line('Plate', x.driver?.plate), line('Vehicle', x.driver?.vehicle, x.driver?.vehicleClass),
        line('Licence number', x.driver?.licenceNo), line('Works with', x.driver?.operator, x.driver?.operatorPhone)),
      ...block('TRIP', line('Reference', x.trip?.ref), line('Type', x.trip?.type), line('From', x.trip?.pickup.label, spot(x.trip?.pickup)), line('To', x.trip?.dropoff.label, spot(x.trip?.dropoff)),
        line('When pressed', x.moment?.stage), line('Now', x.trip?.stage), x.trip ? line('Booked', when(x.trip.bookedAt)) : null, x.trip?.startedAt ? line('Started', when(x.trip.startedAt)) : null,
        line('Booked through', x.trip?.source, x.trip?.sourceRef)),
      ...block('PACKAGE', line('Contents', x.parcel?.description), line('Going to', x.parcel?.recipientName, x.parcel?.recipientPhone)),
      ...block('ALSO IN THE CAR', ...x.others.map((o) => [o.name, o.phone, `${o.from} to ${o.to}`].filter(Boolean).join(', '))),
      ...block('EMERGENCY CONTACTS', ...x.contacts.map((c) => line(`${c.label} of ${c.person}`, c.name, c.phone, c.last && `${c.last.result.toLowerCase()} on ${when(c.last.at)}`))),
      `\nPrepared ${when(platform.now())} by the Junction safety desk.`,
    ].filter((s) => s !== null).join('\n');
  }

  const opened = new Map(); // "staff:sos" -> when it was last logged as opened

  return {
    summary,
    list: () => platform.incidents.map(summary).sort((a, b) => (a.status === 'RESOLVED') - (b.status === 'RESOLVED') || b.lastAt - a.lastAt),
    open(id, who) {
      const i = find(id);
      // The panel refreshes while it is open, so one visit is logged once.
      const key = `${who.id}:${id}`;
      if (platform.now() - (opened.get(key) ?? -Infinity) > 3_600_000) audit('opened', id);
      opened.set(key, platform.now());
      return detail(i);
    },
    // The face photo given for the identity check, for the two people in this SOS only.
    photo(id, person) {
      const i = find(id);
      const [role, ownerId] = person === 'driver' ? ['driver', i.driverId] : ['rider', riderIdOf(i)];
      const doc = ownerId && documents.latest(role, ownerId, 'selfie');
      if (!doc) throw new AppError(404, 'not_found', 'File not found');
      return documents.open('admin', null, doc.id);
    },
    setStatus(id, body, who) {
      const i = find(id);
      const note = text(body.note, 500);
      if (body.status === 'ACKNOWLEDGED') {
        if (i.status !== 'OPEN') throw new AppError(409, 'bad_state', `${i.handler ?? 'Someone'} is already handling this`);
        i.handler = who.name;
        record(i, who, 'Took charge');
      } else if (body.status === 'RESOLVED') {
        if (i.status === 'RESOLVED') throw new AppError(409, 'bad_state', 'This SOS is already closed');
        if (!OUTCOMES.includes(body.outcome)) throw new AppError(400, 'missing_field', 'Choose how it ended');
        need(note, 500, 'Say what happened before closing this');
        Object.assign(i, { outcome: body.outcome, resolvedAt: platform.now() });
        record(i, who, `Closed: ${body.outcome}`, note);
      } else if (body.status === 'OPEN') {
        if (i.status !== 'RESOLVED') throw new AppError(409, 'bad_state', 'This SOS is still open');
        need(note, 500, 'Say why you are opening it again');
        Object.assign(i, { outcome: '', resolvedAt: null, handler: null });
        record(i, who, 'Opened again', note);
      } else throw new AppError(400, 'bad_status', 'Unknown status');
      i.status = body.status;
      audit({ ACKNOWLEDGED: 'took charge of', RESOLVED: 'closed', OPEN: 'reopened' }[body.status], id, note, body.status === 'RESOLVED' ? body.outcome : '');
      return detail(i);
    },
    // What the person at the desk did: a call, a message or a note.
    log(id, body, who) {
      const i = find(id);
      const contact = body.contact === undefined ? null : contactsOf(i).find((c) => c.key === body.contact);
      if (contact) {
        const them = `${contact.name}, ${contact.label.toLowerCase()} of ${contact.person}`;
        if (body.kind === 'call') record(i, who, `Started a call to ${them}`);
        else if (body.kind === 'message') record(i, who, `Prepared a text to ${them}`);
        else if (body.kind === 'answer' && Object.hasOwn(ANSWERS, body.result)) {
          const note = text(body.text, 500);
          (i.contacted ??= []).push({ key: contact.key, at: platform.now(), by: who.name, result: body.result, note });
          record(i, who, `${ANSWERS[body.result]}: ${them}`, note);
        } else throw new AppError(400, 'bad_type', 'Choose what happened');
      } else if (body.kind === 'note') record(i, who, 'Note', need(body.text, 500, 'Write the note'));
      else if (['call', 'message'].includes(body.kind) && Object.hasOwn(PEOPLE, body.person)) record(i, who, `${body.kind === 'call' ? 'Started a call to' : 'Sent a message to'} ${PEOPLE[body.person]}`);
      else throw new AppError(400, 'bad_type', 'Unknown entry');
      return detail(i);
    },
    // Kept with exactly what was handed over, in case it is asked for later.
    police(id, body, who) {
      const i = find(id);
      const entry = {
        at: platform.now(), by: who.name, station: need(body.station, 80, 'Enter the station or control room'), officer: text(body.officer, 80),
        phone: text(body.phone, 20), caseNo: text(body.caseNo, 40), note: text(body.note, 500), report: detail(i).report,
      };
      (i.police ??= []).push(entry);
      record(i, who, 'Reported to the police', [entry.station, entry.officer, entry.phone, entry.caseNo && `Case ${entry.caseNo}`, entry.note].filter(Boolean).join(' · '));
      audit('reported to the police', id, '', [entry.station, entry.caseNo].filter(Boolean).join(' · '));
      return detail(i);
    },
    // An account named in an open SOS is kept until the alert is closed.
    holds: (role, id) => platform.incidents.some((i) => i.status !== 'RESOLVED' && (role === 'driver' ? i.driverId === id : riderIdOf(i) === id)),
  };
}
