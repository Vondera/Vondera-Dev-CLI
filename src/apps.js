import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { api as defaultApi } from './api.js';
import { CliError } from './auth.js';
import { EXIT, FORBIDDEN_CODES, UsageError } from './errors.js';
import { readProject, requireAppId, table, terminalPrompt } from './project.js';

const DEFAULT_ICON = fileURLToPath(new URL('../assets/default-icon.png', import.meta.url));
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const MAX_ICON_BYTES = 2 * 1024 * 1024;

/** Icon file → data URI the API uploads (same as the portal's file picker). */
export function iconDataUri(file = DEFAULT_ICON, cwd = process.cwd()) {
  const resolved = path.resolve(cwd, file);
  const type = IMAGE_TYPES[path.extname(resolved).toLowerCase()];
  if (!type) throw new CliError(`Icon must be a .png, .jpg or .webp file: ${file}`);
  if (!fs.existsSync(resolved)) throw new CliError(`Icon not found: ${file}`);
  const bytes = fs.readFileSync(resolved);
  if (bytes.length > MAX_ICON_BYTES) throw new CliError('Icon must be smaller than 2 MB.');
  return `data:${type};base64,${bytes.toString('base64')}`;
}

export async function fetchCategories(config, api = defaultApi) {
  return (await api(config, '/apps/categories')) || [];
}

async function resolveCategory(config, wanted, { api, prompt }) {
  const categories = await fetchCategories(config, api);
  if (wanted) {
    const match = categories.find((c) => c.key === wanted || c.name?.toLowerCase() === String(wanted).toLowerCase());
    if (match) return match.key;
    throw new UsageError(`Unknown category "${wanted}". Choose one of: ${categories.map((c) => c.key).join(', ')}`);
  }
  if (!prompt.interactive()) {
    throw new UsageError(`Pass --category <key>: ${categories.map((c) => c.key).join(', ')}`);
  }
  const index = await prompt.choose('Category:', categories.map((c) => `${c.name} (${c.key})`));
  return categories[index].key;
}

/**
 * Creates an app on Vondera. Missing name/category are asked for in a
 * terminal; the icon defaults to a placeholder you can replace in the listing.
 */
export async function createApp(config, { name, category, icon } = {}, { api = defaultApi, prompt = terminalPrompt, cwd, log = console.log } = {}) {
  let appName = String(name || '').trim();
  if (!appName) {
    if (!prompt.interactive()) throw new UsageError('Pass --name <app name>.');
    appName = (await prompt.ask('App name:')).trim();
    if (!appName) throw new CliError('An app needs a name.');
  }
  const categoryKey = await resolveCategory(config, category, { api, prompt });
  let iconFile = icon;
  if (!iconFile && prompt.interactive()) {
    iconFile = (await prompt.ask('Icon file (png/jpg/webp, Enter for a placeholder):')).trim() || undefined;
  }
  const app = await api(config, '/apps', {
    method: 'POST',
    body: { name: appName, category: categoryKey, icon: iconDataUri(iconFile, cwd) },
  });
  log(`Created app "${app?.name || appName}" (${app?.id}).${iconFile ? '' : ' Replace the placeholder icon in your listing before you publish.'}`);
  return app;
}

/** Existing app or a new one, for `vondera init` in a terminal. Returns null to skip linking. */
export async function pickOrCreateApp(config, { api = defaultApi, prompt = terminalPrompt, cwd, log = console.log, defaultName } = {}) {
  const apps = (await api(config, '/apps')) || [];
  const options = [
    'Create a new app',
    ...apps.map((a) => `${a.name}  (${a.status}, ${a.id})`),
    "Don't link an app yet",
  ];
  const index = await prompt.choose('Which app is this plugin for?', options);
  if (index === 0) {
    const name = await prompt.ask('App name:', defaultName);
    return { app: await createApp(config, { name }, { api, prompt, cwd, log }), created: true };
  }
  if (index === options.length - 1) return null;
  return { app: apps[index - 1], created: false };
}

/** The app if it exists and is yours (the API refuses anyone else's). */
export async function fetchApp(config, appId, api = defaultApi) {
  try {
    return await api(config, `/apps/${appId}`);
  } catch (error) {
    if (error.status === 404) throw new CliError(`No app with id ${appId}. \`vondera apps\` lists yours.`, { code: 'NOT_FOUND' });
    if (error.status === 403 && !FORBIDDEN_CODES.has(error.code)) throw new CliError(`App ${appId} belongs to another developer. If it is a team's app, switch with \`vondera account\`.`, { exitCode: EXIT.FORBIDDEN, code: 'FORBIDDEN' });
    throw error;
  }
}

export async function create(config, flags, { log = console.log, api = defaultApi, prompt = terminalPrompt, cwd } = {}) {
  const app = await createApp(config, { name: flags.name, category: flags.category, icon: flags.icon }, { api, prompt, cwd, log });
  log(`Next: link a folder with \`vondera init <folder> --app ${app?.id}\` or \`vondera app pull --app ${app?.id}\`.`);
  return app;
}

export async function info(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const app = await fetchApp(config, requireAppId(flags, readProject(cwd)), api);
  const endpoint = (url) => url || '(not set)';
  log(`${app.name}  v${app.version}  ${app.status}${app.haveUpdate ? '  (unsubmitted changes)' : ''}`);
  log(table([
    { field: 'id', value: app.id },
    { field: 'slug', value: app.slug },
    { field: 'category', value: app.category },
    { field: 'client id', value: app.client_id },
    { field: 'pricing', value: app.app_type },
    { field: 'installs', value: app.installsCount ?? 0 },
    { field: 'scopes', value: (app.scopes || []).map((s) => s.scope || s).join(', ') || '(none)' },
    { field: 'install endpoint', value: endpoint(app.install_endpoint) },
    { field: 'uninstall endpoint', value: endpoint(app.uninstall_endpoint) },
    { field: 'ready to publish', value: app.readyForPublish ? 'yes' : 'no (see `vondera release status`)' },
  ], ['field', 'value']));
  return app;
}
