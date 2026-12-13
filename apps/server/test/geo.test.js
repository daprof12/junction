import test from 'node:test';
import assert from 'node:assert/strict';
import { describe, search } from '../src/geo.js';
import { createApp } from '../src/server.js';
import { Platform } from '../src/platform.js';

test('search matches the start of words, in any order, and limits results', () => {
  assert.equal(search('banex')[0].label, 'Banex Plaza, Wuse 2');
  assert.equal(search('crescent wuse amin')[0].id, 'aminu-kano');
  assert.ok(search('wuse').length <= 6);
  assert.ok(search('wuse')[0].label.startsWith('Wuse'));
  for (const nothing of ['', 'a', '  .. ', 'zzzz', 'anex', undefined]) assert.deepEqual(search(nothing), []);
});

test('the pin is named from the nearest place and kept inside the service area', () => {
  const [banex] = search('banex');
  assert.equal(describe(banex.lat, banex.lng).label, 'Banex Plaza, Wuse 2');
  assert.equal(describe(banex.lat + 0.002, banex.lng).label.startsWith('Near '), true);
  assert.equal(describe(banex.lat, banex.lng).inArea, true);
  assert.equal(describe(6.5244, 3.3792).inArea, false); // Lagos
  assert.throws(() => describe(NaN, 7), (e) => e.code === 'bad_location');
});

test('a searched place and a pinned spot can be priced', async () => {
  const platform = new Platform();
  const server = createApp({ platform, requireDocuments: false });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => (await fetch(base + path)).json();
  try {
    const [pickup] = await get('/v1/places/search?q=banex');
    const dropoff = await get('/v1/places/at?lat=9.041234&lng=7.4721');
    assert.equal((await fetch(`${base}/v1/places/at?lat=9`)).status, 400);
    const { token } = await (await fetch(`${base}/v1/sessions`, { method: 'POST', body: '{"role":"rider"}' })).json();
    const quote = await (await fetch(`${base}/v1/quotes`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ pickup, dropoff }) })).json();
    assert.equal(quote.pickup.label, 'Banex Plaza, Wuse 2');
    assert.equal(quote.dropoff.label, dropoff.label);
    assert.ok(quote.km > 1);
  } finally {
    server.close();
  }
});
