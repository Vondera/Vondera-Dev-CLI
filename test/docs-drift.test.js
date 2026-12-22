import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COMMAND_HELP, HELP } from '../src/help.js';

// The AI instruction files shipped with `init` and `theme init` name CLI commands and routes; fail when one goes stale.
const read = (rel) => fs.readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
const DOCS = {
  plugin: ['templates/plugin-docs/AI_INSTRUCTIONS.md', 'templates/plugin-docs/AGENTS.md', 'templates/plugin-docs/CLAUDE.md'],
  theme: ['templates/theme-docs/AI_INSTRUCTIONS.md', 'templates/theme-docs/AGENTS.md', 'templates/theme-docs/CLAUDE.md'],
};
const GROUPS = new Set(['app', 'ext', 'theme', 'release', 'auth', 'account']);
const helpText = [HELP, ...Object.values(COMMAND_HELP)].join('\n');

/** "vondera theme check --flag" -> "theme check"; "vondera dev" -> "dev"; "vondera trigger orders.created" -> "trigger". */
function commandOf(snippet) {
  const [first, second] = snippet.split(/\s+/).slice(1);
  return GROUPS.has(first) && /^[a-z][a-z-]*$/.test(second || '') ? `${first} ${second}` : first;
}

for (const [kind, files] of Object.entries(DOCS)) {
  describe(`${kind} AI instructions`, () => {
    it('only name CLI commands that exist', () => {
      for (const file of files) {
        for (const [, snippet] of read(file).matchAll(/`(vondera [a-z][^`]*)`/g)) {
          const command = commandOf(snippet);
          assert.match(helpText, new RegExp(`^ {2}${command}( |$)`, 'm'), `${file}: \`${snippet}\` is not in the CLI help ("${command}")`);
        }
      }
    });

    it('have AGENTS.md and CLAUDE.md pointing to AI_INSTRUCTIONS.md', () => {
      for (const file of files.slice(1)) assert.match(read(file), /AI_INSTRUCTIONS\.md/, file);
    });
  });
}

describe('plugin AI instructions', () => {
  const text = read(DOCS.plugin[0]);

  it('stay short and mention only routes the template serves', () => {
    assert.ok(text.split('\n').length <= 150, 'AI_INSTRUCTIONS.md is over 150 lines');
    const server = read('templates/plugin/src/server.js');
    for (const route of ['/install', '/uninstall', '/webhooks/vondera']) {
      assert.ok(server.includes(`'${route}'`), `server.js has no ${route} route`);
      assert.ok(text.includes(route), `AI_INSTRUCTIONS.md does not mention ${route}`);
    }
  });

  it('name SDK helpers the template really imports or the SDK exports', () => {
    const server = read('templates/plugin/src/server.js');
    assert.match(server, /vonderaWebhookAuth/);
    assert.match(server, /forStore/);
    assert.match(server, /onTokens/);
    for (const name of ['vonderaWebhookAuth', 'forStore', 'onTokens']) assert.ok(text.includes(name), name);
  });
});
