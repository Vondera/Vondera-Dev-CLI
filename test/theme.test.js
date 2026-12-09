import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as theme from '../src/theme.js';

const config = { portalUrl: 'https://portal.test' };
const quiet = () => {};
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-theme-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function fakeApi(routes) {
  const calls = [];
  const api = async (_config, apiPath, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ method, path: apiPath, body: opts.body });
    const hit = routes[`${method} ${apiPath}`];
    if (hit === undefined) throw new Error(`unexpected ${method} ${apiPath}`);
    return typeof hit === 'function' ? hit(opts.body) : hit;
  };
  return { api, calls };
}

function writeTheme(data = { theme_id: 'aurora', store_id: 'store-1' }) {
  for (const [p, text] of Object.entries({
    'layout/theme.liquid': '<html>{{ content_for_layout }}</html>',
    'sections/hero.liquid': '<h1>Hi</h1>',
    'README.md': 'not theme source',
    '.git/config': 'x',
    'assets/.DS_Store': 'x',
  })) {
    fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true });
    fs.writeFileSync(path.join(dir, p), text);
  }
  fs.writeFileSync(path.join(dir, theme.THEME_FILE), JSON.stringify(data));
}

const OK = { ok: true, errors: [], warnings: [{ path: 'layout/theme.liquid', message: 'w' }], hints: [], stats: { files: 2, bytes: 100 } };
const decode = (files) => Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v, 'base64').toString()]));

describe('vondera theme', () => {
  it('init copies the starter theme and writes vondera.theme.json', async () => {
    const starter = path.join(dir, 'starter');
    fs.mkdirSync(path.join(starter, 'layout'), { recursive: true });
    fs.writeFileSync(path.join(starter, 'layout', 'theme.liquid'), 'layout');
    fs.mkdirSync(path.join(starter, 'config'));
    fs.writeFileSync(path.join(starter, 'config', 'settings_schema.json'), JSON.stringify([{ name: 'theme_info', theme_name: 'Vondera Starter', theme_author: 'Vondera' }, { name: 'Colors' }]));
    fs.writeFileSync(path.join(starter, '.DS_Store'), 'x');
    const out = await theme.init(config, { store: 's1', name: 'Aurora' }, 'mine', { log: quiet, cwd: dir, starters: [path.join(dir, 'missing'), starter] });
    const info = JSON.parse(fs.readFileSync(path.join(out, 'config', 'settings_schema.json'), 'utf8'))[0];
    assert.deepEqual([info.theme_name, info.theme_version, info.theme_author], ['Aurora', '1.0.0', '']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(starter, 'config', 'settings_schema.json'), 'utf8'))[0].theme_name, 'Vondera Starter', 'the starter itself is untouched');
    assert.equal(fs.readFileSync(path.join(out, 'layout', 'theme.liquid'), 'utf8'), 'layout');
    assert.ok(!fs.existsSync(path.join(out, '.DS_Store')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, theme.THEME_FILE), 'utf8')), { theme_id: '', store_id: 's1' });
    const readme = fs.readFileSync(path.join(out, 'README.md'), 'utf8');
    assert.match(readme, /^# Aurora\n/);
    assert.ok(!readme.includes('{{THEME_NAME}}'));
    assert.match(fs.readFileSync(path.join(out, 'AI_INSTRUCTIONS.md'), 'utf8'), /vondera theme check/);
    assert.match(fs.readFileSync(path.join(out, 'AGENTS.md'), 'utf8'), /AI_INSTRUCTIONS\.md/);
    assert.equal(fs.readFileSync(path.join(out, 'CLAUDE.md'), 'utf8'), '@AI_INSTRUCTIONS.md\n');
    assert.deepEqual(Object.keys(theme.readThemeFiles(out)).filter((p) => /README|AI_|AGENTS|CLAUDE/.test(p)), [], 'docs are not theme source');
    await assert.rejects(theme.init(config, {}, 'mine', { log: quiet, cwd: dir, starters: [starter] }), /not empty/);
  });

  it('init finds the real starter theme from a checkout', async () => {
    const out = await theme.init(config, {}, 'real', { log: quiet, cwd: dir });
    assert.ok(fs.existsSync(path.join(out, 'templates', 'index.json')));
  });

  it('sends only theme folders, never dotfiles or top-level files', () => {
    writeTheme();
    assert.deepEqual(Object.keys(decode(theme.readThemeFiles(dir))).sort(), ['layout/theme.liquid', 'sections/hero.liquid']);
  });

  it('check prints the server report and fails on errors', async () => {
    writeTheme();
    const logs = [];
    const { api } = fakeApi({ 'POST /themes/check': { ...OK, ok: false, errors: [{ path: 'x', message: 'bad' }] } });
    await assert.rejects(theme.check(config, {}, { api, cwd: dir, log: (l) => logs.push(l) }), /Fix the errors/);
    assert.match(logs.join('\n'), /Errors \(1\)\n {2}x {2}bad/);
  });

  it('push --create makes the theme, saves its id and uploads a version', async () => {
    writeTheme({ store_id: 'store-1' });
    const { api, calls } = fakeApi({
      'POST /themes': (b) => ({ id: b.id, name: b.name }),
      'POST /themes/aurora/versions': { version: 1, check: OK },
    });
    const v = await theme.push(config, { create: true, theme: 'aurora', name: 'Aurora', notes: 'first' }, { api, cwd: dir, log: quiet });
    assert.equal(v.version, 1);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, theme.THEME_FILE), 'utf8')).theme_id, 'aurora');
    assert.equal(calls[1].body.notes, 'first');
    assert.equal(decode(calls[1].body.files)['sections/hero.liquid'], '<h1>Hi</h1>');
  });

  it('push sends the listing once per change: local images inlined, missing fields kept', async () => {
    writeTheme({ theme_id: 'aurora', listing: { thumbnail: 'listing/thumb.png', screenshots: ['https://cdn/s1.png', 'listing/s2.jpg'], categories: ['fashion'] } });
    fs.mkdirSync(path.join(dir, 'listing'));
    fs.writeFileSync(path.join(dir, 'listing/thumb.png'), 'png-bytes');
    fs.writeFileSync(path.join(dir, 'listing/s2.jpg'), 'jpg-bytes');
    const { api, calls } = fakeApi({
      'GET /themes/aurora': { theme: { listing: { description: 'From the portal', thumbnail: 'https://cdn/old.png', screenshots: [], categories: [], demoUrl: 'https://x' } } },
      'PUT /themes/aurora': {},
      'POST /themes/aurora/versions': { version: 2, check: OK },
    });
    await theme.push(config, {}, { api, cwd: dir, log: quiet });
    const put = calls.find((c) => c.method === 'PUT').body.listing;
    assert.equal(put.description, 'From the portal', 'fields the file leaves out are kept');
    assert.equal(put.thumbnail, `data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`);
    assert.deepEqual(put.screenshots, ['https://cdn/s1.png', `data:image/jpeg;base64,${Buffer.from('jpg-bytes').toString('base64')}`]);
    assert.deepEqual(put.categories, ['fashion']);
    assert.equal(put.demoUrl, undefined);
    assert.ok(!Object.keys(decode(calls.at(-1).body.files)).some((p) => p.startsWith('listing/')), 'listing images are not theme source');

    calls.length = 0;
    await theme.push(config, {}, { api, cwd: dir, log: quiet });
    assert.deepEqual(calls.map((c) => c.method), ['POST'], 'unchanged listing is not sent again');

    fs.writeFileSync(path.join(dir, 'listing/thumb.png'), 'new-bytes');
    calls.length = 0;
    await theme.push(config, {}, { api, cwd: dir, log: quiet });
    assert.ok(calls.some((c) => c.method === 'PUT'), 'a changed image is sent');
  });

  it('push refuses unknown listing fields and points bad categories at `theme categories`', async () => {
    writeTheme({ theme_id: 'aurora', listing: { demoUrl: 'https://x' } });
    await assert.rejects(theme.push(config, {}, { api: fakeApi({}).api, cwd: dir, log: quiet }), /Unknown listing field\(s\).*demoUrl/);
    writeTheme({ theme_id: 'aurora', listing: { categories: ['shoes'] } });
    const api = async (_c, p, opts = {}) => {
      if (opts.method === 'PUT') throw new Error('listing.categories: up to 3 of GET /themes/categories');
      return { theme: { listing: {} } };
    };
    await assert.rejects(theme.push(config, {}, { api, cwd: dir, log: quiet }), /vondera theme categories/);
  });

  it('listing sends only the listing, once per change unless --force', async () => {
    writeTheme({ theme_id: 'aurora', listing: { screenshots: ['https://cdn/s1.png'] } });
    const { api, calls } = fakeApi({ 'GET /themes/aurora': { theme: { listing: { description: 'Kept' } } }, 'PUT /themes/aurora': {} });
    await theme.listing(config, {}, { api, cwd: dir, log: quiet });
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'PUT'], 'no version is uploaded');
    assert.equal(calls[1].body.listing.description, 'Kept');
    calls.length = 0;
    await theme.listing(config, {}, { api, cwd: dir, log: quiet });
    assert.equal(calls.length, 0, 'unchanged listing is skipped');
    await theme.listing(config, { force: true }, { api, cwd: dir, log: quiet });
    assert.ok(calls.some((c) => c.method === 'PUT'), '--force sends it again');
    writeTheme({ theme_id: 'aurora' });
    await assert.rejects(theme.listing(config, {}, { api, cwd: dir, log: quiet }), /Add a "listing" block/);
  });

  it('categories lists the ids', async () => {
    const logs = [];
    const { api } = fakeApi({ 'GET /themes/categories': [{ id: 'fashion', label: 'Fashion' }] });
    await theme.categories(config, {}, { api, log: (l) => logs.push(l) });
    assert.match(logs.join('\n'), /fashion\s+Fashion/);
  });

  it('push shows the check report the server refused', async () => {
    writeTheme();
    const logs = [];
    const api = async () => {
      throw Object.assign(new Error('Theme check failed'), { data: { check: { ...OK, ok: false, errors: [{ path: 'y', message: 'nope' }] } } });
    };
    await assert.rejects(theme.push(config, {}, { api, cwd: dir, log: (l) => logs.push(l) }), /Theme check failed/);
    assert.match(logs.join('\n'), /y {2}nope/);
  });

  it('open prints the portal page of the linked theme', () => {
    writeTheme();
    let opened;
    const url = theme.open(config, {}, { cwd: dir, log: quiet, openUrl: (u) => (opened = u) });
    assert.equal(url, 'https://portal.test/dashboard/themes/aurora');
    assert.equal(opened, url);
  });

  it('dev syncs the folder, then saves, deletes, and full syncs when the server asks', async () => {
    writeTheme();
    let onChange;
    const watch = (_dir, _opts, cb) => ((onChange = cb), { close() {} });
    const base = '/themes/aurora/development/store-1';
    let patches = 0;
    const { api, calls } = fakeApi({
      [`PUT ${base}`]: { storeThemeId: 'st_dev_1', files: 2, uploaded: 2, preview: { query: 'preview_theme=tok', url: 'https://acme.vondera.io/?preview_theme=tok', ready: true } },
      [`PATCH ${base}`]: (b) => {
        patches += 1;
        if (b.path.startsWith('config/')) throw Object.assign(new Error('full'), { code: 'NEEDS_FULL_SYNC' });
        return { storeThemeId: 'st_dev_1' };
      },
    });
    const logs = [];
    const session = await theme.dev(config, {}, { api, cwd: dir, watch, log: (l) => logs.push(l) });
    assert.match(logs.join('\n'), /Preview \(valid 2 hours\): https:\/\/acme\.vondera\.io\/\?preview_theme=tok/);

    const fire = async (...names) => {
      names.forEach((n) => onChange('change', n));
      await new Promise((r) => setTimeout(r, 200));
      await session.idle();
    };
    fs.writeFileSync(path.join(dir, 'sections', 'hero.liquid'), '<h1>New</h1>');
    await fire('sections/hero.liquid', 'sections/hero.liquid', 'README.md', '.git/config');
    assert.equal(patches, 1, 'one save per file, theme files only');
    assert.equal(Buffer.from(calls.at(-1).body.content, 'base64').toString(), '<h1>New</h1>');

    fs.rmSync(path.join(dir, 'sections', 'hero.liquid'));
    await fire('sections/hero.liquid');
    assert.deepEqual(calls.at(-1).body, { path: 'sections/hero.liquid', delete: true });

    await fire('config/settings_data.json');
    assert.equal(calls.at(-1).method, 'PUT', 'settings changes re-sync the whole theme');
    session.close();
  });

  it('dev needs a Test Flight store', async () => {
    writeTheme({ theme_id: 'aurora' });
    await assert.rejects(theme.dev(config, {}, { api: async () => ({}), cwd: dir, log: quiet }), /Which Test Flight store/);
  });

  it('submit sends the newest version unless one is given', async () => {
    writeTheme();
    const { api, calls } = fakeApi({
      'GET /themes/aurora': { versions: [{ version: 2 }, { version: 3 }] },
      'POST /themes/aurora/versions/3/submit': {},
      'POST /themes/aurora/versions/2/submit': {},
    });
    assert.equal(await theme.submit(config, { notes: 'n' }, undefined, { api, cwd: dir, log: quiet }), 3);
    assert.deepEqual(calls.at(-1).body, { notes: 'n' });
    assert.equal(await theme.submit(config, {}, 'v2', { api, cwd: dir, log: quiet }), 2);
    await assert.rejects(theme.submit(config, {}, 'x', { api, cwd: dir, log: quiet }), /not a version number/);
  });

  it('pull writes a version, but overwrites changed files only with --yes', async () => {
    writeTheme();
    const files = { 'sections/hero.liquid': '<h1>Server</h1>', 'snippets/new.liquid': 'new' };
    const b64 = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Buffer.from(v).toString('base64')]));
    const { api } = fakeApi({ 'GET /themes/aurora/versions/4/files': { version: 4, files: b64 } });
    await assert.rejects(theme.pull(config, {}, '4', { api, cwd: dir, log: quiet }), /sections\/hero\.liquid[\s\S]*--yes/);
    assert.equal(fs.existsSync(path.join(dir, 'snippets/new.liquid')), false, 'nothing written on refusal');
    await theme.pull(config, { yes: true }, '4', { api, cwd: dir, log: quiet });
    assert.equal(fs.readFileSync(path.join(dir, 'sections/hero.liquid'), 'utf8'), '<h1>Server</h1>');
    assert.equal(fs.readFileSync(path.join(dir, 'layout/theme.liquid'), 'utf8'), '<html>{{ content_for_layout }}</html>', 'local-only files stay');
  });

  it('pull refuses paths outside the theme folders', async () => {
    writeTheme();
    const { api } = fakeApi({ 'GET /themes/aurora/versions/1/files': { files: { '../evil.liquid': '' } } });
    await assert.rejects(theme.pull(config, {}, '1', { api, cwd: dir, log: quiet }), /not a theme path/);
  });

  it('package zips only the theme source', { skip: !fs.existsSync('/usr/bin/unzip') && 'no unzip' }, async () => {
    writeTheme();
    const file = theme.packageTheme(config, {}, undefined, { cwd: dir, log: quiet });
    assert.equal(path.basename(file), 'aurora.zip');
    const { execFileSync } = await import('node:child_process');
    const names = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' }).trim().split('\n').sort();
    assert.deepEqual(names, ['layout/theme.liquid', 'sections/hero.liquid']);
    assert.equal(execFileSync('unzip', ['-p', file, 'sections/hero.liquid'], { encoding: 'utf8' }), '<h1>Hi</h1>');
    execFileSync('unzip', ['-tq', file]); // CRCs check out
  });

  it('preview mints a link for the development copy and opens it', async () => {
    writeTheme();
    const { api, calls } = fakeApi({ 'POST /themes/aurora/development/store-1/preview': { ready: true, url: 'https://s.vondera.io/?preview_theme=t', query: 'preview_theme=t' } });
    const opened = [];
    const url = await theme.preview(config, {}, { api, cwd: dir, log: quiet, openUrl: (u) => opened.push(u) });
    assert.equal(url, 'https://s.vondera.io/?preview_theme=t');
    assert.deepEqual(opened, [url]);
    assert.equal(calls[0].method, 'POST');
    await theme.preview(config, { 'no-browser': true }, { api, cwd: dir, log: quiet, openUrl: (u) => opened.push(u) });
    assert.equal(opened.length, 1);
    writeTheme({ theme_id: 'aurora' });
    await assert.rejects(theme.preview(config, {}, { api, cwd: dir, log: quiet }), /Which Test Flight store/);
  });
});
