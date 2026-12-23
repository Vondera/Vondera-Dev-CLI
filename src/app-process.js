import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './auth.js';
import { portOpen } from './doctor.js';

const LOCKFILES = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' };

/** In `dir`, or in a parent folder when it is part of a workspace. */
function packagesInstalled(dir) {
  if (['node_modules', '.pnp.cjs'].some((name) => fs.existsSync(path.join(dir, name)))) return true;
  const parent = path.dirname(path.resolve(dir));
  return parent !== path.resolve(dir) && packagesInstalled(parent);
}

/**
 * Runs the project's own `dev` script and waits until it listens on `port`.
 * Answers null, and starts nothing, when something already listens there or the project has no `dev` script.
 * @returns {Promise<{ stop: () => void, exited: Promise<void> } | null>}
 */
export async function startApp({ dir, port, log = console.log, timeoutMs = 60_000 }, { spawnImpl = spawn, isOpen = portOpen, env = process.env } = {}) {
  // The marker: a `dev` script that itself runs `vondera dev` would start the two forever.
  if (!dir || env.VONDERA_DEV) return null;
  if (await isOpen(port)) {
    log(`Port ${port} is already in use: connecting to what runs there. If that is not this app, stop it or pass --port <n>.`);
    return null;
  }
  let script;
  try { script = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).scripts?.dev; } catch { return null; }
  if (!script) return null;

  const has = (name) => fs.existsSync(path.join(dir, name));
  const manager = Object.entries(LOCKFILES).find(([file]) => has(file))?.[1] || 'npm';
  // Said before starting: a dev script that restarts on save stays alive after a crash, so we would wait for nothing.
  if (!packagesInstalled(dir)) throw new CliError(`Your app's packages are not installed. Run \`${manager} install\` in ${dir}, then try again.`);
  if (has('.env.example') && !fs.readdirSync(dir).some((name) => name.startsWith('.env') && name !== '.env.example')) throw new CliError('There is no .env file. Run `cp .env.example .env` and add the client secret from the portal (your app → Credentials; on a team, ask the owner), then try again.');

  log(`Starting your app: ${manager} run dev`);
  const windows = process.platform === 'win32';
  const child = spawnImpl(manager, ['run', 'dev'], {
    cwd: dir,
    env: { ...env, PORT: String(port), VONDERA_DEV: '1' },
    stdio: ['ignore', 'inherit', 'inherit'],
    // Its own group, so stopping it also stops what npm started; Windows needs a shell to find npm.
    detached: !windows,
    shell: windows,
  });
  let running = true;
  let spawnError;
  const exited = new Promise((resolve) => {
    const end = () => { running = false; resolve(); };
    child.once('exit', end);
    child.once('error', (error) => { spawnError = error; end(); });
  });
  const stop = () => {
    if (!child.pid) return;
    if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  };

  // Ctrl-C while it is still starting, or any crash of ours: never leave it running.
  process.once('exit', stop);

  const deadline = Date.now() + timeoutMs;
  while (running && Date.now() < deadline) {
    if (await isOpen(port)) return { stop, exited };
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  stop();
  if (spawnError) throw new CliError(`Could not run ${manager}: ${spawnError.message}`);
  throw new CliError(running
    ? `Your app did not listen on port ${port} within ${timeoutMs / 1000} seconds. If it crashed, its own message is above. If it uses another port, pass --port <n> or set "dev_port" in vondera.app.json.`
    : 'Your app stopped before it was ready. Its own message is above.');
}
