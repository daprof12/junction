// The desk's first page: today at a glance, and everything waiting for a decision.
import { api, board, el, h2, naira, p, render } from '/common.js';
import { mapsLink, signUpRows, ticketCard } from '/widgets.js';
import { icon } from '/icons.js';
import { ago, badge, day, facts, filePane, footbar, headline, input, matchForm, part, popup, section, tiles, toast, when, withReason, words } from '/ops-ui.js';

const FILE_REASONS = ['The photo is not clear', 'The document has expired', 'This is the wrong document', 'The name does not match the account'];
const ACCOUNT_REASONS = ['Documents are missing', 'Details do not match the documents', 'We could not confirm the business'];

export function createDashboard({ token: tokenNow, may, go, refresh }) {
  const send = (path, body) => api(path, { method: 'POST', token: tokenNow(), body });
  // Sends a decision, closes the pop-up, says so and refreshes the page.
  const decide = async (sheet, path, body, done) => {
    await send(path, body);
    sheet.close();
    toast(done);
    await load();
    await refresh();
  };
  const approve = (sheet, text, path, body, done) => sheet.act(text, () => decide(sheet, path, body, done), 'primary');

  const reviewRow = (kind, x, hint, build) => ({
    id: x.id, icon: kind === 'company' ? 'building' : 'Account', label: x.name, hint, end: badge('Waiting', 'pending'),
    onclick: () => popup(x.name, (sheet) => [headline(kind === 'company' ? 'Company to verify' : 'Driver to verify', badge('Waiting', 'pending')), ...build(),
      footbar(withReason(sheet, 'Reject', { note: 'They see this reason and can send their details again.', reasons: ACCOUNT_REASONS },
        (reason) => decide(sheet, '/v1/admin/review', { kind, id: x.id, approve: false, reason }, `${x.name} rejected`)),
      approve(sheet, 'Approve', '/v1/admin/review', { kind, id: x.id, approve: true }, `${x.name} approved`))]),
  });
  const usage = { managed: 'Junction manages everything', recruit: 'Junction finds the drivers' };
  const companyRow = (x) => reviewRow('company', x, x.type === 'private_owner' ? 'Private car owner' : `${words(x.type)} · CAC ${x.regNo}`, () => [
    facts(['Type', x.type === 'private_owner' ? 'Private car owner' : words(x.type)], x.regNo ? ['CAC number', x.regNo] : null, ['Contact', x.contactName], x.phone ? ['Phone', x.phone] : null,
      x.area ? ['Location', x.area] : null, ['Wants', usage[x.usage] ?? 'To manage cars and drivers themselves'], ['Signed up', day(x.createdAt)]),
    part(`Cars (${x.cars.length})`, ...(x.cars.length ? x.cars.map((car) => p(car)) : [p('None listed yet.', 'muted')]))]);
  const driverRow = (x) => reviewRow('driver', x, x.plate ? `Vehicle ${x.plate}` : 'No vehicle yet', () => [
    facts(['Licence number', x.licenceNo || 'Missing'], ['NIN ends', x.ninLast4 || '—'], ['Vehicle', x.plate || 'None yet']),
    ...(x.offers.length ? [part('Applied for', ...x.offers.map((o) => p(o)))] : []), ...signUpRows(x.signUp)]);

  const documentRow = (doc) => ({
    id: doc.id, icon: 'doc', label: doc.label, hint: `${doc.owner} · ${ago(doc.at)}`, end: badge('To review', 'pending'),
    onclick: () => popup(doc.label, (sheet) => [headline(doc.owner, badge('To review', 'pending')), filePane(tokenNow(), doc),
      facts(['Belongs to', `${doc.owner} (${doc.ownerRole})`], ['Expires', doc.expiresAt ? day(doc.expiresAt) : 'No expiry date'], ['Sent', when(doc.at)]),
      footbar(withReason(sheet, 'Reject', { note: 'They see this reason and are asked to upload it again.', reasons: FILE_REASONS },
        (reason) => decide(sheet, `/v1/admin/documents/${doc.id}`, { approve: false, reason }, 'Document rejected')),
      approve(sheet, 'Approve', `/v1/admin/documents/${doc.id}`, { approve: true }, 'Document approved'))]),
  });

  const identityRow = (x) => ({
    id: `${x.kind}:${x.id}`, icon: 'Account', label: x.name, hint: `${x.kind} · NIN ends ${x.last4}`, end: badge('Confirm name', 'pending'),
    onclick: () => popup(x.name, (sheet) => {
      const path = `/v1/admin/identity/${x.kind}/${x.id}`;
      return [headline('Name for withdrawals', badge('To confirm', 'pending')), p('Approve only if this name and number are on the NIN slip.', 'muted'),
        x.document ? filePane(tokenNow(), x.document) : p('No NIN slip on file, so this cannot be approved yet.', 'warn'),
        facts(['Name given', x.name], ['Name on the account', x.account], ['NIN ends', x.last4], ['Account', x.kind]),
        footbar(withReason(sheet, 'Reject', { reasons: ['The name is not the one on the slip', 'The number does not match', 'The slip is not clear'] },
          (reason) => decide(sheet, path, { approve: false, reason }, 'Name rejected')),
        x.document ? approve(sheet, 'Name matches', path, { approve: true }, 'Name confirmed') : null)];
    }),
  });

  const alertRow = (i) => {
    const path = `/v1/admin/incidents/${i.id}`;
    return {
      id: i.id, icon: 'alert', label: `SOS from ${i.driverName ?? 'a passenger'}`, hint: `raised by the ${i.raisedBy} · ${ago(i.at)}`, tone: 'risk', end: badge(words(i.status), i.status === 'OPEN' ? 'bad' : 'pending'),
      onclick: () => popup(`SOS from ${i.driverName ?? 'a passenger'}`, (sheet) => [headline('Emergency', badge(words(i.status), i.status === 'OPEN' ? 'bad' : 'pending')),
        facts(['Raised by', i.raisedBy], ['When', when(i.at)], i.reason ? ['Reason', i.reason] : null, i.driverName ? ['Driver', i.driverName] : null,
          i.passenger ? ['Passenger', `${i.passenger.name || 'No name'} · ${i.passenger.phone}`] : null,
          i.passenger?.emergencyPhone ? ['Emergency contact', `${i.passenger.emergencyName} · ${i.passenger.emergencyPhone}`] : null),
        i.location ? mapsLink(i.location, 'Open location') : p('No location was shared.', 'warn'),
        i.passenger ? el('a', { className: 'button', href: `tel:${i.passenger.phone}`, textContent: 'Call the passenger' }) : null,
        i.passenger?.emergencyPhone ? el('a', { className: 'button', href: `tel:${i.passenger.emergencyPhone}`, textContent: 'Call the emergency contact' }) : null,
        footbar(sheet.act('Resolve', () => decide(sheet, path, { status: 'RESOLVED' }, 'Alert resolved')),
          i.status === 'OPEN' ? approve(sheet, 'Acknowledge', path, { status: 'ACKNOWLEDGED' }, 'Alert acknowledged') : null)]),
    };
  };

  const disputeRow = (x) => {
    const path = `/v1/admin/disputes/${x.id}`;
    return {
      id: x.id, icon: 'flag', label: words(x.reason).replace(/^./, (c) => c.toUpperCase()), hint: `from the ${x.raisedBy} · ${x.trip.from} → ${x.trip.to}`, end: badge('Open', 'pending'),
      onclick: () => popup('Trip report', (sheet) => {
        const note = input('Decision, shown to the person who reported', { maxLength: 500 });
        return [headline(words(x.reason), badge('Open', 'pending')), p(x.details),
          facts(['Reported by', x.raisedBy], ['Trip', `${x.trip.from} → ${x.trip.to}`], ['Fare', `${naira(x.trip.fareKobo)} · ${x.trip.payment}`], ['Driver', x.trip.driverName ?? 'None']),
          part('What happened', el('ol', { className: 'timeline' }, ...x.trip.timeline.map((e) => el('li', {}, words(e.type), el('span', { className: 'muted', textContent: ` ${when(e.at)}` }))))), note,
          footbar(sheet.act('Turn down', () => decide(sheet, path, { outcome: 'REJECTED', note: note.value }, 'Report turned down')),
            sheet.act('Uphold', () => decide(sheet, path, { outcome: 'UPHELD', note: note.value }, 'Report upheld'), 'primary'))];
      }),
    };
  };

  const carlessRow = (x, cars) => ({
    id: `car:${x.id}`, icon: 'car', label: x.name, hint: [`wants ${x.wants}`, x.address, x.verified ? '' : 'not verified yet'].filter(Boolean).join(' · '),
    end: badge(x.offered ? 'Offer sent' : 'Needs a car', x.offered ? '' : 'pending'),
    onclick: () => popup(x.name, (sheet) => [headline(x.offered ? 'Offer sent. You can change it.' : 'Needs a car'),
      facts(['Wants', x.wants], ['Experience', x.yearsDriving === null ? 'Not given' : `${x.yearsDriving} years`], x.address ? ['Address', x.address] : null, ['Verified', x.verified ? 'Yes' : 'Not yet']),
      ...matchForm(sheet, x, cars, (body) => decide(sheet, `/v1/admin/matching/${x.id}`, body, `Offer sent to ${x.name}`))]),
  });

  const ticketRow = (t) => ({
    id: t.id, icon: 'inApp', label: t.subject, hint: `from a ${t.role} · ${ago(t.at)}`, end: badge('Open', 'pending'),
    onclick: () => popup('Support request', (sheet) => ticketCard(t, tokenNow, async () => { sheet.close(); toast('Support request updated'); await load(); await refresh(); }, true)),
  });

  async function load() {
    const token = tokenNow();
    const [d, { counts: c }, identities, matching] = await Promise.all([api('/v1/admin/overview', { token }), api('/v1/admin/live', { token }),
      may('verify') ? api('/v1/admin/identity', { token }) : [], may('fleet') ? api('/v1/admin/matching', { token }) : null]);
    const alerts = d.incidents.filter((i) => i.status !== 'RESOLVED');
    const live = may('safety') || may('fleet') ? () => go('Live') : undefined;
    const trips = may('safety') ? () => go('Trips') : undefined;
    // [permission, title, rows, what it is called when there is nothing]
    const queues = [
      ['safety', 'SOS alerts', alerts.map(alertRow)],
      ['safety', 'Trip reports', d.disputes.map(disputeRow)],
      ['safety', 'Support requests', d.tickets.filter((t) => t.status === 'OPEN').map(ticketRow)],
      ['verify', 'Documents to review', d.documents.map(documentRow)],
      ['verify', 'Companies to verify', d.companies.map(companyRow)],
      ['verify', 'Drivers to verify', d.drivers.map(driverRow)],
      ['verify', 'Names to confirm', identities.map(identityRow)],
      ['fleet', 'Drivers without a car', (matching?.drivers ?? []).map((x) => carlessRow(x, matching.cars))],
    ].filter(([area]) => may(area));
    const busy = queues.filter(([, , rows]) => rows.length);
    const clear = queues.filter(([, , rows]) => !rows.length);
    // The clock moves the "5 min" labels, so the page is drawn again each minute.
    render(`desk:${Math.floor(Date.now() / 60_000)}:${JSON.stringify([d, c, identities, matching])}`, () => [
      alerts.length ? el('button', { type: 'button', className: 'sosbar', onclick: () => document.querySelector(`#view [data-record="${alerts[0].id}"]`)?.click() },
        icon('alert'), el('span', { textContent: alerts.length === 1 ? 'An SOS alert is open. Answer it first.' : `${alerts.length} SOS alerts are open. Answer them first.` })) : null,
      tiles([
        { label: 'Drivers online', value: c.online, icon: 'car', onclick: live }, { label: 'Free drivers', value: c.free, icon: 'check', onclick: live },
        { label: 'Waiting for a driver', value: c.searching, icon: 'Trips', alert: c.searching > 0, onclick: live }, { label: 'Trips under way', value: c.underway, icon: 'pin', onclick: live },
        { label: 'Completed today', value: c.completedToday, icon: 'flag', onclick: trips }, { label: 'Fares today', value: naira(c.faresTodayKobo), icon: 'Wallet', onclick: trips },
        { label: 'Our fees today', value: naira(c.feesTodayKobo), icon: 'Earnings', onclick: trips },
      ]),
      queues.length ? el('h2', { className: 'group', textContent: busy.length ? `Waiting for you · ${busy.reduce((n, [, , rows]) => n + rows.length, 0)}` : 'Waiting for you' }) : null,
      board(...busy.map(([, title, rows]) => section(title, rows, ''))),
      clear.length ? el('section', { className: 'clearbox' }, h2(busy.length ? 'Nothing waiting in' : 'You are all caught up'),
        el('ul', { className: 'ticks' }, ...clear.map(([, title]) => el('li', { textContent: title })))) : null,
    ], 'desk');
  }
  return load;
}
