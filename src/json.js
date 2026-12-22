import { readCredentials } from './auth.js';
import { teamAccount } from './commands.js';
import { readProject } from './project.js';

/** Commands that only read: with --json their log lines are dropped; write commands log to stderr. */
export const READ_ONLY = new Set([
  'whoami', 'account', 'doctor', 'apps', 'app info', 'app diff', 'stores', 'stats', 'reviews', 'ext list', 'ext validate',
  'release status', 'theme check', 'theme list', 'theme categories', 'trigger --list',
]);
/** Never ends, so it cannot produce one document. */
export const STREAMING = new Set(['dev', 'theme dev', 'ext dev']);

/** Same command, same key: `app list` is `apps`; `trigger` without an event is the list. */
export function commandKey(command, sub, flags) {
  if (command === 'app' && sub === 'list') return 'apps';
  if (command === 'trigger') return flags.list || !sub ? 'trigger --list' : 'trigger';
  return ['app', 'ext', 'release', 'theme', 'auth', 'account'].includes(command) ? `${command} ${sub ?? ''}`.trim() : command;
}

/** Check findings: `file` and `line` always present (null when the server gave none). */
export function shapeReport(report) {
  const items = (list) => (list || []).map(({ path, file, line, ...rest }) => ({ file: path ?? file ?? null, line: line ?? null, ...rest }));
  return {
    ok: Boolean(report?.ok),
    errors: items(report?.errors),
    warnings: items(report?.warnings),
    hints: items(report?.hints),
    stats: report?.stats ?? null,
  };
}

const appIdOf = (flags) => flags.app || readProject().data.app_id || null;

const SHAPES = {
  whoami: (me, { config }) => ({ name: me?.name ?? null, email: me?.email ?? null, api: readCredentials(config)?.apiUrl ?? null, account: teamAccount(config)?.id ?? null }),
  account: (list) => ({ accounts: list }),
  doctor: (report) => report, // { ok, checks: [{ id, status, detail, fix }] }
  apps: (list) => ({ apps: list }),
  stores: (list) => ({ stores: list.map((s) => ({ id: s.store_id, name: s.store_name, country: s.country, email: s.store_email })) }),
  stats: (overview, { flags }) => ({ app_id: appIdOf(flags), ...overview }),
  reviews: (data, { flags }) => ({ app_id: flags.app || readProject().data.app_id, items: [], ...data }),
  'app info': (app) => ({ app }),
  'app diff': (plan, { flags }) => ({
    app_id: appIdOf(flags),
    in_sync: plan.length === 0,
    changes: plan.map(({ section, changed }) => ({ section, fields: changed })),
  }),
  'app push': (plan) => ({ pushed: (plan || []).map(({ section, changed }) => ({ section, fields: changed })) }),
  'ext list': (extensions) => ({ extensions }),
  'ext validate': (_ok, { collected }) => ({ ok: collected.every((r) => r.ok), extensions: collected }),
  'release status': ({ app, steps, requests }) => ({ app, pending_fields: Object.keys(app?.pending_changes || {}), checklist: steps, requests }),
  'theme check': (report) => shapeReport(report),
  'theme list': (themes) => ({ themes }),
  'theme categories': (all) => ({ categories: all.map((c) => ({ id: c.id, name: c.label })) }),
  'trigger --list': ({ lifecycle, events, payment_events }) => ({ lifecycle, events, payment_events }),
  trigger: (result, { flags, sub }) => ({ ok: result?.success !== false, event: sub, store_id: flags.store ?? null, result: result ?? null }),
  'release publish': (request) => ({ request: request ?? null }),
  'release update': (request) => ({ request: request ?? null }),
  'release submit': (request) => ({ request: request ?? null }),
  'auth export': () => undefined, // already printed as the one document
};

/** The JSON document for a finished command; `undefined` means it printed its own. */
export function shape(key, result, context) {
  const shaper = SHAPES[key];
  return shaper ? shaper(result, context) : { ok: true, result: result ?? null };
}

/** The document a failed command prints (stdout), always with an `error` object. */
export function errorDocument({ code, message }, error) {
  const document = { error: { code, message } };
  if (error?.details?.errors) Object.assign(document, shapeReport(error.details)); // failed theme check
  else if (error?.data?.check) document.check = shapeReport(error.data.check); // server refused an upload
  return document;
}
