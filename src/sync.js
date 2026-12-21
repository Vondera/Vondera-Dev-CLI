import fs from 'node:fs';
import path from 'node:path';
import { api as defaultApi } from './api.js';
import { CliError } from './auth.js';
import { confirm, readProject, requireAppId, writeProject } from './project.js';

/**
 * App settings as stored under `settings` in vondera.app.json. Each section
 * maps to one portal settings form: `fields` are what the file keeps (and what
 * push may send); read-only values such as status are left out.
 */
export const SECTIONS = {
  general: { path: '', fields: ['name', 'slug', 'category', 'app_url', 'has_ui', 'instructions'] },
  listing: {
    path: '/listing',
    // The name, short description and description are required in English and Arabic (the *_ar fields) to submit.
    fields: ['short_description', 'short_description_ar', 'description', 'description_ar', 'name_ar', 'youtube_video_link', 'icon', 'images', 'screenshots'],
    required: ['short_description'],
  },
  endpoints: {
    path: '/endpoints',
    fields: ['install_endpoint', 'uninstall_endpoint', 'form_update_endpoint', 'can_fulfill_merchants', 'fulfill_endpoint'],
  },
  scopes: { path: '/scopes', key: 'scopes' },
  webhooks: { path: '/webhooks', key: 'webhook_events' },
  setup_form: { path: '/setup-form', key: 'setup_form' },
  // `plans` (subscription plans, each with a key, name and per-country prices) replaces flat `pricing` when set.
  pricing: { path: '/pricing', fields: ['app_type', 'pricing', 'plans', 'trial_days', 'supported_countries'] },
  // Where Vondera sends payment events. Applies at once: it needs no review.
  payment_webhook: { path: '/payment-webhook', fields: ['url'] },
};

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function pick(source, fields) {
  return Object.fromEntries(fields.map((f) => [f, source?.[f]]));
}

/** Remote section data → the shape kept in the file. */
export function toFileSection(name, remote) {
  const spec = SECTIONS[name];
  return spec.key ? remote?.[spec.key] ?? [] : pick(remote, spec.fields);
}

/**
 * What push would send per section: changed fields only (plus required ones),
 * or the whole list for list sections.
 * @returns {Array<{section: string, changed: string[], body: object}>}
 */
export function planPush(local, remote) {
  const plan = [];
  for (const [name, spec] of Object.entries(SECTIONS)) {
    if (!(name in (local || {}))) continue;
    const mine = local[name];
    const theirs = remote[name];
    if (spec.key) {
      if (!same(mine, theirs)) plan.push({ section: name, changed: [spec.key], body: { [spec.key]: mine } });
      continue;
    }
    const changed = spec.fields.filter((f) => mine?.[f] !== undefined && !same(mine[f], theirs?.[f]));
    if (changed.length === 0) continue;
    const body = pick(mine, [...new Set([...changed, ...(spec.required || [])])]);
    plan.push({ section: name, changed, body });
  }
  return plan;
}

const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

/** Local image paths in the listing become data URIs the backend uploads; URLs pass through. */
export function inlineImages(body, baseDir) {
  const inline = (value) => {
    if (typeof value !== 'string' || /^(https:|data:)/.test(value)) return value;
    const file = path.resolve(baseDir, value);
    const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
    if (!type || !fs.existsSync(file)) {
      throw new CliError(`Listing image "${value}" is not an https URL or a .png/.jpg/.webp/.gif file.`);
    }
    return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
  };
  const out = { ...body };
  for (const key of ['icon', 'thumbnail']) if (out[key]) out[key] = inline(out[key]);
  for (const key of ['images', 'screenshots']) {
    if (Array.isArray(out[key])) out[key] = out[key].map(inline);
  }
  return out;
}

export async function fetchRemoteSettings(config, appId, api = defaultApi) {
  const entries = await Promise.all(
    Object.entries(SECTIONS).map(async ([name, spec]) => [
      name,
      toFileSection(name, await api(config, `/apps/${appId}/settings${spec.path}`)),
    ]),
  );
  return Object.fromEntries(entries);
}

export async function pull(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readProject(cwd);
  const appId = requireAppId(flags, project);
  project.data.app_id = appId;
  project.data.settings = await fetchRemoteSettings(config, appId, api);
  writeProject(project);
  log(`Saved app ${appId}'s settings to ${project.file}.`);
}

function describePlan(plan) {
  return plan.map((p) => `  ${p.section}: ${p.changed.join(', ')}`).join('\n');
}

export async function diff(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readProject(cwd);
  const appId = requireAppId(flags, project);
  const plan = planPush(project.data.settings, await fetchRemoteSettings(config, appId, api));
  log(plan.length ? `Local changes not on Vondera yet:\n${describePlan(plan)}` : 'No differences.');
  return plan;
}

export async function push(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readProject(cwd);
  const appId = requireAppId(flags, project);
  if (!project.data.settings) throw new CliError(`No settings in ${project.file}. Run \`vondera app pull\` first.`);

  const remote = await fetchRemoteSettings(config, appId, api);
  const plan = planPush(project.data.settings, remote);
  if (plan.length === 0) {
    log('Nothing to push: Vondera already matches your file.');
    return [];
  }
  log(`Will update app ${appId}:\n${describePlan(plan)}`);
  const status = (await api(config, `/apps/${appId}/settings`))?.status;
  if (status && status !== 'PENDING') {
    log('This app is live, so these changes stay pending until you submit them for review (`vondera release submit`).');
  }
  if (!(await confirm('Push these changes?', { yes: flags.yes }))) {
    log('Nothing pushed.');
    return [];
  }
  for (const step of plan) {
    const body = step.section === 'listing' ? inlineImages(step.body, project.dir) : step.body;
    await api(config, `/apps/${appId}/settings${SECTIONS[step.section].path}`, { method: 'PUT', body });
    log(`  ✓ ${step.section}`);
  }
  // Re-pull so uploaded images come back as their CDN URLs.
  project.data.settings = await fetchRemoteSettings(config, appId, api);
  writeProject(project);
  return plan;
}
