import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { describe, it } from 'node:test';

import { clearDev, dev } from '../src/dev.js';
import { PROBE_HEADER, startLoggingProxy } from '../src/proxy.js';
import { parseTunnelUrl, startCloudflared } from '../src/tunnel.js';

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
    const res = await fetch(`http://127.0.0.1:${proxy.port}/webhooks/vondera?x=1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vondera-Signature': 'sha256=abc', 'X-Vondera-Event': 'orders.created' },
      body: raw,
    });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('x-plugin'), 'yes');
    assert.equal(await res.text(), 'ok');
    assert.deepEqual(seen, { body: raw, signature: 'sha256=abc', url: '/webhooks/vondera?x=1' });
    await new Promise((r) => setTimeout(r, 20));
    assert.match(lines[0], /POST \/webhooks\/vondera\?x=1 {2}orders\.created {2}201 {2}\d+ms/);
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
      async startTunnel(port) {
        assert.equal(port, 5555);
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

  it('--clear only restores the store', async () => {
    const { calls, deps } = fakeDeps();
    await clearDev(config, { appId: 'app-1', storeId: 'store-1', log: () => {} }, deps);
    assert.deepEqual(calls.map((c) => c.body?.dev_url), ['']);
  });
});
