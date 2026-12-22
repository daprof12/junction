// Document upload, profile editing, account deletion and company team screens.
import { ask } from '/confirm.js';
import { $, api, button, card, el, h2, menu, menuRow, modal, p, row, screenRow } from '/common.js';
import { colourPicker, makePicker, FUEL_NAMES } from '/car.js';
import { fill } from '/account.js';
import { checkbox, choices, field, needChecks, filePreview } from '/widgets.js';

const WORDS = { MISSING: 'Not uploaded', PENDING: 'Being reviewed', APPROVED: 'Approved', REJECTED: 'Rejected', EXPIRED: 'Expired' };
const date = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos' });
const fail = (e) => ($('error').textContent = e.message);

async function upload(token, type, file, expires) {
  if (!file) throw new Error('Choose a file first');
  const limit = type === 'vehicle_video' ? 20 : 5;
  if (file.size > limit * 1024 * 1024) throw new Error(`The file must be ${limit} MB or smaller`);
  const res = await fetch(`/v1/documents?type=${type}&expires=${expires}`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: file });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error.message);
}

export function documentsCard(token, mayUpload = true, title = 'My documents') {
  const box = el('div', { className: 'menu' });
  const load = () => fill(box, async () => {
    const docs = await api('/v1/documents', { token });
    return [
      el('h3', { textContent: title }),
      p('JPEG, PNG or PDF, up to 5 MB. A person at Junction reviews each one.', 'muted'),
      ...docs.map((d) => {
        const file = el('input', { type: 'file', accept: d.type === 'vehicle_video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,application/pdf' });
        file.setAttribute('aria-label', `File for ${d.label}`);
        const expires = el('input', { type: 'date' });
        expires.setAttribute('aria-label', `Expiry date of ${d.label}`);
        const bad = ['REJECTED', 'EXPIRED'].includes(d.status) || (d.required && d.status === 'MISSING' && !title.includes('optional'));
        const open = () => {
          const sheet = modal(d.label);
          sheet.show(d.label,
          d.reason ? p(d.reason, 'warn') : null,
          d.expiresAt ? p(`Expires ${date(d.expiresAt)}`, d.expiringSoon ? 'warn' : 'muted') : null,
          d.expiringSoon ? p('Expiring soon. Upload the renewed one now so you are not stopped.', 'warn') : null,
          ...(!mayUpload ? [p('Only the owner or a manager can upload.', 'muted')] : [file, filePreview(file, { label: d.label }), ...(d.expires ? [el('p', { className: 'muted', textContent: 'Expiry date on the document' }), expires] : []),
          sheet.act(d.status === 'MISSING' ? 'Upload' : 'Replace', async () => {
            await upload(token, d.type, file.files[0], expires.value);
            sheet.close();
            await load();
          }, 'primary')]));
        };
        return menuRow({
          icon: 'doc', label: `${d.label}${d.required ? '' : ' (optional)'}`, onclick: open,
          hint: d.expiringSoon ? 'Expiring soon' : d.reason || (d.expiresAt ? `Expires ${date(d.expiresAt)}` : ''),
          end: el('span', { className: `badge ${d.status.toLowerCase()}${bad ? ' bad' : ''}`, textContent: WORDS[d.status] }),
        });
      }),
    ];
  });
  load();
  return box;
}

export function deleteAccount(token, done) {
  const agree = checkbox('I understand this cannot be undone', false);
  return el('div', {},
    p('Your name, phone number and documents are removed. Trip money records are kept without them.', 'muted'), agree.node,
    button('Delete account', async () => {
      if (!agree.box.checked) throw new Error('Tick the box first');
      if (!(await ask({ title: 'Delete your account for good?', text: 'Your name, phone number, saved places and documents are removed now. Nobody can bring them back.', yes: 'Delete for good', no: 'Keep my account' }))) return;
      await api('/v1/me/delete', { method: 'POST', token, body: { confirm: agree.box.checked } });
      done();
    }, 'danger'));
}

const save = (token, body, note) => api('/v1/me/profile', { method: 'POST', token, body }).then(() => (note.textContent = 'Saved'));

function contactFields(me) {
  const who = el('input', { value: me.emergencyName ?? '', maxLength: 40 });
  const phone = el('input', { value: me.emergencyPhone ?? '', type: 'tel', maxLength: 20, placeholder: '0803 000 0000' });
  return {
    nodes: [...field('ename', 'Emergency contact’s name', who), ...field('ephone', 'Their phone number', phone)],
    values: () => ({ emergencyName: who.value, emergencyPhone: phone.value }),
  };
}

// A driver's emergency contact, in a pop-up of its own.
export async function driverContact(token, onSaved) {
  const box = modal('Emergency contact');
  const contact = contactFields(await api('/v1/me', { token }));
  box.show('Emergency contact', p('Our safety team may call or text this person if there is an SOS on one of your trips. Tell them you have given us their number.', 'muted'), ...contact.nodes,
    box.act('Save', async () => {
      await api('/v1/me/profile', { method: 'POST', token, body: contact.values() });
      box.close();
      onSaved?.();
    }, 'primary'));
}

// Asked once, before the first booking.
export function finishProfile(token, me, done) {
  const name = el('input', { value: me.name, maxLength: 40, autocomplete: 'name' });
  const contact = contactFields(me);
  return card(h2('Before your first ride'), p('Your driver sees your first name. Our safety team sees your emergency contact and may call or text them if there is an SOS on your trip.', 'muted'),
    ...field('fname', 'Your name', name), ...contact.nodes,
    button('Continue', async () => {
      await api('/v1/me/profile', { method: 'POST', token, body: { name: name.value, ...contact.values() } });
      done();
    }, 'primary'));
}

export function riderProfile(token, places, onSaved) {
  const box = el('div');
  fill(box, async () => {
    const me = await api('/v1/me', { token });
    const name = el('input', { value: me.name, maxLength: 40, autocomplete: 'name' });
    const email = el('input', { value: me.email ?? '', type: 'email', autocomplete: 'email' });
    const contact = contactFields(me);
    const list = [['', 'Not set'], ...places.map((x) => [x.id, x.label])];
    const home = choices(list);
    const work = choices(list);
    home.value = me.home ?? '';
    work.value = me.work ?? '';
    const note = el('p', { className: 'muted', role: 'status' });
    return [card(...field('pname', 'Name', name), ...field('email', 'Email for receipts (optional)', email),
      ...field('home', 'Home', home), ...field('work', 'Work', work), ...contact.nodes,
      button('Save', async () => {
        const body = { name: name.value, email: email.value, home: home.value, work: work.value, ...contact.values() };
        await save(token, body, note);
        onSaved?.(body);
      }, 'primary'), note)];
  });
  return box;
}

// What a driver can change about themself and their car.
export function driverProfile(token, driver) {
  function nameScreen() {
    const name = el('input', { value: driver.name, maxLength: 40 });
    const note = el('p', { className: 'muted', role: 'status' });
    return el('div', {}, p('Changing your name sends your account back for review.', 'warn'), ...field('dname', 'Name as on your licence', name),
      button('Save name', () => save(token, { name: name.value }, note), 'primary'), note);
  }
  function vehicleScreen() {
    if (driver.companyVehicle) return p('Your company manages your vehicle details.', 'muted');
    const plate = el('input', { value: driver.plate, maxLength: 12 });
    const make = makePicker(driver.make);
    const carModel = el('input', { value: driver.model ?? '', maxLength: 30 });
    const colour = colourPicker(driver.color);
    const cls = choices([['economy', 'Economy car'], ['comfort', 'Comfort car'], ['keke', 'Keke'], ['bike', 'Motorbike (deliveries)'], ['van', 'Van (deliveries)'], ['truck', 'Truck (heavy loads and moving)']]);
    cls.value = driver.vehicleClass;
    const extras = needChecks(driver.features, ['ev']);
    const parcels = checkbox('I accept package deliveries', driver.deliveries);
    const fuel = choices(Object.entries(FUEL_NAMES));
    fuel.value = driver.fuel ?? 'fuel';
    return el('div', {}, p('Changing the plate, class, brand, model or colour sends you back for review and needs new vehicle papers.', 'warn'),
      ...field('dplate', 'Plate number', plate), ...field('dmake', 'Brand', make), ...field('dmodel', 'Model', carModel), ...field('dcolour', 'Colour', colour), ...field('dclass', 'Vehicle', cls), ...field('dfuel', 'Runs on', fuel), ...extras.nodes, parcels.node,
      button('Save vehicle', async () => {
        await api('/v1/me/vehicle', { method: 'POST', token, body: { plate: plate.value, make: make.value, model: carModel.value, color: colour.value, vehicleClass: cls.value, fuel: fuel.value, features: extras.values(), deliveries: parcels.box.checked } });
        location.reload();
      }, 'primary'));
  }
  return menu('Your details',
    screenRow({ icon: 'Account', label: 'My name', hint: driver.name, build: nameScreen }),
    menuRow({ icon: 'phone', label: 'Emergency contact', hint: 'Who we call if there is an SOS', onclick: () => driverContact(token).catch(fail) }),
    screenRow({ icon: 'car', label: 'My vehicle', hint: driver.companyVehicle ? 'Managed by your company' : driver.plate, build: vehicleScreen }));
}

const ROLE_TEXT = [['manager', 'Manager: vehicles, plans, drivers, campaigns'], ['finance', 'Finance: record payments only'], ['viewer', 'Viewer: look only']];

export function addStaffForm(token, done) {
  const name = el('input', { maxLength: 40 });
  const phone = el('input', { type: 'tel' });
  const role = choices(ROLE_TEXT);
  const note = el('p', { className: 'error', role: 'alert' });
  return el('div', {}, ...field('sname', 'Name', name), ...field('sphone', 'Their phone number', phone), ...field('srole', 'Role', role),
    button('Add', async () => {
      note.textContent = '';
      try {
        await api('/v1/company/staff', { method: 'POST', token, body: { name: name.value, phone: phone.value, staffRole: role.value } });
        done();
      } catch (e) { note.textContent = e.message; }
    }, 'primary'), note, p('They sign in on this page with that number.', 'muted'));
}

export function teamCard(token) {
  const box = el('div');
  const load = () => fill(box, async () => {
    const team = await api('/v1/company/team', { token });
    const owner = team.you === 'owner';
    return [
      card(h2('Team'), p(`You are signed in as ${team.you}.`, 'muted'), ...team.members.map((m) => el('div', {},
        row(`${m.name || 'Owner'} · ${m.phone}`, m.staffRole),
        owner && m.staffRole !== 'owner' ? button(`Remove ${m.name}`, async () => {
          if (!(await ask({ title: `Remove ${m.name}?`, text: 'They are signed out now and can no longer open this company.', yes: 'Remove' }))) return;
          await api(`/v1/company/staff/${m.id}/remove`, { method: 'POST', token });
          await load();
        }, 'danger') : null))),
      card(h2('Recent activity'), ...(team.activity.length
        ? team.activity.map((a) => row(`${new Date(a.at).toLocaleString('en-NG')} · ${a.by}`, a.action.replaceAll('/', ' ')))
        : [p('Nothing yet.', 'muted')])),
    ];
  });
  load().catch(fail);
  return box;
}

export function companyDetails(token, company, mayEdit) {
  const contact = el('input', { value: company.contactName, maxLength: 80 });
  const email = el('input', { value: company.email ?? '', type: 'email' });
  const note = el('p', { className: 'muted', role: 'status' });
  return el('div', {},
    row(company.type === 'private_owner' ? 'Shown to others as' : 'Name', company.name),
    ...(company.type === 'private_owner' ? [p('Your own name is not shown to riders or drivers.', 'muted')] : [row('CAC number', company.regNo), p('To change the name or CAC number, contact support.', 'muted')]),
    ...(mayEdit ? [...field('ccontact', 'Contact person', contact), ...field('cemail', 'Email', email),
      button('Save', () => save(token, { contactName: contact.value, email: email.value }, note), 'primary'), note]
      : [row('Contact person', company.contactName), p('Only the owner can change these.', 'muted')]));
}
