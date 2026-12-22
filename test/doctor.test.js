import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { doctor, formatReport, runDoctor } from '../src/doctor.js';
import { EXIT } from '../src/errors.js';
import { READ_ONLY, shape } from '../src/json.js';

let dir;
let configDir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-doctor-'));
  configDir = path.join(dir, 'config');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const config = () => ({ apiUrl: 'https://api.test/api/developers', configDir });
const login = () => {
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'credentials.json'), JSON.stringify({ refreshToken: 'secret-refresh' }));
};
const write = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
  fs.writeFileSync(path.join(dir, name), typeof text === 'string' ? text : JSON.stringify(text));
};
const apiError = (message, props) => Object.assign(new Error(message), props);

/** Fake developer API; a value that is an Error is thrown. */
const fakeApi = (routes) => async (_config, apiPath) => {
  const hit = routes[apiPath];
  if (hit === undefined) throw new Error(`unexpected ${apiPath}`);
  if (hit instanceof Error) throw hit;
  return hit;
};
const PROFILE = { '/profile': { name: 'Dana', email: 'dana@example.com' } };
const STORES = { '/test-flight/stores': { stores: [{ store_id: 's1', store_name: 'Demo' }] } };
const up = async () => ({ status: 401 });
const run = (extra = {}) => runDoctor(config(), {
  cwd: dir, env: {}, fetchImpl: up, api: fakeApi({ ...PROFILE, ...STORES }),
  probePort: async () => true, commandExists: () => true, ...extra,
});
const byId = (report) => Object.fromEntries(report.checks.map((c) => [c.id, c]));

describe('doctor', () => {
  it('outside any project: global checks pass, the rest are skipped and say so', async () => {
    login();
    const report = await run();
    const c = byId(report);
    assert.equal(report.ok, true);
    assert.equal(c.node.status, 'ok');
    assert.equal(c.api.status, 'ok');
    assert.match(c.login.detail, /Dana <dana@example.com>/);
    assert.equal(c.developer_approved.status, 'ok');
    assert.equal(c.test_flight_store.status, 'ok'); // the only store is discoverable
    for (const id of ['project', 'app', 'plugin_env', 'plugin_package', 'plugin_port', 'cloudflared', 'theme_files', 'theme_id']) {
      assert.equal(c[id].status, 'skip', id);
      assert.ok(c[id].detail, id);
    }
  });

  it('fails with a fix for an old Node, no login and an unreachable API', async () => {
    const report = await run({
      nodeVersion: '18.19.0',
      fetchImpl: async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); },
    });
    const c = byId(report);
    assert.equal(report.ok, false);
    assert.equal(c.node.status, 'fail');
    assert.match(c.node.fix, /Node 20/);
    assert.equal(c.api.status, 'fail');
    assert.match(c.api.detail, /ENOTFOUND/);
    assert.match(c.api.fix, /VONDERA_API_URL/);
    assert.equal(c.login.status, 'fail');
    assert.equal(c.login.fix.includes('vondera login'), true);
    assert.equal(c.developer_approved.status, 'skip');
    assert.equal(c.test_flight_store.status, 'skip');
  });

  it('an unreachable API leaves a saved session unverified (warn), not failed', async () => {
    login();
    const report = await run({ fetchImpl: async () => { throw new Error('boom'); } });
    assert.equal(byId(report).login.status, 'warn');
  });

  it('reports an expired session and an unapproved developer', async () => {
    login();
    const expired = await run({ api: fakeApi({ '/profile': apiError('Your CLI session ended', { status: 401 }) }) });
    assert.equal(byId(expired).login.status, 'fail');
    assert.match(byId(expired).login.detail, /expired/);

    const pending = await run({
      api: fakeApi({ '/profile': apiError('Your developer account is waiting for Vondera approval.', { code: 'DEVELOPER_NOT_APPROVED', status: 403 }), ...STORES }),
    });
    assert.equal(byId(pending).login.status, 'ok');
    assert.equal(byId(pending).developer_approved.status, 'fail');
    assert.match(byId(pending).developer_approved.detail, /waiting for Vondera approval/);
  });

  it('checks the linked app: owned, missing, and someone else\'s', async () => {
    login();
    write('vondera.app.json', { app_id: 'a1', store_id: 's1' });
    const ok = await run({ api: fakeApi({ ...PROFILE, ...STORES, '/apps/a1': { name: 'Demo app' } }) });
    assert.equal(byId(ok).project.status, 'ok');
    assert.equal(byId(ok).app.status, 'ok');
    assert.equal(byId(ok).test_flight_store.status, 'ok');

    const gone = await run({ api: fakeApi({ ...PROFILE, ...STORES, '/apps/a1': apiError('nope', { status: 404 }) }) });
    assert.equal(byId(gone).app.status, 'fail');
    const other = await run({ api: fakeApi({ ...PROFILE, ...STORES, '/apps/a1': apiError('nope', { status: 403 }) }) });
    assert.match(byId(other).app.detail, /another developer/);

    write('vondera.app.json', { store_id: 'zzz' });
    const unlinked = await run();
    assert.equal(byId(unlinked).app.status, 'warn');
    assert.equal(byId(unlinked).test_flight_store.status, 'fail'); // store_id not among the account's stores
  });

  it('flags a broken vondera.app.json and a store problem', async () => {
    login();
    write('vondera.app.json', '{ nope');
    assert.equal(byId(await run()).project.status, 'fail');

    fs.rmSync(path.join(dir, 'vondera.app.json'));
    const none = await run({ api: fakeApi({ ...PROFILE, '/test-flight/stores': { stores: [] } }) });
    assert.equal(byId(none).test_flight_store.status, 'fail');
    const many = await run({ api: fakeApi({ ...PROFILE, '/test-flight/stores': { stores: [{ store_id: 'a' }, { store_id: 'b' }] } }) });
    assert.equal(byId(many).test_flight_store.status, 'warn');
  });

  it('plugin folder: all good, and without secrets the .env check fails without printing them', async () => {
    login();
    write('vondera.app.json', { app_id: 'a1', dev_port: 4100 });
    write('package.json', { dependencies: { 'vondera-app-developer': '^1.7.0' } });
    write('.env', 'VONDERA_CLIENT_ID=abc\nVONDERA_CLIENT_SECRET="topsecretvalue"\n');
    const ports = [];
    const good = await run({ api: fakeApi({ ...PROFILE, ...STORES, '/apps/a1': {} }), probePort: async (p) => { ports.push(p); return true; } });
    assert.deepEqual(ports, [4100]);
    for (const id of ['plugin_env', 'plugin_package', 'plugin_port', 'cloudflared']) assert.equal(byId(good)[id].status, 'ok', id);
    assert.equal(JSON.stringify(good).includes('topsecretvalue'), false);

    write('.env', '# comment\nVONDERA_CLIENT_ID=abc\nVONDERA_CLIENT_SECRET=\n');
    write('package.json', { dependencies: {} });
    const bad = byId(await run({
      api: fakeApi({ ...PROFILE, ...STORES, '/apps/a1': {} }), probePort: async () => false, commandExists: () => false,
    }));
    assert.equal(bad.plugin_env.status, 'fail');
    assert.match(bad.plugin_env.detail, /VONDERA_CLIENT_SECRET/);
    assert.doesNotMatch(bad.plugin_env.detail, /VONDERA_CLIENT_ID/);
    assert.equal(bad.plugin_package.status, 'fail');
    // Neither is a problem: `vondera dev` starts the plugin and offers to download cloudflared.
    assert.match(bad.plugin_port.detail, /vondera dev/);
    assert.match(bad.cloudflared.detail, /download/);

    fs.rmSync(path.join(dir, '.env'));
    assert.match(byId(await run()).plugin_env.fix, /cp \.env\.example \.env/);
  });

  it('theme folder: required files and theme_id', async () => {
    login();
    write('vondera.theme.json', { store_id: 's1' });
    write('layout/theme.liquid', '');
    const partial = byId(await run());
    assert.equal(partial.theme_files.status, 'fail');
    assert.match(partial.theme_files.detail, /templates\/index\.json/);
    assert.equal(partial.theme_id.status, 'warn');
    assert.equal(partial.test_flight_store.status, 'ok');

    write('templates/index.json', {});
    write('config/settings_schema.json', []);
    write('vondera.theme.json', { theme_id: 't1' });
    const full = byId(await run());
    assert.equal(full.theme_files.status, 'ok');
    assert.equal(full.theme_id.status, 'ok');
    assert.equal(full.project.status, 'skip');
  });

  it('never writes: the folder and the config dir are unchanged', async () => {
    login();
    write('vondera.app.json', { app_id: 'a1' });
    const snapshot = () => fs.readdirSync(dir, { recursive: true }).sort().map((f) => {
      const p = path.join(dir, f);
      return fs.statSync(p).isFile() ? `${f}:${fs.readFileSync(p, 'utf8')}` : f;
    });
    const before = snapshot();
    await run();
    assert.deepEqual(snapshot(), before);
  });
});

describe('doctor output', () => {
  const quiet = (deps) => ({ log: () => {}, cwd: dir, env: {}, fetchImpl: up, probePort: async () => true, commandExists: () => true, ...deps });
  const exitAfter = async (fn) => {
    const saved = process.exitCode;
    process.exitCode = undefined;
    try {
      await fn();
      return process.exitCode;
    } finally {
      process.exitCode = saved;
    }
  };

  it('a failed check sets the shared CHECK_FAILED exit code and --json prints { ok, checks[{ id, status, detail, fix }] }', async () => {
    let report;
    const code = await exitAfter(async () => { report = await doctor(config(), { json: true }, quiet({ nodeVersion: '18.0.0', api: fakeApi({}) })); });
    assert.equal(code, EXIT.CHECK_FAILED);
    const out = shape('doctor', report, {});
    assert.equal(out.ok, false);
    for (const check of out.checks) {
      assert.deepEqual(Object.keys(check), ['id', 'status', 'detail', 'fix']);
      assert.ok(['ok', 'warn', 'fail', 'skip'].includes(check.status));
    }
    assert.ok(READ_ONLY.has('doctor')); // list output is dropped under --json: stdout is the one document
  });

  it('exit code stays 0 with only warnings; the list shows fixes only for problems', async () => {
    login();
    const lines = [];
    const code = await exitAfter(() => doctor(config(), {}, quiet({ log: (l) => lines.push(l), api: fakeApi({ ...PROFILE, ...STORES }) })));
    assert.equal(code, undefined);
    assert.match(lines[0], /✓ node/);
    assert.doesNotMatch(lines[0], /fix:/);

    const text = formatReport({ ok: false, checks: [{ id: 'node', status: 'fail', detail: 'old', fix: 'Install Node 20+' }] });
    assert.match(text, /✗ node\s+old\n\s+fix: Install Node 20\+/);
    assert.match(text, /1 problem found/);
  });
});
