#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { CliError } from '../src/auth.js';
import { login, logout, whoami } from '../src/commands.js';
import { loadConfig } from '../src/config.js';
import { clearDev, dev } from '../src/dev.js';
import * as ext from '../src/ext.js';
import * as info from '../src/info.js';
import { init } from '../src/init.js';
import { readProject } from '../src/project.js';
import * as release from '../src/release.js';
import * as sync from '../src/sync.js';
import { trigger } from '../src/trigger.js';

const HELP = `Vondera CLI: build, test and ship Vondera apps.

Usage: vondera <command> [options]

Account
  login                     Sign in through the developer portal (browser)
  logout                    Remove the saved session from this computer
  whoami                    Show the signed-in developer

Build
  init <folder>             Create a plugin server from the starter template
  dev                       Tunnel a Test Flight store's traffic to your local plugin
  trigger <event|endpoint>  Send a signed test delivery (orders.created, install, ...)

App settings (vondera.app.json)
  app pull                  Save the app's settings to vondera.app.json
  app diff                  Show local changes not on Vondera yet
  app push                  Upload changed settings

Storefront extensions
  ext list                  Extensions on Vondera and their review status
  ext pull                  Save every extension's source to extensions/
  ext validate [name]       Validate and render a preview to .vondera/
  ext push [name]           Create or update drafts from vondera.app.json
  ext dev <name>            Re-validate and update the draft on every save
  ext submit <name>         Submit an extension for review
  ext retire <name>         Stop an extension rendering everywhere

Release
  release status            Publish checklist and review requests
  release submit            Submit the first release, or an update, for review
  release cancel <id>       Cancel a pending review request

Insights
  apps                      Your apps and their ids
  stores                    Your Test Flight stores
  stats                     Installs, revenue and churn
  reviews                   Merchant reviews

Options
  --app <id>                App to act on (default: app_id in vondera.app.json)
  --store <id>              Test Flight store (default: store_id, or your only store)
  --port <n>                Local plugin port for dev (default: dev_port or 3000)
  --tunnel-url <url>        Use your own https tunnel instead of cloudflared
  --clear                   With dev: stop routing the store to a tunnel
  --notes <text>            With release submit: notes for the reviewer
  --from, --to <date>       With stats: date range (YYYY-MM-DD)
  --page <n>                With reviews: page number
  --list                    With trigger: list events and endpoints
  --no-browser              With login: print the URL instead of opening it
  --no-push                 With ext dev: validate only, keep the draft unchanged
  -y, --yes                 Skip confirmation prompts
  -h, --help                Show this help

Environment
  VONDERA_API_URL, VONDERA_PORTAL_URL, VONDERA_FIREBASE_API_KEY  point at staging or a local backend`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    app: { type: 'string' },
    store: { type: 'string' },
    port: { type: 'string' },
    'tunnel-url': { type: 'string' },
    clear: { type: 'boolean', default: false },
    notes: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    page: { type: 'string' },
    list: { type: 'boolean', default: false },
    'no-browser': { type: 'boolean', default: false },
    'no-push': { type: 'boolean', default: false },
    yes: { type: 'boolean', short: 'y', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const config = loadConfig();
const [command, sub, arg] = positionals;

function unknown(what) {
  throw new CliError(`Unknown command: ${what}\nRun \`vondera --help\` for the list.`);
}

async function runDev() {
  const project = readProject().data;
  const options = {
    appId: flags.app || project.app_id,
    storeId: flags.store || project.store_id,
    port: Number(flags.port || project.dev_port || 3000),
    tunnelUrl: flags['tunnel-url'],
  };
  if (flags.clear) return clearDev(config, options);

  const session = await dev(config, options);
  let exiting = false;
  const shutdown = async () => {
    if (exiting) process.exit(130); // second Ctrl-C: leave now
    exiting = true;
    await session.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await new Promise(() => {}); // run until stopped
}

async function main() {
  if (flags.help || !command) return console.log(HELP);
  switch (command) {
    case 'login': return login(config, { browser: !flags['no-browser'] });
    case 'logout': return logout(config);
    case 'whoami': return whoami(config);
    case 'init': return init(sub, flags);
    case 'dev': return runDev();
    case 'trigger': return trigger(config, flags, sub);
    case 'apps': return info.apps(config, flags);
    case 'stores': return info.stores(config, flags);
    case 'stats': return info.stats(config, flags);
    case 'reviews': return info.reviews(config, flags);
    case 'app':
      if (sub === 'pull') return sync.pull(config, flags);
      if (sub === 'diff') return sync.diff(config, flags);
      if (sub === 'push') return sync.push(config, flags);
      return unknown(`app ${sub ?? ''}`);
    case 'ext': {
      const extFlags = { ...flags, push: !flags['no-push'] };
      if (sub === 'list') return ext.list(config, flags);
      if (sub === 'pull') return ext.pull(config, flags);
      if (sub === 'validate') return ext.validate(config, flags, arg);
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
      if (sub === 'submit') return release.submit(config, flags);
      if (sub === 'cancel' && arg) return release.cancel(config, flags, arg);
      return unknown(`release ${sub ?? ''}`);
    default:
      return unknown(command);
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof CliError ? error.message : error);
  process.exitCode = 1;
}
