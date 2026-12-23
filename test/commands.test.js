import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import * as apps from '../src/apps.js';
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
  '/apps/a1/settings/pricing': { app_type: 'FREE', pricing: {}, plans: [], trial_days: 0, supported_countries: ['EG'] },
  '/apps/a1/settings/payment-webhook': { url: null, events: ['charge.paid'] },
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
  it('new writes a block with a script, declares it and never overwrites', () => {
    writeProject({ app_id: 'a1', extensions: [] });
    ext.create({}, 'Coupon code', { cwd: dir, log: () => {} });
    assert.match(fs.readFileSync(path.join(dir, 'extensions/coupon-code.liquid'), 'utf8'), /{% javascript %}/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'vondera.app.json'), 'utf8'));
    assert.deepEqual(saved.extensions, [{ name: 'Coupon code', type: 'block', target: 'all', source: 'extensions/coupon-code.liquid' }]);
    assert.throws(() => ext.create({}, 'Coupon code', { cwd: dir }), /already in vondera\.app\.json/);
    assert.throws(() => ext.create({}, 'coupon-code', { cwd: dir }), /already exists/);
  });

  it('push creates new drafts, updates existing ones and records ids', async () => {
    fs.mkdirSync(path.join(dir, 'extensions'));
    fs.writeFileSync(path.join(dir, 'extensions/a.liquid'), '<div>a</div>');
    fs.writeFileSync(path.join(dir, 'extensions/b.liquid'), '<div>b</div>');
    writeProject({
      app_id: 'a1',
      extensions: [
        { name: 'A', type: 'block', target: 'pdp', source: 'extensions/a.liquid', runtime: 'frame', connect: ['https://x.io'] },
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
    assert.deepEqual([calls[1].body.runtime, calls[1].body.connect], ['frame', ['https://x.io']]);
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
      'POST /apps/a1/extensions/validate': {
        valid: true,
        script: { checks: [{ type: 'cookies', label: 'uses cookies', refusedForNew: true }, { type: 'network', label: 'contacts a server', refusedForNew: false }], hosts: [] },
      },
      'POST /apps/a1/extensions/preview': { html: '<div>a</div>', css: 'div{}', errors: [], violations: [{ type: 'iframe', label: 'iframes are not allowed' }] },
    });
    const ok = await ext.validate(config, {}, 'A', { api, cwd: dir, log: (l) => lines.push(l) });
    process.exitCode = 0;
    assert.equal(ok, false);
    assert.ok(lines.some((l) => l.includes('iframes are not allowed')));
    assert.deepEqual(lines.filter((l) => l.startsWith('  ! ')), ['  ! The script uses cookies. Only an extension that already did this can still save it.']);
    assert.match(fs.readFileSync(path.join(dir, '.vondera/preview-A.html'), 'utf8'), /<style>div\{\}<\/style>/);
  });
});

describe('release', () => {
  const READY = { readyForPublish: true, completedSteps: 3, totalSteps: 3, steps: [] };
  function releaseApi({ app = {}, steps = READY, requests = [], extra = {} } = {}) {
    return fakeApi({
      '/apps/a1': { id: 'a1', name: 'Demo', version: '1.0.1', status: 'PENDING', ...app },
      '/apps/a1/steps': steps,
      '/apps/a1/requests': requests,
      'POST /apps/a1/requests/publish': { id: 'r1', requested_version: '1.0.1' },
      'POST /apps/a1/requests/update': { id: 'r2', requested_version: '1.0.2' },
      ...extra,
    });
  }
  beforeEach(() => writeProject({ app_id: 'a1' }));

  it('bumps the patch version like the backend', () => {
    assert.equal(release.nextVersion('1.0.1'), '1.0.2');
    assert.equal(release.nextVersion('2.3.9'), '2.3.10');
    assert.equal(release.nextVersion('bad'), '1.0.1');
  });

  it('publish sends a ready, unpublished app to review', async () => {
    const { api, calls } = releaseApi();
    await release.publish(config, { yes: true }, { api, cwd: dir, log: quiet });
    assert.deepEqual(calls.at(-1), { method: 'POST', path: '/apps/a1/requests/publish', body: {} });
  });

  it('publish lists unfinished checklist items instead of submitting', async () => {
    const { api, calls } = releaseApi({ steps: {
      readyForPublish: false, completedSteps: 1, totalSteps: 3,
      steps: [
        { field: 'icon', message: 'App icon is required', completed: true },
        { field: 'install_endpoint', message: 'Install endpoint is required', completed: false },
        { field: 'setup_form', message: 'Configure setup form', completed: false, optional: true },
      ],
    } });
    await assert.rejects(
      release.publish(config, { yes: true }, { api, cwd: dir, log: quiet }),
      (error) => /✗ Install endpoint is required/.test(error.message) && !/setup form/.test(error.message),
    );
    assert.equal(calls.some((c) => c.method === 'POST'), false);
  });

  it('publish points a live app at update', async () => {
    const { api } = releaseApi({ app: { status: 'PUBLISHED' } });
    await assert.rejects(release.publish(config, { yes: true }, { api, cwd: dir, log: quiet }), /release update/);
  });

  it('refuses while another request is waiting, naming it', async () => {
    const { api } = releaseApi({ requests: [{ id: 'old', request_type: 'PUBLISH', status: 'PENDING' }] });
    await assert.rejects(
      release.publish(config, { yes: true }, { api, cwd: dir, log: quiet }),
      /vondera release cancel old/,
    );
  });

  it('update previews the changed fields and next version, then submits with notes', async () => {
    const { api, calls } = releaseApi({ app: { status: 'PUBLISHED', pending_changes: { scopes: [], webhook_events: [], version: '1.0.2' } } });
    const lines = [];
    await release.update(config, { yes: true, notes: 'New scopes' }, { api, cwd: dir, log: (l) => lines.push(l) });
    assert.ok(lines.includes('Update Demo v1.0.1 → v1.0.2 (a1)'));
    assert.ok(lines.includes('Changed: scopes, webhook_events'));
    assert.deepEqual(calls.at(-1), { method: 'POST', path: '/apps/a1/requests/update', body: { notes: 'New scopes' } });
  });

  it('update asks for the Arabic listing text before anything else', async () => {
    const steps = { ...READY, steps: [{ step: 'listing', field: 'name_ar', message: 'App name (Arabic) is required', completed: false }] };
    const { api, calls } = releaseApi({ steps, app: { status: 'PUBLISHED', pending_changes: { scopes: [] } } });
    await assert.rejects(
      release.update(config, { yes: true }, { api, cwd: dir, log: quiet }),
      /English and Arabic text[\s\S]*App name \(Arabic\) is required[\s\S]*name_ar/,
    );
    assert.equal(calls.some((c) => c.method === 'POST'), false);
  });

  it('pull and push carry the Arabic listing fields', () => {
    const remote = { listing: { short_description: 'Short', short_description_ar: 'قصير' } };
    const local = { listing: { short_description: 'Short', short_description_ar: 'قصير جدا', name_ar: 'اسم' } };
    const plan = planPush(local, remote);
    assert.deepEqual(plan, [{ section: 'listing', changed: ['short_description_ar', 'name_ar'], body: { short_description_ar: 'قصير جدا', name_ar: 'اسم', short_description: 'Short' } }]);
  });

  it('update stops when nothing changed', async () => {
    const { api, calls } = releaseApi({ app: { status: 'PUBLISHED', pending_changes: {} } });
    await assert.rejects(release.update(config, { yes: true }, { api, cwd: dir, log: quiet }), /vondera app push/);
    assert.equal(calls.some((c) => c.method === 'POST'), false);
  });

  it('update points an unreleased app at publish', async () => {
    const { api } = releaseApi();
    await assert.rejects(release.update(config, { yes: true }, { api, cwd: dir, log: quiet }), /release publish/);
  });

  it('submit picks publish or update from the app status', async () => {
    let { api, calls } = releaseApi();
    await release.submit(config, { yes: true }, { api, cwd: dir, log: quiet });
    assert.equal(calls.at(-1).path, '/apps/a1/requests/publish');

    ({ api, calls } = releaseApi({ app: { status: 'PUBLISHED', pending_changes: { description: 'x' } } }));
    await release.submit(config, { yes: true }, { api, cwd: dir, log: quiet });
    assert.equal(calls.at(-1).path, '/apps/a1/requests/update');
  });

  it('--push uploads local settings before submitting', async () => {
    const { api: pullApi } = fakeApi(REMOTE);
    await pull(config, { app: 'a1' }, { api: pullApi, cwd: dir, log: quiet });
    const project = readProjectFile();
    project.settings.listing.description = 'Better description';
    writeProject(project);

    const { api, calls } = releaseApi({
      app: { status: 'PUBLISHED', pending_changes: { description: 'Better description' } },
      extra: { ...REMOTE, 'PUT /apps/a1/settings/listing': {} },
    });
    await release.update(config, { yes: true, push: true }, { api, cwd: dir, log: quiet });
    const put = calls.findIndex((c) => c.method === 'PUT');
    const submitted = calls.findIndex((c) => c.path === '/apps/a1/requests/update');
    assert.ok(put >= 0 && submitted > put, 'settings pushed before the update request');
  });

  it('cancel withdraws a request', async () => {
    const { api, calls } = releaseApi({ extra: { 'POST /apps/a1/requests/r9/cancel': {} } });
    await release.cancel(config, { yes: true }, 'r9', { api, cwd: dir, log: quiet });
    assert.equal(calls.at(-1).path, '/apps/a1/requests/r9/cancel');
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

  it('sends payment events to the payment webhook with the event name', async () => {
    writeProject({ app_id: 'a1' });
    const { api, calls } = fakeApi({ 'POST /apps/a1/settings/payment-webhook/test': { success: true, status: 200 } });
    const lines = [];
    await trigger(config, {}, 'charge.paid', { api, cwd: dir, log: (l) => lines.push(l) });
    assert.deepEqual(calls[0].body, { event: 'charge.paid' });
    assert.match(lines[0], /✓ charge\.paid → payment webhook/);
  });
});

/** Scripted answers for prompts: choose → next index, ask → next text. */
function scriptedPrompt({ choices = [], answers = [] } = {}) {
  const asked = [];
  return {
    asked,
    interactive: () => true,
    async choose(question, options) {
      asked.push({ question, options });
      return choices.shift();
    },
    async ask(question, fallback = '') {
      asked.push({ question });
      const answer = answers.shift();
      return answer === undefined || answer === '' ? fallback : answer;
    },
  };
}
const noPrompt = { interactive: () => false };

const CATEGORIES = [{ key: 'automation', name: 'Automation' }, { key: 'analytics', name: 'Analytics' }];
const APP = { id: 'a1', name: 'Order Sync', status: 'PENDING', client_id: 'cid-123', install_endpoint: '' };

function initApi(extra = {}) {
  const newAppSettings = Object.fromEntries(Object.entries(REMOTE).map(([k, v]) => [k.replace('/apps/a1/', '/apps/new-1/'), v]));
  return fakeApi({
    ...REMOTE,
    ...newAppSettings,
    '/apps': [APP, { id: 'a2', name: 'Other', status: 'PUBLISHED' }],
    '/apps/a1': APP,
    '/apps/categories': CATEGORIES,
    '/test-flight/stores': { stores: [{ store_id: 's1', store_name: 'Test store' }] },
    'POST /apps': (body) => ({ ...APP, id: 'new-1', name: body.name }),
    ...extra,
  });
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

describe('vondera init', () => {
  it('links an existing app with its client id, settings and only store', async () => {
    const { api } = initApi();
    const { target, app, created } = await init(config, 'my-plugin', { app: 'a1' }, { cwd: dir, log: quiet, api, prompt: noPrompt });
    assert.equal(app.id, 'a1');
    assert.equal(created, false);
    for (const f of ['.gitignore', '.env.example', 'package.json', 'README.md', 'src/server.js', 'src/installs.js', 'vondera.app.json']) {
      assert.ok(fs.existsSync(path.join(target, f)), f);
    }
    const env = fs.readFileSync(path.join(target, '.env.example'), 'utf8');
    assert.match(env, /VONDERA_APP_ID=a1/);
    assert.match(env, /VONDERA_CLIENT_ID=cid-123/);
    assert.equal(readJson(path.join(target, 'package.json')).name, 'my-plugin');
    const project = readJson(path.join(target, 'vondera.app.json'));
    assert.equal(project.app_id, 'a1');
    assert.equal(project.store_id, 's1');
    assert.equal(project.settings.general.name, 'Demo');
  });

  it('stops before writing anything when --app is not yours', async () => {
    const api = async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); };
    await assert.rejects(
      init(config, 'nope', { app: 'x' }, { cwd: dir, log: quiet, api, prompt: noPrompt }),
      /belongs to another developer/,
    );
    assert.equal(fs.existsSync(path.join(dir, 'nope')), false);
  });

  it('--create makes a new app named after the folder with a placeholder icon', async () => {
    const { api, calls } = initApi();
    const { app, created } = await init(config, 'order-sync', { create: true, category: 'Automation' }, { cwd: dir, log: quiet, api, prompt: noPrompt });
    const post = calls.find((c) => c.method === 'POST' && c.path === '/apps');
    assert.equal(post.body.name, 'order-sync');
    assert.equal(post.body.category, 'automation');
    assert.match(post.body.icon, /^data:image\/png;base64,iVBOR/);
    assert.equal(app.id, 'new-1');
    assert.equal(created, true);
  });

  it('--create without a category in a script lists the valid keys', async () => {
    const { api } = initApi();
    await assert.rejects(
      init(config, 'x', { create: true }, { cwd: dir, log: quiet, api, prompt: noPrompt }),
      /--category <key>: automation, analytics/,
    );
  });

  it('asks in a terminal: create a new app', async () => {
    const { api, calls } = initApi();
    const prompt = scriptedPrompt({ choices: [0, 1], answers: ['Stock Alerts', ''] });
    const { app, created } = await init(config, 'alerts', {}, { cwd: dir, log: quiet, api, prompt });
    assert.equal(created, true);
    assert.equal(app.name, 'Stock Alerts');
    assert.deepEqual(prompt.asked[0].options, [
      'Create a new app',
      'Order Sync  (PENDING, a1)',
      'Other  (PUBLISHED, a2)',
      "Don't link an app yet",
    ]);
    const post = calls.find((c) => c.method === 'POST' && c.path === '/apps');
    assert.equal(post.body.category, 'analytics');
  });

  it('asks in a terminal: pick an existing app', async () => {
    const { api, calls } = initApi();
    const { app, created } = await init(config, 'p', {}, { cwd: dir, log: quiet, api, prompt: scriptedPrompt({ choices: [1] }) });
    assert.equal(app.id, 'a1');
    assert.equal(created, false);
    assert.equal(calls.some((c) => c.method === 'POST'), false);
  });

  it('asks in a terminal: skip linking', async () => {
    const { api } = initApi();
    const { target, app } = await init(config, 'p', {}, { cwd: dir, log: quiet, api, prompt: scriptedPrompt({ choices: [3] }) });
    assert.equal(app, null);
    assert.deepEqual(readJson(path.join(target, 'vondera.app.json')), { dev_port: 3000 });
  });

  it('works offline in a script with no app flags', async () => {
    const api = async () => assert.fail('no API calls expected');
    const { target } = await init(config, 'offline', {}, { cwd: dir, log: quiet, api, prompt: noPrompt });
    assert.deepEqual(readJson(path.join(target, 'vondera.app.json')), { dev_port: 3000 });
    assert.match(fs.readFileSync(path.join(target, '.env.example'), 'utf8'), /VONDERA_CLIENT_ID=\n/);
  });

  it('refuses a non-empty folder before asking anything', async () => {
    fs.mkdirSync(path.join(dir, 'taken'));
    fs.writeFileSync(path.join(dir, 'taken/file'), 'x');
    await assert.rejects(init(config, 'taken', {}, { cwd: dir, log: quiet, prompt: scriptedPrompt() }), /not empty/);
  });
});

describe('vondera app create / info', () => {
  it('creates with a custom icon file', async () => {
    fs.writeFileSync(path.join(dir, 'icon.webp'), Buffer.from([7, 7]));
    const { api, calls } = initApi();
    await apps.create(config, { name: 'Order Sync', category: 'automation', icon: 'icon.webp' }, { api, cwd: dir, log: quiet, prompt: noPrompt });
    assert.equal(calls.at(-1).body.icon, 'data:image/webp;base64,Bwc=');
  });

  it('rejects icons that are not images or too large', () => {
    fs.writeFileSync(path.join(dir, 'icon.gif'), 'x');
    assert.throws(() => apps.iconDataUri('icon.gif', dir), /png, .jpg or .webp/);
    fs.writeFileSync(path.join(dir, 'big.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
    assert.throws(() => apps.iconDataUri('big.png', dir), /smaller than 2 MB/);
  });

  it('info shows the linked app', async () => {
    writeProject({ app_id: 'a1' });
    const { api } = initApi();
    const lines = [];
    await apps.info(config, {}, { api, cwd: dir, log: (l) => lines.push(l) });
    assert.match(lines[0], /^Order Sync {2}v.* {2}PENDING/);
    assert.match(lines[1], /client id\s+cid-123/);
    assert.match(lines[1], /install endpoint\s+\(not set\)/);
  });
});
