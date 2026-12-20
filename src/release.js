import { api as defaultApi } from './api.js';
import { CliError } from './auth.js';
import { confirm, readProject, requireAppId, table } from './project.js';
import { push as pushSettings } from './sync.js';

const PUBLISHABLE = ['PENDING', 'REJECTED'];
// Fields the backend tracks for bookkeeping, not changes a reviewer looks at.
const BOOKKEEPING = new Set(['version', 'updatedAt', 'updated_at']);
const LISTING_TEXT = new Set(['name', 'name_ar', 'short_description', 'short_description_ar', 'description', 'description_ar']);

const date = (value) => {
  const raw = value?._seconds ? value._seconds * 1000 : value;
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : '';
};

/** Same rule as the backend: bump the patch number. */
export function nextVersion(version = '1.0.0') {
  const parts = String(version).split('.');
  if (parts.length !== 3) return '1.0.1';
  const [major, minor, patch] = parts.map((p) => parseInt(p, 10) || 0);
  return `${major || 1}.${minor}.${patch + 1}`;
}

/** App, checklist and any review request still waiting, in one round trip. */
async function preflight(config, appId, api) {
  const [app, steps, requests] = await Promise.all([
    api(config, `/apps/${appId}`),
    api(config, `/apps/${appId}/steps`),
    api(config, `/apps/${appId}/requests`),
  ]);
  const list = Array.isArray(requests) ? requests : requests?.requests || [];
  return { app, steps, requests: list, waiting: list.find((r) => r.status === 'PENDING') };
}

function assertNothingWaiting(waiting) {
  if (waiting) {
    throw new CliError(
      `Review request ${waiting.id} (${waiting.request_type}) is still waiting. ` +
      `Cancel it with \`vondera release cancel ${waiting.id}\` before submitting again.`,
    );
  }
}

/** Changed fields queued for an update (pending vs live), for the preview. */
export function pendingFields(app) {
  return Object.keys(app?.pending_changes || {}).filter((key) => !BOOKKEEPING.has(key));
}

async function pushFirst(config, flags, opts) {
  if (!flags.push) return;
  opts.log('Pushing vondera.app.json first…');
  await pushSettings(config, flags, opts);
}

/** First release: the whole app goes to review. */
export async function publish(config, flags, opts = {}) {
  const { log = console.log, api = defaultApi, cwd } = opts;
  const appId = requireAppId(flags, readProject(cwd));
  await pushFirst(config, flags, { log, api, cwd });
  const { app, steps, waiting } = await preflight(config, appId, api);

  if (app.status === 'PUBLISHED') {
    throw new CliError(`${app.name} is already live. Send changes with \`vondera release update\`.`);
  }
  if (!PUBLISHABLE.includes(app.status || 'PENDING')) {
    throw new CliError(`${app.name} is ${String(app.status).toLowerCase().replace(/_/g, ' ')}; it cannot be submitted right now.`);
  }
  assertNothingWaiting(waiting);
  const missing = (steps?.steps || []).filter((s) => !s.completed && !s.optional);
  if (!steps?.readyForPublish || missing.length) {
    const list = missing.map((s) => `  ✗ ${s.message || s.field}`).join('\n');
    throw new CliError(`Not ready to publish yet:\n${list || '  (see `vondera release status`)'}\nFix these in vondera.app.json and run \`vondera app push\`, or in the portal.`);
  }

  log(`Publish ${app.name} v${app.version || '1.0.0'} (${app.id})`);
  log(`Checklist ${steps.completedSteps}/${steps.totalSteps} complete.`);
  if (app.status === 'REJECTED') log('This resubmits an app that was rejected; make sure the reviewer\'s notes are addressed.');
  if (!(await confirm('Submit it for review?', { yes: flags.yes }))) {
    log('Nothing submitted.');
    return null;
  }
  const request = await api(config, `/apps/${appId}/requests/publish`, { method: 'POST', body: {} });
  log(`Submitted for review (request ${request?.id}). The app is now under review; follow it with \`vondera release status\`.`);
  return request;
}

/** Live app: the pending changes go to review as the next patch version. */
export async function update(config, flags, opts = {}) {
  const { log = console.log, api = defaultApi, cwd } = opts;
  const appId = requireAppId(flags, readProject(cwd));
  await pushFirst(config, flags, { log, api, cwd });
  const { app, steps, waiting } = await preflight(config, appId, api);

  if (app.status !== 'PUBLISHED') {
    throw new CliError(PUBLISHABLE.includes(app.status || 'PENDING')
      ? `${app.name} is not live yet. Send the first release with \`vondera release publish\`.`
      : `${app.name} is ${String(app.status).toLowerCase().replace(/_/g, ' ')}; updates need a live app.`);
  }
  assertNothingWaiting(waiting);
  // A live app also needs its listing text in English and Arabic before an update can go to review.
  const noText = (steps?.steps || []).filter((st) => !st.completed && !st.optional && st.step === 'listing' && LISTING_TEXT.has(st.field));
  if (noText.length) {
    throw new CliError(`The listing needs English and Arabic text before this can be submitted:\n${noText.map((st) => `  ✗ ${st.message}`).join('\n')}\nAdd name_ar, short_description_ar and description_ar under settings.listing in vondera.app.json, then run \`vondera app push\`.`);
  }
  const fields = pendingFields(app);
  if (fields.length === 0) {
    throw new CliError('No changes are waiting to be submitted. Edit vondera.app.json and run `vondera app push` (or `release update --push`).');
  }

  log(`Update ${app.name} v${app.version} → v${nextVersion(app.version)} (${app.id})`);
  log(`Changed: ${fields.join(', ')}`);
  if (flags.notes) log(`Notes for the reviewer: ${flags.notes}`);
  if (!(await confirm('Submit this update for review?', { yes: flags.yes }))) {
    log('Nothing submitted.');
    return null;
  }
  const request = await api(config, `/apps/${appId}/requests/update`, {
    method: 'POST',
    body: flags.notes ? { notes: flags.notes } : {},
  });
  log(`Submitted v${request?.requested_version || nextVersion(app.version)} for review (request ${request?.id}). The live version keeps running until it is approved.`);
  return request;
}

/** Publish if the app was never released, otherwise send an update. */
export async function submit(config, flags, opts = {}) {
  const { api = defaultApi, cwd } = opts;
  const appId = requireAppId(flags, readProject(cwd));
  const app = await api(config, `/apps/${appId}`);
  return app?.status === 'PUBLISHED' ? update(config, flags, opts) : publish(config, flags, opts);
}

/** Publish checklist plus the latest review requests. */
export async function status(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = requireAppId(flags, readProject(cwd));
  const { app, steps, requests } = await preflight(config, appId, api);
  const fields = pendingFields(app);
  log(`${app?.name || appId}  v${app?.version || '?'}  ${app?.status || ''}`);
  if (app?.status === 'PUBLISHED') {
    log(fields.length
      ? `Changes waiting to submit: ${fields.join(', ')}  →  \`vondera release update\``
      : 'No unsubmitted changes.');
  }
  log(`\nChecklist ${steps?.completedSteps ?? 0}/${steps?.totalSteps ?? 0}${steps?.readyForPublish ? ' — ready to submit' : ''}`);
  for (const step of steps?.steps || []) {
    log(`  ${step.completed ? '✓' : step.optional ? '-' : '✗'} ${step.message || step.field}`);
  }
  log('\nReview requests');
  log(table(
    requests.slice(0, 5).map((r) => ({
      id: r.id,
      type: r.request_type,
      version: r.requested_version,
      status: r.status,
      created: date(r.createdAt),
      note: r.rejection_reason || r.reviewer_notes || '',
    })),
    ['id', 'type', 'version', 'status', 'created', 'note'],
  ));
  return { app, steps, requests };
}

export async function cancel(config, flags, requestId, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = requireAppId(flags, readProject(cwd));
  if (!(await confirm(`Cancel review request ${requestId}?`, { yes: flags.yes }))) {
    log('Nothing changed.');
    return;
  }
  await api(config, `/apps/${appId}/requests/${requestId}/cancel`, { method: 'POST', body: {} });
  log(`Cancelled review request ${requestId}.`);
}
