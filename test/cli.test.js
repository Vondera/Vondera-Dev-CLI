import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COMMAND_HELP, HELP } from '../src/help.js';

const BIN = fileURLToPath(new URL('../bin/vondera.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

describe('vondera --version / --help', () => {
  it('prints the package version', () => {
    const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' }).trim(), version);
    assert.equal(run('-v').stdout.trim(), version);
  });

  it('has a help page for every command in the overview', () => {
    const commands = [...HELP.matchAll(/^ {2}([a-z]+)\b/gm)].map((m) => m[1]);
    for (const command of new Set(commands)) {
      if (command === 'vondera') continue;
      assert.ok(COMMAND_HELP[command], `missing help for ${command}`);
      assert.equal(run(command, '--help').stdout.trim(), COMMAND_HELP[command]);
    }
    assert.equal(run('help', 'dev').stdout.trim(), COMMAND_HELP.dev);
  });

  it('shows the overview with no command or an unknown one', () => {
    assert.equal(run().stdout.trim(), HELP);
    assert.equal(run('nope', '--help').stdout.trim(), HELP);
  });

  it('reports a mistyped option without a stack trace', () => {
    const result = run('--nope');
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), "Unknown option '--nope'.\nRun `vondera --help` for the options.");
  });

  it('points an unknown subcommand at that command\'s help', () => {
    const result = run('ext', 'nope');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Run `vondera ext --help`/);
  });
});
