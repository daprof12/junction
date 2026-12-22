// The desk's Insurers and Workshops pages: onboarding, cars, activity, money and reports for each partner.
import { sure } from '/confirm.js';
import { api, button, el, empty, naira, p, row } from '/common.js';
import { carRecordCard, downloadCsv, vendorForm } from '/widgets.js';
import { badge, confirmed, day, facts, filterBar, footbar, headline, input, part, popup, secret, select, step, tabbed, table, tiles, toast, when, withReason, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const KINDS = { insurer: ['Insurers', 'Insurance company', 'an insurer', 'umbrella'], workshop: ['Workshops', 'Workshop', 'a workshop', 'wrench'] };
const STATUS = { PENDING: ['Waiting for approval', 'pending'], APPROVED: ['Approved', 'approved'], SUSPENDED: ['Suspended', 'bad'] };
const lines = (title, rows, whenEmpty) => part(title, ...(rows.length ? rows : [p(whenEmpty, 'muted')]));

export async function vendorsScreen(token, kind, saved, may, actions) {
  const { services, maxFeeBps, vendors } = await api('/v1/admin/vendors', { token });
  const list = vendors.filter((v) => v.kind === kind);
  const [title, noun, one, icon] = KINDS[kind];
  const send = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });
  const keyNote = (name, key) => [p(`Give this to ${name} now. It is not shown again. They sign in at /service.`, 'warn'), ...secret('Portal key', key)];

  const open = (id) => popup(list.find((v) => v.id === id)?.name ?? title, async (sheet) => {
    const v = await api(`/v1/admin/vendors/${id}`, { token });
    const run = async (path, body, done) => {
      await send(path, body);
      toast(done);
      sheet.close();
      await saved();
      open(id);
    };
    const status = (action, done) => (reason = '') => run(`vendors/${id}/status`, { action, reason }, done);

    const details = may('fleet') ? vendorForm(v, { kind, choices: services[kind], maxFeeBps, fee: true },
      (body) => footbar(sheet.act('Save changes', () => run(`vendors/${id}`, body(), `${v.name} saved`), 'primary'))) : [p('Your role can view but not change partner details.', 'muted')];
    const bank = v.bank && (v.bank.accountNumber ? [facts(['Bank', v.bank.bankName], ['Account', `${v.bank.accountName} · ${v.bank.accountNumber}`])] : [p('They have not given a payment account yet.', 'warn')]);
    const bill = (b) => el('div', { className: 'docline' }, row(`${b.plate} · ${b.what}`, naira(b.payableKobo)),
      p(`Billed ${naira(b.amountKobo)} · our fee ${naira(b.commissionKobo ?? 0)} · ${b.paidAt ? `paid ${day(b.paidAt)} · ${b.ref}` : `due ${day(b.dueAt)}${b.overdue ? ' · OVERDUE' : ''}`}`, b.overdue ? 'warn' : 'muted'),
      !b.paidAt && may('money') ? step(sheet, 'Mark as paid', () => {
        const ref = input('Bank reference', { maxLength: 40, placeholder: '' });
        return [facts(['For', `${b.plate} · ${b.what}`], ['Pay them', naira(b.payableKobo)]), p('Send the money from your bank first.', 'muted'), ref,
          footbar(button('Go back', sheet.pop), sheet.act('Mark as paid', sure(() => ({ title: 'Have you sent this money?', danger: false, glyph: 'Wallet', text: `${v.name} is told the bill is paid.`, facts: [['Amount', naira(b.payableKobo)], ['Reference', ref.value.trim() || 'Missing']], yes: 'Yes, it is sent', no: 'Not yet' }), () => run(`fleet/bills/${b.id}/pay`, { ref: ref.value }, 'Bill marked as paid')), 'primary'))];
      }, 'link') : null);

    return [headline(noun, badge(...STATUS[v.status])),
      el('div', { className: 'actions' }, may('messages') ? sendMessageButton(token, { kind: 'vendor', id, name: v.name }) : null,
        v.phone ? el('a', { className: 'button compact', href: `tel:${v.phone}`, textContent: 'Call' }) : null,
        may('fleet') ? confirmed(sheet, 'New portal key', { note: 'The old key stops working and they are signed out everywhere.', yes: 'Make a new key' }, async () => {
          const made = await send(`vendors/${id}/key`);
          sheet.show(`Portal key for ${v.name}`, ...keyNote(v.name, made.portalKey));
        }, 'compact') : null),
      tabbed([
        ['Overview', [
          facts(['Cars assigned', v.cars], ['Our fee', `${v.feeBps / 100}% of each bill`], ['We owe them', naira(v.money.owedKobo)], ['Last signed in', v.lastSignInAt ? when(v.lastSignInAt) : 'Never']),
          part('Onboarding', el('ol', { className: 'todo' }, ...v.checklist.map((x) => el('li', { className: x.done ? 'done' : '' }, el('strong', { textContent: x.step }), el('span', { className: 'muted', textContent: x.done ? 'Done' : 'Not yet' })))))]],
        ['Details', details],
        ['Vehicles', [v.vehicles.length ? el('div', {}, ...v.vehicles.map(carRecordCard)) : empty('No cars yet. Assign them from the Managed fleet page.')]],
        ['Money', [lines('Totals', [facts(['Billed to us', naira(v.money.billedKobo)], ['Our fee earned', naira(v.money.feeKobo)], ['Paid to them', naira(v.money.paidKobo)],
          ['Still owed', naira(v.money.owedKobo)], ['Overdue', naira(v.money.overdueKobo)])], ''),
        bank ? lines('Payment account', bank, '') : null, lines('Bills', v.bills.map(bill), 'No bills yet.')]],
        ['Report', [facts(...v.report.map(([label, n]) => [label, n ?? '—'])),
          button('Download report (CSV)', () => downloadCsv(`${v.name} report.csv`, [['Measure', 'Value'], ...v.report,
            ['Billed (naira)', v.money.billedKobo / 100], ['Our fee (naira)', v.money.feeKobo / 100], ['Owed (naira)', v.money.owedKobo / 100],
            [], ['Plate', 'Model', 'Owner', 'Odometer km', 'Claims', 'Jobs', 'Billed (naira)'],
            ...v.vehicles.map((c) => [c.plate, c.model, c.owner, c.odometerKm, c.claims, c.jobs, c.billedKobo / 100])]))]],
        ['Activity', [lines('What happened', v.activity.map((a) => row([words(a.action).replace(/ (for|of|to)$/, ''), a.detail].filter(Boolean).join(' · '), when(a.at))), 'Nothing yet.')]],
      ]),
      may('fleet') ? footbar(
        v.status === 'SUSPENDED' ? sheet.act('Restore partner', sure({ title: `Restore ${v.name}?`, danger: false, text: 'New work can be sent to them again.', yes: 'Restore' }, () => status('resume', `${v.name} restored`)()), 'primary')
          : withReason(sheet, 'Suspend', { note: 'No new cars or jobs are sent to them until you restore them.', reasons: ['Poor quality of work', 'Licence has expired', 'Billing under review'], yes: 'Suspend partner' }, status('suspend', `${v.name} suspended`)),
        v.status === 'PENDING' ? sheet.act('Approve partner', sure({ title: `Approve ${v.name}?`, danger: false, text: 'You checked their licence and account. Cars and work can be sent to them.', yes: 'Approve' }, () => status('approve', `${v.name} approved`)()), 'primary') : null) : null,
    ];
  });

  const add = () => popup(`Add ${one}`, (sheet) => {
    const name = input('Company name', { maxLength: 60, placeholder: '' });
    return [p('They are added as waiting. They complete their bank details at /service, then you approve them.', 'muted'), name,
      ...vendorForm({}, { kind, choices: services[kind], maxFeeBps }, (body) => footbar(sheet.act('Add and get their key', async () => {
        const made = await send('vendors', { ...body(), kind, name: name.value });
        await saved();
        sheet.show(`Portal key for ${name.value.trim()}`, ...keyNote(name.value.trim(), made.portalKey));
      }, 'primary')))];
  });
  if (may('fleet')) actions(button(`Add ${one}`, add, 'primary'));

  const total = (f) => list.reduce((n, v) => n + f(v), 0);
  const waiting = list.filter((v) => v.status === 'PENDING').length;
  const box = el('div');
  const draw = () => {
    const wanted = filters.value('q').toLowerCase();
    const shown = list.filter((v) => (!filters.value('status') || v.status === filters.value('status')) && (!wanted || `${v.name} ${v.state ?? ''} ${v.phone ?? ''}`.toLowerCase().includes(wanted)))
      .sort((a, b) => (b.status === 'PENDING') - (a.status === 'PENDING'));
    box.replaceChildren(table(title, ['Name', 'State', '#Cars', '#We owe', '#Our fees', 'Status'], shown.map((v) => ({
      id: v.id, icon, onclick: () => open(v.id),
      cells: [v.name, v.state ?? '', v.cars, { text: naira(v.money.owedKobo), sort: v.money.owedKobo, sub: v.money.overdueKobo ? 'Overdue' : '' }, { text: naira(v.money.feeKobo), sort: v.money.feeKobo }, badge(...STATUS[v.status])],
    })), list.length ? `No ${title.toLowerCase()} match.` : `No ${title.toLowerCase()} yet. Add the first one with the button above.`));
  };
  const filters = filterBar(draw, { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name, state or phone' }), status: select('Status', [['', 'Any status'], ...Object.entries(STATUS).map(([id, [name]]) => [id, name])]) });
  draw();
  return el('div', {},
    tiles([{ label: title, value: list.length, icon }, { label: 'Waiting for approval', value: waiting, icon: 'check', alert: waiting > 0 }, { label: 'Cars assigned', value: total((v) => v.cars), icon: 'car' },
      { label: 'We owe', value: naira(total((v) => v.money.owedKobo)), icon: 'Wallet', alert: total((v) => v.money.overdueKobo) > 0 }, { label: 'Our fees earned', value: naira(total((v) => v.money.feeKobo)), icon: 'Earnings' }]),
    filters.node, box);
}
