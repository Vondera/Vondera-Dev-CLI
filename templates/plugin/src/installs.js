import fs from 'node:fs';
import path from 'node:path';

// shortcut: one JSON file holds every store's tokens, fine for development and
// a single instance; move to a real database before production.
const FILE = path.resolve(process.env.INSTALLS_FILE || 'data/installs.json');

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeAll(all) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
}

export const installs = {
  get: (storeId) => readAll()[storeId] || null,
  save(storeId, install) {
    const all = readAll();
    all[storeId] = install;
    writeAll(all);
  },
  remove(storeId) {
    const all = readAll();
    delete all[storeId];
    writeAll(all);
  },
};
