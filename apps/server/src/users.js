// Rider and driver accounts as the operations team sees them.
import { AppError } from './domain.js';

const LIMIT = 50;

export function createUsers({ platform, accounts, staff, documents }) {
  const riders = () => [...accounts.accounts.values()].filter((a) => a.role === 'rider').map((a) => ({
    kind: 'rider', id: a.id, name: a.name || 'No name yet', phone: a.phone, joinedAt: a.createdAt,
    trips: [...platform.orders.values()].filter((o) => o.riderId === a.id && o.state === 'COMPLETED').length,
  }));
  const drivers = () => [...platform.drivers.values()].filter((d) => !d.bot).map((d) => {
    const account = accounts.forSubject('driver', d.id);
    return {
      kind: 'driver', id: d.id, name: d.name, phone: account?.phone ?? null, joinedAt: account?.createdAt ?? null,
      trips: d.completed, plate: d.plate, verified: d.verified, online: d.online, rating: d.rating,
      missing: d.viaPartnerApi ? [] : documents.missing('driver', d.id),
    };
  });

  function list({ q = '', kind = '' } = {}) {
    // Numbers are stored in international form, so 0803… must still find +234803….
    const wanted = String(q).trim().toLowerCase().replace(/^0(?=\d{3})/, '');
    const all = [...(kind === 'driver' ? [] : riders()), ...(kind === 'rider' ? [] : drivers())];
    const found = all
      .filter((u) => !wanted || [u.name, u.phone, u.plate].some((v) => String(v ?? '').toLowerCase().includes(wanted)))
      .map((u) => {
        const s = staff.suspension(u.kind, u.id);
        return { ...u, suspended: s && { reason: s.reason, at: s.at, by: s.by } };
      })
      .sort((a, b) => !!b.suspended - !!a.suspended || (b.joinedAt ?? 0) - (a.joinedAt ?? 0));
    return { total: found.length, users: found.slice(0, LIMIT) };
  }

  function suspend(kind, id, body, by) {
    const exists = kind === 'driver' ? platform.drivers.has(id) : !!accounts.byId(id);
    if (!exists) throw new AppError(404, 'not_found', 'Account not found');
    staff.setSuspended(kind, id, body, by);
    if (kind === 'driver' && body.suspend) platform.takeOffline(id);
    // A request still looking for a driver is called off.
    if (kind === 'rider' && body.suspend) {
      for (const o of platform.orders.values()) if (o.riderId === id && o.state === 'SEARCHING') platform.adminCancel(o.id);
    }
    return { ok: true };
  }

  return { list, suspend };
}
