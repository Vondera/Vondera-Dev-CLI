import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { getIdToken, readCredentials, saveCredentials } from '../src/auth.js';
import { authExport, logout } from '../src/commands.js';
import { loadConfig } from '../src/config.js';
import { portOpen } from '../src/doctor.js';
import { classify, CliError, EXIT, UsageError } from '../src/errors.js';
import { shapeReport } from '../src/json.js';

const BIN = fileURLToPath(new URL('../bin/vondera.js', import.meta.url));

// A local stand-in for the developer API (no network beyond 127.0.0.1).
let server;
let apiUrl;
let seen;
let reply;
before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, account: req.headers['x-developer-account'], body });
      const [status, payload] = reply(req) ?? [404, { message: 'no route' }];
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  apiUrl = `http://127.0.0.1:${server.address().port}/api/developers`;
});
after(() => server.close());

let home;
beforeEach(() => {
  seen = [];
  reply = () => undefined;
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-json-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const session = (extra = {}) => ({ refreshToken: 'r1', idToken: 'tok', expiresAt: Date.now() + 3_600_000, apiUrl, portalUrl: 'https://portal.test', firebaseApiKey: 'k', ...extra });

/** Runs the CLI as a child process; resolves once it exits so the fake API can answer meanwhile. */
function cli(args, { env = {}, cwd = home } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd,
      env: { PATH: process.env.PATH, VONDERA_CONFIG_DIR: path.join(home, 'config'), ...env },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (status) => resolve({ status, stdout, stderr, json: () => JSON.parse(stdout) }));
  });
}

describe('--json envelope', () => {
  it('prints exactly one document on stdout and keeps log lines off it', async () => {
    reply = () => [200, { data: [{ id: 'a1', name: 'Demo', status: 'PENDING', version: '1.0.0', category: 'automation', extra: 1 }] }];
    const result = await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: JSON.stringify(session()) } });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.deepEqual(result.json(), { apps: [{ id: 'a1', name: 'Demo', status: 'PENDING', version: '1.0.0', category: 'automation', extra: 1 }] });
    assert.equal(result.stdout.trimEnd().split('\n').filter((l) => l.startsWith('{')).length, 1);
  });

  it('whoami and app list use the same shapes as their human twins', async () => {
    reply = (req) => (req.url.endsWith('/profile') ? [200, { data: { name: 'Dana', email: 'dana@example.com', secret: 'x' } }] : [200, { data: [] }]);
    const env = { VONDERA_CREDENTIALS: JSON.stringify(session()) };
    assert.deepEqual((await cli(['whoami', '--json'], { env })).json(), { name: 'Dana', email: 'dana@example.com', api: apiUrl, account: null });
    assert.deepEqual((await cli(['app', 'list', '--json'], { env })).json(), { apps: [] });
  });

  it('prints --version as JSON', async () => {
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.deepEqual((await cli(['--version', '--json'])).json(), { version });
  });

  it('reports failures as { error: { code, message } } with the documented exit codes', async () => {
    const unknown = await cli(['nope', '--json']);
    assert.equal(unknown.status, EXIT.USAGE);
    assert.equal(unknown.json().error.code, 'USAGE');
    assert.match(unknown.json().error.message, /Unknown command: nope/);

    const loggedOut = await cli(['apps', '--json']);
    assert.equal(loggedOut.status, EXIT.NOT_LOGGED_IN);
    assert.equal(loggedOut.json().error.code, 'NOT_LOGGED_IN');

    reply = () => [403, { data: { code: 'DEVELOPER_NOT_APPROVED' } }];
    const notApproved = await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: JSON.stringify(session()) } });
    assert.equal(notApproved.status, EXIT.FORBIDDEN);
    assert.equal(notApproved.json().error.code, 'DEVELOPER_NOT_APPROVED');

    reply = () => [500, { message: 'boom' }];
    const generic = await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: JSON.stringify(session()) } });
    assert.equal(generic.status, EXIT.GENERIC);
    assert.deepEqual(generic.json().error, { code: 'HTTP_500', message: 'boom' });
  });

  it('keeps human error output and uses the same exit codes without --json', async () => {
    const result = await cli(['apps']);
    assert.equal(result.status, EXIT.NOT_LOGGED_IN);
    assert.match(result.stderr, /You are not logged in\. Run `vondera login`/);
    assert.equal(result.stdout, '');
  });

  it('never prompts: a write without --yes fails with the re-run hint, even in a terminal-less run', async () => {
    const env = { VONDERA_CREDENTIALS: JSON.stringify(session()) };
    const result = await cli(['release', 'cancel', 'r1', '--app', 'a1', '--json'], { env });
    assert.equal(result.status, EXIT.USAGE);
    assert.deepEqual(result.json().error, { code: 'CONFIRMATION_REQUIRED', message: 'Not an interactive terminal: re-run with --yes to confirm.' });
    assert.equal(seen.length, 0);

    reply = () => [200, { data: {} }];
    const ok = await cli(['release', 'cancel', 'r1', '--app', 'a1', '--json', '--yes'], { env });
    assert.equal(ok.status, 0);
    assert.deepEqual(ok.json(), { ok: true, result: null });
    assert.equal(seen[0].url, '/api/developers/apps/a1/requests/r1/cancel');
  });

  it('refuses commands that never end', async () => {
    const result = await cli(['dev', '--json']);
    assert.equal(result.status, EXIT.USAGE);
    assert.match(result.json().error.message, /not supported/);
  });

  it('theme check prints the report with file and line, and exits 5 when it fails', async () => {
    const theme = path.join(home, 'theme');
    fs.mkdirSync(path.join(theme, 'layout'), { recursive: true });
    fs.writeFileSync(path.join(theme, 'layout/theme.liquid'), '{{ content_for_layout }}');
    reply = () => [200, { data: {
      ok: false,
      errors: [{ path: 'layout/theme.liquid', line: 3, message: 'Unknown tag' }],
      warnings: [{ path: 'sections/a.liquid', message: 'Large file' }],
      hints: [],
      stats: { files: 1, bytes: 24 },
    } }];
    const env = { VONDERA_CREDENTIALS: JSON.stringify(session()) };
    const failed = await cli(['theme', 'check', '--json'], { env, cwd: theme });
    assert.equal(failed.status, EXIT.CHECK_FAILED);
    assert.deepEqual(failed.json(), {
      error: { code: 'CHECK_FAILED', message: 'Fix the errors above, then run `vondera theme check` again.' },
      ok: false,
      errors: [{ file: 'layout/theme.liquid', line: 3, message: 'Unknown tag' }],
      warnings: [{ file: 'sections/a.liquid', line: null, message: 'Large file' }],
      hints: [],
      stats: { files: 1, bytes: 24 },
    });

    reply = () => [200, { data: { ok: true, errors: [], warnings: [], hints: [], stats: { files: 1, bytes: 24 } } }];
    const passed = await cli(['theme', 'check', '--json'], { env, cwd: theme });
    assert.equal(passed.status, 0);
    assert.deepEqual(passed.json(), { ok: true, errors: [], warnings: [], hints: [], stats: { files: 1, bytes: 24 } });
  });
});

describe('headless auth', () => {
  it('VONDERA_CREDENTIALS signs in without any saved file, as JSON or base64', async () => {
    reply = () => [200, { data: [] }];
    const raw = JSON.stringify(session());
    await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: raw } });
    await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: Buffer.from(raw).toString('base64') } });
    assert.deepEqual(seen.map((s) => s.auth), ['Bearer tok', 'Bearer tok']);
    assert.equal(fs.existsSync(path.join(home, 'config', 'credentials.json')), false);
  });

  it('takes precedence over the saved file', async () => {
    reply = () => [200, { data: [] }];
    const file = loadConfig({ VONDERA_CONFIG_DIR: path.join(home, 'config') });
    saveCredentials(file, session({ idToken: 'from-file' }));
    await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: JSON.stringify(session({ idToken: 'from-env' })) } });
    await cli(['apps', '--json']);
    assert.deepEqual(seen.map((s) => s.auth), ['Bearer from-env', 'Bearer from-file']);
  });

  it('rejects a value that is not a session', async () => {
    const result = await cli(['apps', '--json'], { env: { VONDERA_CREDENTIALS: 'nonsense' } });
    assert.equal(result.status, EXIT.NOT_LOGGED_IN);
    assert.equal(result.json().error.code, 'INVALID_CREDENTIALS');
  });

  it('refreshes an expired env session in memory and never writes it to disk', async () => {
    const config = loadConfig({
      VONDERA_CONFIG_DIR: path.join(home, 'config'),
      VONDERA_API_URL: apiUrl,
      VONDERA_CREDENTIALS: JSON.stringify({ refreshToken: 'r1' }),
    });
    let refreshes = 0;
    const fetchImpl = async (url, init) => {
      assert.match(String(url), /securetoken/);
      assert.match(init.body, /refresh_token=r1/);
      refreshes += 1;
      return new Response(JSON.stringify({ id_token: 'fresh', refresh_token: 'r1', expires_in: '3600' }), { status: 200 });
    };
    assert.equal((await getIdToken(config, { fetchImpl })).idToken, 'fresh');
    assert.equal((await getIdToken(config, { fetchImpl })).idToken, 'fresh'); // second call reuses it
    assert.equal(refreshes, 1);
    assert.equal(fs.existsSync(path.join(home, 'config')), false);
    assert.equal(readCredentials(config).apiUrl, apiUrl); // fields left out default to this run's config
  });

  it('a revoked env session reports the exit code and keeps the saved file', async () => {
    const config = loadConfig({ VONDERA_CONFIG_DIR: path.join(home, 'config'), VONDERA_CREDENTIALS: JSON.stringify({ refreshToken: 'dead' }) });
    saveCredentials({ ...config, credentials: undefined }, session());
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'TOKEN_EXPIRED' } }), { status: 400 });
    await assert.rejects(getIdToken(config, { fetchImpl }), (error) => {
      assert.equal(classify(error).exit, EXIT.NOT_LOGGED_IN);
      assert.equal(classify(error).code, 'SESSION_ENDED');
      return /VONDERA_CREDENTIALS/.test(error.message);
    });
    assert.ok(fs.existsSync(path.join(home, 'config', 'credentials.json')));
  });

  it('auth export prints the session for a CI secret, without the short-lived ID token', async () => {
    saveCredentials(loadConfig({ VONDERA_CONFIG_DIR: path.join(home, 'config') }), session());
    const result = await cli(['auth', 'export']);
    assert.equal(result.status, 0);
    assert.deepEqual(result.json(), { refreshToken: 'r1', apiUrl, portalUrl: 'https://portal.test', firebaseApiKey: 'k' });
    assert.equal(result.stdout.trim().split('\n').length, 1);
    assert.match(result.stderr, /Keep this secret/);
    // The export works as VONDERA_CREDENTIALS (it only needs a refresh, so check the parse path).
    assert.equal(readCredentials(loadConfig({ VONDERA_CREDENTIALS: result.stdout })).refreshToken, 'r1');

    const loggedOut = await cli(['auth', 'export', '--json'], { env: { VONDERA_CONFIG_DIR: path.join(home, 'empty') } });
    assert.equal(loggedOut.status, EXIT.NOT_LOGGED_IN);
    assert.equal(loggedOut.stdout.includes('refreshToken'), false);
    assert.equal((await cli(['auth', 'nope'])).status, EXIT.USAGE);
  });

  it('authExport and logout work on the config object', () => {
    const config = loadConfig({ VONDERA_CONFIG_DIR: path.join(home, 'config') });
    assert.throws(() => authExport(config, { out: () => {}, warn: () => {} }), /not logged in/);
    saveCredentials(config, session());
    const out = [];
    authExport(config, { out: (text) => out.push(text), warn: () => {} });
    assert.equal(JSON.parse(out[0]).refreshToken, 'r1');

    const lines = [];
    logout({ ...config, credentials: JSON.stringify({ refreshToken: 'x' }) }, { log: (l) => lines.push(l) });
    assert.match(lines.at(-1), /VONDERA_CREDENTIALS is set/);
    assert.equal(readCredentials(config), null);
  });
});

describe('error classification', () => {
  it('maps errors to the documented exit codes', () => {
    assert.equal(classify(new UsageError('x')).exit, 2);
    assert.equal(classify(new CliError('x')).exit, 1);
    assert.equal(classify(Object.assign(new CliError('x'), { status: 403 })).exit, 4);
    assert.equal(classify(Object.assign(new CliError('x'), { status: 401 })).exit, 3);
    assert.equal(classify(Object.assign(new CliError('x'), { code: 'CLI_ACTION_NOT_ALLOWED' })).exit, 4);
    assert.equal(classify(Object.assign(new CliError('x'), { code: 'MFA_REQUIRED' })).exit, 3);
    assert.deepEqual(classify(new TypeError('oops')), { exit: 1, code: 'INTERNAL', message: 'oops' });
  });

  it('shapeReport always has file and line', () => {
    assert.deepEqual(
      shapeReport({ ok: true, errors: [{ path: 'a.liquid', line: 2, message: 'm', rule: 'r' }], stats: { files: 1 } }),
      { ok: true, errors: [{ file: 'a.liquid', line: 2, message: 'm', rule: 'r' }], warnings: [], hints: [], stats: { files: 1 } },
    );
  });
});

describe('developer teams', () => {
  const list = [{ id: 'me', name: 'Dana', role: 'owner' }, { id: 'own', name: 'Nile Apps', role: 'developer' }];
  const save = (extra) => saveCredentials({ configDir: path.join(home, 'config') }, session(extra));
  beforeEach(() => { reply = (req) => [200, { data: req.url.endsWith('/team/accounts') ? list : [] }]; });

  it('names no account until one is chosen, then sends it with every command, and goes back', async () => {
    save();
    await cli(['apps']);
    assert.equal(seen.at(-1).account, undefined);

    const used = await cli(['account', 'use', 'own', '--json']);
    assert.deepEqual(used.json(), { ok: true, result: { id: 'own', name: 'Nile Apps', role: 'developer' } });
    await cli(['apps']);
    assert.equal(seen.at(-1).account, 'own');
    assert.deepEqual((await cli(['account', '--json'])).json().accounts.map((a) => a.current), [false, true]);

    assert.equal((await cli(['account', 'use', 'me'])).status, 0);
    await cli(['apps']);
    assert.equal(seen.at(-1).account, undefined);
  });

  it('refuses an account you are not on, and says when you were removed', async () => {
    save();
    assert.equal((await cli(['account', 'use', 'other'])).status, EXIT.FORBIDDEN);
    save({ accountId: 'own' });
    reply = () => [403, { message: 'x', data: { code: 'NOT_TEAM_MEMBER' } }];
    const result = await cli(['apps']);
    assert.equal(result.status, EXIT.FORBIDDEN);
    assert.match(result.stderr, /vondera account/);
  });

  it('takes the account from the environment in CI, and exports the chosen one', async () => {
    const env = { VONDERA_CREDENTIALS: JSON.stringify(session()), VONDERA_ACCOUNT: 'own' };
    await cli(['apps'], { env });
    assert.equal(seen.at(-1).account, 'own');
    assert.equal((await cli(['account', 'use', 'me'], { env })).status, EXIT.USAGE);
    save({ accountId: 'own' });
    assert.equal(JSON.parse((await cli(['auth', 'export'])).stdout).accountId, 'own');
  });
});

describe('closing the terminal during `vondera dev`', { skip: process.platform === 'win32' }, () => {
  for (const signal of ['SIGHUP', 'SIGTERM']) {
    it(`${signal}: stops the app and restores the store`, async () => {
      reply = () => [200, { data: { installation_id: 'i1' } }];
      const probe = http.createServer().listen(0, '127.0.0.1');
      await new Promise((resolve) => probe.once('listening', resolve));
      const { port } = probe.address();
      await new Promise((resolve) => probe.close(resolve));
      fs.mkdirSync(path.join(home, 'node_modules'));
      fs.writeFileSync(path.join(home, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }));
      fs.writeFileSync(path.join(home, 'server.js'), "require('http').createServer((q, r) => r.end()).listen(process.env.PORT)");
      const child = spawn(process.execPath, [BIN, 'dev', '--app', 'a1', '--store', 's1', '--port', String(port), '--tunnel-url', 'https://tunnel.test'], {
        cwd: home,
        env: { PATH: process.env.PATH, VONDERA_CONFIG_DIR: path.join(home, 'config'), VONDERA_CREDENTIALS: JSON.stringify(session()) },
      });
      const closed = new Promise((resolve) => child.once('exit', resolve));
      let out = '';
      await new Promise((resolve) => { child.stdout.on('data', (c) => { out += c; if (out.includes('now reach your machine')) resolve(); }); void closed.then(resolve); });
      assert.match(out, /now reach your machine/);
      assert.equal(await portOpen(port), true);
      child.stdout.destroy(); // as when the window is gone
      child.kill(signal);
      await closed;
      for (let i = 0; i < 40 && await portOpen(port); i++) await new Promise((r) => setTimeout(r, 50));
      assert.equal(await portOpen(port), false);
      assert.equal(JSON.parse(seen.at(-1).body).dev_url, '');
    });
  }
});
