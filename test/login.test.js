import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { api } from '../src/api.js';
import { getIdToken, listenForCallback, readCredentials, saveCredentials } from '../src/auth.js';
import { login, logout } from '../src/commands.js';
import { loadConfig } from '../src/config.js';

let config;
beforeEach(() => {
  config = loadConfig({
    VONDERA_CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-cli-')),
    VONDERA_API_URL: 'https://api.test/api/developers',
    VONDERA_PORTAL_URL: 'https://portal.test',
    VONDERA_FIREBASE_API_KEY: 'test-key',
  });
});
afterEach(() => fs.rmSync(config.configDir, { recursive: true, force: true }));

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Fake Firebase Auth REST + developer API. */
function fakeFetch({ refresh, profile } = {}) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('signInWithCustomToken')) {
      assert.equal(JSON.parse(init.body).token, 'custom-token');
      return json(200, { idToken: 'id-1', refreshToken: 'refresh-1', expiresIn: '3600' });
    }
    if (String(url).includes('securetoken')) {
      return refresh ? refresh(init) : json(200, { id_token: 'id-2', refresh_token: 'refresh-2', expires_in: '3600' });
    }
    if (String(url) === 'https://api.test/api/developers/profile') {
      return profile ? profile(init) : json(200, { data: { name: 'Dana', email: 'dana@example.com' } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { impl, calls };
}

/** Plays the portal: follows the authorize URL's port/state to the CLI callback. */
function approveInBrowser(query = (state) => `state=${state}&token=custom-token`) {
  return (url) => {
    const { searchParams } = new URL(url);
    const port = searchParams.get('port');
    setImmediate(() => fetch(`http://127.0.0.1:${port}/callback?${query(searchParams.get('state'))}`));
  };
}

describe('vondera login', () => {
  it('signs in through the portal callback and saves an owner-only session', async () => {
    const { impl, calls } = fakeFetch();
    const lines = [];
    let opened;
    const me = await login(config, {
      log: (line) => lines.push(line),
      openUrl: (url) => {
        opened = new URL(url);
        approveInBrowser()(url);
      },
      fetchImpl: impl,
    });

    assert.equal(opened.origin + opened.pathname, 'https://portal.test/cli/authorize');
    assert.match(opened.searchParams.get('state'), /^[A-Za-z0-9_-]{32}$/);
    assert.equal(me.email, 'dana@example.com');
    assert.match(lines.at(-1), /Logged in as Dana <dana@example.com>/);

    const saved = readCredentials(config);
    assert.equal(saved.refreshToken, 'refresh-1');
    assert.equal(saved.apiUrl, 'https://api.test/api/developers');
    const mode = fs.statSync(path.join(config.configDir, 'credentials.json')).mode & 0o777;
    assert.equal(mode, 0o600);

    const profileCall = calls.find((c) => c.url.endsWith('/profile'));
    assert.equal(profileCall.init.headers.Authorization, 'Bearer id-1');
  });

  it('rejects when the developer cancels in the browser', async () => {
    const { impl } = fakeFetch();
    await assert.rejects(
      login(config, {
        log: () => {},
        openUrl: approveInBrowser((state) => `state=${state}&error=access_denied`),
        fetchImpl: impl,
      }),
      /cancelled/,
    );
    assert.equal(readCredentials(config), null);
  });
});

describe('callback listener', () => {
  it('refuses a callback with the wrong state and keeps waiting', async () => {
    const { port, result } = await listenForCallback('expected-state-123456', { timeoutMs: 5000 });
    const bad = await fetch(`http://127.0.0.1:${port}/callback?state=other&token=evil`);
    assert.equal(bad.status, 400);
    const good = await fetch(`http://127.0.0.1:${port}/callback?state=expected-state-123456&token=ok`);
    assert.equal(good.status, 200);
    assert.equal(await result, 'ok');
  });

  it('times out', async () => {
    const { result } = await listenForCallback('s'.repeat(20), { timeoutMs: 20 });
    await assert.rejects(result, /Timed out/);
  });
});

describe('session refresh', () => {
  const stored = (expiresAt) => ({
    idToken: 'id-old',
    refreshToken: 'refresh-old',
    expiresAt,
    apiUrl: 'https://api.test/api/developers',
    portalUrl: 'https://portal.test',
    firebaseApiKey: 'test-key',
  });

  it('reuses a fresh ID token without calling Firebase', async () => {
    saveCredentials(config, stored(Date.now() + 30 * 60_000));
    const { impl, calls } = fakeFetch();
    assert.equal((await getIdToken(config, { fetchImpl: impl })).idToken, 'id-old');
    assert.equal(calls.length, 0);
  });

  it('refreshes an expiring token and saves the rotated refresh token', async () => {
    saveCredentials(config, stored(Date.now() + 30_000));
    const { impl, calls } = fakeFetch();
    assert.equal((await getIdToken(config, { fetchImpl: impl })).idToken, 'id-2');
    assert.match(calls[0].init.body, /grant_type=refresh_token&refresh_token=refresh-old/);
    assert.equal(readCredentials(config).refreshToken, 'refresh-2');
  });

  it('drops the saved session when Firebase says it was revoked', async () => {
    saveCredentials(config, stored(0));
    const { impl } = fakeFetch({ refresh: () => json(400, { error: { message: 'TOKEN_EXPIRED' } }) });
    await assert.rejects(getIdToken(config, { fetchImpl: impl }), /session ended/);
    assert.equal(readCredentials(config), null);
  });
});

describe('api errors', () => {
  it('explains portal-only actions', async () => {
    saveCredentials(config, {
      idToken: 'id', refreshToken: 'r', expiresAt: Date.now() + 3600_000,
      apiUrl: 'https://api.test/api/developers', portalUrl: 'https://portal.test', firebaseApiKey: 'k',
    });
    const { impl } = fakeFetch({
      profile: () => json(403, { status: 403, message: 'x', data: { code: 'CLI_ACTION_NOT_ALLOWED' } }),
    });
    await assert.rejects(api(config, '/profile', { fetchImpl: impl }), (error) => {
      assert.equal(error.code, 'CLI_ACTION_NOT_ALLOWED');
      assert.match(error.message, /only available in the developer portal: https:\/\/portal.test/);
      return true;
    });
  });

  it('asks for login when no session is saved', async () => {
    await assert.rejects(api(config, '/profile', { fetchImpl: fakeFetch().impl }), /not logged in/);
  });
});

describe('vondera logout', () => {
  it('removes the saved session', () => {
    saveCredentials(config, { refreshToken: 'r' });
    logout(config, { log: () => {} });
    assert.equal(readCredentials(config), null);
  });
});
