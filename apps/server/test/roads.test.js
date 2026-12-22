import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { Roads, along } from '../src/roads.js';
import { mapFiles } from '../src/map-files.js';
import { PLACES, demoPartners, runBots, seedBots } from '../src/demo.js';
import { straightKm } from '../src/domain.js';
import { describe, search } from '../src/geo.js';
import { Platform } from '../src/platform.js';
import { Pool } from '../src/pool.js';
import { createApp } from '../src/server.js';

const roads = Roads.load();
const at = Object.fromEntries(PLACES.map((p) => [p.id, p]));
const long = (points) => points.slice(1).reduce((km, p, i) => km + straightKm(points[i], p), 0);

test('a route follows the streets, is as long as it is drawn, and has turns with street names', () => {
  const way = roads.route(at.wuse2, at.airport);
  assert.equal(way.real, true);
  assert.ok(way.km > straightKm(at.wuse2, at.airport) && way.km < 50);
  assert.ok(Math.abs(long(way.points) - way.km) < 0.5, `${long(way.points)} drawn, ${way.km} said`);
  assert.ok(way.points.every((p, i) => !i || straightKm(p, way.points[i - 1]) < 3), 'no jumps');
  for (const p of way.points.slice(1, -1)) assert.ok(roads.snap(p).off < 5, 'every point is on a road');
  assert.equal(way.steps[0].turn, 'start');
  assert.equal(way.steps.at(-1).turn, 'arrive');
  assert.ok(way.steps.some((s) => s.text.includes('Airport') || s.text.includes('Umaru Musa')));
  assert.ok(Math.abs(way.steps.reduce((m, s) => m + s.m, 0) / 1000 - way.km) < 0.3);
  assert.ok(way.steps.every((s) => way.points[s.at]));
});

test('any two places in the area can be reached, both ways, and one-way streets are obeyed', () => {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const spot = () => ({ lat: 8.99 + rnd() * 0.14, lng: 7.36 + rnd() * 0.18 });
  for (let i = 0; i < 120; i++) {
    const [a, b] = [spot(), spot()];
    const there = roads.route(a, b);
    assert.ok(there.real && roads.route(b, a).real);
    assert.ok(there.km + 0.001 >= straightKm(a, b), 'never shorter than a straight line');
    assert.ok(there.minutes >= 1 && Number.isFinite(there.minutes));
  }
  // Along a one-way road, going back means driving round.
  const e = roads.data.roads.findIndex((r) => r[2] === 1 && r[3] === 1 && r[5] > 900);
  const line = roads.shape(e);
  const near = (k) => roads.toPoint(line[k], line[k + 1]);
  const [from, to] = [near(0), near(line.length - 2)];
  assert.ok(roads.route(to, from).km > roads.route(from, to).km);
});

test('a place with no known roads gets the straight-line estimate', () => {
  const way = roads.route(at.wuse2, { lat: 6.5244, lng: 3.3792 });
  assert.equal(way.real, false);
  assert.ok(way.km > 500);
  assert.deepEqual(way.steps, []);
});

test('a point part of the way along is on the way', () => {
  const way = roads.route(at.jabi, at.cbd);
  assert.deepEqual(along(way.points, 0), { lat: way.points[0].lat, lng: way.points[0].lng });
  assert.ok(roads.snap(along(way.points, way.km / 2)).off < 5);
  assert.deepEqual(along(way.points, 999), way.points.at(-1));
});

test('streets, districts and landmarks can be searched, and a pin is named after its street', () => {
  assert.ok(search('shoprite', 6, roads).some((p) => p.label.startsWith('Shoprite, Wuse')));
  assert.ok(search('ahmadu bello', 6, roads).length > 2);
  assert.equal(search('banex', 6, roads)[0].id, 'banex');
  const labels = search('gwarinpa', 7, roads).map((p) => p.label);
  assert.equal(new Set(labels).size, labels.length, 'nothing twice');
  for (const p of search('garki', 7, roads)) assert.ok(p.label && Number.isFinite(p.lat) && Number.isFinite(p.lng));
  assert.match(describe(9.0766, 7.4694, roads).label, /Wuse/);
  assert.match(describe(9.0905, 7.4925, roads).label, /, |Near /);
  assert.equal(describe(6.5, 3.3, roads).inArea, false);
});

test('prices, times and the car on the public map use the streets', () => {
  const platform = new Platform({ roads });
  const d = platform.addDriver({ name: 'Ada', plate: 'A', verified: true, bot: true });
  platform.setPresence(d.id, { online: true, location: { lat: 9.07712, lng: 7.46811 } });
  const quote = platform.quote('r', { pickup: at.wuse2, dropoff: at.airport });
  assert.equal(quote.km, roads.route(at.wuse2, at.airport).km);
  assert.equal(quote.minutes, roads.route(at.wuse2, at.airport).minutes);
  const [car] = platform.availableCars();
  assert.ok(roads.snap(car).off < 3, 'shown on a road');
  assert.notEqual(car.lat, d.location.lat);
  // The rounded spot is all that decides where it is shown.
  d.location = { lat: 9.07709, lng: 7.46807 };
  assert.deepEqual(platform.availableCars()[0], car);
});

test('demo cars drive along the streets from start to finish', () => {
  let t = 1_000_000;
  const platform = new Platform({ roads, now: () => t, partners: demoPartners({}) });
  const pool = new Pool(platform, () => null);
  seedBots(platform);
  const quote = platform.quote('r', { pickup: at.wuse2, dropoff: at.cbd });
  const order = platform.createOrder('r', { quoteId: quote.id, optionId: 'economy:any' }, 'k');
  let before = null;
  for (let i = 0; i < 240 && order.state !== 'COMPLETED'; i++) {
    t += 1000;
    platform.tick();
    pool.tick();
    runBots(platform, pool);
    for (const d of platform.drivers.values()) assert.ok(roads.snap(d.location).off < 30, `${d.name} left the road`);
    const car = order.driverId && platform.drivers.get(order.driverId).location;
    if (car && before && order.state === 'IN_PROGRESS') assert.ok(straightKm(car, before) < 2);
    before = car;
  }
  assert.equal(order.state, 'COMPLETED');
});

test('passengers share only when both really use the same road', () => {
  const platform = new Platform({ roads });
  const pool = new Pool(platform, (id) => ({ name: id, verified: true }));
  const d = platform.addDriver({ name: 'Ada', plate: 'A', verified: true, bot: true });
  d.shared = true;
  platform.setPresence(d.id, { online: true, location: at.wuse2 });
  const first = pool.request('r1', { pickup: at.wuse2, dropoff: at.airport, vehicleClass: 'economy' }, 'k1');
  platform.respond(d.id, first.id, true);
  pool.tick();
  const going = (pickup, dropoff) => pool.quote('r2', { pickup, dropoff }).options.find((o) => o.vehicleClass === 'economy').carsGoingYourWay;
  const [berger, zone1] = [{ lat: 9.0655, lng: 7.4530 }, { lat: 9.0480, lng: 7.4480 }];
  assert.equal(going(berger, at.airport), 1, 'on the expressway to the airport');
  assert.equal(going(at.wuse2, at.gwarinpa), 0, 'the other way');
  assert.equal(going(at.gwarinpa, zone1), 0, 'far behind the car');
});

test('the way and the map files are served, small and without naming anyone', async () => {
  const server = createApp({ platform: new Platform({ roads }), requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ask = (body) => fetch(`${base}/v1/route`, { method: 'POST', body: JSON.stringify(body) });
    const way = await (await ask({ from: at.wuse2, to: at.cbd })).json();
    assert.ok(way.real && way.line.length > 20 && way.steps.length > 2);
    assert.equal((await ask({ from: at.wuse2 })).status, 400);
    assert.equal((await ask({ from: { lat: 'x', lng: 1 }, to: at.cbd })).status, 400);
    const res = await fetch(`${base}/map/base.json`);
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    assert.match(res.headers.get('cache-control'), /public/);
    const map = await res.json();
    assert.equal(map.credit, '© OpenStreetMap contributors');
    assert.ok(map.roads.length > 500 && map.squares.length > 50);
    assert.equal((await fetch(`${base}/map/base.json`, { headers: { 'if-none-match': res.headers.get('etag') } })).status, 304);
    assert.equal((await fetch(`${base}/map/${map.squares[0]}.json`)).status, 200);
    for (const bad of ['/map/', '/map/../server.js', '/map/9999_9999.json']) assert.equal((await fetch(base + bad)).status, 404);
    const file = mapFiles(roads).get('/map/base.json');
    assert.equal(gunzipSync(file.gzip).toString(), file.text);
    assert.ok(file.gzip.length < 120_000, 'a light download for a phone');
  } finally {
    server.close();
  }
});

test('without a street network nothing breaks', async () => {
  const server = createApp({ platform: new Platform(), requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/map/base.json`)).status, 404);
    const way = await (await fetch(`${base}/v1/route`, { method: 'POST', body: JSON.stringify({ from: at.wuse2, to: at.cbd }) })).json();
    assert.deepEqual([way.real, way.line.length, way.steps], [false, 4, []]);
  } finally {
    server.close();
  }
});
