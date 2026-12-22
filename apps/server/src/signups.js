// Every driver by the way they joined, where they have got to, and whose move it is.
// Our team checks who a driver is. The company that owns a car decides who gets it.
import { AppError } from './domain.js';

const WAY_OF = { rent_to_drive: 'rent_to_drive', drive_to_own: 'drive_to_own', commission: 'company_car', salary: 'company_car', other: 'company_car' };
const TO_SEND = ['MISSING', 'REJECTED', 'EXPIRED'];
const newest = (list, at) => list.sort((a, b) => b[at] - a[at])[0] ?? null;

export function createSignUps({ platform, fleet, documents, requireDocuments, accounts, managed, matching, messaging }) {
  const mine = (map, driverId) => [...map.values()].filter((x) => x.driverId === driverId);
  const companyName = (id) => fleet.companies.get(id)?.name ?? 'the company';
  const weDecideFor = (companyId) => [...managed.agreements.values()].some((a) => a.companyId === companyId && a.service === 'full' && a.status === 'ACTIVE');

  // What is still missing from the driver, or waiting for us to look at it.
  function papers(d) {
    if (!requireDocuments) return null;
    const list = documents.status('driver', d.id).filter((x) => x.required);
    const toSend = list.filter((x) => TO_SEND.includes(x.status)).map((x) => x.label);
    if (toSend.length) return { by: 'driver', labels: toSend };
    const toCheck = list.filter((x) => x.status !== 'APPROVED').map((x) => x.label);
    return toCheck.length ? { by: 'junction', labels: toCheck } : null;
  }

  // stage: where they are. by: who has to act next.
  function progress(d, contract, application, money) {
    if (d.rejection) return { stage: 'refused', by: 'driver', note: d.rejection };
    const waiting = papers(d);
    if (!d.verified) {
      return waiting?.by === 'driver' ? { stage: 'documents', by: 'driver', note: `Still to send: ${waiting.labels.join(', ')}` }
        : { stage: 'identity', by: 'junction', note: 'Check their documents and identity' };
    }
    if (contract?.status === 'ACTIVE') {
      if (waiting) return { stage: 'papers', by: waiting.by, note: `${waiting.by === 'driver' ? 'Still to send' : 'To check'}: ${waiting.labels.join(', ')}` };
      if (money.arrearsKobo) return { stage: 'behind', by: 'driver', note: `Owes ${companyName(contract.companyId)}` };
      return { stage: 'driving', by: '', note: '' };
    }
    if (d.onboarding?.proposal) return { stage: 'offer', by: 'driver', note: 'Has to accept or decline the car we offered' };
    if (application?.status === 'APPLIED') {
      return weDecideFor(application.companyId) ? { stage: 'company', by: 'junction', note: 'Approve them and give a car under Managed fleet' }
        : { stage: 'company', by: 'company', note: `${companyName(application.companyId)} decides and hands over the car` };
    }
    if (d.hasVehicle) return contract?.status === 'COMPLETED' ? (fleet.passing(contract) ? { stage: 'owner', by: weDecideFor(contract.companyId) ? 'junction' : 'company', note: 'Paid in full. The papers are still to be handed over.' } : { stage: 'owner', by: '', note: 'Paid in full. The car is theirs.' }) : waiting ? { stage: 'papers', by: waiting.by, note: waiting.labels.join(', ') } : { stage: 'driving', by: '', note: '' };
    const why = contract ? 'Their last agreement ended' : application?.status === 'DECLINED' ? `${companyName(application.companyId)} declined them` : application?.status === 'EXPIRED' ? `${companyName(application.companyId)} did not answer in time` : application?.status === 'WITHDRAWN' ? 'Their application was closed' : 'Has no car yet';
    return { stage: 'match', by: 'junction', note: `${why}. Offer them a car.` };
  }

  function record(d) {
    const contract = newest(mine(fleet.contracts, d.id), 'startedAt');
    const application = newest(mine(fleet.applications, d.id), 'at');
    // What they are working under, or waiting to hear about. A closed application is neither.
    const deal = contract?.status !== 'ACTIVE' && application?.status === 'APPLIED' ? application : contract;
    const money = contract ? fleet.statement(contract) : null;
    const asked = d.onboarding?.kind ?? (d.hasVehicle && !contract ? 'own' : 'find_car');
    const live = contract?.status === 'ACTIVE' || contract?.status === 'COMPLETED' || application?.status === 'APPLIED';
    return {
      id: d.id, name: d.name, asked, way: live && deal ? WAY_OF[deal.terms.type] : asked,
      ...progress(d, contract, application, money),
      since: deal?.startedAt ?? deal?.at ?? application?.at ?? accounts.forSubject('driver', d.id)?.createdAt ?? 0,
      answerBy: application?.status === 'APPLIED' ? application.answerBy ?? null : null,
      verified: d.verified, wants: d.vehicleClass, plate: d.plate, signUp: d.onboarding ?? null,
      company: deal ? { id: deal.companyId, name: companyName(deal.companyId) } : null,
      terms: deal?.terms ?? null, agreed: deal ? deal.agreed ?? { version: null, at: deal.at ?? deal.startedAt } : null,
      money: money && { status: money.status, chargedKobo: money.chargedKobo, paidKobo: money.paidKobo, arrearsKobo: money.arrearsKobo, toOwnKobo: money.toOwnKobo, nextDueAt: money.nextDueAt, startedAt: money.startedAt, payments: money.payments },
    };
  }

  return {
    list() {
      return {
        drivers: [...platform.drivers.values()].filter((d) => !d.bot && !d.viaPartnerApi && d.rejection !== 'Account deleted').map(record).sort((a, b) => b.since - a.since),
        cars: matching.list().cars,
      };
    },

    // For an application a company has left unanswered: the driver is free to take another car.
    withdraw(driverId, { reason }, by) {
      const why = String(reason ?? '').trim().slice(0, 200);
      if (!why) throw new AppError(400, 'missing_field', 'Give a reason');
      const application = mine(fleet.applications, driverId).find((a) => a.status === 'APPLIED');
      if (!application) throw new AppError(409, 'bad_state', 'This driver has no application waiting');
      application.status = 'WITHDRAWN';
      const driver = platform.driver(driverId);
      fleet.audit.push({ action: 'closed the application of', kind: 'driver', id: driverId, reason: why, detail: `${companyName(application.companyId)} · ${application.terms.title}`, at: platform.now() });
      messaging.send('driver', driverId, `We closed your application to ${companyName(application.companyId)}: ${why}. We will look for another car for you.`, by);
      messaging.send('company', application.companyId, `We closed ${driver.name}’s application for “${application.terms.title}”: ${why}.`, by);
      return { ok: true };
    },
  };
}
