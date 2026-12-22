// The signed-in team member's own page.
import { ask } from '/confirm.js';
import { api, button, card, el, h2, p, row } from '/common.js';
import { installMenu } from '/install.js';
import { avatarButton } from '/account.js';
import { inboxCard } from '/messaging.js';
import { day, footbar, input, labelled, popup, secret, table, toast, when, words } from '/ops-ui.js';

export async function profileScreen(token, { onPhoto, onToken }) {
  const me = await api('/v1/admin/me/profile', { token });
  const post = (path, body) => api(`/v1/admin/me/${path}`, { method: 'POST', token, body });

  const phone = input('Phone number', { type: 'tel', maxLength: 20, value: me.phone, placeholder: '0803 000 0000', autocomplete: 'tel' });
  const email = input('Email', { type: 'email', maxLength: 80, value: me.email, placeholder: 'you@company.com', autocomplete: 'email' });
  const contact = card(h2('Contact details'), p('Administrators see these under Team, so they can reach you.', 'muted'), ...labelled([phone, email]),
    button('Save changes', async () => {
      await post('profile', { phone: phone.value, email: email.value });
      toast('Your details are saved');
    }, 'primary'));

  const newKey = () => popup('Replace my key', (sheet) => {
    const now = input('Your current key', { type: 'password', autocomplete: 'off', placeholder: '' });
    return [p('Your old key stops working at once, and any other screen signed in with it is signed out.'), now,
      footbar(sheet.act('Get a new key', async () => {
        if (!(await ask({ title: 'Replace your key?', text: 'Save the new one somewhere safe. The old one stops working at once.', yes: 'Get a new key' }))) return;
        const made = await post('key', { key: now.value });
        onToken(made.token);
        token = made.token;
        sheet.show('Your new key', p('Copy it now and keep it private. It is not shown again.', 'warn'), ...secret('Access key', made.key));
      }, 'primary'))];
  }, { small: true });

  const inbox = inboxCard(token);
  inbox.dataset.record = 'inbox';
  // The bell opens the conversation itself.
  inbox.onclick = (e) => { if (e.target === inbox) inbox.querySelector('button').click(); };

  return el('div', { className: 'profile' },
    el('div', {},
      card(el('div', { className: 'profilehead' }, await avatarButton(token, me.name, { note: 'Shown to you in the header of the desk.', onChange: onPhoto }),
        el('div', {}, h2(me.name), p(me.roleLabel, 'muted'))),
      me.createdAt ? row('Joined', day(me.createdAt)) : null, me.lastSignIn ? row('Last signed in', when(me.lastSignIn)) : null,
      me.owner ? null : p('An administrator changes your name or role.', 'muted')),
      contact),
    el('div', {}, inbox, installMenu(),
      card(h2('Sign-in key'), me.owner ? p('You are signed in with the owner key. It is set on the server with ADMIN_KEY. For daily work, add yourself under Team so the audit log shows your name.', 'muted')
        : p('Your key is how you sign in. Replace it if someone may have seen it.', 'muted'), me.owner ? null : button('Replace my key', newKey)),
      card(h2('What you can do'), el('ul', { className: 'ticks' }, ...me.permissions.map((x) => el('li', { textContent: x }))))),
    el('section', { className: 'group-box full' }, el('header', {}, h2('My recent activity')),
      table('My recent activity', ['Action', 'Details', 'When'], me.activity.map((a) => ({
        icon: 'doc', cells: [`${a.action} ${a.kind}`, [a.detail, a.reason].filter(Boolean).join(' · '), { text: when(a.at), sort: a.at }],
        onclick: () => popup('Activity', () => [row('Action', `${a.action} ${words(a.kind)}`), a.detail ? row('Details', a.detail) : null, a.reason ? row('Reason', a.reason) : null, row('When', when(a.at))], { small: true }),
      })), 'Nothing yet. What you do on the desk is listed here.')));
}
