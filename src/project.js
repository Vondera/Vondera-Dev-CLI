import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { CliError } from './auth.js';
import { UsageError } from './errors.js';
import { isJson } from './output.js';

export const PROJECT_FILE = 'vondera.app.json';

/** Nearest vondera.app.json from `cwd` upward, so commands work from subfolders. */
export function findProjectFile(cwd = process.cwd()) {
  let dir = path.resolve(cwd);
  for (;;) {
    const file = path.join(dir, PROJECT_FILE);
    if (fs.existsSync(file)) return file;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function readProject(cwd = process.cwd()) {
  const file = findProjectFile(cwd);
  if (!file) return { file: path.join(path.resolve(cwd), PROJECT_FILE), dir: path.resolve(cwd), data: {} };
  try {
    return { file, dir: path.dirname(file), data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    throw new CliError(`${file} is not valid JSON: ${error.message}`);
  }
}

export function writeProject(project) {
  fs.writeFileSync(project.file, `${JSON.stringify(project.data, null, 2)}\n`);
}

/** --app flag wins over the project file. */
export function requireAppId(flags, project) {
  const appId = flags.app || project.data.app_id;
  if (!appId) {
    throw new UsageError('Which app? Pass --app <id>, or run `vondera app pull --app <id>` to link this folder (`vondera apps` lists ids).');
  }
  return appId;
}

export function table(rows, columns) {
  if (rows.length === 0) return '  (none)';
  const widths = columns.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
  const line = (cells) => `  ${cells.map((cell, i) => String(cell ?? '').padEnd(widths[i])).join('  ')}`.trimEnd();
  return [line(columns), ...rows.map((r) => line(columns.map((c) => r[c])))].join('\n');
}

/**
 * Terminal prompts. Commands take a `prompt` object so tests can script answers.
 * ask → the typed answer (or `fallback` on Enter); choose → index of the picked option.
 */
export const terminalPrompt = {
  interactive: () => !isJson() && Boolean(process.stdin.isTTY),
  async ask(question, fallback = '') {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question(fallback ? `${question} (${fallback}) ` : `${question} `)).trim();
      return answer || fallback;
    } finally {
      rl.close();
    }
  },
  async choose(question, options) {
    const lines = options.map((option, i) => `  ${String(i + 1).padStart(2)}) ${option}`).join('\n');
    for (;;) {
      const answer = Number(await this.ask(`${question}\n${lines}\nNumber:`));
      if (Number.isInteger(answer) && answer >= 1 && answer <= options.length) return answer - 1;
      console.log(`Type a number from 1 to ${options.length}.`);
    }
  },
};

export async function confirm(question, { yes = false } = {}) {
  if (yes) return true;
  // --json never prompts: a prompt would land in the JSON stream.
  if (isJson() || !process.stdin.isTTY) {
    throw new UsageError('Not an interactive terminal: re-run with --yes to confirm.', 'CONFIRMATION_REQUIRED');
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}
