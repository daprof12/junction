import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandOf, companyBrand, HOUSE } from '../src/brands.js';
import { Platform } from '../src/platform.js';
import { demoPartners, seedBots } from '../src/demo.js';

const none = { managed: { isManagedDriver: () => false }, fleet: { activeContract: () => null, companies: new Map() }, platform: { partners: { citycab: { name: 'CityCab (demo)', brand: { color: '#f2c014' } } } } };

test('managed and dealer cars wear our brand, fleet companies their own, own cars none', () => {
  assert.equal(brandOf({ id: 'a' }, { ...none, managed: { isManagedDriver: () => true } }), HOUSE);
  assert.equal(companyBrand({ id: 'd', type: 'dealer', name: 'Demo Motors' }), HOUSE);
  assert.deepEqual(brandOf({ id: 'b', partnerId: 'citycab' }, none), { name: 'CityCab (demo)', color: '#f2c014', letters: 'C' });
  assert.equal(brandOf({ id: 'c', partnerId: null }, none), null);
  assert.equal(brandOf({ id: 'e', partnerId: 'citycab', onboarding: { kind: 'own' } }, none), null);
  const own = companyBrand({ id: 'z', type: 'fleet_owner', name: 'Zuma Fleet', brand: { color: '#112233', logo: { id: 'x1' } } });
  assert.deepEqual(own, { name: 'Zuma Fleet', color: '#112233', letters: 'ZF', logo: '/v1/brands/z/logo?v=x1' });
});

test('the car tapped on the map is asked first, even when another is nearer', () => {
  const platform = new Platform({ partners: demoPartners() });
  const near = seedBots(platform).find((d) => d.plate === 'ABJ-505-EV');
  const far = platform.addDriver({ name: 'Far', plate: 'FAR-1', verified: true, bot: true });
  platform.setPresence(far.id, { online: true, location: { lat: near.location.lat + 0.02, lng: near.location.lng } });
  const trip = { pickup: { ...near.location }, dropoff: { lat: near.location.lat - 0.05, lng: near.location.lng } };
  const quote = platform.quote('rider', trip);
  const order = platform.createOrder('rider', { quoteId: quote.id, optionId: 'economy:any', carRef: far.mapRef }, 'k1');
  assert.equal(order.offer.driverId, far.id);
});

test('a car that cannot take the trip is refused, not swapped quietly', () => {
  const platform = new Platform({ partners: demoPartners() });
  const bots = seedBots(platform);
  const keke = bots.find((d) => d.vehicleClass === 'keke');
  const quote = platform.quote('rider', { pickup: { ...keke.location }, dropoff: { lat: keke.location.lat - 0.05, lng: keke.location.lng } });
  assert.throws(() => platform.createOrder('rider', { quoteId: quote.id, optionId: 'economy:any', carRef: keke.mapRef }, 'k2'), { code: 'car_gone' });
});
