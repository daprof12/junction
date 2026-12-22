// Saves records to an SQLite database: one table per kind of record, one row per record.
// Every save is a single transaction, so a crash leaves the last complete save in place.
// The app still works from memory, so only one server can use a database, and the file
// holds personal data in plain text. Production moves to PostgreSQL (docs/06-architecture.md).
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = 1;
const encode = (key, value) => (value instanceof Map ? { $map: [...value] } : value instanceof Set ? { $set: [...value] } : value);
const decode = (key, value) => (value?.$map ? new Map(value.$map) : value?.$set ? new Set(value.$set) : value);
const toJson = (value) => JSON.stringify(value, encode) ?? 'null';
const fromJson = (text) => JSON.parse(text, decode);

const FIELDS = {
  platform: ['drivers', 'orders', 'idem', 'ledger', 'incidents', 'tariff', 'partnerSettings'],
  fleet: ['companies', 'vehicles', 'plans', 'applications', 'contracts', 'tickets', 'faults', 'disagreements', 'notes', 'audit', 'activity'],
  campaigns: ['all', 'progress', 'awards'],
  accounts: ['accounts', 'deleted', 'ended', 'endedAll'],
  documents: ['items', 'media', 'avatars'],
  trips: ['disputes'],
  pool: ['groups', 'avoid'],
  hub: ['events', 'seq'],
  messaging: ['messages', 'subs', 'vapid'],
  managed: ['agreements', 'vendors', 'policies', 'claims', 'jobs', 'bills', 'reports', 'payouts', 'receipts', 'settings'],
  staff: ['members', 'suspensions', 'roles', 'profiles'],
  integrations: ['apps', 'events', 'seq'],
  wallet: ['entries', 'settings', 'banks', 'identities', 'pins'],
  settings: ['saved', 'changed'],
};
// Companies managed here. Connected partners and their secrets come from configuration.
const COMPANIES = 'managed_companies';

// A map, set or list is stored row by row. Anything else is one value.
function rowsOf(value) {
  if (value instanceof Map) return { kind: 'map', rows: new Map([...value].map(([k, v]) => [toJson(k), toJson(v)])) };
  if (value instanceof Set) return { kind: 'set', rows: new Map([...value].map((v) => [toJson(v), toJson(v)])) };
  if (Array.isArray(value)) return { kind: 'list', rows: new Map(value.map((v, i) => [String(i), toJson(v)])) };
  return { kind: 'value', rows: new Map([['value', toJson(value)]]) };
}

function open(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version !== 0 && version !== SCHEMA) throw new Error(`Unsupported database version in ${file}`);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 2000');
    db.exec('CREATE TABLE IF NOT EXISTS collections (name TEXT PRIMARY KEY, kind TEXT NOT NULL)');
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

export function createStore(path, parts) {
  // A path ending .json is where earlier versions kept everything; it is imported once.
  const file = path.replace(/\.json$/, '.db');
  const legacy = `${file.replace(/\.db$/, '')}.json`;
  // A damaged database throws here, which stops the server instead of starting it empty.
  const db = open(file);
  // What the database already holds, so a save writes only what changed.
  let held = new Map();

  const read = (table) => new Map(db.prepare(`SELECT key, value FROM "${table}" ORDER BY rowid`).all().map((r) => [r.key, r.value]));
  const kindOf = (table) => db.prepare('SELECT kind FROM collections WHERE name = ?').get(table)?.kind;

  function load(table) {
    const kind = kindOf(table);
    if (!kind) return undefined;
    const rows = read(table);
    held.set(table, { kind, rows });
    if (kind === 'map') return new Map([...rows].map(([k, v]) => [fromJson(k), fromJson(v)]));
    if (kind === 'set') return new Set([...rows.values()].map(fromJson));
    if (kind === 'list') return [...rows].sort((a, b) => a[0] - b[0]).map(([, v]) => fromJson(v));
    return fromJson(rows.get('value'));
  }

  function write(table, value, next) {
    const { kind, rows } = rowsOf(value);
    let before = held.get(table);
    if (!before) {
      db.exec(`CREATE TABLE IF NOT EXISTS "${table}" (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
      before = { kind: kindOf(table), rows: read(table) };
    }
    if (before.kind !== kind) db.prepare('INSERT INTO collections (name, kind) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET kind = excluded.kind').run(table, kind);
    // An upsert keeps a record's row, so records come back in the order they were added.
    const put = db.prepare(`INSERT INTO "${table}" (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
    for (const [key, json] of rows) if (before.rows.get(key) !== json) put.run(key, json);
    const drop = db.prepare(`DELETE FROM "${table}" WHERE key = ?`);
    for (const key of before.rows.keys()) if (!rows.has(key)) drop.run(key);
    next.set(table, { kind, rows });
  }

  function save() {
    const next = new Map();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [name, fields] of Object.entries(FIELDS)) {
        if (!parts[name]) continue;
        for (const field of fields) if (parts[name][field] !== undefined) write(`${name}_${field}`, parts[name][field], next);
      }
      write(COMPANIES, new Map(Object.entries(parts.platform.partners).filter(([, p]) => p.managed)), next);
      db.exec(`PRAGMA user_version = ${SCHEMA}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      // Tables made inside the failed transaction are gone, so read everything again next time.
      held = new Map();
      throw err;
    }
    held = next;
  }

  function restore(valueOf, companies) {
    for (const [name, fields] of Object.entries(FIELDS)) {
      if (!parts[name]) continue;
      for (const field of fields) {
        const value = valueOf(name, field);
        if (value !== undefined) parts[name][field] = value;
      }
    }
    Object.assign(parts.platform.partners, companies);
  }

  function importOld() {
    const data = fromJson(readFileSync(legacy, 'utf8'));
    if (data.version !== 1) throw new Error(`Unsupported data file version in ${legacy}`);
    // `data.managed` held the companies managed here, so the fleet team's records had their own name.
    restore((name, field) => data[name === 'managed' ? 'managedFleet' : name]?.[field], data.managed);
    save();
    // Kept as a copy, and renamed so that deleting the database does not bring old records back.
    renameSync(legacy, `${legacy}.imported`);
    console.log(`Moved the records in ${legacy} to ${file}`);
  }

  return {
    // Returns false when there is nothing saved yet.
    load() {
      if (db.prepare('PRAGMA user_version').get().user_version === 0) {
        if (!existsSync(legacy)) return false;
        importOld();
        return true;
      }
      restore((name, field) => load(`${name}_${field}`), Object.fromEntries(load(COMPANIES) ?? []));
      return true;
    },
    save,
    // A copy of everything as it is now, in a file of its own.
    copyTo(target) {
      save();
      db.prepare('VACUUM INTO ?').run(target);
    },
    close: () => db.close(),
  };
}
