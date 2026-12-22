// Passenger, driver and company accounts as the operations team sees them, and the records behind each.
import { AppError } from './domain.js';
import { inDays, pageStart } from './ops.js';
import { STATES, areaOfPoint, stateOfPoint, stateOfText } from './regions.js';

const LIMIT = 25;
const KINDS = ['rider', 'driver', 'company'];

export function createUsers({ platform, accounts, staff, documents, fleet, trips, wallet }) {
  const phoneOf = (kind, id) => (kind === 'rider' ? accounts.byId(id) : accounts.forSubject(kind, id))?.phone ?? null;
  const riderRow = (a) => ({
    kind: 'rider', id: a.id, name: a.name || 'No name yet', phone: a.phone, joinedAt: a.createdAt,
    trips: [...platform.orders.values()].filter((o) => o.riderId === a.id && o.state === 'COMPLETED').length,
  });
  const driverRow = (d) => {
    const account = accounts.forSubject('driver', d.id);
    return {
      kind: 'driver', id: d.id, name: d.name, phone: account?.phone ?? null, joinedAt: account?.createdAt ?? null,
      trips: d.completed, plate: d.plate, verified: d.verified, online: d.online, rating: d.rating,
      missing: d.viaPartnerApi ? [] : documents.missing('driver', d.id),
    };
  };
  const companyRow = (c) => ({
    kind: 'company', id: c.id, name: c.name, phone: c.phone, joinedAt: c.createdAt, verified: c.status === 'VERIFIED',
    type: c.type, status: c.status, cars: [...fleet.vehicles.values()].filter((v) => v.companyId === c.id && v.status !== 'RETIRED').length,
  });
  const rows = {
    rider: () => [...accounts.accounts.values()].filter((a) => a.role === 'rider').map(riderRow),
    driver: () => [...platform.drivers.values()].filter((d) => !d.bot).map(driverRow),
    company: () => [...fleet.companies.values()].map(companyRow),
  };
  const suspended = (u) => {
    const s = staff.suspension(u.kind, u.id);
    return { ...u, suspended: s && { reason: s.reason, at: s.at, by: s.by } };
  };

  // Where an account is: a driver's position, a company's address, a passenger's last pickup.
  const where = (u) => {
    if (u.kind === 'company') {
      const text = fleet.companies.get(u.id).area ?? '';
      return { region: stateOfText(text), area: text };
    }
    const point = u.kind === 'driver' ? platform.drivers.get(u.id).location
      : [...platform.orders.values()].filter((o) => o.riderId === u.id).at(-1)?.pickup;
    return { region: stateOfPoint(point), area: areaOfPoint(point) };
  };

  function list({ q = '', kind = '', state = '', area = '', from = '', to = '', status = '', page = 0 } = {}) {
    const near = String(area).trim().toLowerCase();
    // Numbers are stored in international form, so 0803… must still find +234803….
    const wanted = String(q).trim().toLowerCase().replace(/^0(?=\d{3})/, '');
    const all = (KINDS.includes(kind) ? [kind] : KINDS).flatMap((k) => rows[k]());
    const found = all
      .filter((u) => !wanted || [u.name, u.phone, u.plate].some((v) => String(v ?? '').toLowerCase().includes(wanted)))
      .map((u) => ({ ...suspended(u), ...where(u) }))
      .filter((u) => (!state || u.region === state) && (!near || u.area.toLowerCase().includes(near))
        && (!status || (status === 'suspended' ? !!u.suspended : !u.suspended && u.kind !== 'rider' && u.verified === (status === 'verified')))
        && ((!from && !to) || (u.joinedAt && inDays(u.joinedAt, from, to))))
      .sort((a, b) => !!b.suspended - !!a.suspended || (b.joinedAt ?? 0) - (a.joinedAt ?? 0));
    const at = pageStart(page, LIMIT, found.length);
    return { total: found.length, size: LIMIT, page: at / LIMIT, users: found.slice(at, at + LIMIT), states: STATES };
  }

  const exists = (kind, id) => (kind === 'driver' ? platform.drivers.has(id) : kind === 'company' ? fleet.companies.has(id) : accounts.byId(id)?.role === 'rider');

  const tripLine = (o) => ({
    id: o.id.slice(0, 8).toUpperCase(), order: o.id, at: o.createdAt, state: o.state, mode: o.mode,
    from: o.pickup.label ?? 'Pickup', to: o.dropoff.label ?? 'Drop-off', fareKobo: o.fareKobo, payment: o.payment,
  });

  // Audit entries about this account, and for staff, the things they did.
  const events = (match) => fleet.audit.filter(match).slice(-50).reverse()
    .map(({ at, by = 'Operations', action, kind, detail = '', reason = '' }) => ({ at, by, action, kind, detail, reason }));

  // Each part is included only when the viewer's role covers it.
  function detail(kind, id, areas) {
    const may = (area) => areas.includes(area);
    if (kind === 'staff') {
      if (!may('staff')) throw new AppError(403, 'forbidden', 'Your role cannot do this');
      const member = staff.member(id);
      return { kind, ...member, activity: events((a) => a.by === member.name), records: events((a) => a.id === id) };
    }
    if (!exists(kind, id)) throw new AppError(404, 'not_found', 'Account not found');
    const u = suspended(kind === 'driver' ? driverRow(platform.drivers.get(id)) : kind === 'company' ? companyRow(fleet.companies.get(id)) : riderRow(accounts.byId(id)));
    const out = { ...u, phone: u.phone ?? phoneOf(kind, id) };
    const orders = [...platform.orders.values()].filter((o) => (kind === 'rider' ? o.riderId === id : o.driverId === id));
    out.history = kind === 'company' ? fleet.orders(id).slice(0, 50) : orders.sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(tripLine);
    if (kind === 'rider') {
      const a = accounts.byId(id);
      out.email = a.email ?? '';
      if (may('safety') && a.emergencyPhone) out.emergency = `${a.emergencyName} · ${a.emergencyPhone}`;
    }
    if (kind === 'driver') {
      const d = platform.drivers.get(id);
      const a = accounts.forSubject('driver', id);
      if (may('safety') && a?.emergencyPhone) out.emergency = `${a.emergencyName} · ${a.emergencyPhone}`;
      Object.assign(out, { hasVehicle: d.hasVehicle, rejection: d.rejection, onboarding: d.onboarding?.kind ?? '' });
    }
    if (kind === 'company') {
      const c = fleet.companies.get(id);
      Object.assign(out, { contactName: c.contactName, email: c.email, regNo: c.regNo, area: c.area });
      out.vehicles = [...fleet.vehicles.values()].filter((v) => v.companyId === id).map(({ plate, make, model, status }) => ({ plate, make, model, status }));
      out.team = accounts.team(id).map(({ name, phone, staffRole }) => ({ name, phone, staffRole }));
      out.companyActivity = fleet.activity.filter((a) => a.companyId === id).slice(-30).reverse();
    }
    if (kind !== 'rider') {
      out.contracts = [...fleet.contracts.values()].filter((c) => (kind === 'driver' ? c.driverId === id : c.companyId === id)).map((c) => ({
        ...fleet.statement(c), driverName: platform.drivers.get(c.driverId)?.name ?? 'Unknown',
      }));
    }
    if (may('money')) {
      const w = wallet.statement(kind, id);
      out.wallet = { balanceKobo: w.balanceKobo, lines: w.lines.slice(0, 50) };
    }
    if (may('verify')) out.documents = documents.status(kind, id).map((d) => ({ ...d, file: documents.latest(kind, id, d.type) }));
    if (may('safety')) {
      out.tickets = [...fleet.tickets.values()].filter((t) => (kind === 'company' ? t.companyId : t.userId) === id);
      out.disputes = [...trips.disputes.values()].filter((d) => orders.some((o) => o.id === d.orderId));
      out.alerts = platform.incidents.filter((i) => (kind === 'driver' ? i.driverId === id : orders.some((o) => o.id === i.orderId) || i.userId === id))
        .map(({ id: sos, at, status }) => ({ id: sos, at, status }));
    }
    if (may('audit')) out.activity = events((a) => a.id === id);
    return out;
  }

  function suspend(kind, id, body, by) {
    if (!exists(kind, id)) throw new AppError(404, 'not_found', 'Account not found');
    staff.setSuspended(kind, id, body, by);
    if (kind === 'driver' && body.suspend) platform.takeOffline(id);
    // A request still looking for a driver is called off.
    if (kind === 'rider' && body.suspend) {
      for (const o of platform.orders.values()) if (o.riderId === id && o.state === 'SEARCHING') platform.adminCancel(o.id);
    }
    return { ok: true };
  }

  return { list, detail, suspend };
}
