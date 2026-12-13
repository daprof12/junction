// Routes for companies, admin, work plans, support, safety, live cars and the assistant.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';

export async function fleetRoutes({ req, path, query, body, platform, fleet, campaigns, trips, documents, requireDocuments, accounts, ops, assistant, session, tokenFor, signInStaff, staff, users, wallet }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  if (route === 'POST /v1/companies') {
    const company = fleet.registerCompany(body);
    return { token: tokenFor('company', company.id), company };
  }
  if (route === 'POST /v1/admin/session') return { token: signInStaff(body.key) };

  if (path.startsWith('/v1/admin/')) {
    const who = session(req, 'admin');
    const may = (area) => who.areas.includes(area);
    if (route === 'GET /v1/admin/me') return { name: who.name, role: who.role, areas: who.areas };
    if (route === 'GET /v1/admin/overview') {
      // Each person is sent only what their role covers.
      const queue = may('verify') ? fleet.reviewQueue() : { companies: [], drivers: [] };
      return {
        ...queue, incidents: may('safety') ? fleet.incidentsFor() : [],
        tickets: may('safety') ? [...fleet.tickets.values()] : [], audit: may('audit') ? fleet.audit.slice(-20) : [], disputes: may('safety') ? trips.disputeQueue() : [],
        documents: may('verify') ? documents.queue((role, ownerId) => (role === 'driver' ? platform.drivers.get(ownerId)?.name : role === 'rider' ? accounts.forSubject('rider', ownerId)?.name || 'Rider' : fleet.companies.get(ownerId)?.name) ?? 'Unknown') : [],
      };
    }
    if (route === 'GET /v1/admin/wallets') {
      return wallet.board((kind, id) => {
        const company = kind === 'company' ? fleet.companies.get(id) : null;
        const account = kind === 'rider' ? accounts.byId(id) : accounts.forSubject(kind, id);
        const name = company ? (company.type === 'private_owner' ? `${company.contactName} (car owner)` : company.name)
          : kind === 'driver' ? platform.drivers.get(id)?.name : account?.name;
        return { name: name || 'Unnamed', phone: company?.phone ?? account?.phone ?? null };
      });
    }
    const note = (action, kind, id, detail, reason = '') => fleet.audit.push({ action, kind, id, reason, detail, at: platform.now() });
    if (route === 'POST /v1/admin/wallets/settings') {
      const saved = wallet.configure(body);
      note('changed wallet settings for', 'wallets', null, `debt limit ₦${saved.limitKobo / 100}, company commission ${saved.companyFeeBps / 100}%`);
      return saved;
    }
    if ((m = match('POST', /^\/v1\/admin\/wallets\/entries\/([\w-]+)$/))) {
      const entry = wallet.decide(m[1], body, who.name);
      const [kind, id] = entry.owner.split(':');
      note(`${entry.status === 'REJECTED' ? 'rejected' : 'confirmed'} a ${entry.type === 'topup' ? 'top-up' : 'withdrawal'} for`, kind, id, entry.ref);
      return { ok: true };
    }
    if ((m = match('POST', /^\/v1\/admin\/wallets\/(rider|driver|company)\/([\w-]+)\/(payment|adjust)$/))) {
      const [, kind, id, action] = m;
      const entry = action === 'payment' ? wallet.payment(kind, id, body, who.name) : wallet.adjust(kind, id, body, who.name);
      note(action === 'payment' ? 'recorded a payment from' : 'adjusted the wallet of', kind, id, `₦${entry.amountKobo / 100}${entry.ref ? ` · ${entry.ref}` : ''}`, action === 'adjust' ? entry.note : '');
      return { ok: true };
    }
    if ((m = match('GET', /^\/v1\/admin\/trips\/([\w-]+)\/drivers$/))) return ops.assignable(m[1]);
    if ((m = match('POST', /^\/v1\/admin\/trips\/([\w-]+)\/assign$/))) return ops.assign(m[1], body);
    if (route === 'GET /v1/admin/users') return users.list({ q: query.get('q') ?? '', kind: query.get('kind') ?? '' });
    if ((m = match('POST', /^\/v1\/admin\/users\/(rider|driver)\/([\w-]+)$/))) {
      users.suspend(m[1], m[2], body, who.name);
      fleet.audit.push({ action: body.suspend ? 'suspended' : 'restored', kind: m[1], id: m[2], reason: body.suspend ? String(body.reason).slice(0, 200) : '', at: platform.now() });
      return { ok: true };
    }
    if (route === 'GET /v1/admin/staff') return staff.list();
    if (route === 'POST /v1/admin/staff') {
      const made = staff.add(body);
      fleet.audit.push({ action: 'added', kind: 'staff member', id: made.member.id, reason: '', detail: `${made.member.name}, ${made.member.roleLabel}`, at: platform.now() });
      return made;
    }
    if ((m = match('POST', /^\/v1\/admin\/staff\/([\w-]+)$/))) {
      const changed = staff.change(who.id, m[1], body);
      const what = [body.role && `role ${changed.member.roleLabel}`, typeof body.active === 'boolean' && (body.active ? 'access restored' : 'access removed'), body.newKey && 'new key'].filter(Boolean).join(', ');
      fleet.audit.push({ action: 'changed', kind: 'staff member', id: m[1], reason: '', detail: `${changed.member.name}: ${what}`, at: platform.now() });
      return changed;
    }
    if ((m = match('POST', /^\/v1\/admin\/disputes\/([\w-]+)$/))) return trips.resolveDispute(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/documents\/([\w-]+)$/))) {
      const doc = documents.review(m[1], body.approve === true, body.reason);
      fleet.audit.push({ action: doc.status.toLowerCase(), kind: 'document', id: doc.id, reason: doc.reason, at: platform.now() });
      return { ok: true };
    }
    if (route === 'POST /v1/admin/review') {
      // Nobody is approved until their required documents are.
      const vouched = body.kind === 'driver' && platform.drivers.get(body.id)?.viaPartnerApi;
      const missing = body.approve === true && requireDocuments && !vouched && ['driver', 'company'].includes(body.kind) ? documents.missing(body.kind, body.id) : [];
      if (missing.length) throw new AppError(409, 'documents', `Approve these documents first: ${missing.join(', ')}`);
      fleet.review(body.kind, body.id, body.approve === true, body.reason);
      return { ok: true };
    }
    if ((m = match('POST', /^\/v1\/admin\/incidents\/([\w-]+)$/))) {
      const incident = fleet.updateIncident(m[1], body.status);
      fleet.audit.push({ action: String(body.status).toLowerCase(), kind: 'alert', id: m[1], reason: '', at: platform.now() });
      return incident;
    }
    if (route === 'GET /v1/admin/live') {
      // Everyone sees the numbers; names, phones and positions only for safety and fleet work.
      const live = ops.live();
      return may('safety') || may('fleet') ? live : { counts: live.counts, trips: [], drivers: [] };
    }
    if ((m = match('POST', /^\/v1\/admin\/trips\/([\w-]+)\/cancel$/))) return ops.cancelTrip(m[1], body);
    if (route === 'GET /v1/admin/audit') return ops.audit();
    if (route === 'GET /v1/admin/pricing') return ops.pricing();
    if (route === 'POST /v1/admin/pricing') return ops.setPricing(body);
    if (route === 'GET /v1/admin/partners') return ops.partners();
    if (route === 'POST /v1/admin/partners') return ops.addPartner(body);
    if ((m = match('POST', /^\/v1\/admin\/partners\/([\w-]+)\/keys$/))) return ops.issueKeys(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/partners\/([\w-]+)\/connection$/))) return ops.setConnection(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/partners\/([\w-]+)$/))) return ops.setPartner(m[1], body);
  }

  if (path.startsWith('/v1/company/')) {
    const { id } = session(req, 'company');
    if (route === 'GET /v1/company/dashboard') return { ...fleet.dashboard(id), ...campaigns.forCompany(id), disputes: trips.disputesForCompany(id), you: session(req, 'company').staffRole };
    if (route === 'GET /v1/company/orders') return fleet.orders(id);
    if (route === 'POST /v1/company/campaigns') return campaigns.create(id, body);
    if ((m = match('POST', /^\/v1\/company\/campaigns\/([\w-]+)\/stop$/))) return campaigns.stop(id, m[1]);
    if ((m = match('POST', /^\/v1\/company\/awards\/([\w-]+)\/pay$/))) return campaigns.pay(id, m[1], body.ref);
    if (route === 'POST /v1/company/vehicles') return fleet.addVehicle(id, body);
    if (route === 'POST /v1/company/plans') return fleet.addPlan(id, body);
    if (route === 'POST /v1/company/notes') { fleet.addNote(id, body.driverId, body.text); return { ok: true }; }
    if ((m = match('POST', /^\/v1\/company\/applications\/([\w-]+)$/))) return fleet.decide(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/payments$/))) return fleet.recordPayment(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/end$/))) return fleet.endContract(id, m[1]);
  }

  // The cars on offer and the connected fleets, for the sign-up form.
  if (route === 'GET /v1/onboarding/cars') {
    session(req, 'driver', 'signup');
    const fleets = Object.entries(platform.partners).filter(([id, p]) => p.secret && !platform.testing(id) && !p.suspended).map(([id, p]) => ({ id, name: p.name }));
    return { cars: fleet.freeCars(), fleets };
  }

  if (route === 'GET /v1/plans') {
    // A new driver chooses an offer before their profile exists.
    session(req, 'driver', 'signup');
    return fleet.openPlans();
  }
  if ((m = match('POST', /^\/v1\/plans\/([\w-]+)\/apply$/))) {
    const { id } = session(req, 'driver');
    return fleet.apply(id, m[1], body.acceptTerms);
  }
  if (route === 'GET /v1/drivers/me/work') {
    const { id } = session(req, 'driver');
    return {
      contracts: [...fleet.contracts.values()].filter((c) => c.driverId === id).map((c) => fleet.statement(c)),
      applications: [...fleet.applications.values()].filter((a) => a.driverId === id),
    };
  }

  if (route === 'GET /v1/wallet') {
    const who = session(req, 'rider', 'driver', 'company');
    if (who.role === 'company' && !['owner', 'manager'].includes(who.staffRole)) throw new AppError(403, 'forbidden', 'Your role cannot see the wallet');
    return { ...wallet.statement(who.role, who.id), canMove: who.role !== 'company' || who.staffRole === 'owner' };
  }
  if (route === 'POST /v1/wallet/topup' || route === 'POST /v1/wallet/withdraw') {
    const who = session(req, 'rider', 'driver', 'company');
    if (who.role === 'company' && who.staffRole !== 'owner') throw new AppError(403, 'forbidden', 'Only the owner can move money');
    if (route.endsWith('topup')) wallet.topUp(who.role, who.id, body);
    else wallet.withdraw(who.role, who.id, body);
    return { ok: true };
  }

  if (route === 'GET /v1/drivers/me/campaigns') return campaigns.forDriver(session(req, 'driver').id);

  // Available cars from every operator. Positions are blurred to about 100 m, no identities.
  if (route === 'GET /v1/cars') {
    session(req, 'rider');
    return platform.availableCars();
  }

  if (route === 'POST /v1/sos') {
    const who = session(req, 'rider', 'driver');
    return platform.alert(who.role, who.id, body.location);
  }
  if (route === 'GET /v1/tickets') return fleet.myTickets(session(req, 'rider', 'driver').id);
  if (route === 'POST /v1/tickets') {
    const who = session(req, 'rider', 'driver');
    return fleet.openTicket(who.role, who.id, body);
  }
  if ((m = match('POST', /^\/v1\/tickets\/([\w-]+)$/))) {
    const who = session(req, 'rider', 'driver', 'company', 'admin');
    if (who.role === 'company' && !['owner', 'manager'].includes(who.staffRole)) throw new AppError(403, 'forbidden', `Your role (${who.staffRole}) cannot do this`);
    return fleet.replyTicket(who.role, who.id, m[1], body);
  }

  if (route === 'POST /v1/assistant') {
    const who = session(req, 'rider', 'driver', 'company');
    // Only non-identifying facts are sent to the model.
    const facts = { role: who.role };
    if (who.role === 'driver') {
      const d = platform.driver(who.id);
      const contract = fleet.activeContract(who.id);
      facts.verified = d.verified;
      if (contract) {
        const s = fleet.statement(contract);
        facts.plan = { type: s.terms.type, arrearsNaira: s.arrearsKobo / 100, toOwnNaira: s.toOwnKobo === null ? null : s.toOwnKobo / 100 };
      }
    }
    if (who.role === 'company') facts.verificationStatus = fleet.company(who.id).status;
    return assistant(who.id, body.question, facts);
  }

  if (path.startsWith('/v1/admin/') || path.startsWith('/v1/company/')) throw new AppError(404, 'not_found', 'Not found');
  return undefined;
}
