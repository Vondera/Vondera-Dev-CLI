import { CliError, getIdToken } from './auth.js';

// Chosen once per run: `vondera account use` in another terminal must not move a running `vondera dev`,
// whose cleanup has to reach the account it started on.
const accounts = new WeakMap();
function accountFor(config, credentials) {
  if (!accounts.has(config)) accounts.set(config, config.account || credentials.accountId);
  return accounts.get(config);
}

/**
 * Calls the developer API (`/api/developers/...`) as the logged-in developer.
 * @returns {Promise<any>} the envelope's `data`
 */
export async function api(config, apiPath, { method = 'GET', body, fetchImpl = fetch } = {}) {
  const credentials = await getIdToken(config, { fetchImpl });
  const account = accountFor(config, credentials);
  const response = await fetchImpl(`${credentials.apiUrl}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${credentials.idToken}`,
      'Content-Type': 'application/json',
      Language: 'en',
      ...(account && { 'X-Developer-Account': account }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (response.ok) return json?.data;

  const code = json?.data?.code || json?.code;
  const message = {
    CLI_ACTION_NOT_ALLOWED: `This action is only available in the developer portal: ${credentials.portalUrl}`,
    MFA_REQUIRED: 'This needs multi-factor authentication. Run `vondera login` again.',
    MFA_ENABLE_REQUIRED: `Turn on multi-factor authentication in the portal first: ${credentials.portalUrl}/dashboard/settings#security`,
    DEVELOPER_NOT_APPROVED: 'Your developer account is waiting for Vondera approval.',
    NOT_TEAM_MEMBER: 'You are not on this developer team (any more). Run `vondera account` to see the accounts you can use.',
  }[code];
  const error = new CliError(
    message || json?.message || `Request failed: ${method} ${apiPath} (${response.status})`,
  );
  error.status = response.status;
  error.code = code;
  error.data = json?.data;
  throw error;
}
