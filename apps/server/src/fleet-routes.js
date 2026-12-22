// Routes for companies, admin, work plans, support, safety, live cars and the assistant.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';
import { checkAccepted, workTerms } from './work-terms.js';

export async function fleetRoutes({ req, path, query, body, platform, fleet, campaigns, trips, documents, requireDocuments, accounts, ops, assistant, session, tokenFor, signInStaff, guarded, staff, users, integrations, matching, messaging, safety, signUps, owner, managed, settling, reports }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  if (route === 'POST /v1/companies') {
    const company = fleet.registerCompany(body);
    return { token: tokenFor('company', company.id), company };
  }
  if (route === 'POST /v1/admin/session') return { token: guarded(req, 'desk', () => signInStaff(body.key)) };

  if (path.startsWith('/v1/admin/')) {
    const who = session(req, 'admin');
    const may = (area) => who.areas.includes(area);
    if (route === 'GET /v1/admin/overview') {
      // Each person is sent only what their role covers.
      const queue = may('verify') ? fleet.reviewQueue() : { companies: [], drivers: [] };
      return {
        ...queue, today: reports.today(),
        incidents: may('safety') ? safety.list() : [],
        // What a company and its driver say to each other is not a request to us.
        tickets: may('safety') ? [...fleet.tickets.values()].filter((t) => !t.direct) : [], 
        // Decisions only. Who signed in or looked at what is in the audit log itself.
        audit: may('audit') ? fleet.audit.filter((a) => !/^(signed in|viewed)/.test(a.action)).slice(-6) : [], disputes: may('safety') ? trips.disputeQueue() : [],
        disagreements: may('safety') ? settling.queue() : [],
        documents: may('verify') ? documents.queue((role, ownerId) => (role === 'driver' ? platform.drivers.get(ownerId)?.name : role === 'rider' ? accounts.forSubject('rider', ownerId)?.name || 'Rider' : fleet.companies.get(ownerId)?.name) ?? 'Unknown') : [],
      };
    }
    if ((m = match('GET', /^\/v1\/admin\/trips\/([\w-]+)\/drivers$/))) return ops.assignable(m[1]);
    if ((m = match('POST', /^\/v1\/admin\/trips\/([\w-]+)\/assign$/))) return ops.assign(m[1], body);
    if (route === 'GET /v1/admin/users') return users.list(Object.fromEntries(query));
    if ((m = match('POST', /^\/v1\/admin\/users\/(rider|driver|company)\/([\w-]+)$/))) {
      users.suspend(m[1], m[2], body, who.name);
      fleet.audit.push({ action: body.suspend ? 'suspended' : 'restored', kind: m[1], id: m[2], reason: body.suspend ? String(body.reason).slice(0, 200) : '', at: platform.now() });
      return { ok: true };
    }
    if (route === 'GET /v1/admin/staff') return staff.list();
    if (route === 'POST /v1/admin/staff') {
      const made = staff.add(body, who.areas);
      fleet.audit.push({ action: 'added', kind: 'staff member', id: made.member.id, reason: '', detail: `${made.member.name}, ${made.member.roleLabel}`, at: platform.now() });
      return made;
    }
    if ((m = match('POST', /^\/v1\/admin\/staff\/([\w-]+)$/))) {
      const changed = staff.change(who.id, m[1], body, who.areas);
      const what = [body.role && `role ${changed.member.roleLabel}`, typeof body.active === 'boolean' && (body.active ? 'access restored' : 'access removed'), body.newKey && 'new key'].filter(Boolean).join(', ');
      fleet.audit.push({ action: 'changed', kind: 'staff member', id: m[1], reason: '', detail: `${changed.member.name}: ${what}`, at: platform.now() });
      return changed;
    }
    if (route === 'POST /v1/admin/roles') {
      const saved = staff.saveRole(body, who.areas);
      fleet.audit.push({ action: body.id ? 'changed' : 'added', kind: 'role', id: saved.id, reason: '', detail: `${saved.label}: ${saved.areas.join(', ')}`, at: platform.now() });
      return saved;
    }
    if ((m = match('POST', /^\/v1\/admin\/roles\/([\w-]+)\/remove$/))) {
      const gone = staff.removeRole(m[1], who.areas);
      fleet.audit.push({ action: 'removed', kind: 'role', id: m[1], reason: '', detail: gone.label, at: platform.now() });
      return { ok: true };
    }
    if (route === 'GET /v1/admin/integrations') return integrations.list();
    if ((m = match('POST', /^\/v1\/admin\/integrations\/([\w-]+)$/))) {
      const why = String(body.reason ?? '').trim().slice(0, 200);
      if (!why) throw new AppError(400, 'missing_field', 'Say why you are making this change');
      integrations.setEnabled(m[1], body.enabled === true);
      fleet.audit.push({ action: body.enabled === true ? 'switched on' : 'switched off', kind: 'company integration', id: m[1], reason: why, at: platform.now() });
      return { ok: true };
    }
    if ((m = match('GET', /^\/v1\/admin\/users\/(rider|driver|company|staff)\/([\w-]+)$/))) {
      // Looking at someone's records is itself recorded.
      const record = users.detail(m[1], m[2], who.areas);
      fleet.audit.push({ action: 'viewed records of', kind: m[1] === 'staff' ? 'staff member' : m[1], id: m[2], reason: '', at: platform.now() });
      return record;
    }
    if ((m = match('POST', /^\/v1\/admin\/disputes\/([\w-]+)$/))) return trips.resolveDispute(m[1], body);
    if ((m = match('POST', /^\/v1\/admin\/disagreements\/([\w-]+)$/))) return settling.decide(m[1], body, who.name);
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
    if (route === 'GET /v1/admin/incidents') return safety.list();
    if ((m = match('GET', /^\/v1\/admin\/incidents\/([\w-]+)$/))) return safety.open(m[1], who);
    if ((m = match('POST', /^\/v1\/admin\/incidents\/([\w-]+)$/))) return safety.setStatus(m[1], body, who);
    if ((m = match('POST', /^\/v1\/admin\/incidents\/([\w-]+)\/log$/))) return safety.log(m[1], body, who);
    if ((m = match('POST', /^\/v1\/admin\/incidents\/([\w-]+)\/police$/))) return safety.police(m[1], body, who);
    if (route === 'GET /v1/admin/live') {
      // Everyone sees the numbers; names, phones and positions only for safety and fleet work.
      const live = ops.live();
      return may('safety') || may('fleet') ? live : { counts: live.counts, trips: [], drivers: [] };
    }
    if (route === 'GET /v1/admin/signups') {
      if (!may('verify') && !may('fleet_view')) throw new AppError(403, 'forbidden', 'Your role does not cover this');
      return signUps.list();
    }
    if ((m = match('POST', /^\/v1\/admin\/signups\/([\w-]+)\/withdraw$/))) return signUps.withdraw(m[1], body, who.name);
    if (route === 'GET /v1/admin/matching') return matching.list();
    if ((m = match('POST', /^\/v1\/admin\/matching\/([\w-]+)$/))) return matching.propose(m[1], body);
    if (route === 'GET /v1/admin/messages') return messaging.threads();
    if (route === 'POST /v1/admin/messages') return body.everyone === true ? messaging.broadcast(body, who.name) : messaging.send(body.kind, body.id, body.text, who.name);
    if ((m = match('GET', /^\/v1\/admin\/messages\/directory\/(\w+)$/))) return messaging.directory(m[1]);
    if ((m = match('GET', /^\/v1\/admin\/messages\/(\w+)\/([\w-]+)$/))) return messaging.conversation(m[1], m[2]);
    if ((m = match('POST', /^\/v1\/admin\/partners\/([\w-]+)\/save$/))) return ops.savePartner(m[1], body);
    if (route === 'GET /v1/admin/trips') return ops.trips(Object.fromEntries(query));
    if ((m = match('GET', /^\/v1\/admin\/trips\/([\w-]+)$/))) return ops.trip(m[1]);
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
    if (route === 'GET /v1/company/report') return owner.report(id, query.get('range'));
    if ((m = match('POST', /^\/v1\/company\/drivers\/([\w-]+)\/message$/))) return fleet.messageDriver(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/vehicles\/([\w-]+)\/care$/))) return fleet.setCare(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/vehicles\/([\w-]+)\/off-road$/))) return fleet.setOffRoad(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/faults\/([\w-]+)$/))) return fleet.closeFault(id, m[1], body);
    if (route === 'POST /v1/company/campaigns') return campaigns.create(id, body);
    if ((m = match('POST', /^\/v1\/company\/campaigns\/([\w-]+)\/stop$/))) return campaigns.stop(id, m[1]);
    if ((m = match('POST', /^\/v1\/company\/awards\/([\w-]+)\/pay$/))) return campaigns.pay(id, m[1], body.ref);
    if (route === 'POST /v1/company/vehicles') return fleet.addVehicle(id, body);
    if (route === 'POST /v1/company/resubmit') return fleet.resubmit(id);
    if (route === 'POST /v1/company/plans') return fleet.addPlan(id, body);
    if (route === 'POST /v1/company/notes') { fleet.addNote(id, body.driverId, body.text); return { ok: true }; }
    if ((m = match('POST', /^\/v1\/company\/applications\/([\w-]+)$/))) return fleet.decide(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/payments$/))) return body.refuse === true ? fleet.refusePayment(id, m[1], body) : fleet.recordPayment(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/end$/))) return fleet.endContract(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/handover$/))) return settling.record(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/transfer$/))) return settling.handPapers(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/contracts\/([\w-]+)\/deposit$/))) return settling.settleDeposit(id, m[1], body);
    if ((m = match('POST', /^\/v1\/company\/disagreements\/([\w-]+)$/))) return settling.answer(id, m[1], body);
  }

  if (route === 'GET /v1/work-terms') return workTerms();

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
    checkAccepted(fleet.plans.get(m[1])?.type, body);
    return fleet.apply(id, m[1], true);
  }
  if ((m = match('POST', /^\/v1\/drivers\/me\/applications\/([\w-]+)\/withdraw$/))) return fleet.withdraw(session(req, 'driver').id, m[1]);
  if ((m = match('POST', /^\/v1\/drivers\/me\/contracts\/([\w-]+)\/paid$/))) return fleet.sayPaid(session(req, 'driver').id, m[1], body);
  if ((m = match('POST', /^\/v1\/drivers\/me\/contracts\/([\w-]+)\/handover$/))) return settling.confirm(session(req, 'driver').id, m[1], body);
  if ((m = match('POST', /^\/v1\/drivers\/me\/contracts\/([\w-]+)\/transfer$/))) return settling.takePapers(session(req, 'driver').id, m[1], body);
  if ((m = match('POST', /^\/v1\/drivers\/me\/contracts\/([\w-]+)\/disagree$/))) return settling.ask(session(req, 'driver').id, m[1], body);
  if (route === 'POST /v1/drivers/me/notice') {
    const { id } = session(req, 'driver');
    return body.cancel === true ? fleet.cancelNotice(id) : fleet.giveNotice(id, body);
  }
  if (route === 'GET /v1/drivers/me/work') {
    const { id } = session(req, 'driver');
    return {
      contracts: [...fleet.contracts.values()].filter((c) => c.driverId === id).map((c) => ({ ...fleet.statement(c), managed: !!fleet.vehicles.get(c.vehicleId)?.managed })),
      applications: [...fleet.applications.values()].filter((a) => a.driverId === id),
    };
  }

  if (route === 'GET /v1/drivers/me/campaigns') return campaigns.forDriver(session(req, 'driver').id);

  // Available cars from every operator. Positions are blurred to about 100 m, no identities.
  if (route === 'GET /v1/cars') {
    session(req, 'rider');
    return platform.availableCars();
  }

  if (route === 'POST /v1/sos') {
    const who = session(req, 'rider', 'driver');
    platform.alert(who.role, who.id, body.location);
    return { ok: true };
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
