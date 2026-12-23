import fs from 'node:fs';
import path from 'node:path';
import { api as defaultApi } from './api.js';
import { CliError } from './auth.js';
import { EXIT } from './errors.js';
import { confirm, readProject, requireAppId, table, writeProject } from './project.js';

/**
 * Extensions are declared in vondera.app.json:
 *   "extensions": [{ "name", "type": "block"|"embed", "target": "home"|"pdp"|"all",
 *                    "slot"?, "source": "extensions/banner.liquid", "metafield_namespaces"?,
 *                    "replaces"? (e.g. ["quantity_offers"] on a pdp_buybox_after embed),
 *                    "runtime"? ("frame": the script runs isolated in its own frame, as every new script does),
 *                    "connect"? (servers the script may call or load code from, up to 5 https addresses), "id"? }]
 * `id` is filled in by `vondera ext push` the first time it creates the extension.
 */
function context(flags, cwd) {
  const project = readProject(cwd);
  return { project, appId: requireAppId(flags, project), declared: project.data.extensions || [] };
}

function findDeclared(declared, name) {
  const entry = declared.find((e) => e.name === name);
  if (!entry) {
    const names = declared.map((e) => e.name).join(', ') || 'none';
    throw new CliError(`No extension named "${name}" in vondera.app.json (declared: ${names}).`);
  }
  return entry;
}

function readSource(project, entry) {
  const file = path.resolve(project.dir, entry.source || '');
  if (!entry.source || !fs.existsSync(file)) {
    throw new CliError(`Extension "${entry.name}": source file ${entry.source || '(missing "source")'} not found.`);
  }
  return { file, source: fs.readFileSync(file, 'utf8') };
}

function payload(entry, source) {
  return {
    type: entry.type,
    target: entry.target,
    ...(entry.slot ? { slot: entry.slot } : {}),
    name: entry.name,
    source,
    metafield_namespaces: entry.metafield_namespaces || [],
    // Only when declared: leaving it out keeps the value already on Vondera.
    ...(Array.isArray(entry.replaces) ? { replaces: entry.replaces } : {}),
    ...(entry.runtime ? { runtime: entry.runtime } : {}),
    ...(Array.isArray(entry.connect) ? { connect: entry.connect } : {}),
  };
}

async function remoteByName(config, appId, api) {
  const data = await api(config, `/apps/${appId}/extensions`);
  return { list: data?.extensions || [], rules: data?.rules };
}

export async function list(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const { appId } = context(flags, cwd);
  const { list: extensions } = await remoteByName(config, appId, api);
  log(table(
    extensions.map((e) => ({
      name: e.name,
      type: e.type,
      target: e.slot ? `${e.target}/${e.slot}` : e.target,
      status: e.retired ? 'retired' : e.reviewStatus,
      draft: `v${e.draftVersion}`,
      live: e.liveVersion ? `v${e.liveVersion}` : '-',
      id: e.id,
    })),
    ['name', 'type', 'target', 'status', 'draft', 'live', 'id'],
  ));
  return extensions;
}

const fileName = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** A working block with a script, declared in vondera.app.json. Nothing is sent to Vondera. */
export function create(flags, name, { log = console.log, cwd } = {}) {
  const project = readProject(cwd);
  const declared = project.data.extensions || [];
  if (declared.some((e) => e.name === name)) throw new CliError(`"${name}" is already in vondera.app.json.`);
  const source = `extensions/${fileName(name) || `extension-${declared.length + 1}`}.liquid`;
  const file = path.resolve(project.dir, source);
  if (fs.existsSync(file)) throw new CliError(`${source} already exists.`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(new URL('../templates/extension.liquid', import.meta.url), file);
  project.data.extensions = [...declared, { name, type: 'block', target: 'all', source }];
  writeProject(project);
  log(`  ✓ ${source}\nSee it on your Test Flight stores while you edit: vondera ext dev "${name}"`);
}

/** Writes each live (non-retired) extension's draft source to extensions/ and declares it. */
export async function pull(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const { project, appId, declared } = context(flags, cwd);
  const { list: remote } = await remoteByName(config, appId, api);
  const dir = path.join(project.dir, 'extensions');
  fs.mkdirSync(dir, { recursive: true });

  for (const e of remote.filter((r) => !r.retired)) {
    const existing = declared.find((d) => d.id === e.id || d.name === e.name);
    const source = existing?.source ||
      `extensions/${fileName(e.name) || e.id}.liquid`;
    fs.writeFileSync(path.resolve(project.dir, source), e.source || '');
    const entry = {
      id: e.id,
      name: e.name,
      type: e.type,
      target: e.target,
      ...(e.slot ? { slot: e.slot } : {}),
      source,
      metafield_namespaces: e.metafield_namespaces || [],
      ...(e.replaces?.length ? { replaces: e.replaces } : {}),
      ...(e.runtime === 'frame' ? { runtime: e.runtime } : {}),
      ...(e.connect?.length ? { connect: e.connect } : {}),
    };
    if (existing) Object.assign(existing, entry);
    else declared.push(entry);
    log(`  ✓ ${e.name} → ${source}`);
  }
  project.data.app_id = appId;
  project.data.extensions = declared;
  writeProject(project);
}

/** Validation + preview for one declared extension; writes a previewable HTML file. */
export async function check(config, appId, project, entry, { log = console.log, api = defaultApi } = {}) {
  const { source } = readSource(project, entry);
  const validation = await api(config, `/apps/${appId}/extensions/validate`, { method: 'POST', body: { source } });
  const preview = await api(config, `/apps/${appId}/extensions/preview`, { method: 'POST', body: { source } });
  const problems = [...(preview?.errors || []), ...(preview?.violations || []).map((v) => v.label || v.type)];

  const outDir = path.join(project.dir, '.vondera');
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `preview-${entry.name.replace(/[^\w-]+/g, '_')}.html`);
  fs.writeFileSync(outFile, `<!doctype html><meta charset="utf-8"><style>${preview?.css || ''}</style>\n${preview?.html || ''}\n`);

  const warnings = (validation?.script?.checks || []).filter((c) => c.refusedForNew)
    .map((c) => `The script ${c.label}. Only an extension that already did this can still save it.`);
  for (const w of warnings) log(`  ! ${w}`);
  if (problems.length) {
    log(`  ✗ ${entry.name}: ${problems.length} problem(s)`);
    for (const p of problems) log(`    - ${p}`);
  } else {
    log(`  ✓ ${entry.name} is valid. Preview: ${outFile}`);
  }
  return { ok: validation?.valid !== false && problems.length === 0, outFile, problems, warnings, javascriptStripped: Boolean(validation?.javascriptStripped) };
}

export async function validate(config, flags, name, opts = {}) {
  const { project, appId, declared } = context(flags, opts.cwd);
  const targets = name ? [findDeclared(declared, name)] : declared;
  if (targets.length === 0) throw new CliError('No extensions declared in vondera.app.json.');
  let ok = true;
  for (const entry of targets) {
    const result = await check(config, appId, project, entry, opts);
    opts.collect?.push({ name: entry.name, ok: result.ok, problems: result.problems, warnings: result.warnings, javascript_stripped: result.javascriptStripped });
    ok = result.ok && ok;
  }
  if (!ok) process.exitCode = EXIT.CHECK_FAILED;
  return ok;
}

/** Create or update drafts on Vondera from the declared extensions. */
export async function push(config, flags, name, { log = console.log, api = defaultApi, cwd } = {}) {
  const { project, appId, declared } = context(flags, cwd);
  const targets = name ? [findDeclared(declared, name)] : declared;
  if (targets.length === 0) throw new CliError('No extensions declared in vondera.app.json.');
  const { list: remote } = await remoteByName(config, appId, api);

  for (const entry of targets) {
    const { source } = readSource(project, entry);
    const existing = remote.find((r) => (entry.id && r.id === entry.id) || r.name === entry.name);
    if (existing) {
      await api(config, `/apps/${appId}/extensions/${existing.id}`, { method: 'PUT', body: payload(entry, source) });
      entry.id = existing.id;
      log(`  ✓ updated draft of ${entry.name}`);
    } else {
      const created = await api(config, `/apps/${appId}/extensions`, { method: 'POST', body: payload(entry, source) });
      entry.id = created?.id;
      log(`  ✓ created ${entry.name}`);
    }
  }
  project.data.extensions = declared;
  writeProject(project);
  log('Drafts show on your Test Flight stores. Submit for review with `vondera ext submit <name>`.');
}

/** Watch one extension's source: validate, preview and update the draft on every save. */
export async function dev(config, flags, name, { log = console.log, api = defaultApi, cwd, watch = fs.watch } = {}) {
  const { project, appId, declared } = context(flags, cwd);
  const entry = findDeclared(declared, name);
  const { file } = readSource(project, entry);
  const runOnce = async () => {
    log(`\n${new Date().toTimeString().slice(0, 8)}  ${path.relative(project.dir, file)} changed`);
    try {
      const { ok } = await check(config, appId, project, entry, { log, api });
      if (ok && flags.push !== false) await push(config, flags, name, { log, api, cwd });
    } catch (error) {
      log(`  ✗ ${error.message}`);
    }
  };
  await runOnce();
  let timer = null;
  const watcher = watch(file, () => {
    clearTimeout(timer);
    timer = setTimeout(runOnce, 150); // editors fire several events per save
  });
  log(`Watching ${file}. Press Ctrl-C to stop.`);
  return { close: () => watcher.close() };
}

async function remoteId(config, appId, entry, api) {
  if (entry.id) return entry.id;
  const { list: remote } = await remoteByName(config, appId, api);
  const match = remote.find((r) => r.name === entry.name);
  if (!match) throw new CliError(`"${entry.name}" is not on Vondera yet. Run \`vondera ext push ${entry.name}\`.`);
  return match.id;
}

export async function submit(config, flags, name, { log = console.log, api = defaultApi, cwd } = {}) {
  const { appId, declared } = context(flags, cwd);
  const id = await remoteId(config, appId, findDeclared(declared, name), api);
  await api(config, `/apps/${appId}/extensions/${id}/submit`, { method: 'POST', body: {} });
  log(`Submitted ${name} for review.`);
}

export async function retire(config, flags, name, { log = console.log, api = defaultApi, cwd } = {}) {
  const { appId, declared } = context(flags, cwd);
  const id = await remoteId(config, appId, findDeclared(declared, name), api);
  if (!(await confirm(`Retire ${name}? It stops rendering on every store.`, { yes: flags.yes }))) {
    log('Nothing changed.');
    return;
  }
  await api(config, `/apps/${appId}/extensions/${id}/retire`, { method: 'POST', body: {} });
  log(`Retired ${name}.`);
}
