import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Accounts } from '../src/accounts.js';
import { createMatching } from '../src/matching.js';
import { checkSignUp } from '../src/signup.js';

test('a driver without a car must say what they drive and who vouches for them', () => {
  const body = { onboarding: 'find_car', vehicleClass: 'keke', yearsDriving: 3, address: 'Wuse 2', guarantorName: 'Ada', guarantorPhone: '08030000001' };
  assert.equal(checkSignUp(null, body, '+2348030000002').onboarding.kind, 'find_car');
  assert.throws(() => checkSignUp(null, { ...body, vehicleClass: 'plane' }, '+2348030000002'), { code: 'bad_class' });
  assert.throws(() => checkSignUp(null, { ...body, guarantorName: '' }, '+2348030000002'), { code: 'missing_field' });
});

test('the desk offers a car and the driver decides', () => {
  const driver = { id: 'd1', name: 'Musa', verified: true, hasVehicle: false, vehicleClass: 'keke', onboarding: { kind: 'find_car' } };
  const applied = [];
  const plan = { id: 'p1', companyId: 'c1', title: 'Salary', type: 'salary', open: true };
  const fleet = {
    plans: new Map([['p1', plan]]),
    audit: [], notices: [], companies: new Map(), applications: new Map(), vehicles: new Map([['v1', { plate: 'ABC-1' }]]),
    openPlans: () => [plan], activeContract: () => null,
    freeCars: () => [{ id: 'v1', companyId: 'c1', companyName: 'Acme', vehicleClass: 'keke', make: 'Toyota' }],
    apply: (...args) => applied.push(args),
  };
  const platform = { drivers: new Map([['d1', driver]]), driver: () => driver, partners: {}, now: () => 1 };
  const matching = createMatching({ platform, fleet });

  assert.equal(matching.list().drivers.length, 1);
  assert.throws(() => matching.answer('d1', { accept: true }), { code: 'not_found' });
  matching.propose('d1', { vehicleId: 'v1', planId: 'p1' });
  matching.answer('d1', { accept: false });
  assert.equal(applied.length, 0);
  matching.propose('d1', { vehicleId: 'v1', planId: 'p1' });
  matching.answer('d1', { accept: true });
  assert.deepEqual(applied, [['d1', 'p1', true, 'v1']]);

  driver.onboarding = { kind: 'rent_to_drive' };
  assert.throws(() => matching.propose('d1', { vehicleId: 'v1', planId: 'p1' }), { code: 'bad_match' });
});

test('a passenger needs a name and someone else to call before booking', () => {
  const accounts = new Accounts();
  const code = accounts.start('rider', '08030000005');
  const a = accounts.verify('rider', '08030000005', code);
  assert.equal(accounts.incomplete(a.id), true);
  assert.throws(() => accounts.updateRider(a, { name: ' ' }, []), { code: 'missing_field' });
  assert.throws(() => accounts.updateRider(a, { emergencyName: 'Ada', emergencyPhone: '08030000005' }, []), { code: 'bad_phone' });
  accounts.updateRider(a, { name: 'Bola', emergencyName: 'Ada', emergencyPhone: '08030000006' }, []);
  assert.equal(accounts.incomplete(a.id), false);
});
