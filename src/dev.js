import { api as defaultApi } from './api.js';
import { startApp } from './app-process.js';
import { CliError } from './auth.js';
import { startLoggingProxy } from './proxy.js';
import { ensureCloudflared, startCloudflared, waitForTunnel } from './tunnel.js';

const defaultDeps = {
  api: defaultApi,
  startProxy: startLoggingProxy,
  startTunnel: startCloudflared,
  ensureCloudflared,
  startApp,
  waitForTunnel,
};

async function pickApp(config, appId, deps) {
  if (appId) return appId;
  const apps = (await deps.api(config, '/apps')) || [];
  const list = apps.map((a) => `  ${a.id}  ${a.name || ''}`).join('\n');
  throw new CliError(`Pick an app with --app <id>:\n${list || '  (you have no apps yet)'}`);
}

async function pickStore(config, storeId, deps) {
  if (storeId) return storeId;
  const stores = (await deps.api(config, '/test-flight/stores'))?.stores || [];
  if (stores.length === 1) return stores[0].store_id;
  const list = stores.map((s) => `  ${s.store_id}  ${s.store_name}`).join('\n');
  throw new CliError(stores.length
    ? `Pick a Test Flight store with --store <id>:\n${list}`
    : 'You have no Test Flight stores. Add one under Testing stores in the developer portal.');
}

function setDevUrl(config, appId, storeId, devUrl, deps) {
  return deps.api(config, `/apps/${appId}/test-flight/tokens`, {
    method: 'POST',
    body: { store_id: storeId, dev_url: devUrl },
  });
}

/** Points the Test Flight store back at the app's own endpoints. */
export async function clearDev(config, { appId, storeId, log = console.log }, deps = defaultDeps) {
  const app = await pickApp(config, appId, deps);
  const store = await pickStore(config, storeId, deps);
  await setDevUrl(config, app, store, '', deps);
  log(`Store ${store} uses ${app}'s own endpoints again.`);
}

/**
 * `vondera dev`: start the plugin (unless it already runs), tunnel → logging proxy → plugin on
 * localhost, and route the app's install on one Test Flight store to the tunnel until stopped.
 * `ended` resolves when the plugin stopped by itself and the store is restored.
 * @returns {Promise<{url: string, stop: () => Promise<void>, ended: Promise<void>}>}
 */
export async function dev(config, { dir, appId, storeId, port = 3000, tunnelUrl, log = console.log }, deps = defaultDeps) {
  const app = await pickApp(config, appId, deps);
  const store = await pickStore(config, storeId, deps);
  // Asked for before the plugin's own output fills the terminal.
  const command = tunnelUrl ? null : await deps.ensureCloudflared(config, { log });
  // Ready before the store is routed: Vondera calls /install right then.
  const plugin = await deps.startApp({ dir, port, log });
  try {
    return await connect(config, { app, store, port, tunnelUrl, command, plugin, log }, deps);
  } catch (error) {
    plugin?.stop();
    throw error;
  }
}

async function connect(config, { app, store, port, tunnelUrl, command, plugin, log }, deps) {

  let proxy = null;
  let tunnel;
  if (tunnelUrl) {
    tunnel = { url: tunnelUrl.replace(/\/+$/, ''), stop: () => {} };
  } else {
    proxy = await deps.startProxy({ targetPort: port, log });
    log('Starting a Cloudflare tunnel…');
    try {
      tunnel = await deps.startTunnel(proxy.port, { command });
      await deps.waitForTunnel(tunnel.url);
    } catch (error) {
      tunnel?.stop();
      proxy.close();
      throw error;
    }
  }

  let routed;
  try {
    routed = await setDevUrl(config, app, store, tunnel.url, deps);
  } catch (error) {
    tunnel.stop();
    proxy?.close();
    throw error;
  }

  log(`Tunnel  ${tunnel.url} → http://localhost:${port}`);
  log(`${routed?.created ? 'Installed' : 'Reinstalled'} app ${app} on store ${store} (installation ${routed?.installation_id}).`);
  log('Lifecycle calls, webhooks and fulfillment for this store now reach your machine.');
  log(proxy ? 'Requests:' : 'Requests go straight to your tunnel; vondera does not log them with --tunnel-url.');

  let stopping = null;
  const stop = () => {
    stopping ??= (async () => {
      try {
        await setDevUrl(config, app, store, '', deps);
        log(`\nStore ${store} uses the app's own endpoints again.`);
      } catch (error) {
        log(`\nCould not restore the store (${error.message}). Run: vondera dev --app ${app} --store ${store} --clear`);
      } finally {
        tunnel.stop();
        proxy?.close();
        plugin?.stop();
      }
    })();
    return stopping;
  };
  const ended = plugin
    ? plugin.exited.then(() => { if (!stopping) log('\nYour app stopped.'); return stop(); })
    : new Promise(() => {});
  return { url: tunnel.url, stop, ended };
}
