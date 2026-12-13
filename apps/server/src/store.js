// Saves everything to one JSON file so records survive a restart. Prototype only: the file
// holds personal data in plain text. Production uses a database (docs/07-TDD.md).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const VERSION = 1;
// `data.managed` already holds the companies managed here, so the fleet team's records need their own name.
const SAVED_AS = { managed: 'managedFleet' };
const encode = (key, value) => (value instanceof Map ? { $map: [...value] } : value instanceof Set ? { $set: [...value] } : value);
const decode = (key, value) => (value?.$map ? new Map(value.$map) : value?.$set ? new Set(value.$set) : value);

const FIELDS = {
  platform: ['drivers', 'orders', 'idem', 'ledger', 'incidents', 'tariff', 'partnerSettings'],
  fleet: ['companies', 'vehicles', 'plans', 'applications', 'contracts', 'tickets', 'notes', 'audit', 'activity'],
  campaigns: ['all', 'progress', 'awards'],
  accounts: ['accounts', 'deleted'],
  documents: ['items'],
  trips: ['disputes'],
  pool: ['groups', 'avoid'],
  hub: ['events', 'seq'],
  managed: ['agreements', 'vendors', 'policies', 'claims', 'jobs', 'bills', 'reports', 'payouts', 'receipts'],
};

export function createStore(file, parts) {
  let last = '';
  return {
    // Returns false when there is nothing saved yet. A damaged file stops the server
    // instead of being overwritten with empty data.
    load() {
      if (!existsSync(file)) return false;
      const data = JSON.parse(readFileSync(file, 'utf8'), decode);
      if (data.version !== VERSION) throw new Error(`Unsupported data file version in ${file}`);
      for (const [name, fields] of Object.entries(FIELDS)) {
        if (!parts[name]) continue;
        const saved = data[SAVED_AS[name] ?? name];
        for (const field of fields) if (saved?.[field] !== undefined) parts[name][field] = saved[field];
      }
      // Only companies managed here are saved; connected partners and their secrets come from configuration.
      Object.assign(parts.platform.partners, data.managed);
      return true;
    },
    save() {
      const data = { version: VERSION };
      for (const [name, fields] of Object.entries(FIELDS)) {
        if (!parts[name]) continue;
        data[SAVED_AS[name] ?? name] = Object.fromEntries(fields.map((field) => [field, parts[name][field]]));
      }
      data.managed = Object.fromEntries(Object.entries(parts.platform.partners).filter(([, p]) => p.managed));
      const json = JSON.stringify(data, encode);
      if (json === last) return;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, json);
      renameSync(`${file}.tmp`, file);
      last = json;
    },
  };
}
