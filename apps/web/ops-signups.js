// Driver sign-ups: every driver by the way they joined, how far they have got, and whose move it is.
import { api, el, naira, p, row } from '/common.js';
import { bar, agreedText, PLAN_NAMES, termsLink } from '/plans.js';
import { planTerms, signUpRows } from '/widgets.js';
import { sendMessageButton } from '/messaging.js';
import { ago, badge, day, facts, filterBar, footbar, headline, input, matchForm, part, popup, select, step, tabbed, table, tiles, toast, withReason } from '/ops-ui.js';

// What each way of joining involves, and who does it.
const WAYS = {
  own: ['Own car', ['Driver sends their papers and the car’s papers', 'We check them', 'Driver goes online']],
  find_car: ['Needs a car', ['Driver sends their papers', 'We check them', 'We offer a company’s car', 'Driver accepts, then the company hands it over']],
  company_car: ['Company car', ['Driver picks a car and an offer', 'We check who they are', 'The company answers within 3 days and hands over the car', 'The company takes its share or pays the salary']],
  drive_to_own: ['Drive to own', ['Driver picks a car and accepts the terms', 'We check who they are', 'The company takes the deposit and hands over the car', 'Driver pays until the car is theirs']],
  rent_to_drive: ['Rent to drive', ['Driver picks a car and accepts the terms', 'We check who they are', 'The company takes the deposit and hands over the car', 'Driver pays rent while they keep it']],
};
const STAGES = {
  documents: ['Sending documents', 'pending'], identity: ['To be checked', 'pending'], match: ['Needs a car', 'pending'], offer: ['Car offered', 'pending'], company: ['Waiting for a car', 'pending'],
  papers: ['Car papers needed', 'pending'], behind: ['Payment due', 'bad'], driving: ['Driving', 'approved'], owner: ['Owns the car', 'approved'], refused: ['Not approved', 'bad'],
};
const BY = { junction: 'Us', driver: 'Driver', company: 'Company', '': '–' };
const wayName = (id) => WAYS[id]?.[0] ?? id;
const SETTLED = ['driving', 'owner', 'refused'];
const ALL = 'All';
// Kept while the desk is open.
let shownWay = ALL;

export async function signUpsScreen(token, saved, may, go) {
  const { drivers, cars } = await api('/v1/admin/signups', { token });
  const send = (path, body) => api(`/v1/admin/${path}`, { method: 'POST', token, body });

  const payments = (x) => {
    const m = x.money;
    if (!m || !['rent_to_drive', 'drive_to_own'].includes(x.terms?.type)) return [];
    return [...(m.toOwnKobo !== null ? [bar(m.paidKobo, x.terms.totalKobo, 'Paid towards owning the car')] : []),
      facts(['Started', day(m.startedAt)], ['Charged so far', naira(m.chargedKobo)], ['Paid', naira(m.paidKobo)], ['Owed to the company', naira(m.arrearsKobo)],
        m.toOwnKobo !== null ? ['Left before it is theirs', naira(m.toOwnKobo)] : null, m.nextDueAt ? ['Next payment due', day(m.nextDueAt)] : null),
      part('Payments the company recorded', ...(m.payments.length ? m.payments.toReversed().map((y) => row(`${day(y.at)} · ${y.ref}`, naira(y.amountKobo))) : [p(x.terms.depositKobo ? 'Only the deposit so far.' : 'None yet.', 'muted')])),
      p('Payments go to the company, which records them. We step in only when a driver asks us to decide.', 'muted')];
  };

  const agreement = (x) => (!x.terms ? [] : [
    facts(['Company', x.company.name], ['Offer', x.terms.title], ['Accepted', agreedText(x.agreed, x.terms.type)]),
    part('In the company’s words', p(x.terms.description)), part('Amounts', ...planTerms(x.terms)),
    ['rent_to_drive', 'drive_to_own'].includes(x.terms.type) ? termsLink(x.terms.type, 'Read the full terms') : null]);

  const act = (sheet, x) => {
    const after = async (note) => { sheet.close(); toast(note); await saved(); };
    const jump = (page, text, record) => sheet.act(text, () => { sheet.close(); go(page, record); }, 'primary');
    const actions = [];
    if (may('messages')) {
      actions.push(sendMessageButton(token, { kind: 'driver', id: x.id, name: x.name }, ''));
      if (x.company && ['company', 'behind'].includes(x.stage)) actions.push(Object.assign(sendMessageButton(token, { kind: 'company', id: x.company.id, name: x.company.name }, ''), { textContent: 'Message the company' }));
    }
    if (x.stage === 'company' && may('fleet')) {
      actions.push(withReason(sheet, 'Close application', { note: `${x.name} can then be offered another car. The driver and ${x.company.name} are both told why.`, reasons: ['The company did not answer', 'The driver changed their mind', 'The car is no longer available'] },
        async (reason) => { await send(`signups/${x.id}/withdraw`, { reason }); await after('Application closed'); }));
    }
    if (x.stage === 'identity' && may('verify')) actions.push(jump('Dashboard', 'Check their documents', x.id));
    if (x.stage === 'company' && x.by === 'junction' && may('fleet_view')) actions.push(jump('Fleet', 'Open managed fleet'));
    if (['match', 'offer'].includes(x.stage) && may('fleet')) {
      // Only offers of the kind the driver asked for.
      const fits = { company_car: ['commission', 'salary', 'other'], drive_to_own: ['drive_to_own'], rent_to_drive: ['rent_to_drive'] }[x.asked];
      const offers = cars.map((c) => ({ ...c, plans: fits ? c.plans.filter((y) => fits.includes(y.type)) : c.plans })).filter((c) => c.plans.length);
      actions.push(step(sheet, x.stage === 'offer' ? 'Offer a different car' : 'Offer a car', () => matchForm(sheet, x, offers, async (body) => { await send(`matching/${x.id}`, body); await after(`Offer sent to ${x.name}`); }), 'primary'));
    }
    return footbar(actions);
  };

  const open = (x) => popup(x.name, (sheet) => [
    headline(wayName(x.way), badge(...STAGES[x.stage])),
    x.note ? p(x.note, x.stage === 'behind' ? 'warn' : '') : null,
    tabbed([
      ['Progress', [facts(['Next move', x.by === 'company' ? x.company.name : BY[x.by]], x.way !== x.asked ? ['Asked for', wayName(x.asked)] : null, ['Identity', x.verified ? 'Checked' : 'Not checked yet'], x.plate ? ['Car', x.plate] : null, x.since ? ['Since', day(x.since)] : null,
        x.answerBy ? ['Answer by', day(x.answerBy)] : null),
        part('How this option works', el('ol', { className: 'todo' }, ...WAYS[x.way][1].map((text) => el('li', { textContent: text })))),
        // Older demo drivers gave no guarantor or address.
        x.signUp?.guarantorName ? part('What they told us', ...signUpRows(x.signUp)) : null].filter(Boolean)],
      ['Agreement', agreement(x).filter(Boolean)],
      ['Payments', payments(x)],
    ]), act(sheet, x)]);

  // ---- the page ----
  const boxes = { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name, company or plate' }), stage: select('Stage', [['', 'All stages'], ...Object.entries(STAGES).map(([id, [text]]) => [id, text])]), by: select('Next move', [['', 'Anyone'], ['junction', 'Us'], ['driver', 'Driver'], ['company', 'Company']]) };
  const list = el('div');
  const tabs = el('nav', { className: 'tabs' });
  tabs.setAttribute('aria-label', 'How drivers join');
  const filters = filterBar(() => draw(), boxes);
  const inWay = (id) => (id === ALL ? drivers : drivers.filter((x) => x.way === id));
  function draw() {
    const words = filters.value('q').toLowerCase();
    const found = inWay(shownWay).filter((x) => (!filters.value('stage') || x.stage === filters.value('stage')) && (!filters.value('by') || x.by === filters.value('by'))
      && (!words || [x.name, x.company?.name, x.plate].join(' ').toLowerCase().includes(words)));
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.id === shownWay));
    const steps = WAYS[shownWay]?.[1];
    list.replaceChildren(...[steps ? el('ol', { className: 'flowline' }, ...steps.map((text) => el('li', { textContent: text }))) : null,
      table('Driver sign-ups', ['Driver', 'Joined as', 'Stage', 'Next move', 'Company', '#Owed', 'Since'], found.map((x) => ({
        id: x.id, icon: 'Account', onclick: () => open(x),
        cells: [{ text: x.name, sub: x.plate }, wayName(x.way), badge(...STAGES[x.stage]), x.by === 'company' ? 'Company' : BY[x.by], { text: x.company?.name ?? '–', sub: x.terms ? PLAN_NAMES[x.terms.type] : '' },
          { text: x.money?.arrearsKobo ? naira(x.money.arrearsKobo) : '–', sort: x.money?.arrearsKobo ?? 0 }, { text: x.since ? `${ago(x.since)}${ago(x.since) === 'now' ? '' : ' ago'}` : '–', sort: -x.since }],
      })), filters.any() ? 'No driver matches these filters.' : 'No driver has joined this way yet.')].filter(Boolean));
  }
  tabs.append(...[ALL, ...Object.keys(WAYS)].map((id) => {
    const b = el('button', { type: 'button', textContent: `${id === ALL ? ALL : wayName(id)} (${inWay(id).length})`, onclick: () => { shownWay = id; draw(); } });
    b.dataset.id = id;
    return b;
  }));
  draw();
  const show = (by, stage = '') => () => { boxes.by.value = by; boxes.stage.value = stage; boxes.stage.onchange(); };
  const waiting = (by) => drivers.filter((x) => x.by === by && !SETTLED.includes(x.stage) && x.stage !== 'behind').length;
  const behind = drivers.filter((x) => x.stage === 'behind');
  return el('div', {}, tiles([
    { label: 'Waiting for us', value: waiting('junction'), icon: 'bell', alert: waiting('junction') > 0, onclick: show('junction') },
    { label: 'Waiting for a company', value: waiting('company'), icon: 'building', onclick: show('company') },
    { label: 'Waiting for the driver', value: waiting('driver'), icon: 'Account', onclick: show('driver') },
    { label: 'Behind on payments', value: behind.length, icon: 'Wallet', alert: behind.length > 0, onclick: show('', 'behind') },
  ]), tabs, filters.node, list);
}
