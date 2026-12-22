// Tells people about what someone else did: the driver when a company answers, the company when a
// driver applies, the owner when our team sends terms. Each piece of news is a message they can
// read again and a notification. It hangs on the action itself, so it is told however it was done.
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

export function createNews({ platform, fleet, managed, staff, messaging, settling, pool, calls }) {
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
  // A tap on the notification opens the page the message is about: the plan, or the car.
  const driver = (id, text, place = text.includes('My car plan') ? 'plan' : '') => messaging.tell('driver', id, text, place);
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
    driver(result.driverId, `${firm(companyId)} approved you. Your car is ${plate(result.vehicleId)}.${result.given ? ' Check how it was recorded, under My car plan.' : ''}${['rent_to_drive', 'drive_to_own'].includes(result.terms.type) ? ' Your payments start today: see My car plan.' : ''}`);
    for (const a of others) if (a.status === 'WITHDRAWN') company(a.companyId, `${nameOf(a.driverId)} took another car, so their application for “${a.terms.title}” is closed.`);
  }, (companyId, applicationId) => {
    const driverId = fleet.applications.get(applicationId)?.driverId;
    return [...fleet.applications.values()].filter((a) => a.driverId === driverId && a.status === 'APPLIED' && a.id !== applicationId);
  });
  const until = (t) => new Date(t).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' });
  // While our team answers for a company, the reminder is on our desk and not in the owner's messages.
  const weAnswer = (companyId) => [...managed.agreements.values()].some((a) => a.companyId === companyId && a.service === 'full' && a.status === 'ACTIVE');
  after(fleet, 'remind', (a) => weAnswer(a.companyId) || company(a.companyId, `${nameOf(a.driverId)} is still waiting for your answer on “${a.terms.title}”. The application closes on ${until(a.answerBy)}.`));
  after(fleet, 'expire', (a) => {
    driver(a.driverId, `${firm(a.companyId)} did not answer your application for “${a.terms.title}” in time, so we closed it. You can apply for another car.`);
    if (!weAnswer(a.companyId)) company(a.companyId, `${nameOf(a.driverId)}’s application for “${a.terms.title}” closed because it was not answered in time.`);
  });
  after(fleet, 'withdraw', (a) => company(a.companyId, `${nameOf(a.driverId)} withdrew their application for “${a.terms.title}”.`));
  after(fleet, 'closePlan', (plan, args, waiting) => {
    for (const a of waiting) if (a.status === 'DECLINED') driver(a.driverId, `${firm(plan.companyId)} closed the offer “${plan.title}”, so your application has ended. You can apply for another car.`);
  }, (companyId, planId) => [...fleet.applications.values()].filter((a) => a.planId === planId && a.status === 'APPLIED'));
  after(fleet, 'endContract', (s, [companyId, contractId]) => {
    const c = fleet.contracts.get(contractId);
    driver(c.driverId, `${firm(companyId)} ended your contract for ${s.plate}.${s.arrearsKobo ? ` ${naira(s.arrearsKobo)} is still to be paid.` : ''}${s.returned ? ' Check how the car was recorded, under My car plan.' : ''}${s.deposit ? ` Your deposit of ${naira(s.deposit.amountKobo)} is still to be settled.` : ''} Your statement stays in My car plan.`);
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
    if (p.method === 'deposit') return; // told once, with the rest of the deposit
    driver(c.driverId, c.terms.type === 'salary' ? `${firm(companyId)} recorded your salary of ${naira(p.amountKobo)} as paid (${p.ref}).`
      : `${p.method === 'junction' ? `Our team counted your ${naira(p.amountKobo)} (${p.ref}) as paid.` : `${firm(companyId)} received your ${naira(p.amountKobo)} (${p.ref}).`} ${c.status === 'COMPLETED' ? `${s.plate} is paid for in full. Congratulations! You can keep driving. ${ownerRuns(c) ? firm(companyId) : 'Our fleet team'} has until ${until(c.transfer.dueAt)} to give you the original papers, the signed change of ownership and every key.` : s.arrearsKobo ? `${naira(s.arrearsKobo)} is still to be paid.` : 'You are up to date.'}`);
    if (!ownerRuns(c)) return;
    if (c.status === 'COMPLETED') company(companyId, `${nameOf(c.driverId)} has paid for ${s.plate} in full. Hand over the papers, the signed change of ownership and the keys by ${until(c.transfer.dueAt)}. Open the driver’s page to start.`);
    // Told once, when the last few payments begin, so the papers can be made ready.
    else if (s.toOwnKobo && s.toOwnKobo <= 4 * c.terms.periodKobo && s.toOwnKobo + p.amountKobo > 4 * c.terms.periodKobo) company(companyId, `${nameOf(c.driverId)} has ${naira(s.toOwnKobo)} left to own ${s.plate}. Get the papers and the change of ownership ready.`);
  }, (companyId, contractId) => fleet.contracts.get(contractId)?.payments.length);
  after(fleet, 'sayPaid', (s, [driverId, contractId, { ref }], count) => {
    const c = fleet.contracts.get(contractId);
    if (c.said.length === count || !ownerRuns(c)) return;
    const said = c.said.at(-1);
    company(c.companyId, `${nameOf(driverId)} says they paid you ${naira(said.amountKobo)} (${said.ref}). Check your account, then confirm it.`);
  }, (driverId, contractId) => fleet.contracts.get(contractId)?.said?.length ?? 0);
  after(fleet, 'refusePayment', (s, [companyId, contractId, { ref, reason }]) => driver(fleet.contracts.get(contractId).driverId, `${firm(companyId)} could not find your payment ${ref}: ${reason}. If you did pay, ask our team to look at it, under My car plan.`));

  // ---- the car changing hands, the deposit and disagreements ----
  const told = (contract, words) => ownerRuns(contract) && company(contract.companyId, words);
  after(settling, 'record', (s, [companyId, contractId, { when }]) => driver(fleet.contracts.get(contractId).driverId, `${firm(companyId)} recorded how ${s.plate} was when ${when === 'given' ? 'you got it' : 'you returned it'}. Check it under My car plan.`));
  after(settling, 'confirm', (s, [driverId, contractId, { when, agree, note }]) => told(fleet.contracts.get(contractId), agree ? `${nameOf(driverId)} agreed to how ${s.plate} was recorded when ${when}.` : `${nameOf(driverId)} says the record of ${s.plate} when ${when} is not right: ${note}`));
  after(settling, 'settleDeposit', (s, [companyId, contractId]) => {
    const { amountKobo, rentKobo, keptKobo, returns, reason } = s.deposit;
    const back = returns.at(-1);
    driver(fleet.contracts.get(contractId).driverId, [`${firm(companyId)} settled your deposit of ${naira(amountKobo)} for ${s.plate}.`, back && `Sent back to you: ${naira(back.kobo)} (${back.ref}).`, rentKobo && `Used for what you owed: ${naira(rentKobo)}.`,
      keptKobo && `Kept: ${naira(keptKobo)}, because: ${reason}.`, 'If this is not right, ask our team to look at it, under My car plan.'].filter(Boolean).join(' '));
  });
  after(settling, 'handPapers', (s, [companyId, contractId]) => driver(fleet.contracts.get(contractId).driverId, `${firm(companyId)} says you now have the papers and keys of ${s.plate}. Check them, then sign under My car plan. Sign only when they are in your hands.`));
  after(settling, 'takePapers', (s, [driverId, contractId, { agree, note }]) => {
    told(fleet.contracts.get(contractId), agree ? `${nameOf(driverId)} signed for the papers of ${s.plate}. The sale is complete.` : `${nameOf(driverId)} says something is missing for ${s.plate}: ${note}`);
    if (agree) driver(driverId, `${s.plate} is fully yours. Register it in your name at the vehicle licensing office, insure it in your name, then send both papers under Account, Documents.`);
  });
  after(fleet, 'remindTransfer', (c) => told(c, `The papers of ${plate(c.vehicleId)} must be with ${nameOf(c.driverId)} by ${until(c.transfer.dueAt)}.`));
  after(fleet, 'lateTransfer', (c) => {
    driver(c.driverId, `The papers of ${plate(c.vehicleId)} are late. You can ask our team to step in, under My car plan.`);
    told(c, `The papers of ${plate(c.vehicleId)} are late. ${nameOf(c.driverId)} can now ask our team to step in.`);
  });
  const matter = (x) => ({ deposit: 'the deposit', papers: `the papers of ${plate(fleet.contracts.get(x.contractId).vehicleId)}`, charge: `the ${naira(x.amountKobo)} you were charged`, loss: 'your share for the written-off car' }[x.kind] ?? `payment ${x.ref} of ${naira(x.amountKobo)}`);
  // What our decision means, for the driver and for the company.
  const forDriver = (x, kobo) => ({ deposit: `${firm(x.companyId)} must send you ${naira(kobo)}.`, papers: `${firm(x.companyId)} has 7 more days to hand them over.`, charge: 'You do not have to pay it.', loss: `Your share is ${naira(kobo)}.` }[x.kind] ?? 'It counts as paid.');
  const forCompany = (x, kobo) => ({ deposit: `Please send back ${naira(kobo)} and record it.`, papers: 'You have 7 more days to hand over what is missing.' }[x.kind] ?? 'We counted it as paid.');
  after(settling, 'ask', (x) => told(fleet.contracts.get(x.contractId), `${nameOf(x.driverId)} asked our team to look at ${matter(x)}: ${x.note} Open the driver’s page to give your side.`));
  after(settling, 'answer', (x) => driver(x.driverId, `${firm(x.companyId)} gave its side on ${matter(x)}: ${x.answer.text}`));
  after(settling, 'decide', (x) => {
    const { reason, amountKobo } = x.decision;
    const won = x.status === 'UPHELD';
    driver(x.driverId, `We looked at ${matter(x)}. ${won ? forDriver(x, amountKobo) : 'We did not find in your favour.'} Why: ${reason}`);
    told(fleet.contracts.get(x.contractId), `We looked at ${matter(x)} with ${nameOf(x.driverId)}. ${won ? forCompany(x, amountKobo) : 'Nothing changes for you.'} Why: ${reason}`);
  });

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

  // ---- cars our team runs: insurance and the workshop ----
  const holder = (vehicleId, text) => {
    const c = managed.contractOn(vehicleId);
    if (c?.status === 'ACTIVE') driver(c.driverId, text, 'car');
  };
  const vendor = (id, text) => messaging.tell('vendor', id, text);
  const owner = (x, text) => company(x.companyId, text);
  after(managed, 'requestCover', (x) => vendor(x.vendorId, `Price wanted: ${x.cover === 'comprehensive' ? 'comprehensive' : 'third party'} cover for ${plate(x.vehicleId)}.`));
  after(managed, 'decideCover', (x, [, { step, note }]) => vendor(x.vendorId, step === 'accept' ? `We accept ${naira(x.premiumKobo)} for ${plate(x.vehicleId)}. The premium follows. Issue the policy once it is recorded.` : `We will not take the cover for ${plate(x.vehicleId)}: ${note}`));
  after(managed, 'renameCover', (x) => vendor(x.vendorId, `${plate(x.vehicleId)} is paid for. Please put policy ${x.policyNo} in the name of ${x.newHolder.name}, the new owner.`));
  after(managed, 'answerCover', (x, [, , { step }]) => {
    if (step !== 'issue') return;
    holder(x.vehicleId, `${plate(x.vehicleId)} is insured until ${until(x.endsAt)}. Policy ${x.policyNo}. You can show it from My car.`);
    owner(x, `${plate(x.vehicleId)} is insured until ${until(x.endsAt)}.`);
  });
  after(managed, 'payBill', (b) => vendor(b.vendorId, `We recorded a payment of ${naira(b.payableKobo)} for ${b.plate} (${b.ref}).${b.kind === 'premium' ? ' You can issue the policy now.' : ''}`));
  after(managed, 'answerReport', (r) => driver(r.driverId, `About your report on ${plate(r.vehicleId)}: ${r.answer}`, 'car'));
  after(managed, 'uninsured', ({ v, contract }) => driver(contract.driverId, `${v.plate} has no insurance in force. Do not drive it. No rent is added until it is insured. We will tell you when you can drive.`, 'car'));
  after(managed, 'setSafe', (v, [, { safe, reason }]) => holder(v.id, safe ? `${v.plate} is safe to drive again.` : `Stop driving ${v.plate}: ${reason}. No rent is added while it is parked.`));
  after(managed, 'chargeDriver', (x, [source]) => driver(fleet.contracts.get(source.contractId).driverId, `You were charged ${naira(x.amountKobo)} for ${x.what.toLowerCase()}. Why: ${x.reason}. If this is not right, ask our team to look at it, under My car plan.`));

  after(managed, 'fileClaim', (c) => {
    const at = plate(c.vehicleId);
    vendor(c.vendorId, `New claim on ${at}, for ${until(c.incidentAt)}.`);
    const held = fleet.contracts.get(c.contractId);
    if (held) driver(held.driverId, `We sent a claim to the insurer about the accident with ${at}. We will tell you what they say.`, 'car');
    owner(c, `${at} was in an accident on ${until(c.incidentAt)}. We sent a claim to the insurer.`);
  });
  after(managed, 'stepClaim', (c, [, , { step }]) => {
    const at = plate(c.vehicleId);
    const held = fleet.contracts.get(c.contractId);
    if (step === 'assess' && c.visitAt) holder(c.vehicleId, `The insurer will look at ${at} on ${until(c.visitAt)}. Keep it as it is until then.`);
    if (step === 'reject') for (const tell of [(t) => held && driver(held.driverId, t, 'car'), (t) => owner(c, t)]) tell(`The insurer turned down the claim on ${at}: ${c.history.at(-1).note}`);
    if (step === 'settle') owner(c, `The insurer paid ${naira(c.settled.amountKobo)} for the claim on ${at} (${c.settled.ref}).`);
  });
  after(managed, 'decideClaim', (c, [, { step, note }]) => {
    const at = plate(c.vehicleId);
    vendor(c.vendorId, { answer: `We answered your question about ${at}: ${note}`, accept: `We accept your offer for ${at}.`, refuse: `We do not accept the offer for ${at}: ${note}`, again: `Please look again at the claim on ${at}: ${note}`, withdraw: `We withdrew the claim on ${at}: ${note}` }[step]);
    if (step !== 'accept') return;
    const held = fleet.contracts.get(c.contractId);
    const words = c.totalLoss ? `The insurer says ${at} cannot be repaired, and will pay ${naira(c.approvedKobo - c.excessKobo)}.` : `The insurer will pay for the repair of ${at}.`;
    if (held) driver(held.driverId, words, 'car');
    owner(c, `${words}${c.excessKobo ? ` The excess of ${naira(c.excessKobo)} is paid by ${{ driver: 'the driver', owner: 'you', junction: 'Junction' }[c.excessBy]}.` : ''}`);
  });
  after(managed, 'writeOff', ({ claim, contract }) => {
    const at = plate(claim.vehicleId);
    owner(claim, `${at} was written off and has left your fleet.${contract?.loss.amountKobo ? ` ${naira(contract.loss.amountKobo)} of what the insurer paid goes to the driver: ${contract.loss.reason}` : ''}`);
    if (contract) driver(contract.driverId, `Your contract for ${at} is closed because the car was written off. ${contract.loss.amountKobo ? `Your share of what the insurer paid is ${naira(contract.loss.amountKobo)}.` : 'Nothing of what the insurer paid comes to you.'} Why: ${contract.loss.reason}. If this is not right, ask our team to look at it, under My car plan. You can ask for another car.`);
  });
  after(managed, 'payLoss', (s, [contractId]) => driver(fleet.contracts.get(contractId).driverId, `We sent you ${naira(s.loss.amountKobo)} for ${s.plate} (${s.loss.ref}).`));

  const visit = (j) => {
    const w = managed.vendor(j.vendorId);
    return `Take ${plate(j.vehicleId)} to ${w.name}${w.address ? `, ${w.address},` : ''} on ${until(j.visitAt)}`;
  };
  after(managed, 'requestJob', (j) => {
    vendor(j.vendorId, j.guaranteeOf ? `${plate(j.vehicleId)} is coming back under your guarantee: ${j.description}` : `Price wanted for ${plate(j.vehicleId)}: ${j.description}. Proposed day: ${until(j.visitAt)}.`);
    if (j.guaranteeOf) holder(j.vehicleId, `${visit(j)}. The repair is under guarantee.`);
  });
  after(managed, 'approveJob', (j) => {
    vendor(j.vendorId, `Go ahead with ${plate(j.vehicleId)}: ${naira(j.quoteKobo)}, on ${until(j.visitAt)}.`);
    holder(j.vehicleId, `${visit(j)}: ${j.description}. No rent is added while the car is there.`);
  });
  after(managed, 'remindVisit', (j) => holder(j.vehicleId, `Reminder. ${visit(j)}.`));
  after(managed, 'missVisit', (j) => holder(j.vehicleId, `${plate(j.vehicleId)} did not reach ${managed.vendor(j.vendorId).name} on ${until(j.visitAt)}. Send us a message so we can agree another day.`));
  after(managed, 'stepJob', (j, [, , { step }]) => {
    if (step === 'start') holder(j.vehicleId, `${managed.vendor(j.vendorId).name} has ${plate(j.vehicleId)} and has started the work. We will tell you when you can collect it.`);
  });
  after(managed, 'decideJob', (j, [, { step, note }]) => {
    const at = plate(j.vehicleId);
    if (['cancel', 'extra_yes', 'extra_no', 'reject_work'].includes(step)) vendor(j.vendorId, { cancel: `We cancelled the job on ${at}: ${note}`, extra_yes: `The extra work on ${at} is approved. The price is now ${naira(j.quoteKobo)}.`, extra_no: `Do not do the extra work on ${at}: ${note}`, reject_work: `${at} is not finished yet: ${note}` }[step]);
    if (step === 'cancel' && j.history.some((h) => h.status === 'APPROVED')) holder(j.vehicleId, `The workshop visit for ${at} is cancelled.`);
    if (step !== 'confirm') return;
    holder(j.vehicleId, `${at} is ready to collect. Done: ${j.description.replace(/\.$/, '')}.${j.guaranteeUntil ? ` Guaranteed until ${until(j.guaranteeUntil)}.` : ''}`);
    const a = managed.agreementFor(j.companyId);
    owner(j, `${j.kind === 'service' ? 'Serviced' : 'Repaired'} ${at}: ${j.description}${j.insurerKobo ? ` The insurer pays ${naira(j.insurerKobo)}.` : ''}${a?.costsBy === 'owner' && j.billedKobo ? ` ${naira(j.billedKobo)} is charged to you.` : ''}`);
  });
  after(managed, 'askReading', ({ v, contract }) => driver(contract.driverId, `What does the odometer of ${v.plate} read today? Tell us under My car, so we service it on time.`, 'car'));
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

  // ---- during a ride: the phone may be in a pocket ----
  // Everyone else in the car, or the one other person.
  after(pool, 'say', (r, [role, order, words]) => {
    const text = String(words).trim();
    const together = order.shared ? pool.inCar(order) : [order];
    for (const o of together) if (role === 'driver' || o.riderId !== order.riderId) messaging.notify('rider', o.riderId, role === 'driver' ? 'Your driver' : 'Someone in your car', text, '', 'message');
    if (role !== 'driver') messaging.notify('driver', order.driverId, 'Your passenger', text, '', 'message');
  });
  after(calls, 'start', (r, [order, role]) => (role === 'rider'
    ? messaging.notify('driver', order.driverId, 'Your passenger is calling', 'Open Junction to answer.', '', 'call')
    : messaging.notify('rider', order.riderId, 'Your driver is calling', 'Open Junction to answer.', '', 'call')));
  after(platform, 'riderCancel', (o) => o.driverId && messaging.notify('driver', o.driverId, 'Ride cancelled', 'The passenger cancelled. You are free for the next request.', '', 'trip'));
  after(platform, 'driverCancel', (o) => messaging.notify('rider', o.riderId, 'Your driver cancelled', 'We are looking for another driver.', '', 'trip'));
  after(platform, 'adminCancel', (o) => {
    messaging.notify('rider', o.riderId, 'Ride cancelled', 'Junction cancelled this ride. Open the app for details.', '', 'trip');
    if (o.driverId) messaging.notify('driver', o.driverId, 'Ride cancelled', 'Junction cancelled this ride.', '', 'trip');
  });
}
