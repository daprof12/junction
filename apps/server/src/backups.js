// A daily copy of the database, kept beside it for two weeks. It saves us from a mistake or a
// damaged file, not from losing the computer: production must also copy these somewhere else.
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const KEEP = 14;
const NAME = /^junction-(\d{4}-\d{2}-\d{2})-(\d{6})\.db$/; // only files we made ourselves are ever removed

export function createBackups(dir, store, now = () => Date.now()) {
  const files = () => {
    try {
      return readdirSync(dir).filter((f) => NAME.test(f)).sort().reverse();
    } catch {
      return [];
    }
  };
  const view = (name) => {
    const { size, mtimeMs } = statSync(join(dir, name));
    return { name, size, at: mtimeMs };
  };
  function make() {
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(now() + 3_600_000).toISOString();
    const name = `junction-${stamp.slice(0, 10)}-${stamp.slice(11, 19).replaceAll(':', '')}.db`;
    if (!files().includes(name)) store.copyTo(join(dir, name));
    for (const old of files().slice(KEEP)) rmSync(join(dir, old), { force: true });
    return view(name);
  }
  return {
    make,
    list: () => files().map(view),
    // Called now and then: one copy each Nigerian day.
    daily() {
      const today = new Date(now() + 3_600_000).toISOString().slice(0, 10);
      if (!files().some((f) => f.startsWith(`junction-${today}`))) make();
    },
  };
}
