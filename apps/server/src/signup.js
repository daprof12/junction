// The four ways a driver can join: with their own car, or with a company's car as a company
// driver, to own it, or to rent it. The last three apply to a company's work plan at sign-up.
import { normalisePhone } from './accounts.js';
import { AppError } from './domain.js';

export const WAYS = {
  own: null,
  company_car: ['commission', 'salary', 'other'],
  drive_to_own: ['drive_to_own'],
  rent_to_drive: ['rent_to_drive'],
};

const text = (value, name, max) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (!s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};

// Checks everything before a driver profile is made, so a refusal leaves nothing behind.
export function checkSignUp(fleet, body, phone) {
  const kind = body.onboarding;
  if (!Object.hasOwn(WAYS, kind)) throw new AppError(400, 'bad_type', 'Choose how you want to drive');
  if (kind === 'own') return { onboarding: { kind } };
  const plan = fleet.openPlans().find((x) => x.id === body.planId);
  if (!plan || !WAYS[kind].includes(plan.type)) throw new AppError(400, 'bad_plan', 'Choose a company offer from the list');
  const car = fleet.freeCars().find((x) => x.id === body.vehicleId && x.companyId === plan.companyId);
  if (!car) throw new AppError(400, 'bad_vehicle', 'Choose a car from that company');
  if (body.acceptTerms !== true) throw new AppError(400, 'terms', 'Accept the terms to apply');
  const yearsDriving = body.yearsDriving === '' || body.yearsDriving == null ? NaN : Number(body.yearsDriving);
  if (!Number.isInteger(yearsDriving) || yearsDriving < 0 || yearsDriving > 60) {
    throw new AppError(400, 'missing_field', 'Say how many years you have been driving');
  }
  const guarantorPhone = normalisePhone(body.guarantorPhone);
  if (guarantorPhone === phone) throw new AppError(400, 'bad_phone', 'Your guarantor needs their own phone number');
  return {
    planId: plan.id,
    car,
    onboarding: {
      kind, yearsDriving, guarantorPhone,
      guarantorName: text(body.guarantorName, 'Guarantor’s name', 60),
      address: text(body.address, 'Home address', 120),
      ...(kind === 'company_car' && { staffNo: String(body.staffNo ?? '').trim().slice(0, 30) }),
    },
  };
}

// What a new driver still has to do. Null once nothing is left, or for drivers who did not sign up this way.
export function signUpSteps(driver, fleet, documents, requireDocuments) {
  if (!driver.onboarding) return null;
  const { kind } = driver.onboarding;
  const contract = fleet.activeContract(driver.id);
  const docs = requireDocuments ? documents.status('driver', driver.id).filter((d) => d.required) : [];
  const carDocs = ['vehicle_papers', 'insurance'];
  const toSend = (list) => list.filter((d) => ['MISSING', 'REJECTED', 'EXPIRED'].includes(d.status)).map((d) => d.label);
  const names = (list) => (list.length ? `Still needed: ${list.join(', ')}` : '');

  const first = kind === 'own' ? docs : docs.filter((d) => !carDocs.includes(d.type));
  const steps = [
    { label: kind === 'own' ? 'Send your documents and your car’s papers' : 'Send your licence, NIN and photo', done: !toSend(first).length, note: names(toSend(first)) },
    { label: 'Junction checks your identity', done: driver.verified, note: driver.rejection },
  ];
  if (kind !== 'own') {
    const application = [...fleet.applications.values()].filter((a) => a.driverId === driver.id).at(-1);
    const companyId = contract?.companyId ?? application?.companyId;
    const company = companyId ? fleet.company(companyId).name : 'The company';
    const deposit = (contract?.terms ?? application?.terms)?.depositKobo;
    steps.push({
      label: deposit ? `Pay the ₦${(deposit / 100).toLocaleString('en-NG')} deposit to ${company} and collect your car` : `${company} approves you and gives you a car`,
      done: !!contract,
      note: contract ? '' : application?.status === 'APPLIED' ? `Waiting for ${company}` : 'Choose another offer under “Work plans” below',
    });
    const papers = docs.filter((d) => carDocs.includes(d.type));
    const waiting = requireDocuments && contract ? documents.missing('driver', driver.id) : [];
    steps.push({
      label: 'Send the car’s papers and insurance', done: !!contract && !waiting.length,
      note: !contract ? `Ask ${company} for copies when you collect the car` : toSend(papers).length ? names(toSend(papers)) : waiting.length ? 'Being reviewed' : '',
    });
  }
  return steps.every((s) => s.done) ? null : { kind, steps };
}
