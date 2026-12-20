import { spawn } from 'node:child_process';
import { api } from './api.js';
import {
  deleteCredentials,
  exchangeCustomToken,
  listenForCallback,
  newState,
  readCredentials,
  saveCredentials,
  usesEnvCredentials,
} from './auth.js';
import { CliError, EXIT } from './errors.js';

export function openInBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] :
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] :
    ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // The URL is printed too; the developer can open it by hand.
  }
}

export async function login(config, { browser = true, log = console.log, openUrl = openInBrowser, fetchImpl = fetch } = {}) {
  const state = newState();
  const { port, result } = await listenForCallback(state);
  const url = `${config.portalUrl}/cli/authorize?port=${port}&state=${state}`;

  log('Approve the CLI in your browser:');
  log(`  ${url}`);
  if (browser) openUrl(url);
  log('Waiting for approval…');

  const customToken = await result;
  saveCredentials(config, await exchangeCustomToken(config, customToken, fetchImpl));
  const me = await api(config, '/profile', { fetchImpl });
  log(`Logged in as ${me?.name || 'developer'} <${me?.email || 'unknown'}>.`);
  return me;
}

export async function whoami(config, { log = console.log, fetchImpl = fetch } = {}) {
  const me = await api(config, '/profile', { fetchImpl });
  log(`${me?.name || 'developer'} <${me?.email || 'unknown'}>`);
  log(`API: ${readCredentials(config)?.apiUrl}`);
  return me;
}

/**
 * `auth export`: the saved session as one JSON line, for a CI secret (VONDERA_CREDENTIALS).
 * Only the refresh token and the environment it belongs to: the ID token is short-lived and re-fetched.
 */
export function authExport(config, { out = (text) => process.stdout.write(text), warn = console.error } = {}) {
  const saved = readCredentials(config);
  if (!saved?.refreshToken) {
    throw new CliError('You are not logged in. Run `vondera login` first.', { exitCode: EXIT.NOT_LOGGED_IN, code: 'NOT_LOGGED_IN' });
  }
  const { refreshToken, apiUrl, portalUrl, firebaseApiKey } = saved;
  out(`${JSON.stringify({ refreshToken, apiUrl, portalUrl, firebaseApiKey })}\n`);
  warn('Keep this secret: anyone holding it can act as you on the developer API until you use "Sign out all sessions" in the portal.');
  return { refreshToken, apiUrl, portalUrl, firebaseApiKey };
}

export function logout(config, { log = console.log } = {}) {
  const had = readCredentials({ ...config, credentials: undefined }) !== null;
  deleteCredentials(config);
  // shortcut: deletes the local session only; the backend has no per-session
  // revoke yet, so "Sign out all sessions" in the portal is the hard stop.
  log(had
    ? 'Logged out on this computer. To end every session, use "Sign out all sessions" in the portal.'
    : 'You were not logged in.');
  if (usesEnvCredentials(config)) log('VONDERA_CREDENTIALS is set in this environment and still works: unset it, or use "Sign out all sessions" in the portal.');
}
