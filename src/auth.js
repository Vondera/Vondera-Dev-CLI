import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export class CliError extends Error {}

const NOT_LOGGED_IN = 'You are not logged in. Run `vondera login`.';
const SESSION_ENDED = 'Your CLI session ended (signed out or revoked). Run `vondera login`.';

function credentialsPath(config) {
  return path.join(config.configDir, 'credentials.json');
}

export function readCredentials(config) {
  try {
    return JSON.parse(fs.readFileSync(credentialsPath(config), 'utf8'));
  } catch {
    return null;
  }
}

/** Owner-only file: the refresh token signs in as the developer. */
export function saveCredentials(config, credentials) {
  fs.mkdirSync(config.configDir, { recursive: true, mode: 0o700 });
  const file = credentialsPath(config);
  fs.writeFileSync(file, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export function deleteCredentials(config) {
  fs.rmSync(credentialsPath(config), { force: true });
}

const page = (title, body) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  `<body style="font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0">` +
  `<div style="text-align:center"><h1>${title}</h1><p>${body}</p></div>`;

/**
 * Listens on 127.0.0.1 for the portal's redirect to /callback.
 * Callbacks with the wrong state are refused and ignored (another local page
 * cannot complete the login); the first valid one settles the promise.
 */
export async function listenForCallback(state, { timeoutMs = 5 * 60_000 } = {}) {
  let settle;
  const result = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method !== 'GET' || url.pathname !== '/callback') {
      res.writeHead(404).end();
      return;
    }
    if (url.searchParams.get('state') !== state) {
      res.writeHead(400, { 'Content-Type': 'text/html' });
      res.end(page('Login link mismatch', 'Run <code>vondera login</code> again.'));
      return;
    }
    const token = url.searchParams.get('token');
    res.writeHead(token ? 200 : 400, { 'Content-Type': 'text/html' });
    // Settle after the page is flushed: settling closes every socket.
    if (token) {
      res.end(page('Vondera CLI is logged in', 'You can close this tab and go back to your terminal.'), () =>
        settle.resolve(token));
    } else {
      res.end(page('Login cancelled', 'You can close this tab.'), () =>
        settle.reject(new CliError('Login was cancelled in the browser.')));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const timer = setTimeout(
    () => settle.reject(new CliError('Timed out waiting for the browser. Run `vondera login` again.')),
    timeoutMs,
  );
  const close = () => {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  };
  result.then(close, close);

  return { port: server.address().port, result };
}

async function firebasePost(url, body, fetchImpl, form = false) {
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new CliError(json?.error?.message || `Firebase auth failed (${response.status})`);
    error.firebaseCode = json?.error?.message;
    throw error;
  }
  return json;
}

/** Custom token from the portal → this CLI's own Firebase session. */
export async function exchangeCustomToken(config, token, fetchImpl = fetch) {
  const json = await firebasePost(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${config.firebaseApiKey}`,
    { token, returnSecureToken: true },
    fetchImpl,
  );
  return {
    idToken: json.idToken,
    refreshToken: json.refreshToken,
    expiresAt: Date.now() + Number(json.expiresIn) * 1000,
    // Later commands talk to the same environment the login came from.
    apiUrl: config.apiUrl,
    portalUrl: config.portalUrl,
    firebaseApiKey: config.firebaseApiKey,
  };
}

/** A valid ID token, refreshed (and re-saved) when it is within a minute of expiry. */
export async function getIdToken(config, { fetchImpl = fetch, now = Date.now() } = {}) {
  const credentials = readCredentials(config);
  if (!credentials?.refreshToken) throw new CliError(NOT_LOGGED_IN);
  if (credentials.idToken && credentials.expiresAt - 60_000 > now) return credentials;

  let json;
  try {
    json = await firebasePost(
      `https://securetoken.googleapis.com/v1/token?key=${credentials.firebaseApiKey}`,
      { grant_type: 'refresh_token', refresh_token: credentials.refreshToken },
      fetchImpl,
      true,
    );
  } catch (error) {
    // Revoked (revoke-all, password change), disabled or deleted account.
    if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_DISABLED|USER_NOT_FOUND/.test(error.firebaseCode || '')) {
      deleteCredentials(config);
      throw new CliError(SESSION_ENDED);
    }
    throw error;
  }
  const refreshed = {
    ...credentials,
    idToken: json.id_token,
    refreshToken: json.refresh_token,
    expiresAt: now + Number(json.expires_in) * 1000,
  };
  saveCredentials(config, refreshed);
  return refreshed;
}

export function newState() {
  return randomBytes(24).toString('base64url');
}
