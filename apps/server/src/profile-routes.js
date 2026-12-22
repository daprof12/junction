// Documents, profile editing, account deletion, company staff and record editing.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

// What each staff role may change. Everyone on the team may view.
export function staffMay(staffRole, path) {
  if (staffRole === 'owner') return true;
  if (/\/(payments|deposit)$|\/awards\/[\w-]+\/pay$/.test(path)) return staffRole === 'finance';
  // Money questions, so whoever keeps the books may answer them too.
  if (/^\/v1\/company\/(disagreements\/|contracts\/[\w-]+\/photos)/.test(path)) return ['finance', 'manager'].includes(staffRole);
  if (path.startsWith('/v1/company/staff')) return false;
  return staffRole === 'manager';
}

export async function profileRoutes({ req, path, body, platform, fleet, accounts, documents, session, places, messaging, safety }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  if (route === 'GET /v1/documents') {
    const who = session(req, 'rider', 'driver', 'company');
    return documents.status(who.role, who.id);
  }

  if (route === 'PATCH /v1/me' || (route === 'POST /v1/me/profile')) {
    const who = session(req, 'rider', 'driver', 'company');
    if (who.role === 'company') {
      if (who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the owner can change company details');
      return fleet.updateCompany(who.id, body);
    }
    const account = accounts.forSubject(who.role, who.id);
    if (who.role === 'rider') {
      if (!account) throw new AppError(404, 'not_found', 'Sign in with your phone to edit a profile');
      return accounts.updateRider(account, body, places);
    }
    if (body.emergencyName !== undefined || body.emergencyPhone !== undefined) {
      if (!account) throw new AppError(404, 'not_found', 'Sign in with your phone to edit a profile');
      Object.assign(account, accounts.contact(body, account.phone));
      if (body.name === undefined) return { ok: true };
    }
    platform.renameDriver(who.id, body.name);
    if (account) account.name = platform.driver(who.id).name;
    return { ok: true };
  }
  if (route === 'POST /v1/me/vehicle') {
    const { id } = session(req, 'driver');
    if (fleet.activeContract(id)) throw new AppError(409, 'company_vehicle', 'Your company manages this vehicle');
    if (platform.updateVehicle(id, body)) documents.removeVehicleDocs(id);
    return { ok: true };
  }
  if (route === 'POST /v1/me/delete') {
    const who = session(req, 'rider', 'driver');
    if (body.confirm !== true) throw new AppError(400, 'confirm', 'Confirm that you want to delete your account');
    if (who.role === 'driver' && fleet.activeContract(who.id)) {
      throw new AppError(409, 'has_contract', 'End your work contract with the company first');
    }
    // Said without a reason: an SOS may name this person without their knowing.
    if (safety?.holds(who.role, who.id)) throw new AppError(409, 'on_hold', 'Your account cannot be deleted right now. Contact support.');
    platform.erasePerson(who.role, who.id);
    documents.removeAll(who.role, who.id);
    if (who.role === 'rider') documents.removeMedia(who.id);
    accounts.erase(who.role, who.id);
    messaging?.erase(who.role, who.id);
    return { ok: true };
  }

  if (path.startsWith('/v1/company/')) {
    const who = session(req, 'company');
    if (req.method === 'POST' && !staffMay(who.staffRole, path)) {
      throw new AppError(403, 'forbidden', `Your role (${who.staffRole}) cannot do this`);
    }
    if (route === 'GET /v1/company/team') {
      return { you: who.staffRole, members: accounts.team(who.id), activity: fleet.activity.filter((a) => a.companyId === who.id).slice(-30).reverse() };
    }
    if (route === 'POST /v1/company/staff') return accounts.invite(who.id, body);
    if ((m = match('POST', /^\/v1\/company\/staff\/([\w-]+)\/remove$/))) return accounts.removeStaff(who.id, m[1]);
    if ((m = match('POST', /^\/v1\/company\/vehicles\/([\w-]+)\/update$/))) return fleet.editVehicle(who.id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/vehicles\/([\w-]+)\/media\/remove$/))) {
      // The file is only unlinked: a car's pictures are not personal data.
      fleet.removeVehicleMedia(who.id, m[1], body.mediaId);
      return { ok: true };
    }
    if ((m = match('POST', /^\/v1\/company\/vehicles\/([\w-]+)\/retire$/))) return fleet.retireVehicle(who.id, m[1]);
    if ((m = match('POST', /^\/v1\/company\/plans\/([\w-]+)\/close$/))) return fleet.closePlan(who.id, m[1]);
  }
  return undefined;
}
