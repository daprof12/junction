// Routes for phone sign-in, sign-up, and a signed-in person's trips, ratings, reports and earnings.
// Returns undefined when the path is not one of these.
import { AppError } from './domain.js';
import { checkSignUp } from './signup.js';

export async function accountRoutes({ req, path, query, body, platform, fleet, accounts, trips, session, tokenFor, createDriver, demoLogin }) {
  const route = `${req.method} ${path}`;
  const match = (method, pattern) => req.method === method && path.match(pattern);
  let m;

  if (route === 'POST /v1/auth/start') {
    // Without an SMS provider the code can only be shown on screen, which is safe for demos alone.
    if (!demoLogin) throw new AppError(503, 'no_sms', 'Sign-in is not available: no SMS provider is configured');
    return { demoCode: accounts.start(body.role, body.phone) };
  }
  if (route === 'POST /v1/auth/verify') {
    const account = accounts.verify(body.role, body.phone, body.code, body.name);
    if (account.role === 'rider') return { registered: true, token: tokenFor('rider', account.id) };
    if (account.subjectId) return { registered: true, token: account.role === 'company' ? tokenFor('staff', account.id) : tokenFor(account.role, account.subjectId) };
    return { registered: false, token: tokenFor('signup', account.id) };
  }
  if (route === 'POST /v1/auth/register-driver' || route === 'POST /v1/auth/register-company') {
    const role = path.endsWith('driver') ? 'driver' : 'company';
    const account = accounts.byId(session(req, 'signup').id);
    if (!account || account.role !== role) throw new AppError(403, 'forbidden', 'Wrong account type');
    if (account.subjectId) throw new AppError(409, 'duplicate', 'This number is already registered. Sign in instead.');
    let subject;
    if (role === 'company') subject = fleet.registerCompany({ ...body, phone: account.phone });
    else if (body.onboarding === undefined) subject = createDriver(body);
    else {
      const { onboarding, planId, car } = checkSignUp(fleet, body, account.phone);
      const contact = accounts.contact(body, account.phone);
      // With a company's car there are no vehicle details yet; they arrive with the car.
      subject = createDriver(planId || onboarding.kind === 'find_car' ? { ...body, needsVehicle: true, plate: '', make: '', model: '', color: '', partnerId: null, ev: false, rangeKm: 0, features: [], vehicleClass: car?.vehicleClass ?? body.vehicleClass } : { ...body, needsVehicle: false });
      subject.onboarding = onboarding;
      if (planId) fleet.apply(subject.id, planId, true, car.id);
      Object.assign(account, contact);
    }
    account.subjectId = subject.id;
    account.name = subject.name;
    return { token: role === 'company' ? tokenFor('staff', account.id) : tokenFor(role, subject.id) };
  }

  if (!path.startsWith('/v1/me')) return undefined;
  const who = session(req, 'rider', 'driver', 'company');
  if (route === 'GET /v1/me') {
    const account = accounts.forSubject(who.role, who.id);
    const name = who.role === 'driver' ? platform.driver(who.id).name : who.role === 'company' ? fleet.company(who.id).name : account?.name;
    return {
      role: who.role, name: name ?? '', phone: (who.role === 'company' && who.actor !== 'owner' ? who.actor : account?.phone) ?? null,
      ...(who.role !== 'company' && { emergencyName: account?.emergencyName ?? '', emergencyPhone: account?.emergencyPhone ?? '' }),
      ...(who.role === 'rider' && { email: account?.email ?? '', incomplete: accounts.incomplete(who.id), home: account?.home ?? '', work: account?.work ?? '' }),
    };
  }
  if (who.role === 'company') throw new AppError(403, 'forbidden', 'Wrong account type');
  if (route === 'GET /v1/me/trips') return trips.history(who.role, who.id);
  if (route === 'GET /v1/me/earnings') {
    if (who.role !== 'driver') throw new AppError(403, 'forbidden', 'Wrong account type');
    return trips.report(who.id, query.get('range') ?? 'week');
  }
  if ((m = match('GET', /^\/v1\/me\/trips\/([\w-]+)$/))) return trips.detail(who.role, who.id, m[1]);
  if ((m = match('POST', /^\/v1\/me\/trips\/([\w-]+)\/rate$/))) return trips.rate(who.role, who.id, m[1], body);
  if ((m = match('POST', /^\/v1\/me\/trips\/([\w-]+)\/dispute$/))) return trips.openDispute(who.role, who.id, m[1], body);
  throw new AppError(404, 'not_found', 'Not found');
}
