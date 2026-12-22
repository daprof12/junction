// A company connects its own fleet software: an API key to call us, and an address we send changes to.
import { ask } from '/confirm.js';
import { api, button, el, p, row } from '/common.js';

const when = (t) => (t ? new Date(t).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }) : 'never');
const CALLS = ['GET /v1/fleet-api/vehicles, drivers, contracts, applications, trips', 'POST /v1/fleet-api/vehicles, payments', 'POST /v1/fleet-api/vehicles/{id} to edit a car', 'POST /v1/fleet-api/vehicles/{id}/media?view=front (and media/remove)', 'POST /v1/fleet-api/applications/{id} to approve or decline', 'GET /v1/fleet-api/events?after=0'];

export function connectionScreen(token) {
  const box = el('div', {}, p('Loading…', 'muted'));
  const error = el('p', { className: 'error', role: 'alert' });
  const post = (path, body = {}) => api(`/v1/company/integration${path}`, { method: 'POST', token, body });
  const act = (text, action, className = '') => button(text, async () => {
    error.textContent = '';
    try { await action(); } catch (e) { error.textContent = e.message; }
  }, className);
  const secret = (label, value) => [p(label, 'muted'), el('input', { value, readOnly: true, ariaLabel: label, onfocus: (e) => e.target.select() })];

  async function draw(keys) {
    const x = await api('/v1/company/integration', { token });
    const hook = el('input', { value: x.webhookUrl, placeholder: 'https://your-system.example/junction', maxLength: 200, ariaLabel: 'Webhook address' });
    const newKeys = async () => draw(await post('/keys'));
    box.replaceChildren(...[
      p('For fleet management software your company already uses. It can read your cars, drivers, contracts and trips, add cars and record payments.', 'muted'),
      !x.enabled ? p('Junction has switched this connection off. Contact support.', 'warn') : null,
      ...(keys ? [p('Copy both now. They are not shown again.', 'warn'), ...secret('API key', keys.apiKey), ...secret('Webhook signing secret', keys.signingSecret)] : []),
      ...(x.connected ? [
        row('API key ends', x.keyHint), row('Last call from your system', when(x.lastApiCall)),
        p('Send messages to this address', 'muted'), hook,
        act('Save address', async () => { await post('', { webhookUrl: hook.value }); await draw(); }, 'primary'),
        x.webhookUrl ? act('Send a test message', async () => { await post('/test'); await draw(); }) : null,
        ...x.messages.slice(0, 10).map((m) => el('div', {}, row(`${m.type} · ${when(m.at)}`, m.delivered ? 'delivered' : `waiting, ${m.tries} tries`),
          m.delivered ? null : act('Send again', async () => { await post(`/messages/${m.seq}/resend`); await draw(); }, 'link'))),
        act('Replace the keys', async () => { if (await ask({ title: 'Replace the keys?', text: 'The current API key and signing secret stop working at once.', yes: 'Replace keys' })) await newKeys(); }),
        act('Disconnect', async () => { if (await ask({ title: 'Disconnect your system?', text: 'It loses access now, and messages still waiting are thrown away.', yes: 'Disconnect' })) { await post('/revoke'); await draw(); } }, 'danger'),
      ] : [act('Create API key', newKeys, 'primary')]),
      p('Send the key as “Authorization: Bearer <key>”.', 'muted'), ...CALLS.map((c) => p(c, 'code')),
      p('Each message is signed: the x-signature header is HMAC-SHA256 of “timestamp.POST.path.body” using the signing secret.', 'muted'),
      error,
    ].filter(Boolean));
  }
  draw().catch((e) => box.replaceChildren(p(e.message, 'error')));
  return box;
}
