// The desk's Messages page: every conversation with every kind of user, in one place.
import { api, button, el, p } from '/common.js';
import { ticketCard } from '/widgets.js';
import { ago, badge, filterBar, footbar, input, items, popup, select, table, tiles, toast, when } from '/ops-ui.js';
import { openConversation } from '/messaging.js';

export async function messagesScreen(token, saved, may, actions) {
  const chats = may('messages');
  const [{ kinds, threads }, { tickets }] = await Promise.all([chats ? api('/v1/admin/messages', { token }) : { kinds: {}, threads: [] }, may('safety') ? api('/v1/admin/overview', { token }) : { tickets: [] }]);
  const options = Object.entries(kinds);

  const talk = (kind, id, name) => openConversation({
    title: name, mine: 'junction',
    load: () => api(`/v1/admin/messages/${kind}/${id}`, { token }),
    send: (text) => api('/v1/admin/messages', { method: 'POST', token, body: { kind, id, text } }),
    onClose: () => saved(),
  });

  const start = () => popup('New message', async (sheet) => {
    const kind = select('Type of user', options);
    const find = input('Find by name', { type: 'search', maxLength: 40, placeholder: 'Start typing a name' });
    const list = el('div', { className: 'pick' });
    let people = [];
    const draw = () => {
      const wanted = find.value.trim().toLowerCase();
      const found = people.filter((x) => x.name.toLowerCase().includes(wanted));
      list.replaceChildren(items(found.slice(0, 20).map((x) => ({ icon: 'Account', label: x.name, onclick: () => { sheet.close(); talk(kind.value, x.id, x.name); } })), people.length ? 'No one by that name.' : 'There is no one of that type yet.'),
        ...(found.length > 20 ? [p(`${found.length - 20} more. Type a name to narrow it down.`, 'muted')] : []));
    };
    const fill = async () => {
      people = await api(`/v1/admin/messages/directory/${kind.value}`, { token });
      draw();
    };
    kind.onchange = () => fill().catch((e) => list.replaceChildren(p(e.message, 'warn')));
    find.oninput = draw;
    await fill();
    return [kind, find, list];
  }, { small: true });

  const everyone = () => popup('Send to everyone', (sheet) => {
    const kind = select('Who to send to', options.map(([id, name]) => [id, `Every ${name.toLowerCase()}`]));
    const text = el('textarea', { rows: 4, maxLength: 500 });
    text.setAttribute('aria-label', 'Message');
    const send = async () => {
      const { sent } = await api('/v1/admin/messages', { method: 'POST', token, body: { everyone: true, kind: kind.value, text: text.value } });
      sheet.close();
      toast(`Sent to ${sent} ${sent === 1 ? 'person' : 'people'}`);
      await saved();
    };
    const review = sheet.act('Review and send', () => {
      if (!text.value.trim()) {
        text.focus();
        throw new Error('Write the message');
      }
      sheet.push('Check before sending', p(`To: ${kind.selectedOptions[0].textContent.toLowerCase()}`, 'muted'), el('div', { className: 'bubble', textContent: text.value.trim() }),
        p('A message cannot be taken back once it is sent.', 'warn'), footbar(button('Go back', sheet.pop), sheet.act('Send now', send, 'primary')));
    }, 'primary');
    return [p('Each person gets it in their own messages, with a notification if they turned them on.', 'muted'), kind, text, footbar(review)];
  }, { small: true });
  if (chats) actions(button('Send to everyone', everyone), button('New message', start, 'primary'));

  const list = el('div');
  const draw = () => {
    const wanted = filters.value('q').toLowerCase();
    const shown = threads.filter((t) => (!filters.value('type') || t.kind === filters.value('type')) && (filters.value('state') !== 'unread' || t.unread) && (!wanted || `${t.name} ${t.last}`.toLowerCase().includes(wanted)));
    list.replaceChildren(table('Conversations', ['Name', 'Type', 'Last message', 'When', 'Status'], shown.map((t) => ({
      id: `${t.kind}:${t.id}`, icon: 'chat', onclick: () => talk(t.kind, t.id, t.name),
      cells: [t.name, kinds[t.kind], `${t.from === 'junction' ? 'You: ' : ''}${t.last.slice(0, 70)}${t.last.length > 70 ? '…' : ''}`, { text: ago(t.at), sort: -t.at }, t.unread ? badge(`${t.unread} new`, 'pending') : badge(t.from === 'junction' ? 'Waiting for them' : 'Read')],
    })), threads.length ? 'No conversation matches.' : 'No conversations yet. Start one with New message.'));
  };
  const filters = filterBar(draw, { q: input('Search', { type: 'search', maxLength: 40, placeholder: 'Name or words' }), type: select('Type of user', [['', 'Every type'], ...options]), state: select('Show', [['', 'All conversations'], ['unread', 'With new messages']]) });
  if (chats) draw();

  const open = tickets.filter((t) => t.status === 'OPEN');
  const ticket = (t) => ({
    id: t.id, icon: 'inApp', onclick: () => popup('Support request', (sheet) => ticketCard(t, () => token, async () => { sheet.close(); toast('Support request updated'); await saved(); }, true)),
    cells: [t.subject, t.role, { text: when(t.at), sort: t.at }, badge(t.status === 'OPEN' ? 'Open' : 'Resolved', t.status === 'OPEN' ? 'pending' : 'approved')],
  });
  const newest = [...tickets].sort((a, b) => (b.status === 'OPEN') - (a.status === 'OPEN') || b.at - a.at);
  return el('div', {},
    tiles([...(chats ? [{ label: 'Conversations', value: threads.length, icon: 'chat' }, { label: 'New messages to read', value: threads.reduce((n, t) => n + t.unread, 0), icon: 'bell', alert: threads.some((t) => t.unread) }] : []),
      ...(may('safety') ? [{ label: 'Open support requests', value: open.length, icon: 'inApp', alert: open.length > 0 }] : [])]),
    may('safety') ? el('section', { className: 'group-box' }, el('header', {}, el('h2', { textContent: 'Support requests' }), el('span', { className: 'count', textContent: String(open.length) })),
      table('Support requests', ['Subject', 'From', 'Sent', 'Status'], newest.map(ticket), 'No support requests.')) : null,
    chats ? el('section', { className: 'group-box' }, el('header', {}, el('h2', { textContent: 'Conversations' }), el('span', { className: 'count', textContent: String(threads.length) })), filters.node, list) : null);
}
