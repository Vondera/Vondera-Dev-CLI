import { api as defaultApi } from './api.js';
import { UsageError } from './errors.js';
import { readProject, requireAppId, table } from './project.js';

export const LIFECYCLE_ACTIONS = ['install', 'uninstall', 'form_update', 'fulfill'];

/**
 * Sends a signed test delivery from Vondera to the app's saved URL for an
 * event or lifecycle endpoint. With --store (or the linked store) and a
 * running `vondera dev`, it goes to your tunnel instead of the live server.
 */
export async function trigger(config, flags, name, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readProject(cwd);
  const appId = requireAppId(flags, project);

  if (!name || flags.list) {
    const events = (await api(config, '/apps/webhooks/available')) || [];
    log('Lifecycle endpoints:');
    log(`  ${LIFECYCLE_ACTIONS.join(', ')}`);
    log('\nWebhook events:');
    log(table(events.map((e) => ({ event: e.event, title: e.title })), ['event', 'title']));
    if (!name && !flags.list) throw new UsageError('Usage: vondera trigger <event|endpoint> [--store <id>]');
    return { lifecycle: LIFECYCLE_ACTIONS, events };
  }

  const storeId = flags.store || project.data.store_id;
  const body = storeId ? { store_id: storeId } : {};
  const path = LIFECYCLE_ACTIONS.includes(name)
    ? `/apps/${appId}/settings/endpoints/${encodeURIComponent(name)}/test`
    : `/apps/${appId}/settings/webhooks/${encodeURIComponent(name)}/test`;
  const result = await api(config, path, { method: 'POST', body });

  const where = storeId
    ? `store ${storeId}'s dev tunnel (or the saved URL if \`vondera dev\` is not running)`
    : "the app's saved URL";
  if (result?.success === false) {
    log(`✗ ${name} → ${where}: ${result?.status ?? ''} ${result?.error || result?.message || 'delivery failed'}`.trim());
    process.exitCode = 1;
  } else {
    log(`✓ ${name} → ${where}${result?.status ? ` (HTTP ${result.status})` : ''}`);
  }
  if (!storeId) log('  Tip: pass --store <id> while `vondera dev` runs to send this to your machine instead.');
  return result;
}
