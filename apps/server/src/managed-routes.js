// Managed fleets: routes for operations, car owners, drivers, insurers and workshops.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

export async function managedRoutes({ req, path, body, managed, vendors, settling, session, tokenFor, guarded }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  // ---- operations ----
  if (path.startsWith('/v1/admin/fleet') || path.startsWith('/v1/admin/vendors')) {
    const who = session(req, 'admin');
    if (route === 'GET /v1/admin/fleet') return managed.board();
    if (route === 'GET /v1/admin/vendors') return vendors.list();
    if (route === 'POST /v1/admin/vendors') return vendors.register(body);
    // Bank details are sent only to people who handle money.
    if ((m = match('GET', /^\/v1\/admin\/vendors\/([\w-]+)$/))) return vendors.detail(m[1], { bank: who.areas.includes('money') });
    if ((m = match('POST', /^\/v1\/admin\/vendors\/([\w-]+)$/))) return vendors.update(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/vendors\/([\w-]+)\/status$/))) return vendors.decide(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/vendors\/([\w-]+)\/key$/))) return managed.issueKey(m[1]);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/agreements\/([\w-]+)$/))) return body.end === true ? managed.end(m[1], body) : managed.decide(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/agreements\/([\w-]+)\/payout$/))) return managed.payOwner(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/agreements\/([\w-]+)\/receipt$/))) return managed.receiveFromOwner(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/cars\/([\w-]+)\/(handover|assign|cover|claim|job|plan|papers|road)$/))) {
      const [, id, action] = m;
      if (action === 'handover') return managed.handover(id, body);
      if (action === 'assign') return managed.assign(id, body);
      if (action === 'cover') return managed.requestCover(id, body);
      if (action === 'claim') return managed.fileClaim(id, body);
      if (action === 'plan') return managed.setCarePlan(id, body);
      if (action === 'papers') return managed.fleet.setCare(managed.running(id).companyId, id, { licence: body.licence, roadworthiness: body.roadworthiness });
      if (action === 'road') return managed.setSafe(id, body);
      return managed.requestJob(id, body);
    }
    if ((m = match('POST', /^\/v1\/admin\/fleet\/jobs\/([\w-]+)$/))) return managed.decideJob(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/jobs\/([\w-]+)\/charge$/))) return managed.chargeJob(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/policies\/([\w-]+)$/))) return managed.decideCover(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/claims\/([\w-]+)$/))) return managed.decideClaim(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/claims\/([\w-]+)\/write-off$/))) return managed.writeOff(m[1], body).claim;
    if (route === 'POST /v1/admin/fleet/settings') return managed.setLimit(body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/reports\/([\w-]+)$/))) return managed.answerReport(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/bills\/([\w-]+)\/pay$/))) return managed.payBill(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/companies\/([\w-]+)\/plans$/))) return managed.addPlan(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/applications\/([\w-]+)$/))) return managed.application(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/contracts\/([\w-]+)\/payments$/))) return body.refuse === true ? managed.refuseDriverPayment(m[1], body) : managed.driverPayment(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/contracts\/([\w-]+)\/end$/))) return managed.endContract(m[1], body);
    // Money outside the rent: what a driver was charged, or their share of a written-off car.
    if ((m = match('POST', /^\/v1\/admin\/fleet\/contracts\/([\w-]+)\/charges\/([\w-]+)\/paid$/))) return managed.fleet.payCharge(managed.contract(m[1]).id, m[2], body);
    if ((m = match('POST', /^\/v1\/admin\/fleet\/contracts\/([\w-]+)\/loss\/paid$/))) return managed.payLoss(m[1], body);
    // Cars we run: our team stands where the company would.
    if ((m = match('POST', /^\/v1\/admin\/fleet\/contracts\/([\w-]+)\/(handover|deposit|transfer)$/))) {
      const { companyId } = managed.contract(m[1]);
      if (m[2] === 'transfer') return settling.handPapers(companyId, m[1], body);
      return m[2] === 'handover' ? settling.record(companyId, m[1], body) : settling.settleDeposit(companyId, m[1], body);
    }
    throw new AppError(404, 'not_found', 'Not found');
  }

  // ---- car owners ----
  if (path === '/v1/company/managed') {
    const who = session(req, 'company');
    if (req.method === 'GET') return managed.ownerView(who.id);
    if (who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the owner can ask for this service');
    if (body.accept !== undefined) return managed.answer(who.id, body);
    if (body.end === true) return managed.askToEnd(who.id, body);
    return managed.request(who.id, body);
  }
  if (req.method === 'POST' && path.startsWith('/v1/company/')) {
    managed.assertOwnerMay(session(req, 'company').id, path, body);
    return undefined;
  }

  // ---- drivers ----
  // Our team hears about the cars it manages. For any other company car, its owner does.
  if (route === 'GET /v1/drivers/me/car') {
    const { id } = session(req, 'driver');
    return managed.isManagedDriver(id) ? managed.driverCar(id) : managed.fleet.driverCar(id);
  }
  if (route === 'POST /v1/drivers/me/car/report') {
    const { id } = session(req, 'driver');
    return managed.isManagedDriver(id) ? managed.report(id, body) : managed.fleet.reportFault(id, body);
  }

  // ---- insurers and workshops ----
  if (route === 'POST /v1/service/session') {
    const vendor = guarded(req, 'service', () => managed.login(body.name, body.key));
    return { token: tokenFor('vendor', `${vendor.id}~${vendor.keyVersion}`) };
  }
  if (path.startsWith('/v1/service/')) {
    const { id } = managed.signedIn(session(req, 'vendor').id);
    if (route === 'GET /v1/service/overview') return { ...managed.portal(id), ...vendors.own(id), cars: managed.portal(id).cars };
    if (route === 'POST /v1/service/profile') return vendors.ownProfile(id, body);
    if ((m = match('POST', /^\/v1\/service\/policies\/([\w-]+)$/))) return managed.answerCover(id, m[1], body);
    if ((m = match('POST', /^\/v1\/service\/claims\/([\w-]+)$/))) return managed.stepClaim(id, m[1], body);
    if ((m = match('POST', /^\/v1\/service\/jobs\/([\w-]+)$/))) return managed.stepJob(id, m[1], body);
    throw new AppError(404, 'not_found', 'Not found');
  }
  return undefined;
}
