import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';

import { updateNotice } from '../src/update.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 25);
let config;
let calls;
const answers = (version) => async () => (calls++, version);
const offline = async () => { calls++; throw new Error('offline'); };

describe('update notice', () => {
  beforeEach(() => {
    config = { configDir: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-update-')), 'config') };
    calls = 0;
  });

  it('names the new version and the install command', async () => {
    assert.equal(await updateNotice(config, '0.9.1', { ask: answers('0.15.0'), now: NOW }),
      'Update available: 0.9.1 → 0.15.0. Run `npm install -g github:Vondera/Vondera-Dev-CLI`');
  });

  it('says nothing when up to date or ahead', async () => {
    assert.equal(await updateNotice(config, '0.15.0', { ask: answers('0.15.0'), now: NOW }), null);
    assert.equal(await updateNotice(config, '0.16.0', { ask: offline, now: NOW }), null);
  });

  it('asks once a day and goes quiet right after an update', async () => {
    const ask = answers('0.16.0');
    assert.ok(await updateNotice(config, '0.15.0', { ask, now: NOW }));
    assert.ok(await updateNotice(config, '0.15.0', { ask, now: NOW + 23 * HOUR }));
    assert.equal(await updateNotice(config, '0.16.0', { ask, now: NOW + 23 * HOUR }), null);
    assert.equal(calls, 1);
    await updateNotice(config, '0.15.0', { ask, now: NOW + 25 * HOUR });
    assert.equal(calls, 2);
  });

  it('stays quiet offline, without retrying on every command, and keeps the last answer', async () => {
    assert.equal(await updateNotice(config, '0.15.0', { ask: offline, now: NOW }), null);
    assert.equal(await updateNotice(config, '0.15.0', { ask: offline, now: NOW + HOUR }), null);
    assert.equal(calls, 1);
    assert.ok(await updateNotice(config, '0.15.0', { ask: answers('0.16.0'), now: NOW + 25 * HOUR }));
    assert.ok(await updateNotice(config, '0.15.0', { ask: offline, now: NOW + 50 * HOUR }));
  });

  it('never prints anything but a version number, and never throws', async () => {
    assert.equal(await updateNotice(config, '0.15.0', { ask: answers('9.9.9\u001b[2J'), now: NOW }), null);
    fs.writeFileSync(path.join(config.configDir, 'update-check.json'), 'not json');
    assert.equal(await updateNotice(config, '0.15.0', { ask: answers(undefined), now: NOW }), null);
    fs.writeFileSync(path.join(config.configDir, 'a-file'), '');
    assert.equal(await updateNotice({ configDir: path.join(config.configDir, 'a-file') }, '0.15.0', { ask: answers('1.0.0'), now: NOW }), null);
  });
});
