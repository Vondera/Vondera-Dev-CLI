import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { json } from 'node:stream/consumers';

// Installs come straight from the main branch, so its package.json is the newest version there is.
const LATEST_URL = 'https://raw.githubusercontent.com/Vondera/Vondera-Dev-CLI/main/package.json';
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 1500;

// Not fetch: an aborted fetch keeps connecting in the background, which held the terminal for 10 seconds on a blocked network.
async function askGitHub() {
  const res = await new Promise((resolve, reject) => {
    https.get(LATEST_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) }, resolve).on('error', reject);
  });
  return (await json(res)).version;
}

/**
 * One line saying a newer CLI is out, or null. Asks GitHub at most once a day and remembers the answer
 * in update-check.json. Never throws: a failed check must not get in the way of the command.
 */
export async function updateNotice({ configDir }, version, { ask = askGitHub, now = Date.now() } = {}) {
  try {
    const file = path.join(configDir, 'update-check.json');
    let saved = {};
    try {
      saved = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
    } catch { /* first check, or an unreadable file: ask again */ }

    let { latest } = saved;
    if (!(Math.abs(now - saved.checkedAt) < DAY_MS)) {
      try {
        latest = await ask();
      } catch { /* offline: keep the last answer */ }
      // Saved after a failure too, so being offline costs one wait a day and not one per command.
      fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify({ checkedAt: now, latest }));
    }

    // Remote text going to a terminal: print nothing but a plain version number.
    if (!/^\d+\.\d+\.\d+$/.test(latest) || latest.localeCompare(version, 'en', { numeric: true }) <= 0) return null;
    return `Update available: ${version} → ${latest}. Run \`npm install -g github:Vondera/Vondera-Dev-CLI\``;
  } catch {
    return null;
  }
}
