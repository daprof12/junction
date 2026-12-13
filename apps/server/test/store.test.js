import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createStore } from '../src/store.js';

const empty = () => ({
  platform: { drivers: new Map(), orders: new Map(), ledger: [], tariff: { base: 0 }, partners: {} },
  hub: { events: [], seq: 0 },
});

function inFolder(run) {
  const dir = mkdtempSync(join(tmpdir(), 'junction-db-'));
  const opened = [];
  const store = (parts, name = 'j.db') => {
    const made = createStore(join(dir, name), parts);
    opened.push(made);
    return made;
  };
  const rows = (sql) => {
    const db = new DatabaseSync(join(dir, 'j.db'));
    try {
      return db.prepare(sql).all().map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  };
  try {
    run({ dir, store, rows });
  } finally {
    for (const made of opened) made.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('database: one row per record; changes, removals and order come back', () => inFolder(({ store, rows }) => {
  const a = empty();
  a.platform.drivers.set('d2', { name: 'Bisi', excluded: new Set(['x']) }).set('d1', { name: 'Ada' });
  a.platform.ledger.push(...Array.from({ length: 12 }, (_, i) => ({ n: i })));
  a.hub.seq = 7;
  a.platform.partners = { c1: { managed: true, name: 'Lot' }, other: { secret: 'keep-out' } };
  const s = store(a);
  assert.equal(s.load(), false);
  s.save();
  assert.equal(rows('SELECT * FROM platform_drivers').length, 2);
  assert.ok(!JSON.stringify(rows('SELECT * FROM managed_companies')).includes('keep-out'));

  a.platform.drivers.get('d2').name = 'Bola';
  a.platform.drivers.delete('d1');
  a.platform.drivers.set('d3', { name: 'Chi' });
  a.platform.ledger.splice(0, 2);
  a.platform.tariff.base = 500;
  s.save();

  const b = empty();
  assert.equal(store(b).load(), true);
  assert.deepEqual([...b.platform.drivers.keys()], ['d2', 'd3']);
  assert.equal(b.platform.drivers.get('d2').name, 'Bola');
  assert.ok(b.platform.drivers.get('d2').excluded.has('x'));
  assert.deepEqual(b.platform.ledger.map((x) => x.n), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(b.platform.tariff.base, 500);
  assert.equal(b.hub.seq, 7);
  assert.equal(b.platform.partners.c1.name, 'Lot');
}));

test('database: a save that fails changes nothing, and the next one succeeds', () => inFolder(({ store }) => {
  const a = empty();
  a.platform.drivers.set('d1', { name: 'Ada' });
  const s = store(a);
  s.save();
  a.platform.drivers.get('d1').name = 'Changed';
  a.hub.seq = 1n; // cannot be written as JSON, after the drivers have been
  assert.throws(() => s.save());
  const b = empty();
  store(b).load();
  assert.equal(b.platform.drivers.get('d1').name, 'Ada');
  a.hub.seq = 2;
  s.save();
  const c = empty();
  store(c).load();
  assert.equal(c.platform.drivers.get('d1').name, 'Changed');
  assert.equal(c.hub.seq, 2);
}));

test('database: the old data file is imported once and kept under another name', () => inFolder(({ dir, store }) => {
  writeFileSync(join(dir, 'j.json'), JSON.stringify({
    version: 1,
    platform: { drivers: { $map: [['d1', { name: 'Ada', excluded: { $set: ['x'] } }]] }, ledger: [{ n: 1 }] },
    hub: { events: [], seq: 3 },
    managed: { c1: { managed: true, name: 'Lot' } },
  }));
  const a = empty();
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(store(a).load(), true);
  } finally {
    console.log = log;
  }
  assert.ok(a.platform.drivers.get('d1').excluded.has('x'));
  assert.equal(existsSync(join(dir, 'j.json')), false);
  assert.equal(existsSync(join(dir, 'j.json.imported')), true);
  const b = empty();
  assert.equal(store(b).load(), true);
  assert.equal(b.platform.drivers.get('d1').name, 'Ada');
  assert.equal(b.hub.seq, 3);
  assert.equal(b.platform.partners.c1.name, 'Lot');
}));
