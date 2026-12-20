import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { init } from '../src/init.js';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vondera-init-docs-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const DOCS = ['AI_INSTRUCTIONS.md', 'AGENTS.md', 'CLAUDE.md'];

describe('vondera init: AI assistant docs', () => {
  it('writes AI_INSTRUCTIONS.md, AGENTS.md and CLAUDE.md, filled in and never uploaded', async () => {
    const { target } = await init({}, 'my-plugin', {}, { cwd: dir, log: () => {}, prompt: { interactive: () => false } });
    for (const file of DOCS) {
      const text = fs.readFileSync(path.join(target, file), 'utf8');
      assert.ok(text.trim().length > 0, file);
      assert.doesNotMatch(text, /\{\{\w+\}\}/, `${file} has an unfilled placeholder`);
    }
    const instructions = fs.readFileSync(path.join(target, 'AI_INSTRUCTIONS.md'), 'utf8');
    assert.match(instructions, /my-plugin/);
    assert.match(instructions, /never run `vondera app push`/i);
    // Both pointer files lead to the instructions.
    for (const file of ['AGENTS.md', 'CLAUDE.md']) assert.match(fs.readFileSync(path.join(target, file), 'utf8'), /AI_INSTRUCTIONS\.md/);
    // `app push` only sends `settings` from vondera.app.json, so the docs must not be referenced there.
    const project = fs.readFileSync(path.join(target, 'vondera.app.json'), 'utf8');
    for (const file of DOCS) assert.ok(!project.includes(file), `${file} is referenced in vondera.app.json`);
    // The plugin's own README is still the plugin template's.
    assert.ok(fs.existsSync(path.join(target, 'README.md')));
  });
});
