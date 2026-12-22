// Tells people about what someone else did: the driver when a company answers, the company when a
// driver applies, the owner when our team sends terms. Each piece of news is a message they can
// read again and a notification. It hangs on the action itself, so it is told however it was done.
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export function createNews({ platform, fleet, managed, staff, messaging }) {
  // before(args) can remember how things stood; then(result, args, remembered) tells the news.
  const after = (target, name, then, before = () => null) => {
    const original = target[name].bind(target);
    target[name] = (...args) => {
      const held = before(...args);
      const result = original(...args);
      then(result, args, held);
      return result;
    };
  };
  const driver = (id, text) => messaging.tell('driver', id, text);
  const company = (id, text) => messaging.tell('company', id, text);
  const nameOf = (id) => platform.drivers.get(id)?.name ?? 'A driver';
  const firm = (id) => fleet.companies.get(id)?.name ?? 'The company';
  const plate = (vehicleId) => fleet.vehicles.get(vehicleId)?.plate ?? 'the car';
  // Our team answers for cars it runs, so their owners are not asked to act.
  const ownerRuns = (contract) => !fleet.vehicles.get(contract.vehicleId)?.managed;

  // ---- applications and contracts ----
  after(fleet, 'apply', (a, args, count) => {
    if (fleet.applications.size > count) company(a.companyId, `${nameOf(a.driverId)} wants to drive for you: “${a.terms.title}”. Open Drivers to answer.`);
  }, () => fleet.applications.size);
  after(fleet, 'decide', (result, [companyId, , { approve }], others) => {
    if (!approve) return driver(result.driverId, `${firm(companyId)} did not accept your application for “${result.terms.title}”. You can apply for another car.`);
    driver(result.driverId, `${firm(companyId)} approved you. Your car is ${plate(result.vehicleId)}.${['rent_to_drive', 'drive_to_own'].includes(result.terms.type) ? ' Your payments start today: see My car plan.' : ''}`);
    for (const a of others) if (a.status === 'WITHDRAWN') company(a.companyId, `${nameOf(a.driverId)} took another car, so their application for “${a.terms.title}” is closed.`);
  }, (companyId, applicationId) => {
    const driverId = fleet.applications.get(applicationId)?.driverId;
    return [...fleet.applications.values()].filter((a) => a.driverId === driverId && a.status === 'APPLIED' && a.id !== applicationId);
  });
  after(fleet, 'withdraw', (a) => company(a.companyId, `${nameOf(a.driverId)} withdrew their application for “${a.terms.title}”.`));
  after(fleet, 'closePlan', (plan, args, waiting) => {
    for (const a of waiting) if (a.status === 'DECLINED') driver(a.driverId, `${firm(plan.companyId)} closed the offer “${plan.title}”, so your application has ended. You can apply for another car.`);
  }, (companyId, planId) => [...fleet.applications.values()].filter((a) => a.planId === planId && a.status === 'APPLIED'));
  after(fleet, 'endContract', (s, [companyId, contractId]) => {
    const c = fleet.contracts.get(contractId);
    driver(c.driverId, `${firm(companyId)} ended your contract for ${s.plate}.${s.arrearsKobo ? ` ${naira(s.arrearsKobo)} is still to be paid.` : ''} Your statement stays in My car plan.`);
  });
  after(fleet, 'giveNotice', (s, [driverId], had) => {
    const c = fleet.activeContract(driverId);
    if (!had && ownerRuns(c)) company(c.companyId, `${nameOf(driverId)} wants to stop driving ${s.plate}: ${s.notice.reason}. End the contract once the car is back.`);
  }, (driverId) => fleet.activeContract(driverId)?.notice);

  // ---- money ----
  after(fleet, 'recordPayment', (s, [companyId, contractId], count) => {
    const c = fleet.contracts.get(contractId);
    if (c.payments.length === count) return; // the same reference again
    const p = c.payments.at(-1);
    driver(c.driverId, c.terms.type === 'salary' ? `${firm(companyId)} recorded your salary of ${naira(p.amountKobo)} as paid (${p.ref}).`
      : `${firm(companyId)} received your ${naira(p.amountKobo)} (${p.ref}). ${c.status === 'COMPLETED' ? `${s.plate} is now yours. Congratulations!` : s.arrearsKobo ? `${naira(s.arrearsKobo)} is still to be paid.` : 'You are up to date.'}`);
  }, (companyId, contractId) => fleet.contracts.get(contractId)?.payments.length);
  after(fleet, 'sayPaid', (s, [driverId, contractId, { ref }], count) => {
    const c = fleet.contracts.get(contractId);
    if (c.said.length === count || !ownerRuns(c)) return;
    const said = c.said.at(-1);
    company(c.companyId, `${nameOf(driverId)} says they paid you ${naira(said.amountKobo)} (${said.ref}). Check your account, then confirm it.`);
  }, (driverId, contractId) => fleet.contracts.get(contractId)?.said?.length ?? 0);
  after(fleet, 'refusePayment', (s, [companyId, contractId, { ref, reason }]) => driver(fleet.contracts.get(contractId).driverId, `${firm(companyId)} could not find your payment ${ref}: ${reason}`));

  // ---- the car ----
  after(fleet, 'reportFault', (f) => company(f.companyId, `${nameOf(f.driverId)} reported ${f.type === 'accident' ? 'an accident' : 'a fault'} on ${plate(f.vehicleId)}: ${f.note}`));
  after(fleet, 'closeFault', (f) => driver(f.driverId, `${firm(f.companyId)} answered your report on ${plate(f.vehicleId)}: ${f.answer}`));
  after(fleet, 'setOffRoad', (v, args, was) => {
    const c = [...fleet.contracts.values()].find((x) => x.vehicleId === v.id && x.status === 'ACTIVE');
    if (c && was !== !!v.offRoad) driver(c.driverId, v.offRoad ? `${firm(v.companyId)} took ${v.plate} off the road: ${v.offRoad.reason}. You cannot go online until it is back.` : `${v.plate} is back on the road. You can go online.`);
  }, (companyId, vehicleId) => !!fleet.vehicles.get(vehicleId)?.offRoad);

  // ---- checks by our team ----
  after(fleet, 'review', (result, [kind, id, approve, reason]) => {
    if (kind === 'company') return company(id, approve ? 'Your documents are approved. Your cars can start earning.' : `We could not approve you yet: ${reason}`);
    driver(id, approve ? 'Your account is approved.' : `We could not approve your account: ${reason}`);
    const c = fleet.activeContract(id);
    if (c && !approve) company(c.companyId, `${nameOf(id)}, who drives ${plate(c.vehicleId)}, can no longer take trips. Our team is reviewing the account.`);
  });
  after(staff, 'setSuspended', (result, [role, id, { suspend }]) => {
    const c = role === 'driver' && fleet.activeContract(id);
    if (c) company(c.companyId, suspend ? `${nameOf(id)}, who drives ${plate(c.vehicleId)}, cannot take trips for now. Our team suspended the account.` : `${nameOf(id)} can take trips again.`);
  });
  after(managed, 'decide', (a) => company(a.companyId, a.status === 'OFFERED' ? 'Our terms for looking after your cars are ready. Open Junction service to read and accept them.' : `We could not take on your cars: ${a.reason}`));
  after(managed, 'end', (a) => company(a.companyId, `Our agreement with you has ended: ${a.reason}`));

  // Only the driver's own alert is pushed. The passenger may be sitting beside someone from the company.
  platform.onIncident.push((incident) => {
    if (incident.raisedBy !== 'driver') return;
    const c = fleet.activeContract(incident.driverId);
    if (c) company(c.companyId, `SOS: ${nameOf(incident.driverId)} raised an alert in ${plate(c.vehicleId)}. Our safety team is on it.`);
  });

  // ---- conversations: the words are in the thread already, so only the phone buzzes ----
  const about = (t) => t.messages.at(-1).text;
  after(fleet, 'messageDriver', (t, [companyId]) => messaging.notify('driver', t.userId, firm(companyId), about(t)));
  after(fleet, 'openTicket', (t) => t.companyId && messaging.notify('company', t.companyId, `${nameOf(t.userId)} needs help`, t.subject));
  after(fleet, 'replyTicket', (t, [role, , , { message }]) => {
    if (!message) return;
    if (role !== t.role) messaging.notify(t.role, t.userId, role === 'company' ? firm(t.companyId) : 'Junction support', about(t));
    else if (t.companyId) messaging.notify('company', t.companyId, nameOf(t.userId), about(t));
  });
}
