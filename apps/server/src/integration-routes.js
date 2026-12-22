// The API a fleet company's own system calls, and the screen where its owner connects it.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

// Which company an API request is for. A suspended company is locked out.
export function apiCompany(req, { integrations, staff }) {
  const id = integrations.authenticate(req.headers.authorization);
  if (staff.suspension('company', id)) throw new AppError(403, 'suspended', 'This company is suspended. Contact Junction.');
  return id;
}

export async function integrationRoutes({ req, path, query, body, platform, fleet, integrations, session, staff }) {
  const route = `${req.method} ${path}`;
  let m;

  if (path === '/v1/company/integration' || path.startsWith('/v1/company/integration/')) {
    const who = session(req, 'company');
    // Keys reach everything the company has, so only the owner handles them.
    if (who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the company owner can manage the connection');
    const id = who.id;
    if (route === 'GET /v1/company/integration') return integrations.view(id);
    if (route === 'POST /v1/company/integration/keys') return integrations.issue(id);
    if (route === 'POST /v1/company/integration') integrations.setWebhook(id, String(body.webhookUrl ?? '').trim());
    else if (route === 'POST /v1/company/integration/test') integrations.ping(id);
    else if (route === 'POST /v1/company/integration/revoke') integrations.revoke(id);
    else if (req.method === 'POST' && (m = path.match(/^\/v1\/company\/integration\/messages\/(\d+)\/resend$/))) integrations.resend(id, Number(m[1]));
    else throw new AppError(404, 'not_found', 'Not found');
    fleet.activity.push({ companyId: id, by: who.actor, action: path.replace('/v1/company/', '').replace(/\/\d+/, ''), at: platform.now() });
    return { ok: true };
  }

  if (!path.startsWith('/v1/fleet-api/')) return undefined;

  const id = apiCompany(req, { integrations, staff });
  const company = fleet.company(id);
  const own = (map) => [...map.values()].filter((x) => x.companyId === id);
  const logged = (action, result) => {
    fleet.activity.push({ companyId: id, by: 'API', action, at: platform.now() });
    return result;
  };

  if (route === 'GET /v1/fleet-api/me') return { id, name: company.name, type: company.type, status: company.status };
  if (route === 'GET /v1/fleet-api/vehicles') {
    return own(fleet.vehicles).map(({ id: vehicleId, plate, make, model, color, year, vehicleClass, ev, fuel, rangeKm, features, status, media = [] }) => ({
      vehicleId, plate, make, model, color, year, vehicleClass, ev, fuel, rangeKm, features, status,
      media: media.map((x) => ({ mediaId: x.id, mime: x.mime, view: x.view ?? '' })),
    }));
  }
  if (route === 'GET /v1/fleet-api/drivers') {
    // Only drivers holding one of this company's cars.
    return own(fleet.contracts).filter((c) => c.status === 'ACTIVE').map((c) => {
      const d = platform.driver(c.driverId);
      return { driverId: d.id, name: d.name, verified: d.verified, online: d.online, onTrip: !!d.lock, contractId: c.id, vehicleId: c.vehicleId };
    });
  }
  if (route === 'GET /v1/fleet-api/contracts') return own(fleet.contracts).map((c) => ({ driverId: c.driverId, vehicleId: c.vehicleId, ...fleet.statement(c) }));
  if (route === 'GET /v1/fleet-api/applications') return own(fleet.applications).map(({ id: applicationId, driverId, planId, status, at, answerBy = null }) => {
      const d = platform.driver(driverId);
      return { applicationId, driverId, driverName: d.name, driverVerified: d.verified, planId, status, at, answerBy };
    });
  if (route === 'GET /v1/fleet-api/trips') return fleet.orders(id);
  if (route === 'GET /v1/fleet-api/events') return integrations.eventsFor(id, Number(query.get('after')) || 0);
  if (route === 'POST /v1/fleet-api/vehicles') {
    const v = fleet.addVehicle(id, body);
    return logged('api vehicles', { vehicleId: v.id, plate: v.plate, status: v.status });
  }
  if (req.method === 'POST' && (m = path.match(/^\/v1\/fleet-api\/vehicles\/([\w-]+)$/))) {
    const v = fleet.editVehicle(id, m[1], body);
    return logged('api car edited', { vehicleId: v.id, plate: v.plate, status: v.status });
  }
  if (req.method === 'POST' && (m = path.match(/^\/v1\/fleet-api\/vehicles\/([\w-]+)\/media\/remove$/))) {
    fleet.removeVehicleMedia(id, m[1], String(body.mediaId ?? ''));
    return logged('api photo removed', { ok: true });
  }
  if (req.method === 'POST' && (m = path.match(/^\/v1\/fleet-api\/applications\/([\w-]+)$/))) {
    // Anything but a clear yes or no would otherwise decline the driver.
    if (typeof body.approve !== 'boolean') throw new AppError(400, 'missing_field', 'Send approve as true or false');
    const made = fleet.decide(id, m[1], body);
    return logged(body.approve ? 'api driver approved' : 'api driver declined', body.approve ? { contractId: made.id, status: made.status } : { applicationId: made.id, status: made.status });
  }
  if (route === 'POST /v1/fleet-api/payments') {
    return logged('api payments', fleet.recordPayment(id, String(body.contractId ?? ''), body));
  }
  throw new AppError(404, 'not_found', 'Not found');
}
