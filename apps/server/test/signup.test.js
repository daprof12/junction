import test from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Documents } from '../src/documents.js';
import { createApp } from '../src/server.js';
import { termsVersion } from '../src/work-terms.js';
import { seedCompany, seedRentPlan } from '../src/demo.js';

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
const about = { yearsDriving: '4', address: '12 Aminu Kano Crescent', guarantorName: 'Grace Bello', guarantorPhone: '0803 555 0101', acceptTerms: true, termsVersion: termsVersion('rent_to_drive') };

async function withServer(run) {
  const platform = new Platform();
  const fleet = new Fleet(platform);
  const documents = new Documents(platform);
  seedCompany(fleet);
  seedRentPlan(fleet);
  seedRentPlan(fleet); // a second start must not add it again
  const [company] = fleet.companies.values();
  // The demo company is approved without documents; let it decide on applications here.
  for (const type of ['cac_certificate', 'director_id']) documents.review(documents.upload('company', company.id, { type }, JPG).id, true);
  const server = createApp({ platform, fleet, documents, adminKey: 'k' });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const call = async (method, path, body, token) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };
  let n = 0;
  const signUp = async (body) => {
    const phone = `0803000${String(++n).padStart(4, '0')}`;
    const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'driver', phone })).data;
    const { token } = (await call('POST', '/v1/auth/verify', { role: 'driver', phone, code: demoCode })).data;
    const res = await call('POST', '/v1/auth/register-driver', { name: 'Musa', licenceNo: 'L1', ninLast4: '1234', emergencyName: 'Ada Bello', emergencyPhone: '08035550102', ...body }, token);
    return { ...res, token, signupToken: token, driverToken: res.data.token };
  };
  const approve = (driverId, types) => {
    for (const type of types) documents.review(documents.upload('driver', driverId, { type, expiresOn: '2090-01-01' }, JPG).id, true);
  };
  try {
    await run({ platform, fleet, documents, company, call, signUp, approve, base: () => `http://127.0.0.1:${server.address().port}` });
  } finally {
    server.close();
  }
}

const plan = (fleet, type) => [...fleet.plans.values()].find((x) => x.type === type);
const driverOf = (platform) => [...platform.drivers.values()].at(-1);
const freeCar = (fleet) => fleet.freeCars()[0];

test('sign-up: own car needs the car, and lists what is still to do', () => withServer(async ({ platform, call, signUp, approve }) => {
  assert.equal((await signUp({ onboarding: 'own' })).status, 400); // no plate
  const made = await signUp({ onboarding: 'own', plate: 'MU-1', make: 'Toyota', model: 'Corolla', color: 'Silver' });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const d = driverOf(platform);
  let state = (await call('GET', '/v1/drivers/me/state', null, made.driverToken)).data;
  assert.deepEqual(state.signUp.steps.map((x) => x.done), [false, false]);
  assert.match(state.signUp.steps[0].note, /Insurance/);
  approve(d.id, ['licence', 'nin_slip', 'selfie', 'vehicle_papers', 'insurance']);
  assert.equal((await call('POST', '/v1/admin/review', { kind: 'driver', id: d.id, approve: true }, (await call('POST', '/v1/admin/session', { key: 'k' })).data.token)).status, 200);
  state = (await call('GET', '/v1/drivers/me/state', null, made.driverToken)).data;
  assert.equal(state.signUp, null);
}));

test('sign-up: each company choice applies to a matching offer, and nothing is left behind when refused', () => withServer(async ({ platform, fleet, signUp }) => {
  const before = platform.drivers.size;
  const rent = plan(fleet, 'rent_to_drive');
  assert.equal([...fleet.plans.values()].filter((x) => x.type === 'rent_to_drive').length, 1);
  for (const [bad, code] of [
    [{ onboarding: 'rent_to_drive', ...about }, 'bad_plan'],
    [{ onboarding: 'drive_to_own', planId: rent.id, ...about }, 'bad_plan'],
    [{ onboarding: 'rent_to_drive', planId: rent.id, vehicleId: freeCar(fleet).id, ...about, acceptTerms: false }, 'terms'],
    [{ onboarding: 'rent_to_drive', planId: rent.id, vehicleId: freeCar(fleet).id, ...about, guarantorName: ' ' }, 'missing_field'],
    [{ onboarding: 'rent_to_drive', planId: rent.id, vehicleId: freeCar(fleet).id, ...about, yearsDriving: '' }, 'missing_field'],
    [{ onboarding: 'rent_to_drive', planId: rent.id, ...about }, 'bad_vehicle'],
    [{ onboarding: 'boat' }, 'bad_type'],
  ]) assert.equal((await signUp(bad)).data.error.code, code);
  assert.equal(platform.drivers.size, before);

  for (const [onboarding, type] of [['company_car', 'commission'], ['drive_to_own', 'drive_to_own'], ['rent_to_drive', 'rent_to_drive']]) {
    const made = await signUp({ onboarding, planId: plan(fleet, type).id, vehicleId: freeCar(fleet).id, ...about, plate: 'IGNORED' });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const d = driverOf(platform);
    assert.equal(d.hasVehicle, false);
    assert.equal(d.plate, '');
    assert.equal(d.onboarding.guarantorPhone, '+2348035550101');
    assert.ok([...fleet.applications.values()].some((a) => a.driverId === d.id && a.terms.type === type));
  }
}));

test('sign-up: rent to drive runs through approval, a car and its papers', () => withServer(async ({ platform, fleet, company, call, signUp, approve }) => {
  const made = await signUp({ onboarding: 'rent_to_drive', planId: plan(fleet, 'rent_to_drive').id, vehicleId: freeCar(fleet).id, ...about });
  const d = driverOf(platform);
  const state = async () => (await call('GET', '/v1/drivers/me/state', null, made.driverToken)).data.signUp;
  let now = await state();
  assert.equal(now.steps.length, 4);
  assert.match(now.steps[2].label, /₦50,000 deposit/);
  assert.match(now.steps[2].note, /Waiting for Demo Motors/);

  approve(d.id, ['licence', 'nin_slip', 'selfie']); // no car papers asked for yet
  fleet.review('driver', d.id, true);
  const [application] = [...fleet.applications.values()].filter((a) => a.driverId === d.id);
  const car = [...fleet.vehicles.values()].find((v) => v.companyId === company.id && v.status === 'AVAILABLE');
  fleet.decide(company.id, application.id, { approve: true, vehicleId: car.id });
  now = await state();
  assert.deepEqual(now.steps.map((x) => x.done), [true, true, true, false]);
  approve(d.id, ['vehicle_papers', 'insurance']);
  assert.equal(await state(), null);
}));

test('sign-up: a refused applicant is told to choose again, and can switch to their own car', () => withServer(async ({ platform, fleet, company, call, signUp }) => {
  const made = await signUp({ onboarding: 'drive_to_own', planId: plan(fleet, 'drive_to_own').id, vehicleId: freeCar(fleet).id, ...about });
  const [application] = fleet.applications.values();
  fleet.decide(company.id, application.id, { approve: false });
  const state = async () => (await call('GET', '/v1/drivers/me/state', null, made.driverToken)).data.signUp;
  assert.match((await state()).steps[2].note, /Choose another offer/);
  await call('POST', '/v1/me/vehicle', { plate: 'OW-1', vehicleClass: 'economy' }, made.driverToken);
  assert.equal((await state()).kind, 'own');
  assert.equal(driverOf(platform).onboarding.guarantorName, undefined);
}));

test('cars on offer: owner named, no plate; photos and video only from the owner', () => withServer(async ({ platform, fleet, company, call, signUp }) => {
  const car = freeCar(fleet);
  const { signupToken } = await signUp({ onboarding: 'boat' }); // refused, so still choosing
  const list = (await call('GET', '/v1/onboarding/cars', null, signupToken)).data;
  assert.equal(list.cars[0].companyName, company.name);
  assert.equal(list.cars[0].plate, undefined);

  let n = 0;
  const save = (mime) => () => ({ id: `m${++n}`, mime });
  for (let i = 0; i < 4; i++) fleet.addVehicleMedia(company.id, car.id, save('image/jpeg'));
  assert.throws(() => fleet.addVehicleMedia(company.id, car.id, save('image/jpeg')), (e) => e.code === 'too_many');
  fleet.addVehicleMedia(company.id, car.id, save('video/mp4'));
  assert.throws(() => fleet.addVehicleMedia(company.id, car.id, save('video/mp4')), (e) => e.code === 'too_many');
  assert.throws(() => fleet.addVehicleMedia('another-company', car.id, save('image/jpeg')));
  fleet.removeVehicleMedia(company.id, car.id, 'm1');
  assert.equal(freeCar(fleet).media.length, 4);
  assert.equal(platform.drivers.size, 0);
}));

test('cars on offer: an upload is checked by its contents and served to a driver choosing', () => withServer(async ({ fleet, documents, company, signUp, base }) => {
  const car = freeCar(fleet);
  const item = fleet.addVehicleMedia(company.id, car.id, () => documents.saveCarMedia(company.id, JPG));
  assert.throws(() => documents.saveCarMedia(company.id, Buffer.from('not a picture')), (e) => e.code === 'bad_file');
  const { signupToken } = await signUp({ onboarding: 'boat' });
  const get = (token) => fetch(`${base()}/v1/vehicles/${car.id}/media/${item.id}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const res = await get(signupToken);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPG);
  assert.equal((await get()).status, 401);
}));

test('sign-up: a driver’s own car video is a document that must really be a video', () => withServer(async ({ platform, documents, signUp }) => {
  await signUp({ onboarding: 'own', plate: 'MU-9', make: 'Toyota', model: 'Corolla', color: 'Silver' });
  const d = driverOf(platform);
  const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
  assert.equal(documents.upload('driver', d.id, { type: 'vehicle_video' }, webm).mime, 'video/webm');
  assert.throws(() => documents.upload('driver', d.id, { type: 'vehicle_video' }, JPG), (e) => e.code === 'bad_file');
  documents.removeVehicleDocs(d.id);
  assert.equal(documents.status('driver', d.id).find((x) => x.type === 'vehicle_video').status, 'MISSING');
}));

test('a driver sees the passenger’s first name and rating before answering, and nothing more', () => withServer(async ({ platform, call, signUp, approve }) => {
  const made = await signUp({ onboarding: 'own', plate: 'MU-1', make: 'Toyota', model: 'Corolla', color: 'Silver' });
  const d = driverOf(platform);
  approve(d.id, ['licence', 'nin_slip', 'selfie', 'vehicle_papers', 'insurance']);
  d.verified = true;
  const { demoCode } = (await call('POST', '/v1/auth/start', { role: 'rider', phone: '08030007777' })).data;
  const rider = (await call('POST', '/v1/auth/verify', { role: 'rider', phone: '08030007777', code: demoCode })).data.token;
  await call('POST', '/v1/me/profile', { name: 'Bola Eze', emergencyName: 'Ada', emergencyPhone: '08030007778' }, rider);
  const at = { lat: 9.0765, lng: 7.4694, label: 'Wuse 2' };
  platform.setPresence(d.id, { online: true, location: at });
  const riderId = rider.split('.')[1];
  const book = (key) => {
    const q = platform.quote(riderId, { pickup: at, dropoff: { lat: 9.0563, lng: 7.4985, label: 'CBD' } });
    return platform.createOrder(riderId, { quoteId: q.id, optionId: q.options.find((o) => o.available).optionId, payment: 'cash' }, key);
  };
  const state = async () => (await call('GET', '/v1/drivers/me/state', null, made.driverToken)).data;
  const one = book('one');
  const { offer } = await state();
  assert.deepEqual(offer.passenger, { name: 'Bola', rating: null }, 'no made-up rating for a new passenger');
  for (const secret of ['Eze', '3030007777', '3030007778']) assert.ok(!JSON.stringify(offer).includes(secret), secret);
  platform.respond(d.id, one.id, true);
  assert.equal((await state()).trip.passenger.name, 'Bola');
  platform.arrived(d.id, one.id);
  platform.start(d.id, one.id, one.pin);
  platform.complete(d.id, one.id);
  assert.equal((await call('POST', `/v1/me/trips/${one.id}/rate`, { stars: 2 }, made.driverToken)).status, 200);
  book('two');
  assert.equal((await state()).offer.passenger.rating, 4.3);
}));
