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
  const account = teamAccount(config);
  if (account) log(`Working on the account ${account.label} (see \`vondera account\`)`);
  return me;
}

/** The team account in use, or null when you work on your own. */
export function teamAccount(config) {
  const saved = readCredentials(config);
  const id = config.account || saved?.accountId;
  if (!id) return null;
  return { id, label: saved?.accountId === id && saved.accountName ? `${saved.accountName} (${id})` : id };
}

/** `account`: your own account and the teams you are on, with the one in use marked. */
export async function accounts(config, { log = console.log, fetchImpl = fetch } = {}) {
  const list = (await api(config, '/team/accounts', { fetchImpl })) || [];
  const inUse = config.account || readCredentials(config)?.accountId || list[0]?.id;
  const rows = list.map((a) => ({ ...a, current: a.id === inUse }));
  for (const a of rows) log(`${a.current ? '*' : ' '} ${a.id}  ${a.name}  (${a.role})`);
  return rows;
}

/** `account use <id>`: later commands work on that account. Your own id goes back to your own. */
export async function useAccount(config, id, { log = console.log, fetchImpl = fetch } = {}) {
  if (config.account || usesEnvCredentials(config)) {
    throw new CliError('This session comes from the environment. Set VONDERA_ACCOUNT to the account id instead.', { exitCode: EXIT.USAGE, code: 'USAGE' });
  }
  const account = (await accounts(config, { log: () => {}, fetchImpl })).find((a) => a.id === id);
  if (!account) throw new CliError(`You can't use the account ${id}. Run \`vondera account\` for the list.`, { exitCode: EXIT.FORBIDDEN, code: 'NOT_TEAM_MEMBER' });
  const { accountId: _id, accountName: _name, ...session } = readCredentials(config);
  saveCredentials(config, account.role === 'owner' ? session : { ...session, accountId: id, accountName: account.name });
  log(`Now working on ${account.name} (${account.role}).`);
  return { id, name: account.name, role: account.role };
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
  const { refreshToken, apiUrl, portalUrl, firebaseApiKey, accountId } = saved;
  const session = { refreshToken, apiUrl, portalUrl, firebaseApiKey, ...(accountId && { accountId }) };
  out(`${JSON.stringify(session)}\n`);
  warn('Keep this secret: anyone holding it can act as you on the developer API until you use "Sign out all sessions" in the portal.');
  return session;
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
