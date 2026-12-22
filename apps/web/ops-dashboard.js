// The desk's first page: today at a glance, and everything waiting for a decision.
import { ask, sure } from '/confirm.js';
import { api, button, el, h2, naira, p, render, row } from '/common.js';
import { signUpRows, ticketCard } from '/widgets.js';
import { icon } from '/icons.js';
import { columns } from '/charts.js';
import { config } from '/config.js';
import { depositCard, disagreementCard, lossCard, recordCard, transferCard } from '/handover.js';
import { openSos, sosRow } from '/ops-safety.js';
import { ago, badge, day, facts, filePane, footbar, headline, input, matchForm, part, popup, section, step, tiles, toast, when, withReason, words } from '/ops-ui.js';

const FILE_REASONS = ['The photo is not clear', 'The document has expired', 'This is the wrong document', 'The name does not match the account'];
const FEW = 5; // rows shown in each queue before "Show all"
const KINDS = [['ride', 'Rides', 'car'], ['shared', 'Shared seats', 'people'], ['delivery', 'Deliveries', 'bag']];
const clock = (h) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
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
  const approve = (sheet, text, path, body, done, note) => sheet.act(text, sure({ title: note?.title ?? `${text}?`, danger: false, text: note?.text ?? note, yes: text }, () => decide(sheet, path, body, done)), 'primary');

  const reviewRow = (kind, x, hint, build) => ({
    id: x.id, at: x.createdAt, icon: kind === 'company' ? 'building' : 'Account', label: x.name, hint, end: badge('Waiting', 'pending'),
    onclick: () => popup(x.name, (sheet) => [headline(kind === 'company' ? 'Company to verify' : 'Driver to verify', badge('Waiting', 'pending')), ...build(),
      footbar(withReason(sheet, 'Reject', { note: 'They see this reason and can send their details again.', reasons: ACCOUNT_REASONS },
        (reason) => decide(sheet, '/v1/admin/review', { kind, id: x.id, approve: false, reason }, `${x.name} rejected`)),
      approve(sheet, 'Approve', '/v1/admin/review', { kind, id: x.id, approve: true }, `${x.name} approved`, { title: `Approve ${x.name}?`, text: kind === 'driver' ? 'You checked who they are and their papers. They can go online and carry passengers.' : 'You checked their registration. They can add cars and take on drivers.' }))]),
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
    id: doc.id, at: doc.at, icon: 'doc', label: doc.label, hint: `${doc.owner} · ${ago(doc.at)}`, end: badge('To review', 'pending'),
    onclick: () => popup(doc.label, (sheet) => [headline(doc.owner, badge('To review', 'pending')), filePane(tokenNow(), doc),
      facts(['Belongs to', `${doc.owner} (${doc.ownerRole})`], ['Expires', doc.expiresAt ? day(doc.expiresAt) : 'No expiry date'], ['Sent', when(doc.at)]),
      footbar(withReason(sheet, 'Reject', { note: 'They see this reason and are asked to upload it again.', reasons: FILE_REASONS },
        (reason) => decide(sheet, `/v1/admin/documents/${doc.id}`, { approve: false, reason }, 'Document rejected')),
      approve(sheet, 'Approve', `/v1/admin/documents/${doc.id}`, { approve: true }, 'Document approved', `You checked that this ${doc.label.toLowerCase()} is real, readable and in date.`))]),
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
        x.document ? approve(sheet, 'Name matches', path, { approve: true }, 'Name confirmed', `Withdrawals can then be sent to ${x.account}.`) : null)];
    }),
  });

  const alertRow = (x) => sosRow(x, () => openSos(tokenNow(), x.id, may, async () => { await load(); await refresh(); }));

  const disputeRow = (x) => {
    const path = `/v1/admin/disputes/${x.id}`;
    return {
      id: x.id, at: x.at, icon: 'flag', label: words(x.reason).replace(/^./, (c) => c.toUpperCase()), hint: `from the ${x.raisedBy} · ${x.trip.from} → ${x.trip.to}`, end: badge('Open', 'pending'),
      onclick: () => popup('Trip report', (sheet) => {
        const note = input('Decision, shown to the person who reported', { maxLength: 500 });
        return [headline(words(x.reason), badge('Open', 'pending')), p(x.details),
          facts(['Reported by', x.raisedBy], ['Trip', `${x.trip.from} → ${x.trip.to}`], ['Fare', `${naira(x.trip.fareKobo)} · ${x.trip.payment}`], ['Driver', x.trip.driverName ?? 'None']),
          part('What happened', el('ol', { className: 'timeline' }, ...x.trip.timeline.map((e) => el('li', {}, words(e.type), el('span', { className: 'muted', textContent: ` ${when(e.at)}` }))))), note,
          footbar(sheet.act('Turn down', sure({ title: 'Turn this report down?', text: 'The person who reported reads your decision. It cannot be opened again.', yes: 'Turn it down' }, () => decide(sheet, path, { outcome: 'REJECTED', note: note.value }, 'Report turned down'))),
            sheet.act('Uphold', sure({ title: 'Uphold this report?', danger: false, text: 'It counts against the other side, and the person who reported reads your decision.', yes: 'Uphold it' }, () => decide(sheet, path, { outcome: 'UPHELD', note: note.value }, 'Report upheld')), 'primary'))];
      }),
    };
  };

  // A payment or deposit the two sides see differently. Both read the reason.
  const disagreementRow = (x) => {
    const path = `/v1/admin/disagreements/${x.id}`;
    const c = x.contract;
    const token = tokenNow();
    const sent = c.deposit?.returnedKobo ?? 0;
    const kept = x.amountKobo - (c.deposit?.rentKobo ?? 0) - sent;
    const verdict = (sheet, text, uphold, hint, extra, body = () => ({})) => step(sheet, text, () => {
      const why = input('Your reason, shown to both sides', { maxLength: 500, placeholder: '' });
      return [p(hint, 'muted'), ...extra, why, footbar(button('Go back', sheet.pop), sheet.act(text, async () => {
        if (!why.value.trim()) throw new Error('Give your reason first');
        if (!(await ask({ title: `${text}?`, danger: false, text: 'Both sides are told now, with your reason.', yes: 'Send the decision' }))) return undefined;
        return decide(sheet, path, { uphold, reason: why.value, ...body() }, 'Decision sent to both sides');
      }, 'primary'))];
    }, uphold ? 'primary' : '');
    const back = input('Amount to send back (₦)', { type: 'number', min: 0, value: kept / 100 });
    const deposit = x.kind === 'deposit';
    const title = { deposit: 'Deposit disagreement', papers: 'Papers not handed over', charge: 'Charge disagreement', loss: 'Write-off disagreement' }[x.kind] ?? 'Payment disagreement';
    const share = input('The driver’s share (₦)', { type: 'number', min: 0, value: x.amountKobo / 100 });
    // What each answer does: [when the company is right, when the driver is right].
    const means = {
      deposit: ['The deposit stays as the company settled it.', 'The company is asked to send this amount and record it. This does not move money.'],
      papers: ['Nothing changes. The driver can ask again if the papers stay late.', 'The company gets 7 more days to hand over what is missing.'],
      charge: ['The driver still has to pay it.', 'The charge is cancelled.'], loss: ['The share stays as it is.', 'The driver’s share becomes this amount. This does not move money.'],
    }[x.kind];
    const paysOff = x.kind === 'payment' && c.toOwnKobo !== null && x.amountKobo >= c.toOwnKobo;
    return {
      id: x.id, at: x.at, icon: 'Wallet', label: title, hint: [`${x.driverName} and ${x.companyName}`, x.amountKobo ? naira(x.amountKobo) : x.plate].join(' · '), end: badge(x.answer ? 'Both sides heard' : 'Open', 'pending'),
      onclick: () => popup(title, (sheet) => [headline(`${x.driverName} and ${x.companyName}`, badge(x.answer ? 'Both sides heard' : 'Company has not answered', 'pending')),
        disagreementCard(token, x),
        facts(['Driver', x.driverPhone ? `${x.driverName} · ${x.driverPhone}` : x.driverName], ['Company', `${x.companyName} · ${x.companyPhone}`], ['Car', x.plate], x.kind === 'payment' ? ['Told the company', day(x.claimedAt)] : null, ['Asked us', when(x.at)],
          ['Charged so far', naira(c.chargedKobo)], ['Paid so far', naira(c.paidKobo)], ['Driver owes', naira(c.arrearsKobo)]),
        x.managed ? p('Our fleet team runs this car, so the company here is us. Someone else than the person who answered the driver should decide.', 'warn') : null,
        x.kind === 'papers' ? transferCard(token, c, false) : null, x.kind === 'loss' ? lossCard(c) : null, x.kind === 'charge' ? row('Charged', `${naira(x.amountKobo)} on ${day(x.claimedAt)}`) : null,
        deposit ? depositCard(c) : null, deposit ? recordCard(token, c, 'given') : null, deposit ? recordCard(token, c, 'returned') : null,
        part('What they agreed', p(c.terms.description)),
        part('Payments recorded', ...(c.payments.length ? c.payments.slice(-6).toReversed().map((y) => row(`${day(y.at)} · ${y.ref}`, naira(y.amountKobo))) : [p('None yet.', 'muted')])),
        footbar(verdict(sheet, 'The company is right', false, means?.[0] ?? 'The payment does not count.', []),
          verdict(sheet, 'The driver is right', true, means?.[1] ?? `${naira(x.amountKobo)} counts as paid from now.${paysOff ? ' That pays the car off, and it becomes the driver’s.' : ''}`,
            deposit ? [sent ? p(`${naira(sent)} is recorded as sent already, and ${naira(kept)} was kept. Enter more than ${naira(kept)} only if that transfer never arrived: its record is then removed.`, 'warn') : null, back].filter(Boolean) : x.kind === 'loss' ? [facts(['The insurer paid', naira(c.loss.paidKobo)], ['The driver has paid in', naira(c.paidKobo)]), share] : [], () => (deposit || x.kind === 'loss' ? { amountKobo: Math.round(Number((deposit ? back : share).value) * 100) } : {})))]),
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
    id: t.id, at: t.at, icon: 'inApp', label: t.subject, hint: `from a ${t.role} · ${ago(t.at)}`, end: badge('Open', 'pending'),
    onclick: () => popup('Support request', (sheet) => ticketCard(t, tokenNow, async () => { sheet.close(); toast('Support request updated'); await load(); await refresh(); }, true)),
  });

  // A trip the live view has marked: no driver yet, or something is taking too long.
  const troubleRow = (t) => ({ id: `trip:${t.id}`, icon: KINDS.find(([id]) => id === t.type)[2], label: `${t.from} → ${t.to}`, hint: t.driverName ? `${t.driverName} · ${t.plate}` : 'No driver yet', end: badge(t.flag, 'bad'), onclick: () => go('Live', t.id) });
  // Work that is done on another page. The row leads there.
  const otherRow = (x) => ({ id: `${x.page}:${x.record}:${x.title}`, at: x.at, icon: x.icon, label: x.title, hint: [x.hint, x.at ? ago(x.at) : ''].filter(Boolean).join(' · '), end: x.urgent ? badge('Urgent', 'bad') : null, onclick: () => go(x.page, x.record) });

  // ---- the page ----
  let only = ''; // the one queue being looked at
  const whole = new Set(); // queues opened in full
  let elsewhere = [];
  let askedAt = 0;
  let setup = null;
  let chart = { key: '', node: null };
  let again = () => {};

  // Oldest first, and only a few of a long queue. Rows held back stay in the page, so a link to one still opens it.
  function queue([, title, rows]) {
    const sorted = rows.every((r) => r.at) ? rows.toSorted((a, b) => a.at - b.at) : rows;
    const oldest = sorted[0].at && rows.length > 1 && Date.now() - sorted[0].at > 3_600_000 ? p(`Oldest: ${ago(sorted[0].at)}`, 'muted since') : null;
    const node = section(title, sorted, '', ...(oldest ? [oldest] : []));
    node.hidden = !!only && only !== title;
    if (sorted.length > FEW + 1 && only !== title && !whole.has(title)) {
      [...node.querySelector('.items').children].slice(FEW).forEach((x) => { x.hidden = true; });
      node.append(button(`Show all ${sorted.length}`, () => { whole.add(title); again(); }, 'compact'));
    }
    return node;
  }

  function hourChart(t) {
    const key = JSON.stringify([t.hours, t.hoursBefore, t.hour]);
    // The same chart is kept while its numbers are the same, so what a pointer is reading does not vanish.
    if (chart.key !== key) {
      chart = { key, node: columns(t.hours.map((value, h) => ({ name: clock(h), title: `${clock(h)} to ${clock((h + 1) % 24)}`, value, future: h > t.hour, lines: [['yesterday', String(t.hoursBefore[h])]] })), 'Bookings today by the hour', { count: true }) };
    }
    return chart.node;
  }

  const panel = (title, ...nodes) => el('section', { className: 'panel' }, h2(title), ...nodes);
  const kindsPanel = (kinds, onKind) => panel('By trip type', el('div', { className: 'kinds' },
    el('div', { className: 'kindrow head' }, el('span'), ...['Waiting', 'On now', 'Done today'].map((x) => el('span', { textContent: x }))),
    ...KINDS.map(([id, label, glyph]) => {
      const { waiting, underway, completed } = kinds[id];
      const node = el(onKind ? 'button' : 'div', { className: 'kindrow', ...(onKind && { type: 'button', onclick: () => onKind(id) }) }, el('span', {}, icon(glyph), label), ...[waiting, underway, completed].map((n) => el('strong', { className: n ? '' : 'none', textContent: String(n) })));
      if (onKind) node.setAttribute('aria-label', `${label}: ${waiting} waiting, ${underway} on now, ${completed} done today. Open on the live map`);
      return node;
    })));

  // quiet is the refresh every few seconds, which asks for the slower lists less often.
  async function load(quiet = false) {
    const token = tokenNow();
    const others = may('money') || may('fleet') || may('messages');
    const slow = others && (!quiet || Date.now() - askedAt > 9000);
    const [d, live, identities, matching, more, set] = await Promise.all([api('/v1/admin/overview', { token }), api('/v1/admin/live', { token }),
      may('verify') ? api('/v1/admin/identity', { token }) : [], may('fleet') ? api('/v1/admin/matching', { token }) : null,
      slow ? api('/v1/admin/notifications?for=dashboard', { token }) : elsewhere, may('settings') && !quiet ? api('/v1/admin/settings', { token }) : null]);
    if (slow) askedAt = Date.now();
    elsewhere = more;
    if (set?.setup) setup = { done: set.setup.filter((x) => x.ok).length, of: set.setup.length };
    const { counts: c } = live;
    const { today: t } = d;
    const trouble = live.trips.filter((x) => x.flag);
    const alerts = d.incidents.filter((i) => i.status !== 'RESOLVED');
    const from = (page) => elsewhere.filter((x) => x.page === page).map(otherRow);
    const onLive = may('safety') || may('fleet');
    const map = onLive ? () => go('Live') : undefined;
    const reports = may('reports') ? () => go('Reports') : may('safety') ? () => go('Trips') : undefined;
    // [who sees it, title, rows]
    const queues = [
      [may('safety'), 'SOS alerts', alerts.map(alertRow)],
      [onLive, 'Trips with a problem', trouble.map(troubleRow)],
      [may('safety'), 'Trip reports', d.disputes.map(disputeRow)],
      [may('safety'), 'Disagreements to decide', d.disagreements.map(disagreementRow)],
      [may('safety'), 'Support requests', d.tickets.filter((x) => x.status === 'OPEN').map(ticketRow)],
      [may('messages'), 'Messages to answer', from('Messages')],
      [may('money'), 'Money to approve', from('Wallets')],
      [may('verify'), 'Documents to review', d.documents.map(documentRow)],
      [may('verify'), 'Companies to verify', d.companies.map(companyRow)],
      [may('verify'), 'Drivers to verify', d.drivers.map(driverRow)],
      [may('verify'), 'Names to confirm', identities.map(identityRow)],
      [may('fleet'), 'Managed fleet', from('Fleet')],
      [may('fleet'), 'Drivers without a car', (matching?.drivers ?? []).map((x) => carlessRow(x, matching.cars))],
    ].filter(([seen]) => seen);
    const busy = queues.filter(([, , rows]) => rows.length);
    const clear = queues.filter(([, , rows]) => !rows.length);
    const total = busy.reduce((n, [, , rows]) => n + rows.length, 0);
    if (!busy.some(([, title]) => title === only)) only = '';
    const chip = (title, text, n) => {
      const node = el('button', { type: 'button', className: 'chip', textContent: `${text} · ${n}`, onclick: () => { only = title; again(); } });
      node.setAttribute('aria-pressed', String(only === title));
      return node;
    };
    const yesterday = (value) => `${value} by this time yesterday`;
    const lost = [t.now.cancelled ? `${t.now.cancelled} cancelled` : '', t.now.noDriver ? `${t.now.noDriver} found no driver` : ''].filter(Boolean).join(', ');
    const four = (list) => { const node = tiles(list); node.classList.add('four'); return node; };
    const draw = () => {
      // The clock moves the "5 min" labels, so the page is drawn again each minute.
      render(`desk:${Math.floor(Date.now() / 60_000)}:${only}:${[...whole]}:${config.paused}:${JSON.stringify([d, c, trouble, identities, matching, elsewhere, setup])}`, () => [
        alerts.length ? el('button', { type: 'button', className: 'sosbar', onclick: () => document.querySelector(`#view [data-record="${alerts[0].id}"]`)?.click() },
          icon('alert'), el('span', { textContent: alerts.length === 1 ? 'An SOS alert is open. Answer it first.' : `${alerts.length} SOS alerts are open. Answer them first.` })) : null,
        config.paused ? el('div', { className: 'pausedbar' }, icon('alert'), el('span', { textContent: 'New bookings are switched off.' }), may('settings') ? button('Change', () => go('Settings', 'trips'), 'compact') : null) : null,
        el('h2', { className: 'group', textContent: 'Right now' }),
        four([
          { label: 'Drivers online', value: c.online, icon: 'car', sub: `${c.free} free`, onclick: map },
          { label: 'Waiting for a driver', value: c.searching, icon: 'Trips', alert: c.waitMin > 0, sub: c.searching ? (c.waitMin ? `Longest: ${c.waitMin} min` : 'Less than a minute') : 'Nobody is waiting', onclick: map },
          { label: 'Trips under way', value: c.underway, icon: 'pin', sub: c.flagged ? `${c.flagged} with a problem` : 'No problems', onclick: map },
          { label: 'Open SOS alerts', value: c.alerts, icon: 'shield', alert: c.alerts > 0, sub: c.alerts ? 'Answer these first' : 'None open', onclick: may('safety') ? () => go('Safety') : undefined },
        ]),
        el('h2', { className: 'group', textContent: 'Today' }),
        four([
          { label: 'Bookings', value: t.now.booked, icon: 'flag', sub: yesterday(t.before.booked), onclick: reports },
          { label: 'Completed trips', value: t.now.completed, icon: 'check', sub: yesterday(t.before.completed), onclick: reports },
          { label: 'Fares', value: naira(t.now.faresKobo), icon: 'Wallet', sub: yesterday(naira(t.before.faresKobo)), onclick: reports },
          { label: 'Our fees', value: naira(t.now.feesKobo), icon: 'Earnings', sub: yesterday(naira(t.before.feesKobo)), onclick: reports },
        ]),
        el('div', { className: queues.length ? 'deskgrid' : '' },
          queues.length ? el('div', {}, el('h2', { className: 'group', textContent: total ? `Waiting for you · ${total}` : 'Waiting for you' }),
            busy.length > 1 ? el('div', { className: 'chips wrap queues' }, chip('', 'All', total), ...busy.map(([, title, rows]) => chip(title, title, rows.length))) : null,
            ...busy.map(queue),
            clear.length ? el('section', { className: 'clearbox' }, h2(busy.length ? 'Nothing waiting in' : 'You are all caught up'),
              el('ul', { className: 'ticks' }, ...clear.map(([, title]) => el('li', { textContent: title })))) : null) : null,
          el('div', { className: 'side' },
            kindsPanel(t.kinds, onLive ? (id) => go('Live', id) : null),
            panel('Bookings by the hour', hourChart(t), lost ? p(`${lost} today.`, 'muted') : null),
            d.audit.length ? panel('Latest activity', el('ul', { className: 'latest' }, ...d.audit.toReversed().map((x) => el('li', {}, el('span', { textContent: `${x.by ?? 'Operations'} ${x.action} ${x.kind}${x.detail && x.detail.length < 60 ? `: ${x.detail}` : ''}` }), el('small', { textContent: ago(x.at) })))), button('Open the audit log', () => go('Audit log'), 'compact')) : null,
            setup && setup.done < setup.of ? panel('Setup', p(`${setup.done} of ${setup.of} things are ready for real users.`, 'muted'), button('See what is missing', () => go('Settings', 'system'), 'compact')) : null)),
      ], 'desk');
    };
    again = draw;
    draw();
  }
  return load;
}
