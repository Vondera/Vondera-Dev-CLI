import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { api as defaultApi } from './api.js';
import { readCredentials } from './auth.js';
import { EXIT } from './errors.js';
import { findProjectFile, readProject } from './project.js';
import { readThemeProject, THEME_FILE } from './theme.js';

/**
 * `vondera doctor`: a read-only setup check. Every check says ok / warn / fail / skip, one line
 * of detail and the command that fixes it. It only reads files and sends GET requests.
 * Report: { ok, checks: [{ id, status, detail, fix }] }; ok is false when any check fails.
 */
export const THEME_REQUIRED = ['layout/theme.liquid', 'templates/index.json', 'config/settings_schema.json'];
const TIMEOUT_MS = 8000;

const timedFetch = (fetchImpl) => (url, init = {}) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

function portOpen(port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (open) => { socket.destroy(); resolve(open); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function hasCommand(name, env = process.env) {
  const exts = process.platform === 'win32' ? (env.PATHEXT || '.EXE;.CMD').split(';') : [''];
  return (env.PATH || '').split(path.delimiter).filter(Boolean).some((dir) =>
    exts.some((ext) => {
      try {
        fs.accessSync(path.join(dir, name + ext), fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }));
}

/** KEY → value of a dotenv file; values are only ever tested for emptiness, never printed. */
function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

export async function runDoctor(config, {
  cwd = process.cwd(),
  env = process.env,
  nodeVersion = process.versions.node,
  fetchImpl = fetch,
  api: apiImpl,
  probePort = portOpen,
  commandExists = (name) => hasCommand(name, env),
} = {}) {
  const timed = timedFetch(fetchImpl);
  const api = apiImpl || ((cfg, apiPath, opts) => defaultApi(cfg, apiPath, { ...opts, fetchImpl: timed }));
  const checks = [];
  const add = (id, status, detail, fix = '') => {
    checks.push({ id, status, detail, fix });
    return status;
  };

  // Node
  const major = Number(nodeVersion.split('.')[0]);
  if (major >= 20) add('node', 'ok', `Node ${nodeVersion}`);
  else add('node', 'fail', `Node ${nodeVersion} is too old; the CLI needs 20 or newer`, 'Install Node 20+ (https://nodejs.org) or run `nvm install 20`');

  // API reachable: any HTTP answer counts, even a 401 or 404.
  let online = true;
  try {
    const res = await timed(config.apiUrl, { method: 'GET' });
    add('api', 'ok', `${config.apiUrl} answered (HTTP ${res.status})`);
  } catch (error) {
    online = false;
    const why = error?.name === 'TimeoutError' ? `no answer within ${TIMEOUT_MS / 1000}s` : error?.cause?.code || error?.message || 'request failed';
    add('api', 'fail', `${config.apiUrl} is not reachable (${why})`,
      'Check your connection, or set VONDERA_API_URL to the right API (default https://production.api.vondera.app/api/developers)');
  }

  // Login + developer approval share one GET /profile.
  const LOGIN = 'Run `vondera login` (in CI: set VONDERA_CREDENTIALS)';
  let credentials = null;
  try {
    credentials = readCredentials(config);
  } catch (error) {
    add('login', 'fail', error.message, LOGIN);
  }
  let loggedIn = false;
  if (!credentials?.refreshToken) {
    if (!checks.some((c) => c.id === 'login')) add('login', 'fail', 'Not logged in', LOGIN);
    add('developer_approved', 'skip', 'Needs a login first');
  } else if (!online) {
    add('login', 'warn', 'A saved session exists but could not be verified (API unreachable)', 'Fix the API check above, then run `vondera whoami`');
    add('developer_approved', 'skip', 'API unreachable');
  } else {
    try {
      const me = await api(config, '/profile');
      loggedIn = true;
      add('login', 'ok', `Logged in as ${me?.name || 'developer'} <${me?.email || 'unknown'}>`);
      add('developer_approved', 'ok', 'Developer account approved');
    } catch (error) {
      if (error.code === 'DEVELOPER_NOT_APPROVED') {
        loggedIn = true;
        add('login', 'ok', 'Logged in');
        add('developer_approved', 'fail', error.message, 'Wait for Vondera to approve your developer account (apply in the developer portal); themes and apps need it');
      } else if (error.status === 401 || /session ended|not logged in/i.test(error.message)) {
        add('login', 'fail', 'Your session expired or was revoked', LOGIN);
        add('developer_approved', 'skip', 'Needs a valid login');
      } else {
        add('login', 'warn', `Could not verify the session: ${error.message}`, 'Run `vondera whoami` to retry');
        add('developer_approved', 'skip', 'Could not reach the account');
      }
    }
  }

  // Project folders
  let project = null;
  let projectError = null;
  if (findProjectFile(cwd)) {
    try {
      project = readProject(cwd);
    } catch (error) {
      projectError = error;
    }
  }
  let themeProject = null;
  let themeError = null;
  try {
    const found = readThemeProject(cwd);
    if (fs.existsSync(found.file)) themeProject = found;
  } catch (error) {
    themeError = error; // vondera.theme.json exists but is not valid JSON
  }

  if (!findProjectFile(cwd)) {
    add('project', 'skip', 'No vondera.app.json here or above (not in an app folder)');
    add('app', 'skip', 'No app folder');
  } else if (projectError) {
    add('project', 'fail', projectError.message, 'Fix the JSON in vondera.app.json (or run `vondera app pull` to rewrite it)');
    add('app', 'skip', 'vondera.app.json is not readable');
  } else {
    add('project', 'ok', `Found ${path.relative(cwd, project.file) || 'vondera.app.json'}`);
    const appId = project.data.app_id;
    if (!appId) {
      add('app', 'warn', 'vondera.app.json has no "app_id", so this folder is not linked to an app', 'Run `vondera app pull --app <id>` (`vondera apps` lists your ids)');
    } else if (!loggedIn) {
      add('app', 'skip', `app_id ${appId} not verified (needs a working login)`);
    } else {
      try {
        const app = await api(config, `/apps/${encodeURIComponent(appId)}`);
        add('app', 'ok', `app_id ${appId} is yours${app?.name ? ` (${app.name})` : ''}`);
      } catch (error) {
        if (error.status === 404) add('app', 'fail', `No app with id ${appId}`, 'Run `vondera apps` and fix "app_id" in vondera.app.json');
        else if (error.status === 403) add('app', 'fail', `App ${appId} belongs to another developer`, 'Log in as the owner (`vondera login`) or set your own "app_id"');
        else add('app', 'warn', `Could not check app_id ${appId}: ${error.message}`, 'Run `vondera app info` to retry');
      }
    }
  }

  // Test Flight store: set in a project file, or discoverable from the account.
  const storeId = project?.data.store_id || themeProject?.data.store_id;
  if (!loggedIn) {
    add('test_flight_store', storeId ? 'ok' : 'skip', storeId ? `store_id ${storeId} set (not verified: needs a working login)` : 'Needs a working login to look up your stores');
  } else {
    try {
      const stores = (await api(config, '/test-flight/stores'))?.stores || [];
      if (storeId) {
        const hit = stores.find((s) => s.store_id === storeId);
        if (hit) add('test_flight_store', 'ok', `store_id ${storeId} (${hit.store_name || 'Test Flight store'})`);
        else add('test_flight_store', 'fail', `store_id ${storeId} is not one of your Test Flight stores`, 'Run `vondera stores` and fix "store_id", or pass --store <id>');
      } else if (stores.length === 1) {
        add('test_flight_store', 'ok', `Will use your only Test Flight store ${stores[0].store_id}`);
      } else if (stores.length > 1) {
        add('test_flight_store', 'warn', `${stores.length} Test Flight stores and no "store_id" set`, 'Run `vondera stores`, then pass --store <id> or set "store_id"');
      } else {
        add('test_flight_store', 'fail', 'You have no Test Flight store', 'Add one under "Testing stores" in the developer portal (`vondera stores` lists them)');
      }
    } catch (error) {
      add('test_flight_store', 'warn', `Could not list Test Flight stores: ${error.message}`, 'Run `vondera stores` to retry');
    }
  }

  // Plugin folder: vondera.app.json next to a package.json.
  const pluginDir = project && fs.existsSync(path.join(project.dir, 'package.json')) ? project.dir : null;
  if (!pluginDir) {
    const why = project ? 'No package.json next to vondera.app.json (not a plugin folder)' : 'Not in a plugin folder';
    for (const id of ['plugin_env', 'plugin_package', 'plugin_port', 'cloudflared']) add(id, 'skip', why);
  } else {
    const envFile = path.join(pluginDir, '.env');
    if (!fs.existsSync(envFile)) {
      add('plugin_env', 'fail', 'No .env file', 'Run `cp .env.example .env`, then add the client secret from the portal (your app → Credentials)');
    } else {
      const values = parseEnv(fs.readFileSync(envFile, 'utf8'));
      const missing = ['VONDERA_CLIENT_ID', 'VONDERA_CLIENT_SECRET'].filter((key) => !values[key]);
      if (missing.length) add('plugin_env', 'fail', `.env has no value for ${missing.join(' and ')}`, 'Fill them in from the developer portal (your app → Credentials)');
      else add('plugin_env', 'ok', '.env has the client id and secret');
    }

    try {
      const pkg = readJson(path.join(pluginDir, 'package.json'));
      if (pkg.dependencies?.['vondera-app-developer'] || pkg.devDependencies?.['vondera-app-developer']) add('plugin_package', 'ok', 'package.json depends on vondera-app-developer');
      else add('plugin_package', 'fail', 'package.json does not depend on vondera-app-developer', 'Run `npm install vondera-app-developer`');
    } catch (error) {
      add('plugin_package', 'fail', `package.json is not readable: ${error.message}`, 'Fix the JSON in package.json');
    }

    const port = Number(project.data.dev_port || 3000);
    if (await probePort(port)) add('plugin_port', 'ok', `Your plugin is listening on port ${port}`);
    else add('plugin_port', 'warn', `Nothing is listening on port ${port}`, `Start your plugin (\`npm run dev\`), or use --port <n> if it listens elsewhere`);

    if (commandExists('cloudflared')) add('cloudflared', 'ok', 'cloudflared is on your PATH');
    else add('cloudflared', 'warn', 'cloudflared is not on your PATH (`vondera dev` needs it unless you pass --tunnel-url)', 'Run `brew install cloudflared`, or use `vondera dev --tunnel-url <https url>`');
  }

  // Theme folder
  if (themeError) {
    add('theme_files', 'fail', themeError.message, `Fix the JSON in ${THEME_FILE}`);
    add('theme_id', 'skip', `${THEME_FILE} is not readable`);
  } else if (!themeProject) {
    add('theme_files', 'skip', `No ${THEME_FILE} here or above (not in a theme folder)`);
    add('theme_id', 'skip', 'Not in a theme folder');
  } else {
    const missing = THEME_REQUIRED.filter((f) => !fs.existsSync(path.join(themeProject.dir, f)));
    if (missing.length) add('theme_files', 'fail', `Missing ${missing.join(', ')}`, 'Run `vondera theme init <folder>` for a starter, or copy the missing files from it');
    else add('theme_files', 'ok', 'Required theme files are present');
    if (themeProject.data.theme_id) add('theme_id', 'ok', `theme_id ${themeProject.data.theme_id}`);
    else add('theme_id', 'warn', `No "theme_id" in ${THEME_FILE}`, 'Run `vondera theme push --create --name "My theme"` (or `vondera theme list` for an existing id)');
  }

  return { ok: !checks.some((c) => c.status === 'fail'), checks };
}

const MARK = { ok: '✓', warn: '!', fail: '✗', skip: '-' };

export function formatReport(report) {
  const lines = report.checks.map((c) => `${MARK[c.status]} ${c.id.padEnd(18)} ${c.detail}${c.fix && c.status !== 'ok' ? `\n    fix: ${c.fix}` : ''}`);
  const count = (s) => report.checks.filter((c) => c.status === s).length;
  lines.push('', report.ok
    ? `Everything that applies looks fine${count('warn') ? ` (${count('warn')} warning${count('warn') > 1 ? 's' : ''})` : ''}.`
    : `${count('fail')} problem${count('fail') > 1 ? 's' : ''} found. Fix the lines marked ✗ first.`);
  return lines.join('\n');
}

/**
 * CLI entry. Prints the list (dropped under --json, where bin/vondera.js prints the returned report
 * through json.js) and sets the shared "check failed" exit code when any check fails.
 */
export async function doctor(config, flags = {}, { log = console.log, ...deps } = {}) {
  const report = await runDoctor(config, deps);
  log(formatReport(report));
  if (!report.ok) process.exitCode = EXIT.CHECK_FAILED;
  return report;
}
