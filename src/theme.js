import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { api as defaultApi } from './api.js';
import { CliError } from './auth.js';
import { EXIT, UsageError } from './errors.js';
import { openInBrowser } from './commands.js';
import { table } from './project.js';
import { inlineImages } from './sync.js';

/**
 * Liquid themes. A theme folder holds vondera.theme.json ({ theme_id, store_id, listing }) and the
 * OS 2.0 folders. The server runs the one theme check; there is no local linter.
 */
export const THEME_FILE = 'vondera.theme.json';
const TOP = new Set(['layout', 'templates', 'sections', 'snippets', 'assets', 'config', 'locales']);
// Packed copy first (npm), then the monorepo's starter (running from a checkout).
const STARTERS = [
  fileURLToPath(new URL('../templates/theme-starter/', import.meta.url)),
  fileURLToPath(new URL('../../../Themes/vondera-starter/', import.meta.url)),
];
// README and AI instructions written next to a new theme ({{THEME_NAME}} filled in); never theme source.
const THEME_DOCS = fileURLToPath(new URL('../templates/theme-docs/', import.meta.url));

function findThemeDir(cwd = process.cwd()) {
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, THEME_FILE))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(cwd);
  }
}

export function readThemeProject(cwd) {
  const dir = findThemeDir(cwd);
  const file = path.join(dir, THEME_FILE);
  let data = {};
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      throw new CliError(`${file} is not valid JSON: ${error.message}`);
    }
  }
  return { dir, file, data };
}

function writeThemeProject(project) {
  fs.writeFileSync(project.file, `${JSON.stringify(project.data, null, 2)}\n`);
}

function themeId(flags, project) {
  const id = flags.theme || project.data.theme_id;
  if (!id) throw new UsageError(`Which theme? Pass --theme <id>, or set "theme_id" in ${THEME_FILE} (\`vondera theme list\` shows ids).`);
  return id;
}

/** Theme-relative path of a file in the folder, or null when it isn't theme source. */
function themePath(dir, file) {
  const rel = path.relative(dir, file).split(path.sep).join('/');
  const parts = rel.split('/');
  if (parts.length < 2 || !TOP.has(parts[0]) || parts.some((p) => p.startsWith('.'))) return null;
  return rel;
}

/** path → base64 for every theme file under `dir` (top-level files and dotfiles are skipped). */
export function readThemeFiles(dir) {
  const files = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) {
        const rel = themePath(dir, full);
        if (rel) files[rel] = fs.readFileSync(full).toString('base64');
      }
    }
  })(dir);
  if (!Object.keys(files).length) throw new CliError(`No theme files in ${dir} (expected layout/, templates/, sections/, …).`);
  return files;
}

export function printReport(report, log = console.log) {
  const lines = (title, items) => items?.length && log(`${title} (${items.length})\n${items.map((i) => `  ${i.path || 'theme'}  ${i.message}`).join('\n')}`);
  lines('Errors', report.errors);
  lines('Warnings', report.warnings);
  lines('Hints', report.hints);
  log(report.ok
    ? `✓ Theme check passed: ${report.stats.files} files, ${(report.stats.bytes / 1024).toFixed(0)} KB.`
    : `✗ Theme check failed with ${report.errors.length} error(s).`);
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name));
    else fs.copyFileSync(path.join(from, e.name), path.join(to, e.name));
  }
}

/** The copy is the developer's theme now: its own name, version 1.0.0, no Vondera author or links. */
function renameTheme(dir, name) {
  const file = path.join(dir, 'config', 'settings_schema.json');
  const schema = JSON.parse(fs.readFileSync(file, 'utf8'));
  const info = schema.find((s) => s?.name === 'theme_info');
  if (!info) return;
  Object.assign(info, { theme_name: name, theme_version: '1.0.0', theme_author: '', theme_documentation_url: '', theme_support_url: '' });
  fs.writeFileSync(file, `${JSON.stringify(schema, null, 2)}\n`);
}

/** `theme init <folder>`: a copy of Vondera's starter theme, renamed. */
export async function init(config, flags, folder, { log = console.log, cwd = process.cwd(), starters = STARTERS } = {}) {
  if (!folder) throw new UsageError('Usage: vondera theme init <folder> [--theme <id>] [--store <id>]');
  const dir = path.resolve(cwd, folder);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new CliError(`${dir} is not empty.`);
  const starter = starters.find((s) => fs.existsSync(path.join(s, 'layout', 'theme.liquid')));
  if (!starter) throw new CliError('The starter theme is missing from this install of the CLI.');
  copyDir(starter, dir);
  const name = flags.name || path.basename(dir);
  renameTheme(dir, name);
  for (const file of fs.readdirSync(THEME_DOCS)) {
    fs.writeFileSync(path.join(dir, file), fs.readFileSync(path.join(THEME_DOCS, file), 'utf8').replaceAll('{{THEME_NAME}}', name));
  }
  const data = { theme_id: flags.theme || '', store_id: flags.store || '' };
  writeThemeProject({ file: path.join(dir, THEME_FILE), data });
  log(`Created ${folder} from Vondera's starter theme, with a README.md and AI_INSTRUCTIONS.md for AI assistants.`);
  log(`Next: cd ${folder}, then \`vondera theme push --create --name "My theme"\` or set "theme_id" in ${THEME_FILE}.`);
  return dir;
}

/** `theme check`: the server's report for the folder; nothing is stored. */
export async function check(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readThemeProject(cwd);
  const report = await api(config, '/themes/check', { method: 'POST', body: { files: readThemeFiles(project.dir) } });
  printReport(report, log);
  if (!report.ok) {
    throw new CliError('Fix the errors above, then run `vondera theme check` again.', { exitCode: EXIT.CHECK_FAILED, code: 'CHECK_FAILED', details: report });
  }
  return report;
}

const LISTING_KEYS = ['description', 'thumbnail', 'screenshots', 'categories', 'storeSizes'];

/**
 * The "listing" block of vondera.theme.json, images inlined, with the hash of what it would send.
 * Null when there is no listing block. Keys left out keep the theme's current values (`current`).
 */
function listingBody(project, current = {}) {
  const local = project.data.listing;
  if (!local) return null;
  if (typeof local !== 'object' || Array.isArray(local)) throw new CliError(`"listing" in ${THEME_FILE} must be an object.`);
  const unknown = Object.keys(local).filter((k) => !LISTING_KEYS.includes(k));
  if (unknown.length) throw new UsageError(`Unknown listing field(s) in ${THEME_FILE}: ${unknown.join(', ')}. Use ${LISTING_KEYS.join(', ')}.`);
  const listing = inlineImages({ ...local }, project.dir);
  // Hash the file's listing (image bytes included), not the merged one, so a portal edit isn't undone.
  const hash = createHash('sha256').update(JSON.stringify(listing)).digest('hex').slice(0, 16);
  const merged = { description: '', screenshots: [], categories: [], ...current, ...listing };
  delete merged.demoUrl; // no longer accepted
  return { listing: merged, hash };
}

const listingHint = (error) => {
  if (/listing\.categories/.test(error.message || '')) error.message += ' Run `vondera theme categories` for the ids.';
  return error;
};

/** `theme push`: the folder becomes a new draft version. --create makes the theme first. */
export async function push(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readThemeProject(cwd);
  if (flags.create) {
    const id = flags.theme || project.data.theme_id || path.basename(project.dir).toLowerCase().replace(/[^a-z0-9-]+/g, '-');
    const listed = listingBody(project);
    const theme = await api(config, '/themes', {
      method: 'POST',
      body: { id, name: flags.name || path.basename(project.dir), ...(listed && { listing: listed.listing }) },
    }).catch((error) => { throw listingHint(error); });
    project.data.theme_id = theme.id;
    if (listed) project.data.listing_pushed = listed.hash;
    writeThemeProject(project);
    log(`Created theme ${theme.id} and saved it in ${THEME_FILE}.`);
  } else if (project.data.listing) {
    await pushListing(config, flags, project, { log, api });
  }
  const id = themeId(flags, project);
  try {
    const version = await api(config, `/themes/${id}/versions`, {
      method: 'POST',
      body: { files: readThemeFiles(project.dir), notes: flags.notes || '' },
    });
    printReport(version.check, log);
    log(`Uploaded version ${version.version} as a draft. Submit it for review: \`vondera theme submit\`.`);
    return version;
  } catch (error) {
    if (error.data?.check) printReport(error.data.check, log);
    throw error;
  }
}

/** Send the listing block when it changed since the last push (images are uploaded each time it's sent). */
async function pushListing(config, flags, project, { log, api }) {
  const id = themeId(flags, project);
  if (listingBody(project).hash === project.data.listing_pushed) return log('Listing unchanged.');
  const current = (await api(config, `/themes/${id}`))?.theme?.listing || {};
  const { listing, hash } = listingBody(project, current);
  await api(config, `/themes/${id}`, { method: 'PUT', body: { listing } }).catch((error) => { throw listingHint(error); });
  project.data.listing_pushed = hash;
  writeThemeProject(project);
  log('Listing updated (description, thumbnail, screenshots, categories).');
}

/** `theme listing`: send only the listing block (no new version). --force sends it even when unchanged. */
export async function listing(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readThemeProject(cwd);
  if (!project.data.listing) throw new CliError(`Add a "listing" block to ${THEME_FILE} first (\`vondera theme --help\`).`);
  if (flags.force) delete project.data.listing_pushed;
  await pushListing(config, flags, project, { log, api });
}

/** `theme categories`: the ids a listing's "categories" may use. */
export async function categories(config, flags, { log = console.log, api = defaultApi } = {}) {
  const all = (await api(config, '/themes/categories')) || [];
  log(table(all.map((c) => ({ id: c.id, name: c.label })), ['id', 'name']));
  log('Pick up to 3 in "listing.categories" of vondera.theme.json.');
  return all;
}

/** The version number to act on: the one given, else the theme's newest upload. */
async function pickVersion(config, api, id, given) {
  if (given !== undefined) {
    const v = Number(String(given).replace(/^v/, ''));
    if (!Number.isInteger(v) || v < 1) throw new CliError(`"${given}" is not a version number (\`vondera theme list\` shows them).`);
    return v;
  }
  const { versions } = await api(config, `/themes/${id}`);
  const newest = Math.max(0, ...versions.map((v) => v.version));
  if (!newest) throw new CliError('This theme has no versions yet. Upload one with `vondera theme push`.');
  return newest;
}

/** `theme submit [version]`: send a draft (default: the newest version) to Vondera's review. */
export async function submit(config, flags, version, { log = console.log, api = defaultApi, cwd } = {}) {
  const id = themeId(flags, readThemeProject(cwd));
  const v = await pickVersion(config, api, id, version);
  await api(config, `/themes/${id}/versions/${v}/submit`, { method: 'POST', body: { notes: flags.notes || '' } });
  log(`Submitted version ${v} of ${id} for review. \`vondera theme list\` shows its status.`);
  return v;
}

/**
 * `theme pull [version]`: write a stored version (default: the newest) into the folder.
 * Refuses to overwrite files that differ unless --yes. Local files the version lacks stay.
 */
export async function pull(config, flags, version, { log = console.log, api = defaultApi, cwd } = {}) {
  const project = readThemeProject(cwd);
  const id = themeId(flags, project);
  const v = await pickVersion(config, api, id, version);
  const { files } = await api(config, `/themes/${id}/versions/${v}/files`);
  const writes = Object.entries(files).map(([rel, b64]) => {
    const full = path.join(project.dir, rel);
    // Paths come from the server: only theme folders, never `..` or dotfiles.
    if (themePath(project.dir, full) !== rel) throw new CliError(`Refusing to write ${rel}: not a theme path.`);
    return { full, body: Buffer.from(b64, 'base64') };
  });
  const differ = writes.filter((w) => fs.existsSync(w.full) && !fs.readFileSync(w.full).equals(w.body));
  if (differ.length && !flags.yes) {
    const names = differ.map((w) => `  ${path.relative(project.dir, w.full)}`).slice(0, 20).join('\n');
    throw new CliError(`${differ.length} local file(s) differ from version ${v}:\n${names}\nRun again with --yes to overwrite them.`);
  }
  for (const w of writes) {
    fs.mkdirSync(path.dirname(w.full), { recursive: true });
    fs.writeFileSync(w.full, w.body);
  }
  log(`Pulled version ${v} of ${id}: ${writes.length} files (${differ.length} overwritten) into ${project.dir}.`);
  return v;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A deflated zip of `files` (path → Buffer). Plain zip: no zip64, so under 4 GB and 65535 files. */
export function zipFiles(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4); // version needed
    head.writeUInt16LE(0x0800, 6); // UTF-8 names
    head.writeUInt16LE(8, 8); // deflate
    head.writeUInt32LE(0x00210000, 10); // 1980-01-01 00:00
    head.writeUInt32LE(crc32(data), 14);
    head.writeUInt32LE(packed.length, 18);
    head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    head.copy(dir, 6, 4, 30); // same version-needed … name length fields
    dir.writeUInt32LE(offset, 42);
    local.push(head, nameBuf, packed);
    central.push(dir, nameBuf);
    offset += head.length + nameBuf.length + packed.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

/** `theme package [file.zip]`: zip the theme source, ready to upload in the developer portal. */
export function packageTheme(config, flags, output, { log = console.log, cwd = process.cwd() } = {}) {
  const project = readThemeProject(cwd);
  const files = Object.fromEntries(Object.entries(readThemeFiles(project.dir)).map(([p, b64]) => [p, Buffer.from(b64, 'base64')]));
  const name = project.data.theme_id || path.basename(project.dir);
  const file = path.resolve(cwd, output || `${name}.zip`);
  fs.writeFileSync(file, zipFiles(files));
  log(`Packaged ${Object.keys(files).length} files into ${file}. Upload it on the theme's page: \`vondera theme open\`.`);
  return file;
}

export async function list(config, flags, { log = console.log, api = defaultApi } = {}) {
  const themes = await api(config, '/themes');
  log(table(
    themes.map((t) => ({
      id: t.id,
      name: t.name,
      status: t.pendingVersion != null ? `in review (v${t.pendingVersion})` : t.status,
      live: t.latestVersion ? `v${t.latestVersion}` : '-',
      versions: t.versionCount,
    })),
    ['id', 'name', 'status', 'live', 'versions'],
  ));
  return themes;
}

/** `theme open`: the theme's page in the developer portal. */
export function open(config, flags, { log = console.log, cwd, openUrl = openInBrowser } = {}) {
  const id = flags.theme || readThemeProject(cwd).data.theme_id;
  const url = `${config.portalUrl}/dashboard/themes${id ? `/${encodeURIComponent(id)}` : ''}`;
  log(url);
  openUrl(url);
  return url;
}

function printPreview(result, log) {
  log(`Development copy ${result.storeThemeId}: ${result.files} files, ${result.uploaded} uploaded.`);
  if (!result.preview?.ready) return log('Preview: not available on this server yet; the copy is synced.');
  log(`Preview (valid 2 hours): ${result.preview.url || `your store's URL + ?${result.preview.query}`}`);
}

/** `theme preview`: a fresh 2-hour preview link for the development copy on your Test Flight store. */
export async function preview(config, flags, { log = console.log, api = defaultApi, cwd, openUrl = openInBrowser } = {}) {
  const project = readThemeProject(cwd);
  const id = themeId(flags, project);
  const storeId = flags.store || project.data.store_id;
  if (!storeId) throw new UsageError(`Which Test Flight store? Pass --store <id> or set "store_id" in ${THEME_FILE}.`);
  const result = await api(config, `/themes/${id}/development/${encodeURIComponent(storeId)}/preview`, { method: 'POST' });
  if (!result?.ready) throw new CliError('Previews are not available on this server yet.');
  const url = result.url || `your store's URL + ?${result.query}`;
  log(`Preview (valid 2 hours, only you and people you share it with): ${url}`);
  if (result.url && !flags['no-browser']) openUrl(result.url);
  return url;
}

/**
 * `theme dev`: sync the whole folder to the development copy on a Test Flight store,
 * then each saved or deleted file. Settings and `.liquid` assets re-sync the whole theme.
 */
export async function dev(config, flags, { log = console.log, api = defaultApi, cwd, watch = fs.watch } = {}) {
  const project = readThemeProject(cwd);
  const id = themeId(flags, project);
  const storeId = flags.store || project.data.store_id;
  if (!storeId) throw new UsageError(`Which Test Flight store? Pass --store <id> or set "store_id" in ${THEME_FILE} (\`vondera stores\` lists them).`);
  const base = `/themes/${id}/development/${encodeURIComponent(storeId)}`;
  const fullSync = async () => {
    const result = await api(config, base, { method: 'PUT', body: { files: readThemeFiles(project.dir) } });
    printPreview(result, log);
  };
  await fullSync();

  const pending = new Set();
  let timer = null;
  let running = Promise.resolve();
  const flush = () => {
    const paths = [...pending];
    pending.clear();
    running = running.then(async () => {
      for (const rel of paths) {
        const file = path.join(project.dir, rel);
        const stamp = new Date().toTimeString().slice(0, 8);
        try {
          const body = fs.existsSync(file) ? { path: rel, content: fs.readFileSync(file).toString('base64') } : { path: rel, delete: true };
          await api(config, base, { method: 'PATCH', body });
          log(`${stamp}  ${body.delete ? 'deleted' : 'synced'} ${rel}`);
        } catch (error) {
          if (error.code !== 'NEEDS_FULL_SYNC') {
            log(`${stamp}  ✗ ${rel}: ${error.message}`);
            continue;
          }
          try {
            await fullSync();
          } catch (syncError) {
            log(`${stamp}  ✗ ${syncError.message}`);
          }
          return; // the full sync covered the rest
        }
      }
    });
  };
  const watcher = watch(project.dir, { recursive: true }, (_event, name) => {
    const rel = name && themePath(project.dir, path.join(project.dir, String(name)));
    if (!rel) return;
    pending.add(rel);
    clearTimeout(timer);
    timer = setTimeout(flush, 150); // editors fire several events per save
  });
  log(`Watching ${project.dir}. Press Ctrl-C to stop.`);
  return { close: () => watcher.close(), idle: () => running };
}
