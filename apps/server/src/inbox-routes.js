// One inbox and one notification switch for every kind of signed-in user.
import { AppError } from './domain.js';

export async function inboxRoutes({ req, path, body, messaging, managed, hub, session }) {
  if (!/^\/v1\/(inbox|push)(\/|$)/.test(path)) return undefined;
  const who = session(req, 'rider', 'driver', 'company', 'partner', 'vendor', 'admin');
  let kind = who.role === 'admin' ? 'staff' : who.role;
  let { id } = who;
  if (kind === 'partner' || kind === 'vendor') {
    // A new portal key ends earlier sign-ins here too.
    const [own, version] = id.split('~');
    const record = kind === 'partner' ? hub.partner(own) : managed.vendor(own);
    if (String(record.keyVersion) !== version) throw new AppError(401, 'unauthorised', 'Sign in again with your new portal key');
    id = own;
  }
  const route = `${req.method} ${path}`;
  if (route === 'GET /v1/inbox') return messaging.mine(kind, id);
  if (route === 'POST /v1/inbox') return messaging.reply(kind, id, body.text);
  if (route === 'POST /v1/inbox/read') return messaging.read(kind, id);
  if (route === 'GET /v1/push/key') return { publicKey: messaging.publicKey() };
  if (route === 'POST /v1/push/subscribe') return messaging.subscribe(kind, id, body, kind === 'company' ? who.actor : undefined);
  if (route === 'POST /v1/push/unsubscribe') return messaging.unsubscribe(kind, id, body.endpoint);
  throw new AppError(404, 'not_found', 'Not found');
}
