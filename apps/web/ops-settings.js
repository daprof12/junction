// The desk's Settings page: a list of sections, and the form of the one that is open.
// Nothing is saved until the person has seen each change as old → new and said why.
import { ask } from '/confirm.js';
import { api, button, el, h2, naira, p, row, toast } from '/common.js';
import { icon } from '/icons.js';
import { badge, when } from '/ops-ui.js';

const ICONS = { general: 'building', payments: 'Wallet', trips: 'car', signups: 'people', safety: 'shield', notice: 'bell', security: 'lock', system: 'plug' };
const REASONS = ['Planned change', 'Correcting a mistake', 'Emergency', 'Asked for by management'];
const WHEN = {
  payments: 'It counts from the next payment and the next trip.', trips: 'It counts from the next booking. Trips already booked do not change.',
  signups: 'It counts at once, for new and existing accounts.', safety: 'Everyone sees the new numbers within a minute.', notice: 'People see it within a minute.',
  security: 'It counts at once for the whole team, and may sign some of them out.', general: 'People see it within a minute.',
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// How a value reads, the same way the audit log writes it.
function shown(f, v) {
  if (f.kind === 'switch') return v ? 'On' : 'Off';
  if (f.kind === 'money') return naira(v);
  if (f.kind === 'percent') return `${v / 100}%`;
  if (f.kind === 'number') return `${v} ${f.unit}`;
  if (f.kind === 'list') return f.options.filter(([id]) => v.includes(id)).map(([, label]) => label).join(', ') || 'None';
  return v || 'Empty';
}

// One setting: its words on the left, its control on the right. set() puts a value back.
function control(key, f, changed) {
  const id = `set-${key}`;
  let read;
  let write;
  let node;
  if (f.kind === 'switch') {
    const box = el('input', { type: 'checkbox', id, className: 'switch', onchange: changed });
    box.setAttribute('role', 'switch');
    [read, write, node] = [() => box.checked, (v) => { box.checked = v; }, box];
  } else if (f.kind === 'list') {
    const boxes = f.options.map(([value, label]) => ({ value, box: el('input', { type: 'checkbox', onchange: changed }), label }));
    node = el('div', { className: 'picks', id }, ...boxes.map((b) => el('label', { className: 'chip' }, b.box, b.label)));
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', f.label);
    read = () => boxes.filter((b) => b.box.checked).map((b) => b.value);
    write = (v) => { for (const b of boxes) b.box.checked = v.includes(b.value); };
  } else if (['number', 'money', 'percent'].includes(f.kind)) {
    // Money is kept in kobo and commission in hundredths of a percent; people type naira and percent.
    const by = f.kind === 'number' ? 1 : 100;
    const box = el('input', { type: 'number', id, inputMode: 'decimal', min: f.min / by, max: f.max / by, step: f.kind === 'percent' ? 0.5 : 1, oninput: changed });
    node = el('span', { className: 'unit' }, f.kind === 'money' ? el('i', { textContent: '₦' }) : null, box, f.kind === 'money' ? null : el('i', { textContent: f.kind === 'percent' ? '%' : f.unit }));
    read = () => (box.value.trim() === '' ? null : Math.round(Number(box.value) * by));
    write = (v) => { box.value = v / by; };
  } else {
    const long = f.max > 90;
    const type = { phone: 'tel', emergency: 'tel', email: 'email' }[f.check] ?? 'text';
    node = el(long ? 'textarea' : 'input', { id, maxLength: f.max ?? 10, ...(long ? { rows: 2 } : { type: f.kind === 'date' ? 'date' : type }), oninput: changed });
    if (f.check === 'account') node.inputMode = 'numeric';
    [read, write] = [() => node.value.trim(), (v) => { node.value = v; }];
  }
  write(f.value);
  const back = el('button', { type: 'button', className: 'link', textContent: `Use the standard: ${shown(f, f.standard)}`, onclick: () => { write(f.standard); changed(); } });
  const line = el('div', { className: `setrow ${f.kind === 'list' || f.max > 90 ? 'wide' : ''}` },
    el('div', {}, el(f.kind === 'list' ? 'strong' : 'label', { ...(f.kind !== 'list' && { htmlFor: id }), textContent: f.label }), f.hint ? p(f.hint, 'muted') : null, back), node);
  return {
    line, read, reset: () => write(f.value),
    mark() {
      const now = read();
      line.classList.toggle('changed', !same(now, f.value));
      back.hidden = same(now, f.standard) || ['text', 'date'].includes(f.kind) && !f.standard;
    },
  };
}

// me: who is signed in. go(page): opens another desk page. onAddress(section): keeps the address in step.
export async function settingsScreen(token, { go, onAddress }) {
  let data;
  let at = null; // the section that is open
  let form = null;
  const nav = el('nav', { className: 'setnav' });
  nav.setAttribute('aria-label', 'Settings');
  const body = el('div', { className: 'setbody' });
  const root = el('div', { className: 'settings' }, nav, body);
  const post = (path, values = {}) => api(`/v1/admin/settings/${path}`, { method: 'POST', token, body: values });
  const load = async () => { data = await api('/v1/admin/settings', { token }); };
  const missing = () => data.setup?.filter((x) => !x.ok).length ?? 0;

  function drawNav() {
    const line = (id, label, hint, end) => {
      const b = el('button', { type: 'button', className: 'menurow', onclick: () => open(id, true) }, icon(ICONS[id]), el('span', { className: 'menutext' }, el('strong', { textContent: label }), el('span', { className: 'muted', textContent: hint })), end, icon('next'));
      if (id === at) b.setAttribute('aria-current', 'page');
      return b;
    };
    nav.replaceChildren(...data.sections.map((s) => line(s.id, s.label, s.note)),
      ...(data.setup ? [line('system', 'Setup and backups', 'What is connected, and what is still missing.', missing() ? el('span', { className: 'navcount', textContent: String(missing()) }) : null)] : []));
  }

  const card = (title, ...nodes) => el('section', { className: 'panel' }, title ? h2(title) : null, ...nodes);
  // Phones show the list and the form one at a time.
  const heading = (title, note, changed) => [
    el('button', { type: 'button', className: 'link allset', onclick: async () => { if (await leave()) { root.classList.remove('picked'); onAddress(''); } } }, icon('prev'), 'All settings'),
    el('header', { className: 'sethead' }, h2(title), p(note, 'muted'), changed ? p(`Last changed ${when(changed.at)} by ${changed.by}.`, 'muted') : null)];

  function drawSection(section) {
    const error = el('p', { className: 'error', role: 'alert' });
    const count = el('span', { role: 'status' });
    const controls = Object.entries(section.fields).map(([key, f]) => ({ key, f, ...control(key, f, () => update()) }));
    const byKey = Object.fromEntries(controls.map((c) => [c.key, c]));
    const changes = () => controls.filter((c) => !same(c.read(), c.f.value));
    const undo = () => { for (const c of controls) c.reset(); error.textContent = ''; update(); };
    const save = button('Save', async () => {
      error.textContent = '';
      const list = changes();
      const empty = list.find((c) => c.read() === null);
      if (empty) { error.textContent = `“${empty.f.label}” needs a number`; return; }
      const off = list.some((c) => c.f.kind === 'switch' && c.f.value && !c.read());
      const reason = await ask({ title: `Save ${section.label.toLowerCase()}?`, danger: off, glyph: off ? 'alert' : 'check', text: WHEN[section.id], yes: 'Save for everyone',
        facts: list.map((c) => [c.f.label, `${shown(c.f, c.f.value)} → ${shown(c.f, c.read())}`]), reasons: section.why ? REASONS : null });
      if (!reason) return;
      try {
        await post(section.id, { values: Object.fromEntries(list.map((c) => [c.key, c.read()])), reason: reason === true ? '' : reason });
      } catch (e) {
        error.textContent = e.message;
        return;
      }
      toast('Settings saved');
      form = null;
      await load();
      show(section.id);
    }, 'primary');
    const bar = el('div', { className: 'savebar', hidden: true }, count, error, el('button', { type: 'button', textContent: 'Undo', onclick: undo }), save);
    function update() {
      for (const c of controls) c.mark();
      const n = changes().length;
      bar.hidden = !n;
      count.textContent = n === 1 ? '1 change not saved' : `${n} changes not saved`;
    }
    form = { dirty: () => changes().length, undo };
    body.replaceChildren(...heading(section.label, section.note, section.changed),
      ...(section.id === 'payments' ? [gateway()] : []),
      ...section.groups.map(([title, keys]) => card(title, ...keys.map((key) => byKey[key].line))), bar);
    update();
  }

  // Paystack's own state. Its key lives on the server and is never shown here.
  function gateway() {
    const g = data.gateway;
    const said = el('p', { className: 'muted', role: 'status', textContent: g ? '' : 'Add PAYSTACK_SECRET_KEY on the server, then restart it. Until then people pay by bank transfer and you confirm each one under Wallets.' });
    return card('Online payments (Paystack)', el('div', { className: 'setstate' }, badge(g ? (g.test ? 'Test mode' : 'Live') : 'Not connected', g && !g.test ? 'approved' : 'pending'),
      g ? button('Check the connection', async () => {
        said.textContent = 'Asking Paystack…';
        const found = await post('paystack/test').catch((e) => ({ error: e.message }));
        said.textContent = found.error ?? `Paystack answered with ${found.banks} banks. ${found.test ? 'The key is a test key, so no real money moves.' : 'The key is live.'}`;
      }, 'compact') : null), said,
    row('Webhook address', data.hook), button('Copy the address', async () => { await navigator.clipboard.writeText(data.hook); toast('Copied'); }, 'compact'));
  }

  function drawSystem() {
    const groups = [...new Set(data.setup.map((x) => x.group))];
    const open = (page) => go(page === 'team' ? 'Team' : 'Settings', page);
    const left = missing();
    body.replaceChildren(...heading('Setup and backups', left ? `${data.setup.length - left} of ${data.setup.length} ready for real users.` : 'Everything is ready for real users.'),
      ...groups.map((group) => card(group, el('ul', { className: 'checks' }, ...data.setup.filter((x) => x.group === group).map((x) => el('li', { className: x.ok ? 'ok' : 'missing' }, icon(x.ok ? 'check' : 'alert'),
        el('span', { className: 'menutext' }, el('strong', { textContent: x.label }), el('span', { className: 'muted', textContent: x.text })),
        x.page ? el('button', { type: 'button', className: 'compact', textContent: 'Set up', onclick: () => open(x.page) }) : null))))),
      card('Copies of the database', p('One copy is made each day and kept for two weeks, on this server. Keep another copy somewhere else, in case the server is lost.', 'muted'),
        data.backups ? el('div', {}, ...(data.backups.length ? data.backups.slice(0, 5).map((b) => row(when(b.at), `${(b.size / 1_048_576).toFixed(1)} MB`)) : [p('No copy yet.', 'muted')]),
          button('Make a copy now', async () => { await post('backup'); await load(); show('system'); toast('Copy made'); }, 'compact')) : p('Records are only in memory here, so there is nothing to copy.', 'muted')));
  }

  function show(id) {
    at = id;
    form = null;
    drawNav();
    const section = data.sections.find((s) => s.id === id);
    if (section) drawSection(section);
    else drawSystem();
  }

  // True when it is safe to go: nothing changed, or they chose to drop the changes.
  async function leave() {
    if (!form?.dirty()) return true;
    if (!(await ask({ title: 'Leave without saving?', text: 'Your changes on this page are lost.', yes: 'Leave', no: 'Stay' }))) return false;
    form = null;
    return true;
  }
  async function open(id, pick = false) {
    if (id !== at && !(await leave())) return;
    if (id !== at || !form) show(id);
    if (pick) {
      root.classList.add('picked');
      onAddress(id);
      window.scrollTo(0, 0);
    }
  }

  await load();
  show(data.sections[0]?.id ?? 'system');
  root.openRecord = (id) => ((data.sections.some((s) => s.id === id) || (id === 'system' && data.setup)) ? open(id, true) : undefined);
  root.leave = leave;
  root.dirty = () => !!form?.dirty();
  return root;
}
