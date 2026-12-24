#!/usr/bin/env node
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import * as apps from '../src/apps.js';
import { CliError } from '../src/auth.js';
import { accounts, authExport, login, logout, teamAccount, useAccount, whoami } from '../src/commands.js';
import { loadConfig } from '../src/config.js';
import { classify, UsageError } from '../src/errors.js';
import { clearDev, dev } from '../src/dev.js';
import { doctor } from '../src/doctor.js';
import * as ext from '../src/ext.js';
import * as info from '../src/info.js';
import { init } from '../src/init.js';
import { commandKey, errorDocument, READ_ONLY, shape, STREAMING } from '../src/json.js';
import { printJson, setJson } from '../src/output.js';
import { COMMAND_HELP, helpFor } from '../src/help.js';
import { menu } from '../src/menu.js';
import { readProject, terminalPrompt } from '../src/project.js';
import * as release from '../src/release.js';
import * as sync from '../src/sync.js';
import * as theme from '../src/theme.js';
import { trigger } from '../src/trigger.js';
import { updateNotice } from '../src/update.js';

const { version } = createRequire(import.meta.url)('../package.json');

let flags = {};
let command;
let sub;
let arg;

// Parsed inside main() so a mistyped option gets a clean message, not a stack trace.
const parse = () => parseArgs({
  allowPositionals: true,
  options: {
    app: { type: 'string' },
    theme: { type: 'string' },
    store: { type: 'string' },
    port: { type: 'string' },
    'tunnel-url': { type: 'string' },
    clear: { type: 'boolean', default: false },
    create: { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
    name: { type: 'string' },
    category: { type: 'string' },
    icon: { type: 'string' },
    notes: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    page: { type: 'string' },
    list: { type: 'boolean', default: false },
    'no-browser': { type: 'boolean', default: false },
    'no-push': { type: 'boolean', default: false },
    push: { type: 'boolean', default: false },
    yes: { type: 'boolean', short: 'y', default: false },
    json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
    version: { type: 'boolean', short: 'v', default: false },
  },
});

const config = loadConfig();

function unknown(what) {
  const [name] = what.split(' ');
  const hint = name in COMMAND_HELP ? `vondera ${name} --help` : 'vondera --help';
  throw new UsageError(`Unknown command: ${what.trim()}\nRun \`${hint}\` for the list.`);
}

async function runDev() {
  const { data: project, dir } = readProject();
  const options = {
    dir,
    appId: flags.app || project.app_id,
    storeId: flags.store || project.store_id,
    port: Number(flags.port || project.dev_port || 3000),
    tunnelUrl: flags['tunnel-url'],
  };
  if (flags.clear) return clearDev(config, options);

  let session;
  let exiting = false;
  const shutdown = async () => {
    if (exiting || !session) process.exit(130); // second Ctrl-C, or nothing to restore yet: leave now
    exiting = true;
    await session.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // The terminal was closed: nothing can be printed any more, and that must not stop the cleanup.
  process.on('SIGHUP', () => {
    for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});
    void shutdown();
  });
  session = await dev(config, options);
  // Nothing else keeps Node running with --tunnel-url, and the store must be restored on Ctrl-C.
  setInterval(() => {}, 2 ** 30);
  await session.ended;
  if (!exiting) process.exit(1); // the plugin stopped by itself
}

async function main() {
  let parsed;
  try {
    parsed = parse();
  } catch (error) {
    // Node's message runs on about '--' positionals; the first sentence is the useful part.
    throw new UsageError(`${error.message.split('. ')[0]}.\nRun \`vondera --help\` for the options.`);
  }
  flags = parsed.values;
  [command, sub, arg] = parsed.positionals;
  // First, because `dev` runs until stopped. Only for a person at a terminal: scripts, CI and --json never see or wait for it.
  if (process.stderr.isTTY && !flags.json && !process.env.CI) {
    const notice = await updateNotice(config, version);
    if (notice) console.error(`${notice}\n`);
  }
  if (flags.version) return flags.json ? printJson({ version }) : console.log(version);
  if (command === 'help') return console.log(helpFor(sub));
  if (!command && !flags.help && terminalPrompt.interactive() && process.stdout.isTTY) {
    const picked = await menu(config, { prompt: terminalPrompt });
    if (!picked) return console.log(helpFor());
    [command, sub, arg] = picked;
  }
  if (flags.help || !command) return console.log(helpFor(command));
  if (!flags.json) return dispatch();

  // --json: one document on stdout. Log lines of read commands are dropped, others go to stderr.
  const key = commandKey(command, sub, flags);
  if (STREAMING.has(key)) throw new UsageError(`--json is not supported by \`vondera ${key}\`: it runs until you stop it.`);
  const log = console.log;
  console.log = READ_ONLY.has(key) ? () => {} : (...args) => console.error(...args);
  const collected = [];
  let result;
  try {
    result = await dispatch({ collect: collected });
  } finally {
    console.log = log;
  }
  const document = shape(key, result, { flags, sub, config, collected });
  if (document !== undefined) printJson(document);
}

async function dispatch({ collect } = {}) {
  // Anything that can change something says whose account it changes. On stderr, so it never lands in piped output.
  if (!READ_ONLY.has(commandKey(command, sub, flags)) && !['login', 'logout', 'account', 'auth'].includes(command)) {
    const account = teamAccount(config);
    if (account) console.error(`Working on the account ${account.label}. Your own: \`vondera account\`.`);
  }
  switch (command) {
    case 'login': return login(config, { browser: !flags['no-browser'] });
    case 'logout': return logout(config);
    case 'whoami': return whoami(config);
    case 'account':
      if (!sub) return accounts(config);
      if (sub === 'use' && arg) return useAccount(config, arg);
      return unknown(`account ${sub}`);
    case 'doctor': return doctor(config, flags);
    case 'auth':
      if (sub === 'export') return authExport(config);
      return unknown(`auth ${sub ?? ''}`);
    case 'init': return init(config, sub, flags);
    case 'dev': return runDev();
    case 'trigger': return trigger(config, flags, sub);
    case 'apps': return info.apps(config, flags);
    case 'stores': return info.stores(config, flags);
    case 'stats': return info.stats(config, flags);
    case 'reviews': return info.reviews(config, flags);
    case 'app':
      if (sub === 'list') return info.apps(config, flags);
      if (sub === 'create') return apps.create(config, flags);
      if (sub === 'info') return apps.info(config, flags);
      if (sub === 'pull') return sync.pull(config, flags);
      if (sub === 'diff') return sync.diff(config, flags);
      if (sub === 'push') return sync.push(config, flags);
      return unknown(`app ${sub ?? ''}`);
    case 'ext': {
      const extFlags = { ...flags, push: !flags['no-push'] };
      if (sub === 'list') return ext.list(config, flags);
      if (sub === 'new') {
        if (!arg) throw new CliError('Usage: vondera ext new <name>');
        return ext.create(flags, arg);
      }
      if (sub === 'pull') return ext.pull(config, flags);
      if (sub === 'validate') return ext.validate(config, flags, arg, { collect });
      if (sub === 'push') return ext.push(config, flags, arg);
      if (sub === 'dev') {
        if (!arg) throw new CliError('Usage: vondera ext dev <name>');
        return ext.dev(config, extFlags, arg);
      }
      if (sub === 'submit' && arg) return ext.submit(config, flags, arg);
      if (sub === 'retire' && arg) return ext.retire(config, flags, arg);
      return unknown(`ext ${sub ?? ''}`);
    }
    case 'release':
      if (sub === 'status') return release.status(config, flags);
      if (sub === 'publish') return release.publish(config, flags);
      if (sub === 'update') return release.update(config, flags);
      if (sub === 'submit') return release.submit(config, flags);
      if (sub === 'cancel' && arg) return release.cancel(config, flags, arg);
      return unknown(`release ${sub ?? ''}`);
    case 'theme':
      if (sub === 'init') return theme.init(config, flags, arg);
      if (sub === 'check') return theme.check(config, flags);
      if (sub === 'push') return theme.push(config, flags);
      if (sub === 'list') return theme.list(config, flags);
      if (sub === 'categories') return theme.categories(config, flags);
      if (sub === 'listing') return theme.listing(config, flags);
      if (sub === 'open') return theme.open(config, flags);
      if (sub === 'submit') return theme.submit(config, flags, arg);
      if (sub === 'preview') return theme.preview(config, flags);
      if (sub === 'pull') return theme.pull(config, flags, arg);
      if (sub === 'package') return theme.packageTheme(config, flags, arg);
      if (sub === 'dev') {
        const session = await theme.dev(config, flags);
        process.on('SIGINT', () => (session.close(), process.exit(0)));
        return new Promise(() => {}); // run until stopped
      }
      return unknown(`theme ${sub ?? ''}`);
    default:
      return unknown(command);
  }
}

// Flags are parsed inside main(), so a failed parse still needs to know about --json.
const wantsJson = process.argv.slice(2).includes('--json');
setJson(wantsJson);
try {
  await main();
} catch (error) {
  if (error?.code === 'ABORT_ERR') process.exit(130); // Ctrl-C or Ctrl-D at a question
  const failure = classify(error);
  if (wantsJson) {
    printJson(errorDocument(failure, error));
    if (!(error instanceof CliError)) console.error(error); // unexpected: keep the stack on stderr
  } else {
    console.error(error instanceof CliError ? error.message : error);
  }
  process.exitCode = failure.exit;
}
