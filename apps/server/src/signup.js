// The four ways a driver can join: with their own car, or with a company's car as a company
// driver, to own it, or to rent it. The last three apply to a company's work plan at sign-up.
import { normalisePhone } from './accounts.js';
import { AppError, CLASSES } from './domain.js';
import { checkAccepted } from './work-terms.js';

export const WAYS = {
  own: null,
  // No car yet and no preference of company: the desk finds one.
  find_car: null,
  company_car: ['commission', 'salary', 'other'],
  drive_to_own: ['drive_to_own'],
  rent_to_drive: ['rent_to_drive'],
};

const text = (value, name, max) => {
  const s = String(value ?? '').trim().slice(0, max);
  if (!s) throw new AppError(400, 'missing_field', `${name} is required`);
  return s;
};

// What a company needs to know about a driver who will use its car.
function about(body, phone) {
  const yearsDriving = body.yearsDriving === '' || body.yearsDriving == null ? NaN : Number(body.yearsDriving);
  if (!Number.isInteger(yearsDriving) || yearsDriving < 0 || yearsDriving > 60) {
    throw new AppError(400, 'missing_field', 'Say how many years you have been driving');
  }
  const guarantorPhone = normalisePhone(body.guarantorPhone);
  if (guarantorPhone === phone) throw new AppError(400, 'bad_phone', 'Your guarantor needs their own phone number');
  return { yearsDriving, guarantorPhone, guarantorName: text(body.guarantorName, 'Guarantor’s name', 60), address: text(body.address, 'Home address', 120) };
}

// Checks everything before a driver profile is made, so a refusal leaves nothing behind.
export function checkSignUp(fleet, body, phone) {
  const kind = body.onboarding;
  if (!Object.hasOwn(WAYS, kind)) throw new AppError(400, 'bad_type', 'Choose how you want to drive');
  if (kind === 'own') return { onboarding: { kind } };
  if (kind === 'find_car') {
    if (!Object.hasOwn(CLASSES, body.vehicleClass)) throw new AppError(400, 'bad_class', 'Choose the kind of vehicle you want to drive');
    return { onboarding: { kind, ...about(body, phone) } };
  }
  const plan = fleet.openPlans().find((x) => x.id === body.planId);
  if (!plan || !WAYS[kind].includes(plan.type)) throw new AppError(400, 'bad_plan', 'Choose a company offer from the list');
  const car = fleet.freeCars().find((x) => x.id === body.vehicleId && x.companyId === plan.companyId);
  if (!car) throw new AppError(400, 'bad_vehicle', 'Choose a car from that company');
  checkAccepted(plan.type, body);
  return {
    planId: plan.id,
    car,
    onboarding: {
      kind, ...about(body, phone),
      ...(kind === 'company_car' && { staffNo: String(body.staffNo ?? '').trim().slice(0, 30) }),
    },
  };
}

// What a new driver still has to do. Null once nothing is left, or for drivers who did not sign up this way.
export function signUpSteps(driver, fleet, documents, requireDocuments) {
  if (!driver.onboarding) return null;
  const { kind } = driver.onboarding;
  const contract = fleet.activeContract(driver.id);
  // Someone who has already had a car has signed up. Without one now, the home page says how to get the next.
  const asking = driver.onboarding.proposal || [...fleet.applications.values()].some((a) => a.driverId === driver.id && a.status === 'APPLIED');
  if (kind !== 'own' && !contract && !asking && [...fleet.contracts.values()].some((c) => c.driverId === driver.id)) return null;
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
    const company = companyId ? fleet.company(companyId).name : 'the company';
    const deposit = (contract?.terms ?? application?.terms)?.depositKobo;
    // Until a car has been found and accepted, that is the step that is waiting.
    const proposal = driver.onboarding.proposal;
    if (kind === 'find_car') steps.push({ label: 'We find you a car and you accept the offer', done: !!contract || !!application, note: proposal ? 'An offer is waiting for you below' : contract || application ? '' : 'We are looking for a car for you' });
    steps.push({
      label: deposit ? `Pay the ₦${(deposit / 100).toLocaleString('en-NG')} deposit to ${company} and collect your car` : `${companyId ? company : 'The company'} approves you and gives you a car`,
      done: !!contract,
      note: contract ? '' : application?.status === 'APPLIED' ? `Waiting for ${company}${application.answerBy ? `, who must answer by ${new Date(application.answerBy).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium' })}` : ''}` : application?.status === 'EXPIRED' ? `${company} did not answer in time. Choose another offer under “My car plan”` : kind === 'find_car' ? '' : 'Choose another offer under “Work plans” below',
    });
    const papers = docs.filter((d) => carDocs.includes(d.type));
    const waiting = requireDocuments && contract ? documents.missing('driver', driver.id) : [];
    steps.push({
      label: 'Send the car’s papers and insurance', done: !!contract && !waiting.length,
      note: !contract ? `Ask ${company} for copies when you collect the car` : toSend(papers).length ? names(toSend(papers)) : waiting.length ? 'Being reviewed' : '',
    });
  }
  if (steps.every((s) => s.done)) return null;
  const offered = driver.onboarding.proposal;
  const car = offered && fleet.vehicles.get(offered.vehicleId);
  const plan = offered && fleet.plans.get(offered.planId);
  return {
    kind, steps,
    ...(car && plan?.open && {
      proposal: { car: [car.color, car.make, car.model].filter(Boolean).join(' '), plate: car.plate, companyName: fleet.company(plan.companyId).name, plan },
    }),
  };
}
