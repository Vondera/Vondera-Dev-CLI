import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api as defaultApi } from './api.js';
import { createApp, fetchApp, pickOrCreateApp } from './apps.js';
import { CliError } from './auth.js';
import { UsageError } from './errors.js';
import { PROJECT_FILE, terminalPrompt } from './project.js';
import { fetchRemoteSettings } from './sync.js';

const TEMPLATE_DIR = fileURLToPath(new URL('../templates/plugin/', import.meta.url));
// AI_INSTRUCTIONS.md, AGENTS.md and CLAUDE.md for AI assistants; written next to the plugin, never uploaded.
const DOCS_DIR = fileURLToPath(new URL('../templates/plugin-docs/', import.meta.url));
// npm strips dotfiles like .gitignore from published packages, so the template keeps them undotted.
const RENAMES = { gitignore: '.gitignore', 'env.example': '.env.example' };

function copyTemplate(from, to, vars) {
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, RENAMES[entry.name] || entry.name);
    if (entry.isDirectory()) {
      fs.mkdirSync(target, { recursive: true });
      copyTemplate(source, target, vars);
    } else {
      const text = fs.readFileSync(source, 'utf8').replace(/\{\{(\w+)\}\}/g, (m, key) => vars[key] ?? m);
      fs.writeFileSync(target, text);
    }
  }
}

/**
 * Which app the new plugin belongs to:
 *   --app <id>   an existing app (checked against your account)
 *   --create     a new app (--name, --category, --icon)
 *   neither      pick or create in a terminal; unlinked when not interactive
 */
async function resolveApp(config, flags, { api, prompt, log, cwd, defaultName }) {
  if (flags.app && flags.create) throw new UsageError('Use either --app <id> or --create, not both.');
  if (flags.app) return { app: await fetchApp(config, flags.app, api), created: false };
  if (flags.create) {
    const app = await createApp(
      config,
      { name: flags.name || defaultName, category: flags.category, icon: flags.icon },
      { api, prompt, cwd, log },
    );
    return { app, created: true };
  }
  if (!prompt.interactive()) return null;
  return pickOrCreateApp(config, { api, prompt, cwd, log, defaultName });
}

/** Only one Test Flight store → use it; several → leave it for `--store`. */
async function defaultStore(config, flags, api) {
  if (flags.store) return flags.store;
  const stores = (await api(config, '/test-flight/stores'))?.stores || [];
  return stores.length === 1 ? stores[0].store_id : undefined;
}

/** `vondera init <folder>`: a working plugin server, linked to a new or existing app. */
export async function init(config, dir, flags = {}, {
  log = console.log,
  cwd = process.cwd(),
  api = defaultApi,
  prompt = terminalPrompt,
} = {}) {
  if (!dir) throw new UsageError('Usage: vondera init <folder> [--app <id> | --create]');
  const target = path.resolve(cwd, dir);
  if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
    throw new CliError(`${target} already exists and is not empty.`);
  }
  const folderName = path.basename(target);
  const linked = await resolveApp(config, flags, { api, prompt, log, cwd, defaultName: folderName });
  const app = linked?.app;

  const project = { dev_port: 3000 };
  if (app) {
    project.app_id = app.id;
    const storeId = await defaultStore(config, flags, api);
    if (storeId) project.store_id = storeId;
    project.settings = await fetchRemoteSettings(config, app.id, api);
  } else if (flags.store) {
    project.store_id = flags.store;
  }

  fs.mkdirSync(target, { recursive: true });
  const vars = {
    NAME: app?.name || folderName,
    PACKAGE_NAME: folderName.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'vondera-app',
    APP_ID: app?.id || '',
    CLIENT_ID: app?.client_id || '',
  };
  copyTemplate(TEMPLATE_DIR, target, vars);
  copyTemplate(DOCS_DIR, target, vars);
  fs.writeFileSync(path.join(target, PROJECT_FILE), `${JSON.stringify(project, null, 2)}\n`);

  log(`\nCreated ${target}${app ? ` for "${app.name}" (${app.id})` : ''}\n`);
  log('Next:');
  log(`  cd ${path.relative(cwd, target) || '.'}`);
  log('  npm install');
  log('  cp .env.example .env      # add the client secret from the portal (your app → Credentials; on a team, ask the owner)');
  if (!app) log('  vondera app pull --app <id>   # link the folder to an app (`vondera apps` lists them)');
  if (linked?.created || (app && !app.install_endpoint)) {
    log('  # set settings.endpoints in vondera.app.json to https://<your-domain>/install, /uninstall');
    log('  # and webhooks to /webhooks/vondera, then: vondera app push');
  }
  log('  vondera dev               # starts the app and connects your test store to it');
  return { target, app: app || null, created: Boolean(linked?.created) };
}
