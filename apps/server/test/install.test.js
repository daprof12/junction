// Each app can be put on a phone's home screen, and works out what to show without a connection.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Platform } from '../src/platform.js';
import { createApp } from '../src/server.js';

const web = (name) => readFileSync(new URL(`../../web/${name}`, import.meta.url), 'utf8');

test('every app has what a phone needs to install it, at the size it says', async () => {
  const server = createApp({ platform: new Platform(), adminKey: 'k' });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const get = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);
  try {
    for (const app of ['rider', 'driver', 'company', 'admin']) {
      assert.match(web(`${app}.html`), new RegExp(`rel="manifest" href="/${app}.webmanifest"`));
      const res = await get(`/${app}.webmanifest`);
      assert.match(res.headers.get('content-type'), /^application\/manifest\+json/);
      const manifest = await res.json();
      assert.deepEqual([manifest.id, manifest.start_url, manifest.scope, manifest.display], [`/${app}`, `/${app}`, `/${app}`, 'standalone']);
      for (const { src, sizes } of [...manifest.icons, { src: `/icons/${app}-apple.png`, sizes: '180x180' }]) {
        const icon = await get(src);
        assert.equal(icon.headers.get('content-type'), 'image/png', src);
        const bytes = Buffer.from(await icon.arrayBuffer());
        assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes, src);
      }
    }
    for (const path of ['/offline', '/offline.js', '/install.js', '/icons/badge.png']) assert.equal((await get(path)).status, 200, path);
  } finally {
    server.close();
  }
});

test('without a connection a page gives the offline screen, and personal data is never kept', async () => {
  const heard = {};
  const box = new Map([['/offline', 'offline page'], ['/styles.css', 'old styles']]);
  const self = { location: { origin: 'https://junction.test' }, addEventListener: (name, run) => { heard[name] = run; } };
  const caches = { open: async () => ({ match: async (path) => box.get(path), put: async (path, value) => box.set(path, value) }) };
  const down = async () => { throw new TypeError('offline'); };
  new Function('self', 'caches', 'fetch', web('sw.js'))(self, caches, down);
  const ask = (path, mode = 'cors', method = 'GET') => {
    let answer;
    heard.fetch({ request: { url: `https://junction.test${path}`, mode, method }, respondWith: (p) => { answer = p; }, waitUntil() {} });
    return answer;
  };
  assert.equal(await ask('/driver', 'navigate'), 'offline page');
  assert.equal(await ask('/styles.css'), 'old styles');
  assert.equal(ask('/v1/me'), undefined, 'the worker leaves personal data alone');
  assert.equal(ask('/v1/orders', 'cors', 'POST'), undefined);
  assert.equal(box.size, 2);
});
