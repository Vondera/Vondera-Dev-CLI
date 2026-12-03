import { spawn } from 'node:child_process';
import { api } from './api.js';
import {
  deleteCredentials,
  exchangeCustomToken,
  listenForCallback,
  newState,
  readCredentials,
  saveCredentials,
} from './auth.js';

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

export function logout(config, { log = console.log } = {}) {
  const had = readCredentials(config) !== null;
  deleteCredentials(config);
  // shortcut: deletes the local session only; the backend has no per-session
  // revoke yet, so "Sign out all sessions" in the portal is the hard stop.
  log(had
    ? 'Logged out on this computer. To end every session, use "Sign out all sessions" in the portal.'
    : 'You were not logged in.');
}
