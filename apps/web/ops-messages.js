// The desk's Messages tab: every conversation with every kind of user, in one place.
import { api, button, el, p, stats } from '/common.js';
import { ticketCard } from '/widgets.js';
import { badge, input, popup, section, select, when, words } from '/ops-ui.js';
import { composer, openConversation } from '/messaging.js';

export async function messagesScreen(token, me, saved, may) {
  const [{ kinds, threads }, queue] = await Promise.all([api('/v1/admin/messages', { token }), may('safety') ? api('/v1/admin/overview', { token }) : { tickets: [] }]);
  const options = Object.entries(kinds);

  const talk = (kind, id, name) => openConversation({
    title: name, mine: 'junction',
    load: () => api(`/v1/admin/messages/${kind}/${id}`, { token }),
    send: (text) => api('/v1/admin/messages', { method: 'POST', token, body: { kind, id, text } }),
    onClose: () => saved(),
  });

  const start = () => popup('New message', async (sheet) => {
    const kind = select('Type of user', options);
    const who = select('Person', []);
    const fill = async () => {
      const list = await api(`/v1/admin/messages/directory/${kind.value}`, { token });
      who.replaceChildren(...list.map((x) => el('option', { value: x.id, textContent: x.name })));
    };
    kind.onchange = () => fill();
    await fill();
    return [kind, who, sheet.act('Write message', () => {
      if (!who.value) throw new Error('There is no one of that type yet');
      sheet.close();
      talk(kind.value, who.value, who.selectedOptions[0].textContent);
    }, 'primary')];
  });

  const everyone = () => popup('Send to everyone', (sheet) => {
    const kind = select('Type of user', options);
    return [p('Each person gets it in their own messages, with a notification if they turned them on.', 'muted'), kind,
      composer(async (text) => {
        const name = kind.selectedOptions[0].textContent.toLowerCase();
        if (!window.confirm(`Send this to every ${name} account?`)) return;
        const { sent } = await api('/v1/admin/messages', { method: 'POST', token, body: { everyone: true, kind: kind.value, text } });
        sheet.show('Sent', p(`Sent to ${sent} ${sent === 1 ? 'person' : 'people'}.`));
        await saved();
      }, { label: 'Message to everyone of this type', action: 'Send to everyone' })];
  });

  const search = input('Search messages', { type: 'search', maxLength: 40, placeholder: 'Name or words' });
  const type = select('Show', [['', 'Every type'], ...options]);
  const list = el('div');
  const draw = () => {
    const wanted = search.value.trim().toLowerCase();
    const shown = threads.filter((t) => (!type.value || t.kind === type.value) && (!wanted || `${t.name} ${t.last}`.toLowerCase().includes(wanted)));
    list.replaceChildren(section('Conversations', shown.map((t) => ({
      icon: 'chat', label: t.name, hint: `${kinds[t.kind]} · ${t.from === 'junction' ? 'You: ' : ''}${t.last.slice(0, 60)} · ${when(t.at)}`,
      end: t.unread ? badge(`${t.unread} new`, 'pending') : null, onclick: () => talk(t.kind, t.id, t.name),
    })), threads.length ? 'Nothing matches.' : 'No messages yet.'));
  };
  search.oninput = draw;
  type.onchange = draw;
  draw();

  const open = queue.tickets.filter((t) => t.status === 'OPEN');
  return el('div', {},
    stats([['Conversations', threads.length], ['Replies to read', threads.reduce((n, t) => n + t.unread, 0), threads.some((t) => t.unread)], ['Open support requests', open.length, open.length > 0]]),
    el('div', { className: 'actions' }, button('New message', start, 'compact'), button('Send to everyone', everyone, 'compact')),
    el('div', { className: 'filters' }, search, type), list,
    may('safety') ? section('Support requests', open.map((t) => ({
      icon: 'inApp', label: t.subject, hint: `${t.role} · ${when(t.at)}`, end: badge(words(t.status), 'pending'),
      onclick: () => popup('Support request', (sheet) => ticketCard(t, () => token, async () => { sheet.close(); await saved(); }, true)),
    })), 'No support requests.') : null);
}
