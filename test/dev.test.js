import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import { startApp } from '../src/app-process.js';
import { clearDev, dev } from '../src/dev.js';
import { portOpen } from '../src/doctor.js';
import { menu } from '../src/menu.js';
import { PROBE_HEADER, startLoggingProxy } from '../src/proxy.js';
import { ensureCloudflared, parseTunnelUrl, startCloudflared } from '../src/tunnel.js';

const config = { apiUrl: 'https://api.test' };

async function plugin(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, close: () => server.close() };
}

describe('logging proxy', () => {
  it('forwards body and headers unchanged and logs the event', async () => {
    let seen;
    const upstream = await plugin((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        seen = { body, signature: req.headers['x-vondera-signature'], url: req.url };
        res.writeHead(201, { 'x-plugin': 'yes' }).end('ok');
      });
    });
    const lines = [];
    const proxy = await startLoggingProxy({ targetPort: upstream.port, log: (l) => lines.push(l) });
    const raw = '{"trigger":"orders.created","storeId":"s1"}';
    const res = await fetch(`http://127.0.0.1:${proxy.port}/webhooks/vondera?x=1&vondera_session=secret`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vondera-Signature': 'sha256=abc', 'X-Vondera-Event': 'orders.created' },
      body: raw,
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('x-plugin'), 'yes');
    assert.equal(await res.text(), 'ok');
    assert.deepEqual(seen, { body: raw, signature: 'sha256=abc', url: '/webhooks/vondera?x=1&vondera_session=secret' });
    await new Promise((r) => setTimeout(r, 20));
    assert.match(lines[0], /POST \/webhooks\/vondera\?x=1&vondera_session=… {2}orders\.created {2}201 {2}\d+ms/);
    proxy.close();
    upstream.close();
  });

  it('names lifecycle calls by their action', async () => {
    const upstream = await plugin((req, res) => { req.resume(); req.on('end', () => res.end('{}')); });
    const lines = [];
    const proxy = await startLoggingProxy({ targetPort: upstream.port, log: (l) => lines.push(l) });
    await fetch(`http://127.0.0.1:${proxy.port}/install`, { method: 'POST', body: '{"action":"install","store_id":"s1"}' });
    await new Promise((r) => setTimeout(r, 20));
    assert.match(lines[0], /POST \/install {2}install {2}200/);
    proxy.close();
    upstream.close();
  });

  it('answers 502 with a hint when the plugin is not running', async () => {
    const lines = [];
    const proxy = await startLoggingProxy({ targetPort: 1, log: (l) => lines.push(l) });
    const res = await fetch(`http://127.0.0.1:${proxy.port}/install`, { method: 'POST', body: '{}' });
    assert.equal(res.status, 502);
    assert.match(lines[0], /502 .*is your plugin running on port 1/);
    proxy.close();
  });

  it('answers the readiness probe itself without logging it', async () => {
    const lines = [];
    const proxy = await startLoggingProxy({ targetPort: 1, log: (l) => lines.push(l) });
    const res = await fetch(`http://127.0.0.1:${proxy.port}/__vondera_probe`, { headers: { [PROBE_HEADER]: '1' } });
    assert.equal(res.status, 204);
    assert.deepEqual(lines, []);
    proxy.close();
  });
});

describe('cloudflared tunnel', () => {
  it('finds the quick-tunnel URL in cloudflared output', () => {
    const out = '2026-12-01T10:00:00Z INF |  https://soft-river-1a2b.trycloudflare.com  |';
    assert.equal(parseTunnelUrl(out), 'https://soft-river-1a2b.trycloudflare.com');
    assert.equal(parseTunnelUrl('starting...'), null);
  });

  function fakeChild() {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; };
    return child;
  }

  it('resolves once cloudflared prints the URL', async () => {
    const child = fakeChild();
    const started = startCloudflared(4000, { spawnImpl: (cmd, args) => {
      assert.equal(cmd, 'cloudflared');
      assert.deepEqual(args.slice(-2), ['--url', 'http://127.0.0.1:4000']);
      return child;
    } });
    child.stderr.emit('data', Buffer.from('INF https://a-b.trycloudflare.com ready'));
    const tunnel = await started;
    assert.equal(tunnel.url, 'https://a-b.trycloudflare.com');
    tunnel.stop();
    assert.equal(child.killed, true);
  });

  it('explains how to install cloudflared when it is missing', async () => {
    const child = fakeChild();
    const started = startCloudflared(4000, { spawnImpl: () => child });
    child.emit('error', Object.assign(new Error('spawn cloudflared ENOENT'), { code: 'ENOENT' }));
    await assert.rejects(started, /brew install cloudflared/);
  });
});

function fakeDeps({ stores = [{ store_id: 'store-1', store_name: 'Test store' }], failRoute = false } = {}) {
  const calls = [];
  const state = { tunnelStopped: false, proxyClosed: false };
  return {
    calls,
    state,
    deps: {
      async api(_config, path, opts = {}) {
        calls.push({ path, ...opts });
        if (path === '/test-flight/stores') return { stores };
        if (path === '/apps') return [{ id: 'app-1', name: 'Demo' }];
        if (path.endsWith('/test-flight/tokens')) {
          if (failRoute && opts.body.dev_url) throw new Error('DEV_URL_INVALID');
          return { created: true, installation_id: 'inst-1', dev_url: opts.body.dev_url || null };
        }
        throw new Error(`unexpected ${path}`);
      },
      async startProxy() {
        return { port: 5555, close: () => { state.proxyClosed = true; } };
      },
      async ensureCloudflared() { return '/bin/cloudflared'; },
      // Something already listens on the port, as when the plugin runs in another terminal.
      async startApp() { return null; },
      async startTunnel(port, { command }) {
        assert.deepEqual([port, command], [5555, '/bin/cloudflared']);
        return { url: 'https://t.trycloudflare.com', stop: () => { state.tunnelStopped = true; } };
      },
      async waitForTunnel() {},
    },
  };
}

describe('vondera dev', () => {
  it('routes the store to the tunnel, then restores it on stop', async () => {
    const { calls, state, deps } = fakeDeps();
    const lines = [];
    const session = await dev(config, { appId: 'app-1', port: 3000, log: (l) => lines.push(l) }, deps);
    assert.equal(session.url, 'https://t.trycloudflare.com');

    const route = calls.find((c) => c.path === '/apps/app-1/test-flight/tokens');
    assert.deepEqual(route.body, { store_id: 'store-1', dev_url: 'https://t.trycloudflare.com' });
    assert.ok(lines.some((l) => l.includes('https://t.trycloudflare.com → http://localhost:3000')));

    await session.stop();
    await session.stop(); // second Ctrl-C does not clear twice
    const clears = calls.filter((c) => c.path.endsWith('/test-flight/tokens') && c.body.dev_url === '');
    assert.equal(clears.length, 1);
    assert.equal(state.tunnelStopped, true);
    assert.equal(state.proxyClosed, true);
  });

  it('shuts the tunnel down when routing fails', async () => {
    const { state, deps } = fakeDeps({ failRoute: true });
    await assert.rejects(dev(config, { appId: 'app-1', log: () => {} }, deps), /DEV_URL_INVALID/);
    assert.equal(state.tunnelStopped, true);
    assert.equal(state.proxyClosed, true);
  });

  it('asks which store when there are several', async () => {
    const { deps } = fakeDeps({ stores: [{ store_id: 'a', store_name: 'A' }, { store_id: 'b', store_name: 'B' }] });
    await assert.rejects(dev(config, { appId: 'app-1', log: () => {} }, deps), /--store <id>:\n {2}a {2}A\n {2}b {2}B/);
  });

  it('uses --tunnel-url without starting cloudflared or the proxy', async () => {
    const { calls, deps } = fakeDeps();
    deps.startTunnel = () => assert.fail('cloudflared should not start');
    deps.startProxy = () => assert.fail('proxy should not start');
    const session = await dev(config, { appId: 'app-1', storeId: 'store-1', tunnelUrl: 'https://my.ngrok.app/', log: () => {} }, deps);
    assert.equal(session.url, 'https://my.ngrok.app');
    assert.equal(calls.at(-1).body.dev_url, 'https://my.ngrok.app');
  });

  it('starts the plugin before the store is routed, and stops it with everything else', async () => {
    const { calls, deps } = fakeDeps();
    let stopped = 0;
    deps.startApp = async ({ dir, port }) => {
      assert.deepEqual([dir, port], ['/plugin', 3000]);
      assert.ok(!calls.some((c) => c.path.endsWith('/test-flight/tokens')), 'not routed yet');
      return { stop: () => { stopped += 1; }, exited: new Promise(() => {}) };
    };
    const session = await dev(config, { dir: '/plugin', appId: 'app-1', port: 3000, log: () => {} }, deps);
    await session.stop();
    assert.equal(stopped, 1);
  });

  it('restores the store when the plugin stops by itself, and never routes one that did not start', async () => {
    const { calls, state, deps } = fakeDeps();
    let crash;
    deps.startApp = async () => ({ stop() {}, exited: new Promise((r) => { crash = r; }) });
    const session = await dev(config, { appId: 'app-1', log: () => {} }, deps);
    crash();
    await session.ended;
    assert.equal(calls.at(-1).body.dev_url, '');
    assert.equal(state.tunnelStopped, true);

    const second = fakeDeps();
    second.deps.startApp = async () => { throw new Error('no .env'); };
    await assert.rejects(dev(config, { appId: 'app-1', log: () => {} }, second.deps), /no .env/);
    assert.ok(!second.calls.some((c) => c.path.endsWith('/test-flight/tokens')));
  });

  it('--clear only restores the store', async () => {
    const { calls, deps } = fakeDeps();
    await clearDev(config, { appId: 'app-1', storeId: 'store-1', log: () => {} }, deps);
    assert.deepEqual(calls.map((c) => c.body?.dev_url), ['']);
  });
});

describe('running the plugin', () => {
  const freePort = async () => { const s = await plugin((_req, res) => res.end()); s.close(); return s.port; };
  /** A real project folder; `script` is its dev server. */
  function project(script, { modules = true, files = {} } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-dev-'));
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }));
    fs.writeFileSync(path.join(dir, 'server.js'), script);
    if (modules) fs.mkdirSync(path.join(dir, 'node_modules'));
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
  }
  const quiet = { log: () => {} };

  it('waits for the port, and leaves nothing running after stop', async () => {
    const port = await freePort();
    const dir = project("setTimeout(() => require('http').createServer((q, r) => r.end(process.env.VONDERA_DEV)).listen(process.env.PORT, '127.0.0.1'), 300)");
    const app = await startApp({ dir, port, ...quiet });
    assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), '1');
    const said = [];
    assert.equal(await startApp({ dir, port, log: (l) => said.push(l) }), null, 'already running: starts nothing');
    assert.match(said[0], /already in use/);
    app.stop();
    await app.exited;
    for (let i = 0; i < 20 && await portOpen(port); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await portOpen(port), false);
  });

  it('finds a plugin that listens on IPv6 only', async (t) => {
    const server = http.createServer((_q, r) => r.end('six'));
    try { await new Promise((ok, no) => { server.once('error', no); server.listen(0, '::1', ok); }); } catch { return t.skip('no IPv6 here'); }
    assert.equal(await portOpen(server.address().port), true);
    server.close();
  });

  it('says what is wrong before anything is connected', async () => {
    const port = await freePort();
    const start = (dir, extra) => startApp({ dir, port, ...quiet, ...extra });
    await assert.rejects(start(project('', { modules: false, files: { 'pnpm-lock.yaml': '' } })), /pnpm install/);
    await assert.rejects(start(project('', { files: { '.env.example': '' } })), /no \.env file/);
    await assert.rejects(start(project('process.exit(1)', { files: { '.env.example': '', '.env.local': '' } })), /stopped before it was ready/);
    const workspace = project('');
    const member = path.join(workspace, 'apps', 'mine');
    fs.mkdirSync(member, { recursive: true });
    fs.writeFileSync(path.join(member, 'package.json'), JSON.stringify({ scripts: { dev: 'node -e "process.exit(1)"' } }));
    await assert.rejects(start(member), /stopped before it was ready/);
    await assert.rejects(startApp({ dir: project('', { files: { 'pnpm-lock.yaml': '' } }), port, ...quiet }, { env: { PATH: '/nowhere' } }), /Could not run pnpm/);
    await assert.rejects(start(project('process.exit(1)')), /stopped before it was ready/);
    await assert.rejects(start(project('setInterval(() => {}, 1000)'), { timeoutMs: 600 }), /did not listen on port/);
  });

  it('starts nothing without a dev script, or from inside its own dev script', async () => {
    const port = await freePort();
    const dir = project('');
    assert.equal(await startApp({ dir, port, ...quiet }, { env: { VONDERA_DEV: '1' } }), null);
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    assert.equal(await startApp({ dir, port, ...quiet }), null);
  });
});

describe('getting cloudflared', () => {
  const program = Buffer.from('#!/bin/sh\n');
  const sha256 = crypto.createHash('sha256').update(program).digest('hex');
  const setup = (over = {}) => {
    const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-cf-'));
    const asked = [];
    const run = (more = {}) => ensureCloudflared({ configDir }, {
      log: () => {}, commandExists: () => false, platform: 'linux-x64', files: { 'linux-x64': ['cloudflared-linux-amd64', sha256, 41] },
      prompt: { interactive: () => true, ask: async (q) => { asked.push(q); return 'y'; } },
      fetchImpl: async () => new Response(program), ...over, ...more,
    });
    return { configDir, asked, run };
  };

  it('downloads it once, after asking, and reuses it', async () => {
    const { asked, run } = setup();
    const file = await run();
    assert.deepEqual(fs.readFileSync(file), program);
    assert.ok(fs.statSync(file).mode & 0o100, 'can be run');
    assert.equal(await run({ fetchImpl: () => assert.fail('no second download') }), file);
    assert.equal(asked.length, 1);
    assert.match(asked[0], /41 MB/);
  });

  it('never keeps a file that does not match its checksum', async () => {
    const { configDir, run } = setup({ fetchImpl: async () => new Response('something else') });
    await assert.rejects(run(), /checksum/);
    assert.equal(fs.existsSync(path.join(configDir, 'bin')), false);
  });

  it('uses the installed one, and downloads nothing without a yes', async () => {
    const no = { fetchImpl: () => assert.fail('must not download') };
    assert.equal(await setup(no).run({ commandExists: () => true }), 'cloudflared');
    assert.equal(await setup(no).run({ prompt: { interactive: () => false } }), 'cloudflared');
    assert.equal(await setup(no).run({ prompt: { interactive: () => true, ask: async () => 'n' } }), 'cloudflared');
  });
});

describe('menu', () => {
  const pick = (label, answer = '') => ({ choose: async (_q, options) => {
    const i = options.findIndex((o) => o.startsWith(label));
    assert.notEqual(i, -1, `${label} is not in ${options.join(' | ')}`);
    return i;
  }, ask: async (_q, fallback) => answer || fallback });

  it('offers what fits the folder', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-menu-'));
    const cfg = { configDir: empty };
    assert.deepEqual(await menu(cfg, { cwd: empty, prompt: pick('Sign in') }), ['login']);
    assert.deepEqual(await menu(cfg, { cwd: empty, prompt: pick('Create an app', 'shop') }), ['init', 'shop']);
    assert.equal(await menu(cfg, { cwd: empty, prompt: pick('All commands') }), null);
    fs.writeFileSync(path.join(empty, 'vondera.app.json'), '{}');
    assert.deepEqual(await menu(cfg, { cwd: empty, prompt: pick('Start developing') }), ['dev']);
    assert.deepEqual(await menu(cfg, { cwd: empty, prompt: pick('Send a test event') }), ['trigger']);
  });
});
