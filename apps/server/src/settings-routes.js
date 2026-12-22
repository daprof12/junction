// Settings, setup checks, reports and search for the desk, and the few settings every app needs to know.
import { AppError } from './domain.js';
import { checklist } from './setup.js';

const SOME = 5; // results of each kind

export async function settingsRoutes({ req, path, query, body, session, settings, staff, paystack, platform, fleet, users, ops, reports, about, backups, baseUrl, save }) {
  const route = `${req.method} ${path}`;
  if (route === 'GET /v1/config') return settings.public();
  if (!/^\/v1\/admin\/(settings|search|reports)(\/|$)/.test(path)) return undefined;
  const who = session(req, 'admin');
  const may = (area) => who.areas.includes(area);
  const need = (area) => { if (!may(area)) throw new AppError(403, 'forbidden', 'Your role cannot do this'); };
  const note = (entry) => fleet.audit.push({ reason: '', detail: '', id: null, ...entry, by: who.name, at: platform.now() });

  if (route === 'GET /v1/admin/reports') return reports.report(query.get('days'));

  if (route === 'GET /v1/admin/search') {
    const q = String(query.get('q') ?? '').trim().slice(0, 40);
    if (q.length < 2) return [];
    const low = q.toLowerCase();
    const found = [];
    const icon = { rider: 'Account', driver: 'car', company: 'building' };
    const kind = { rider: 'Passenger', driver: 'Driver', company: 'Company or owner' };
    if (may('users')) {
      for (const u of users.list({ q }).users.slice(0, SOME)) found.push({ group: 'People', page: 'Users', record: `${u.kind}:${u.id}`, icon: icon[u.kind], title: u.name, hint: [kind[u.kind], u.phone, u.plate].filter(Boolean).join(' · ') });
    }
    if (may('safety')) {
      for (const t of ops.trips({ q, size: SOME }).trips) found.push({ group: 'Trips', page: 'Trips', record: t.id, icon: 'Trips', title: `${t.from} → ${t.to}`, hint: [t.ref, t.driverName, t.plate].filter(Boolean).join(' · ') });
    }
    if (may('partners')) {
      for (const p of ops.partners().filter((x) => x.name.toLowerCase().includes(low)).slice(0, SOME)) found.push({ group: 'Partner apps', page: 'Integrations', record: p.id, icon: 'plug', title: p.name, hint: p.testing ? 'Testing' : 'Live' });
    }
    if (may('staff')) {
      for (const m of staff.list().members.filter((x) => x.name.toLowerCase().includes(low)).slice(0, SOME)) found.push({ group: 'Team', page: 'Team', record: m.id, icon: 'team', title: m.name, hint: m.roleLabel });
    }
    for (const s of settings.board(who.areas)) {
      const hit = Object.values(s.fields).find((f) => f.label.toLowerCase().includes(low));
      if (hit || s.label.toLowerCase().includes(low)) found.push({ group: 'Settings', page: 'Settings', record: s.id, icon: 'gear', title: hit?.label ?? s.label, hint: s.label });
    }
    return found;
  }

  if (route === 'GET /v1/admin/settings') {
    const sections = settings.board(who.areas);
    if (!sections.length) need('settings');
    return {
      sections,
      ...(may('money') && { gateway: paystack ? { test: paystack.test } : null, hook: `${baseUrl}/v1/webhooks/paystack` }),
      ...(may('settings') && { setup: checklist({ about, settings, staff, paystack, platform }), backups: backups?.list() ?? null, demo: !!about.demo }),
    };
  }
  if (route === 'POST /v1/admin/settings/paystack/test') {
    need('money');
    if (!paystack) throw new AppError(409, 'no_gateway', 'Paystack has no key yet. Add PAYSTACK_SECRET_KEY on the server.');
    const banks = await paystack.banks({ fresh: true });
    note({ action: 'checked', kind: 'Paystack connection' });
    return { banks: banks.length, test: paystack.test };
  }
  if (route === 'POST /v1/admin/settings/backup') {
    need('settings');
    if (!backups) throw new AppError(409, 'no_database', 'Records are not saved to a database here');
    const made = backups.make();
    note({ action: 'made', kind: 'copy of the database' });
    return made;
  }
  const m = req.method === 'POST' && path.match(/^\/v1\/admin\/settings\/(\w+)$/);
  if (m) {
    note(settings.save(m[1], body, who));
    save();
    return { ok: true };
  }
  throw new AppError(404, 'not_found', 'Not found');
}
