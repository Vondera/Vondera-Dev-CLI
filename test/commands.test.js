import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as ext from '../src/ext.js';
import { init } from '../src/init.js';
import * as release from '../src/release.js';
import { inlineImages, planPush, pull, push } from '../src/sync.js';
import { trigger } from '../src/trigger.js';

const config = {};
const quiet = () => {};
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-cmd-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const writeProject = (data) => fs.writeFileSync(path.join(dir, 'vondera.app.json'), JSON.stringify(data));
const readProjectFile = () => JSON.parse(fs.readFileSync(path.join(dir, 'vondera.app.json'), 'utf8'));

/** Fake developer API: `routes` maps "METHOD path" (or path for GET) to a value or function. */
function fakeApi(routes) {
  const calls = [];
  const api = async (_config, apiPath, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push({ method, path: apiPath, body: opts.body });
    const hit = routes[`${method} ${apiPath}`] ?? (method === 'GET' ? routes[apiPath] : undefined);
    if (hit === undefined) throw new Error(`unexpected ${method} ${apiPath}`);
    return typeof hit === 'function' ? hit(opts.body) : hit;
  };
  return { api, calls };
}

const REMOTE = {
  '/apps/a1/settings': { name: 'Demo', slug: 'demo', category: 'automation', app_url: 'https://x.io', has_ui: false, instructions: '', status: 'PENDING', hasPendingChanges: false },
  '/apps/a1/settings/listing': { short_description: 'Short', description: 'Long', youtube_video_link: '', icon: 'https://cdn/icon.png', images: [], screenshots: [] },
  '/apps/a1/settings/endpoints': { install_endpoint: 'https://x.io/install', uninstall_endpoint: 'https://x.io/uninstall', form_update_endpoint: '', can_fulfill_merchants: false, fulfill_endpoint: '' },
  '/apps/a1/settings/scopes': { scopes: [{ scope: 'orders:read', reason: 'sync' }], liveScopes: ['orders:read'] },
  '/apps/a1/settings/webhooks': { webhook_events: [] },
  '/apps/a1/settings/setup-form': { setup_form: [] },
  '/apps/a1/settings/pricing': { app_type: 'FREE', pricing: {}, trial_days: 0, supported_countries: ['EG'] },
};

describe('app settings sync', () => {
  it('pull keeps only editable fields', async () => {
    writeProject({ store_id: 's1' });
    const { api } = fakeApi(REMOTE);
    await pull(config, { app: 'a1' }, { api, cwd: dir, log: quiet });
    const saved = readProjectFile();
    assert.equal(saved.app_id, 'a1');
    assert.equal(saved.store_id, 's1');
    assert.equal(saved.settings.general.status, undefined);
    assert.deepEqual(saved.settings.scopes, [{ scope: 'orders:read', reason: 'sync' }]);
  });

  it('plans only changed fields, adding required ones, and whole lists', () => {
    const remote = {
      general: { name: 'Demo', slug: 'demo' },
      listing: { short_description: 'Short', description: 'Long' },
      scopes: [{ scope: 'orders:read', reason: 'sync' }],
    };
    const local = {
      general: { name: 'Demo 2', slug: 'demo' },
      listing: { short_description: 'Short', description: 'Longer' },
      scopes: [{ scope: 'orders:read', reason: 'sync' }, { scope: 'products:read', reason: 'catalog' }],
    };
    assert.deepEqual(planPush(local, remote), [
      { section: 'general', changed: ['name'], body: { name: 'Demo 2' } },
      { section: 'listing', changed: ['description'], body: { description: 'Longer', short_description: 'Short' } },
      { section: 'scopes', changed: ['scopes'], body: { scopes: local.scopes } },
    ]);
    assert.deepEqual(planPush(remote, remote), []);
  });

  it('turns local listing images into data URIs and keeps URLs', () => {
    fs.writeFileSync(path.join(dir, 'icon.png'), Buffer.from([1, 2, 3]));
    const body = inlineImages({ icon: 'icon.png', images: ['https://cdn/a.png'] }, dir);
    assert.equal(body.icon, 'data:image/png;base64,AQID');
    assert.deepEqual(body.images, ['https://cdn/a.png']);
    assert.throws(() => inlineImages({ icon: 'missing.png' }, dir), /not an https URL/);
  });

  it('push sends only changed sections and refreshes the file', async () => {
    const { api: pullApi } = fakeApi(REMOTE);
    await pull(config, { app: 'a1' }, { api: pullApi, cwd: dir, log: quiet });
    const project = readProjectFile();
    project.settings.endpoints.install_endpoint = 'https://new.io/install';
    writeProject(project);

    const { api, calls } = fakeApi({ ...REMOTE, 'PUT /apps/a1/settings/endpoints': {} });
    const plan = await push(config, { yes: true }, { api, cwd: dir, log: quiet });
    assert.deepEqual(plan.map((p) => p.section), ['endpoints']);
    const puts = calls.filter((c) => c.method === 'PUT');
    assert.deepEqual(puts, [{ method: 'PUT', path: '/apps/a1/settings/endpoints', body: { install_endpoint: 'https://new.io/install' } }]);
  });
});

describe('extensions', () => {
  it('push creates new drafts, updates existing ones and records ids', async () => {
    fs.mkdirSync(path.join(dir, 'extensions'));
    fs.writeFileSync(path.join(dir, 'extensions/a.liquid'), '<div>a</div>');
    fs.writeFileSync(path.join(dir, 'extensions/b.liquid'), '<div>b</div>');
    writeProject({
      app_id: 'a1',
      extensions: [
        { name: 'A', type: 'block', target: 'pdp', source: 'extensions/a.liquid' },
        { name: 'B', type: 'embed', target: 'all', slot: 'body_end', source: 'extensions/b.liquid' },
      ],
    });
    const { api, calls } = fakeApi({
      '/apps/a1/extensions': { extensions: [{ id: 'ext-a', name: 'A' }] },
      'PUT /apps/a1/extensions/ext-a': {},
      'POST /apps/a1/extensions': { id: 'ext-b' },
    });
    await ext.push(config, {}, undefined, { api, cwd: dir, log: quiet });

    assert.equal(calls[1].method, 'PUT');
    assert.equal(calls[1].body.source, '<div>a</div>');
    assert.deepEqual(calls[2].body, {
      type: 'embed', target: 'all', slot: 'body_end', name: 'B', source: '<div>b</div>', metafield_namespaces: [],
    });
    assert.deepEqual(readProjectFile().extensions.map((e) => e.id), ['ext-a', 'ext-b']);
  });

  it('pull writes sources and declares retired-free extensions', async () => {
    writeProject({ app_id: 'a1' });
    const { api } = fakeApi({
      '/apps/a1/extensions': { extensions: [
        { id: 'e1', name: 'Size chart', type: 'block', target: 'pdp', source: '<table></table>' },
        { id: 'e2', name: 'Old', type: 'block', target: 'pdp', source: 'x', retired: true },
      ] },
    });
    await ext.pull(config, {}, { api, cwd: dir, log: quiet });
    assert.equal(fs.readFileSync(path.join(dir, 'extensions/size-chart.liquid'), 'utf8'), '<table></table>');
    assert.deepEqual(readProjectFile().extensions.map((e) => e.id), ['e1']);
  });

  it('validate reports problems and writes a preview', async () => {
    fs.writeFileSync(path.join(dir, 'a.liquid'), '<div>a</div>');
    writeProject({ app_id: 'a1', extensions: [{ name: 'A', type: 'block', target: 'pdp', source: 'a.liquid' }] });
    const lines = [];
    const { api } = fakeApi({
      'POST /apps/a1/extensions/validate': { valid: true, javascriptStripped: false },
      'POST /apps/a1/extensions/preview': { html: '<div>a</div>', css: 'div{}', errors: [], violations: [{ type: 'iframe', label: 'iframes are not allowed' }] },
    });
    const ok = await ext.validate(config, {}, 'A', { api, cwd: dir, log: (l) => lines.push(l) });
    process.exitCode = 0;
    assert.equal(ok, false);
    assert.ok(lines.some((l) => l.includes('iframes are not allowed')));
    assert.match(fs.readFileSync(path.join(dir, '.vondera/preview-A.html'), 'utf8'), /<style>div\{\}<\/style>/);
  });
});

describe('release submit', () => {
  it('sends a publish request for an unpublished app', async () => {
    writeProject({ app_id: 'a1' });
    const { api, calls } = fakeApi({ '/apps/a1/settings': { status: 'PENDING' }, 'POST /apps/a1/requests/publish': { id: 'r1' } });
    await release.submit(config, { yes: true }, { api, cwd: dir, log: quiet });
    assert.equal(calls.at(-1).path, '/apps/a1/requests/publish');
  });

  it('sends an update request with notes for a live app', async () => {
    writeProject({ app_id: 'a1' });
    const { api, calls } = fakeApi({ '/apps/a1/settings': { status: 'PUBLISHED' }, 'POST /apps/a1/requests/update': { id: 'r2' } });
    await release.submit(config, { yes: true, notes: 'New scopes' }, { api, cwd: dir, log: quiet });
    assert.deepEqual(calls.at(-1), { method: 'POST', path: '/apps/a1/requests/update', body: { notes: 'New scopes' } });
  });
});

describe('vondera trigger', () => {
  it('sends lifecycle tests to the endpoint route with the linked store', async () => {
    writeProject({ app_id: 'a1', store_id: 's1' });
    const { api, calls } = fakeApi({ 'POST /apps/a1/settings/endpoints/install/test': { success: true, status: 200 } });
    await trigger(config, {}, 'install', { api, cwd: dir, log: quiet });
    assert.deepEqual(calls[0].body, { store_id: 's1' });
  });

  it('sends event tests to the webhook route', async () => {
    writeProject({ app_id: 'a1' });
    const { api, calls } = fakeApi({ 'POST /apps/a1/settings/webhooks/orders.created/test': { success: false, status: 500, error: 'HTTP 500' } });
    const lines = [];
    await trigger(config, {}, 'orders.created', { api, cwd: dir, log: (l) => lines.push(l) });
    process.exitCode = 0;
    assert.deepEqual(calls[0].body, {});
    assert.match(lines[0], /✗ orders\.created/);
  });
});

describe('vondera init', () => {
  it('creates a linked plugin with dotfiles restored', () => {
    const target = init('my-plugin', { app: 'a1' }, { cwd: dir, log: quiet });
    for (const f of ['.gitignore', '.env.example', 'package.json', 'README.md', 'src/server.js', 'src/installs.js', 'vondera.app.json']) {
      assert.ok(fs.existsSync(path.join(target, f)), f);
    }
    assert.match(fs.readFileSync(path.join(target, '.env.example'), 'utf8'), /VONDERA_APP_ID=a1/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8')).name, 'my-plugin');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(target, 'vondera.app.json'), 'utf8')), { dev_port: 3000, app_id: 'a1' });
  });

  it('refuses a non-empty folder', () => {
    fs.mkdirSync(path.join(dir, 'taken'));
    fs.writeFileSync(path.join(dir, 'taken/file'), 'x');
    assert.throws(() => init('taken', {}, { cwd: dir, log: quiet }), /not empty/);
  });
});
