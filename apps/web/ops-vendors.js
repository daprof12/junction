// The desk's Insurers and Workshops tabs: onboarding, cars, activity, money and reports for each partner.
import { api, button, el, empty, h2, naira, p, row, stats } from '/common.js';
import { carRecordCard, downloadCsv, field, vendorForm } from '/widgets.js';
import { badge, day, input, popup, section, tabbed, when, words } from '/ops-ui.js';
import { sendMessageButton } from '/messaging.js';

const KINDS = { insurer: ['Insurers', 'insurance company'], workshop: ['Workshops', 'workshop'] };
const STATUS = { PENDING: ['Waiting for approval', 'pending'], APPROVED: ['Approved', 'approved'], SUSPENDED: ['Suspended', 'bad'] };
const block = (title, rows, whenEmpty) => el('section', { className: 'part' }, el('h3', { textContent: title }), ...(rows.length ? rows : [p(whenEmpty, 'muted')]));

export async function vendorsScreen(token, kind, saved, may) {
  const { services, maxFeeBps, vendors } = await api('/v1/admin/vendors', { token });
  const list = vendors.filter((v) => v.kind === kind);
  const [title, noun] = KINDS[kind];
  const send = (path, body = {}) => api(`/v1/admin/${path}`, { method: 'POST', token, body });
  const keyNote = (name, key) => [p(`Give this to ${name} now. It is not shown again. They sign in at /service.`, 'warn'), p(key, 'code')];

  const open = (id) => popup(list.find((v) => v.id === id)?.name ?? title, async (sheet) => {
    const v = await api(`/v1/admin/vendors/${id}`, { token });
    const again = async () => {
      sheet.close();
      await saved();
      open(id);
    };

    // One action is open at a time.
    const actions = [];
    if (may('fleet')) {
      if (v.status === 'PENDING') actions.push(['Approve', [p('Approving lets cars be sent to them.', 'muted'), sheet.act('Approve partner', async () => { await send(`vendors/${id}/status`, { action: 'approve' }); await again(); }, 'primary')]]);
      actions.push(['Portal key', [p('A new key signs them out everywhere.', 'muted'), sheet.act('Issue new key', async () => {
        const made = await send(`vendors/${id}/key`);
        sheet.show(`Portal key for ${v.name}`, ...keyNote(v.name, made.portalKey));
      })]]);
      const why = input(`Reason for suspending ${v.name}`, { maxLength: 200, placeholder: 'Reason' });
      actions.push(v.status === 'SUSPENDED'
        ? ['Restore', [sheet.act('Restore partner', async () => { await send(`vendors/${id}/status`, { action: 'resume' }); await again(); }, 'primary')]]
        : ['Suspend', [why, sheet.act('Suspend partner', async () => { await send(`vendors/${id}/status`, { action: 'suspend', reason: why.value }); await again(); }, 'danger')]]);
    }
    const panel = el('div', { className: 'actionpanel' });
    let shown = null;
    const choices = actions.map(([name, nodes]) => {
      const b = button(name, () => {
        shown = shown === name ? null : name;
        for (const other of choices) other.setAttribute('aria-pressed', String(other === b && !!shown));
        panel.replaceChildren(...(shown ? nodes : []));
      }, 'compact');
      return b;
    });

    const details = may('fleet') ? vendorForm(v, { kind, choices: services[kind], maxFeeBps, fee: true }, (body) => sheet.act('Save changes', async () => {
      await send(`vendors/${id}`, body());
      await again();
    }, 'primary')) : [p('Your role can view but not change partner details.', 'muted')];

    const bank = v.bank && (v.bank.accountNumber ? [row('Bank', v.bank.bankName), row('Account', `${v.bank.accountName} · ${v.bank.accountNumber}`)] : [p('They have not given a payment account yet.', 'warn')]);
    const pay = (b) => {
      const ref = input(`Bank reference for ${b.plate} ${b.what}`, { maxLength: 40, placeholder: 'Bank reference' });
      return el('div', {}, row(`${b.plate} · ${b.what}`, naira(b.payableKobo)),
        p(`Billed ${naira(b.amountKobo)} · our fee ${naira(b.commissionKobo ?? 0)} · ${b.paidAt ? `paid ${day(b.paidAt)} · ${b.ref}` : `due ${day(b.dueAt)}${b.overdue ? ' · OVERDUE' : ''}`}`, b.overdue ? 'warn' : 'muted'),
        !b.paidAt && may('money') ? el('div', {}, ref, sheet.act('Mark as paid', async () => { await send(`fleet/bills/${b.id}/pay`, { ref: ref.value }); await again(); }, 'compact')) : null);
    };

    return [
      el('div', { className: 'who' }, el('strong', { textContent: noun }), badge(...STATUS[v.status])),
      el('div', { className: 'actions' }, may('messages') ? sendMessageButton(token, { kind: 'vendor', id, name: v.name }) : null, ...choices), panel,
      tabbed([
        ['Overview', [block('Onboarding', v.checklist.map((x) => row(x.step, x.done ? '✓ Done' : 'Not yet')), ''),
          block('Summary', [row('Cars assigned', String(v.cars)), row('Our fee', `${v.feeBps / 100}% of each bill`), row('We owe them', naira(v.money.owedKobo)),
            row('Last signed in', v.lastSignInAt ? when(v.lastSignInAt) : 'Never')], '')]],
        ['Details', details],
        ['Vehicles', [v.vehicles.length ? el('div', {}, ...v.vehicles.map(carRecordCard)) : empty('No cars yet. Assign them from the Fleet tab.')]],
        ['Money', [block('Totals', [row('Billed to us', naira(v.money.billedKobo)), row('Our fee earned', naira(v.money.feeKobo)), row('Paid to them', naira(v.money.paidKobo)),
          row('Still owed', naira(v.money.owedKobo)), row('Overdue', naira(v.money.overdueKobo))], ''),
          bank ? block('Payment account', bank, '') : null, block('Bills', v.bills.map(pay), 'No bills yet.')]],
        ['Report', [block('Performance', v.report.map(([label, n]) => row(label, String(n ?? '—'))), ''),
          button('Download report (CSV)', () => downloadCsv(`${v.name} report.csv`, [['Measure', 'Value'], ...v.report,
            ['Billed (naira)', v.money.billedKobo / 100], ['Our fee (naira)', v.money.feeKobo / 100], ['Owed (naira)', v.money.owedKobo / 100],
            [], ['Plate', 'Model', 'Owner', 'Odometer km', 'Claims', 'Jobs', 'Billed (naira)'],
            ...v.vehicles.map((c) => [c.plate, c.model, c.owner, c.odometerKm, c.claims, c.jobs, c.billedKobo / 100])]))]],
        ['Activity', [block('What happened', v.activity.map((a) => row([words(a.action).replace(/ (for|of|to)$/, ''), a.detail].filter(Boolean).join(' · '), when(a.at))), 'Nothing yet.')]],
      ]),
    ];
  });

  const add = () => popup(kind === 'insurer' ? 'Add an insurer' : 'Add a workshop', (sheet) => {
    const name = input('Company name', { maxLength: 60 });
    return [p('They are added as waiting. They complete their bank details at /service, then you approve them.', 'muted'), name,
      ...vendorForm({}, { kind, choices: services[kind], maxFeeBps }, (body) => sheet.act('Add and get their key', async () => {
        const made = await send('vendors', { ...body(), kind, name: name.value });
        await saved();
        sheet.show(`Portal key for ${name.value.trim()}`, ...keyNote(name.value.trim(), made.portalKey));
      }, 'primary'))];
  });

  const rowFor = (v) => ({
    icon: 'car', label: v.name, hint: `${v.cars} ${v.cars === 1 ? 'car' : 'cars'} · we owe ${naira(v.money.owedKobo)}${v.state ? ` · ${v.state}` : ''}`,
    end: badge(...STATUS[v.status]), onclick: () => open(v.id),
  });
  const total = (f) => list.reduce((n, v) => n + f(v), 0);
  const waiting = list.filter((v) => v.status === 'PENDING');
  return el('div', {},
    stats([[title, list.length], ['Waiting for approval', waiting.length, waiting.length > 0], ['Cars assigned', total((v) => v.cars)],
      ['We owe', naira(total((v) => v.money.owedKobo)), total((v) => v.money.overdueKobo) > 0], ['Our fees earned', naira(total((v) => v.money.feeKobo))]]),
    may('fleet') ? button(kind === 'insurer' ? 'Add an insurer' : 'Add a workshop', add, 'compact') : null,
    section('Waiting for approval', waiting.map(rowFor), 'No one is waiting.'),
    section(title, list.filter((v) => v.status !== 'PENDING').map(rowFor), `No ${title.toLowerCase()} yet.`));
}
