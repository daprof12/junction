import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Platform } from '../src/platform.js';
import { Fleet } from '../src/fleet.js';
import { Wallet } from '../src/wallet.js';
import { namesMatch } from '../src/identity.js';
import { demoPartners } from '../src/demo.js';

const pickup = { lat: 9.079, lng: 7.47 };
const dropoff = { lat: 9.0, lng: 7.27 };

// Identity checked, PIN chosen and a bank account saved, ready to withdraw.
function ready(wallet, kind, id, name = 'Ada Obi') {
  wallet.submitIdentity(kind, id, { name, nin: '12345678901' });
  wallet.decideIdentity(`${kind}:${id}`, { approve: true }, 'Vera');
  wallet.createPin(kind, id, '4826');
  wallet.saveBank(kind, id, { accountName: name, bankName: 'GTB', last4: '0001', payTo: `${name} · GTB 0000000001` });
}

function setup() {
  let now = Date.parse('2026-12-14T10:00:00Z');
  const platform = new Platform({ partners: demoPartners(), now: () => now });
  const fleet = new Fleet(platform);
  const wallet = new Wallet(platform, fleet);
  const driver = (plate, lng = 7.47) => {
    const d = platform.addDriver({ name: plate, plate, verified: true });
    platform.setPresence(d.id, { online: true, location: { lat: 9.079, lng } });
    return d;
  };
  let n = 0;
  const book = () => {
    const q = platform.quote('r1', { pickup, dropoff });
    return platform.createOrder('r1', { quoteId: q.id, optionId: 'economy:any' }, `w${n++}`);
  };
  const finish = (order) => {
    const id = order.offer.driverId;
    platform.respond(id, order.id, true);
    platform.arrived(id, order.id);
    platform.start(id, order.id, order.pin);
    platform.complete(id, order.id);
    return order;
  };
  return { platform, fleet, wallet, driver, book, finish, wait: (ms) => (now += ms) };
}

test('trip fees are owed until a payment is entered, once per bank reference', () => {
  const { wallet, driver, book, finish } = setup();
  const d = driver('W-1');
  const order = finish(book());
  const fees = order.fareKobo - order.split.driverNet;
  assert.equal(wallet.balance('driver', d.id), -fees);
  wallet.payment('driver', d.id, { amountKobo: fees, ref: 'BANK-1' }, { id: 'f', name: 'Femi' });
  assert.equal(wallet.balance('driver', d.id), 0);
  assert.throws(() => wallet.payment('driver', d.id, { amountKobo: 100, ref: 'BANK-1' }, { id: 'f', name: 'Femi' }), { code: 'duplicate' });
  assert.throws(() => wallet.payment('driver', d.id, { amountKobo: -100, ref: 'BANK-2' }, { id: 'f', name: 'Femi' }), { code: 'bad_amount' });
  assert.equal(wallet.statement('driver', d.id).lines.length, 2);
});

test('a driver over the debt limit cannot go online until some is paid', () => {
  const { platform, wallet, driver, book, finish } = setup();
  const d = driver('W-2');
  finish(book());
  platform.setPresence(d.id, { online: false });
  wallet.configure({ limitKobo: 100, companyFeeBps: 500 });
  assert.throws(() => platform.setPresence(d.id, { online: true }), { code: 'blocked' });
  wallet.payment('driver', d.id, { amountKobo: -wallet.balance('driver', d.id), ref: 'BANK-3' }, { id: 'f', name: 'Femi' });
  platform.setPresence(d.id, { online: true });
});

test('a withdrawal cannot exceed the balance and is paid once', () => {
  const { wallet, driver } = setup();
  const d = driver('W-3');
  ready(wallet, 'driver', d.id);
  const take = (amountKobo) => wallet.withdraw('driver', d.id, { amountKobo, pin: '4826' });
  assert.throws(() => take(10_000), { code: 'insufficient' });
  assert.throws(() => wallet.adjust('driver', d.id, { amountKobo: 50_000, direction: 'add' }, { id: 'f', name: 'Femi' }), { code: 'missing_field' });
  wallet.adjust('driver', d.id, { amountKobo: 50_000, direction: 'add', note: 'Airport bonus' }, { id: 'f', name: 'Femi' });
  const w = take(50_000);
  assert.throws(() => take(10_000), { code: 'insufficient' });
  wallet.decide(w.id, { approve: true, ref: 'BANK-4' }, { id: 'f', name: 'Femi' });
  assert.throws(() => wallet.decide(w.id, { approve: true, ref: 'BANK-5' }, { id: 'f', name: 'Femi' }), { code: 'bad_state' });
  assert.equal(wallet.balance('driver', d.id), 0);
});

test('operations can move a trip to another driver, who still has to accept it', () => {
  const { platform, driver, book } = setup();
  const near = driver('A-1');
  const far = driver('A-2', 7.49);
  const order = book();
  platform.respond(order.offer.driverId, order.id, true);
  assert.equal(order.driverId, near.id);
  assert.deepEqual(platform.assignable(order.id).map((c) => c.driver.id), [far.id]);
  platform.assign(order.id, far.id);
  assert.equal(order.state, 'SEARCHING');
  assert.equal(order.driverId, null);
  assert.equal(order.offer.driverId, far.id);
  assert.equal(platform.drivers.get(near.id).lock, null);
  platform.respond(far.id, order.id, true);
  assert.equal(order.driverId, far.id);
  assert.throws(() => platform.assign(order.id, far.id), { code: 'not_available' });
});

test('a company sees only trips its drivers made while holding its cars', () => {
  const { platform, fleet, driver, book, finish } = setup();
  const company = fleet.registerCompany({ type: 'fleet', name: 'Zuma', regNo: 'RC9', contactName: 'Z', phone: '+2348030000077' });
  const d = driver('C-1');
  finish(book());
  assert.deepEqual(fleet.orders(company.id), []);
  fleet.contracts.set('c1', { id: 'c1', companyId: company.id, driverId: d.id, vehicleId: 'v1', startedAt: platform.now() - 1, endedAt: null });
  const [row] = fleet.orders(company.id);
  assert.equal(row.driverName, 'C-1');
  assert.equal(row.pickup, undefined);
  // The area at most, never the address the passenger typed.
  fleet.areaOf = () => 'Wuse 2';
  const shown = fleet.orders(company.id)[0];
  assert.deepEqual([row.from, shown.from, shown.to], ['Area not known', 'Wuse 2', 'Wuse 2']);
});

const walletRide = (platform, rider = 'r1', key = 'x') => {
  const q = platform.quote(rider, { pickup, dropoff });
  return platform.createOrder(rider, { quoteId: q.id, optionId: 'economy:any', payment: 'wallet' }, key);
};

test('money added counts only once finance has seen it, and a wallet ride needs enough of it', () => {
  const { platform, wallet, driver, finish } = setup();
  const d = driver('R-1');
  const top = wallet.topUp('rider', 'r1', { amountKobo: 1_000_000, ref: 'TRF-1' });
  assert.equal(wallet.balance('rider', 'r1'), 0);
  assert.throws(() => walletRide(platform), { code: 'insufficient' });
  wallet.decide(top.id, { approve: true }, { id: 'f', name: 'Femi' });
  const order = walletRide(platform);
  assert.equal(wallet.available('rider', 'r1'), 1_000_000 - order.fareKobo, 'held while riding');
  ready(wallet, 'rider', 'r1');
  assert.throws(() => wallet.withdraw('rider', 'r1', { amountKobo: 1_000_000, pin: '4826' }), { code: 'insufficient' });
  finish(order);
  assert.equal(wallet.balance('rider', 'r1'), 1_000_000 - order.fareKobo);
  assert.equal(wallet.balance('driver', d.id), order.split.driverNet, 'the driver is paid the fare less our commission');
  const back = wallet.withdraw('rider', 'r1', { amountKobo: wallet.balance('rider', 'r1'), pin: '4826' });
  wallet.decide(back.id, { approve: false }, { id: 'f', name: 'Femi' });
  assert.equal(wallet.balance('rider', 'r1'), 1_000_000 - order.fareKobo, 'turned down: the money comes back');
});

test('our commission is taken from the car owner share, collected from wallet fares', () => {
  const { platform, fleet, wallet, driver, finish } = setup();
  const company = fleet.registerCompany({ type: 'private_owner', name: 'Ada Obi', phone: '+2348030000055' });
  const d = driver('R-2');
  fleet.vehicles.set('v1', { id: 'v1', companyId: company.id, plate: 'R-2' });
  fleet.contracts.set('c1', { id: 'c1', companyId: company.id, driverId: d.id, vehicleId: 'v1', status: 'ACTIVE', startedAt: platform.now() - 1, endedAt: null, paidKobo: 0, commissionKobo: 0, payments: [], terms: { type: 'commission', commissionBps: 2000 } });
  wallet.payment('rider', 'r1', { amountKobo: 1_000_000, ref: 'TRF-2' }, { id: 'f', name: 'Femi' });
  const order = finish(walletRide(platform));
  const share = Math.floor(order.fareKobo * 0.2);
  const ourCut = Math.floor(share * 0.05);
  assert.equal(wallet.balance('company', company.id), share - ourCut);
  assert.equal(wallet.balance('driver', d.id), order.split.driverNet - share);
  assert.equal(fleet.contracts.get('c1').paidKobo, share, 'the driver owes the company nothing for it');
  assert.equal(wallet.earned().companiesKobo, ourCut);

  wallet.configure({ limitKobo: 0, companyFeeBps: 1000 });
  assert.equal(wallet.balance('company', company.id), share - ourCut, 'a new rate does not change past trips');
  fleet.recordPayment(company.id, 'c1', { amountKobo: 50_000, ref: 'RENT-1' });
  assert.equal(wallet.balance('company', company.id), share - ourCut - 5_000);
});

test('money is only paid to an account in the name on the NIN', () => {
  assert.ok(namesMatch('Ada Chioma Obi', 'OBI ADA'));
  assert.ok(namesMatch('Ada Obi', 'OBI, ADA CHIOMA'));
  assert.ok(!namesMatch('Ada Obi', 'Ada Eze'));
  assert.ok(!namesMatch('Ada Obi', 'Ada'));
  assert.ok(namesMatch('Zuma Cabs Ltd', 'ZUMA CABS LIMITED', { business: true }));
  assert.ok(!namesMatch('Zuma Cabs', 'Zuma', { business: true }));

  const { wallet } = setup();
  const account = { accountName: 'ADA OBI', bankName: 'GTB', last4: '0001', payTo: 'x' };
  assert.throws(() => wallet.saveBank('rider', 'r1', account), { code: 'no_identity' });
  wallet.submitIdentity('rider', 'r1', { name: 'Ada Obi', nin: '12345678901' });
  assert.ok(!JSON.stringify([...wallet.identities.values()]).includes('12345678901'), 'the full NIN is not kept');
  assert.throws(() => wallet.saveBank('rider', 'r1', account), { code: 'no_identity' }, 'not until a person has checked it');
  wallet.decideIdentity('rider:r1', { approve: true }, 'Vera');
  assert.throws(() => wallet.saveBank('rider', 'r1', { ...account, accountName: 'CHIDI EZE' }), { code: 'name_mismatch' });
  wallet.saveBank('rider', 'r1', account);
  wallet.submitIdentity('rider', 'r1', { name: 'Chidi Eze', nin: '12345678901' });
  assert.equal(wallet.bankOf('rider', 'r1', false), null, 'a new name needs a new account');
});

test('a wallet PIN locks after five wrong tries', () => {
  const { wallet, wait } = setup();
  assert.throws(() => wallet.createPin('rider', 'r1', '1234'), { code: 'weak_pin' });
  wallet.createPin('rider', 'r1', '4826');
  assert.throws(() => wallet.createPin('rider', 'r1', '9999'), { code: 'has_pin' });
  for (let i = 0; i < 5; i++) assert.throws(() => wallet.confirmPin('rider', 'r1', '0000'), { code: 'wrong_pin' });
  assert.throws(() => wallet.confirmPin('rider', 'r1', '4826'), { code: 'pin_locked' });
  wait(31 * 60_000);
  wallet.confirmPin('rider', 'r1', '4826');
});

