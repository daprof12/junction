// Document upload, profile editing, account deletion and company team screens.
import { $, api, button, card, el, h2, p, row } from '/common.js';
import { colourPicker, makePicker } from '/car.js';
import { fill } from '/account.js';
import { checkbox, choices, field, needChecks } from '/widgets.js';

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
  const box = el('div');
  const load = () => fill(box, async () => {
    const docs = await api('/v1/documents', { token });
    return [
      h2(title),
      p('JPEG, PNG or PDF, up to 5 MB. A person at Junction reviews each one.', 'muted'),
      ...docs.map((d) => {
        const file = el('input', { type: 'file', accept: d.type === 'vehicle_video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,application/pdf' });
        file.setAttribute('aria-label', `File for ${d.label}`);
        const expires = el('input', { type: 'date' });
        expires.setAttribute('aria-label', `Expiry date of ${d.label}`);
        const bad = ['REJECTED', 'EXPIRED'].includes(d.status) || (d.required && d.status === 'MISSING' && !title.includes('optional'));
        return el('details', { className: 'card' },
          el('summary', {}, `${d.label}${d.required ? '' : ' (optional)'} `,
            el('span', { className: `badge ${d.status.toLowerCase()}${bad ? ' bad' : ''}`, textContent: WORDS[d.status] })),
          d.reason ? p(d.reason, 'warn') : null,
          d.expiresAt ? p(`Expires ${date(d.expiresAt)}`, d.expiringSoon ? 'warn' : 'muted') : null,
          d.expiringSoon ? p('Expiring soon. Upload the renewed one now so you are not stopped.', 'warn') : null,
          ...(!mayUpload ? [p('Only the owner or a manager can upload.', 'muted')] : [file, ...(d.expires ? [el('p', { className: 'muted', textContent: 'Expiry date on the document' }), expires] : []),
          button(d.status === 'MISSING' ? 'Upload' : 'Replace', async () => {
            await upload(token, d.type, file.files[0], expires.value);
            await load();
          }, 'primary')]));
      }),
    ];
  });
  load();
  return box;
}

function deleteAccount(token, done) {
  const agree = checkbox('I understand this cannot be undone', false);
  return el('details', { className: 'card' }, el('summary', { textContent: 'Delete my account' }),
    p('Your name, phone number and documents are removed. Trip money records are kept without them.', 'muted'), agree.node,
    button('Delete account', async () => {
      await api('/v1/me/delete', { method: 'POST', token, body: { confirm: agree.box.checked } });
      done();
    }, 'danger'));
}

const save = (token, body, note) => api('/v1/me/profile', { method: 'POST', token, body }).then(() => (note.textContent = 'Saved'));

export function riderProfile(token, places, deleted, onSaved) {
  const box = el('div');
  fill(box, async () => {
    const me = await api('/v1/me', { token });
    const name = el('input', { value: me.name, maxLength: 40, autocomplete: 'name' });
    const email = el('input', { value: me.email ?? '', type: 'email', autocomplete: 'email' });
    const list = [['', 'Not set'], ...places.map((x) => [x.id, x.label])];
    const home = choices(list);
    const work = choices(list);
    home.value = me.home ?? '';
    work.value = me.work ?? '';
    const note = el('p', { className: 'muted', role: 'status' });
    return [card(h2('Profile'), ...field('pname', 'Name', name), ...field('email', 'Email for receipts (optional)', email),
      ...field('home', 'Home', home), ...field('work', 'Work', work),
      button('Save', async () => {
        const body = { name: name.value, email: email.value, home: home.value, work: work.value };
        await save(token, body, note);
        onSaved?.(body);
      }, 'primary'), note), deleteAccount(token, deleted)];
  });
  return box;
}

export function driverProfile(token, driver, deleted) {
  const name = el('input', { value: driver.name, maxLength: 40 });
  const plate = el('input', { value: driver.plate, maxLength: 12 });
  const make = makePicker(driver.make);
  const carModel = el('input', { value: driver.model ?? '', maxLength: 30 });
  const colour = colourPicker(driver.color);
  const cls = choices([['economy', 'Economy car'], ['comfort', 'Comfort car'], ['keke', 'Keke'], ['bike', 'Motorbike (deliveries)'], ['van', 'Van (deliveries)']]);
  cls.value = driver.vehicleClass;
  const extras = needChecks(driver.features, ['ev']);
  const parcels = checkbox('I accept package deliveries', driver.deliveries);
  const note = el('p', { className: 'muted', role: 'status' });
  return el('div', {},
    el('details', { className: 'card' }, el('summary', { textContent: 'My name' }),
      p('Changing your name sends your account back for review.', 'warn'), ...field('dname', 'Name as on your licence', name),
      button('Save name', () => save(token, { name: name.value }, note), 'primary'), note),
    driver.companyVehicle ? card(p('Your company manages your vehicle details.', 'muted'))
      : el('details', { className: 'card' }, el('summary', { textContent: 'My vehicle' }),
        p('Changing the plate, class, brand, model or colour sends you back for review and needs new vehicle papers.', 'warn'),
        ...field('dplate', 'Plate number', plate), ...field('dmake', 'Brand', make), ...field('dmodel', 'Model', carModel), ...field('dcolour', 'Colour', colour), ...field('dclass', 'Vehicle', cls), ...extras.nodes, parcels.node,
        button('Save vehicle', async () => {
          await api('/v1/me/vehicle', { method: 'POST', token, body: { plate: plate.value, make: make.value, model: carModel.value, color: colour.value, vehicleClass: cls.value, features: extras.values(), deliveries: parcels.box.checked } });
          $('error').textContent = '';
          location.reload();
        }, 'primary')),
    deleteAccount(token, deleted));
}

const ROLE_TEXT = [['manager', 'Manager: vehicles, plans, drivers, campaigns'], ['finance', 'Finance: record payments only'], ['viewer', 'Viewer: look only']];

export function teamCard(token) {
  const box = el('div');
  const load = () => fill(box, async () => {
    const team = await api('/v1/company/team', { token });
    const owner = team.you === 'owner';
    const name = el('input', { maxLength: 40 });
    const phone = el('input', { type: 'tel' });
    const role = choices(ROLE_TEXT);
    return [
      card(h2('Team'), p(`You are signed in as ${team.you}.`, 'muted'), ...team.members.map((m) => el('div', {},
        row(`${m.name || 'Owner'} · ${m.phone}`, m.staffRole),
        owner && m.staffRole !== 'owner' ? button(`Remove ${m.name}`, async () => {
          await api(`/v1/company/staff/${m.id}/remove`, { method: 'POST', token });
          await load();
        }, 'danger') : null))),
      owner ? el('details', { className: 'card' }, el('summary', { textContent: 'Add a staff member' }),
        ...field('sname', 'Name', name), ...field('sphone', 'Their phone number', phone), ...field('srole', 'Role', role),
        button('Add', async () => {
          await api('/v1/company/staff', { method: 'POST', token, body: { name: name.value, phone: phone.value, staffRole: role.value } });
          await load();
        }, 'primary'),
        p('They sign in on this page with that number.', 'muted')) : null,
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
  return el('details', { className: 'card' }, el('summary', { textContent: company.type === 'private_owner' ? 'Your details' : 'Company details' }),
    row(company.type === 'private_owner' ? 'Shown to others as' : 'Name', company.name),
    ...(company.type === 'private_owner' ? [p('Your own name is not shown to riders or drivers.', 'muted')] : [row('CAC number', company.regNo), p('To change the name or CAC number, contact support.', 'muted')]),
    ...(mayEdit ? [...field('ccontact', 'Contact person', contact), ...field('cemail', 'Email', email),
      button('Save', () => save(token, { contactName: contact.value, email: email.value }, note), 'primary'), note]
      : [row('Contact person', company.contactName), p('Only the owner can change these.', 'muted')]));
}
