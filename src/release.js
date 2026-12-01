import { api as defaultApi } from './api.js';
import { confirm, readProject, requireAppId, table } from './project.js';

const date = (value) => {
  const raw = value?._seconds ? value._seconds * 1000 : value;
  const parsed = raw ? new Date(raw) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : '';
};

/** Publish checklist plus the latest review requests. */
export async function status(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = requireAppId(flags, readProject(cwd));
  const [steps, general, requests] = await Promise.all([
    api(config, `/apps/${appId}/steps`),
    api(config, `/apps/${appId}/settings`),
    api(config, `/apps/${appId}/requests`),
  ]);
  log(`${general?.name || appId}  v${general?.version || '?'}  ${general?.status || ''}${general?.hasPendingChanges ? '  (unsubmitted changes)' : ''}`);
  log(`\nChecklist ${steps?.completedSteps ?? 0}/${steps?.totalSteps ?? 0}${steps?.readyForPublish ? ' — ready to submit' : ''}`);
  for (const step of steps?.steps || []) {
    log(`  ${step.completed ? '✓' : step.optional ? '-' : '✗'} ${step.message || step.field}`);
  }
  const list = Array.isArray(requests) ? requests : requests?.requests || [];
  log('\nReview requests');
  log(table(
    list.slice(0, 5).map((r) => ({
      id: r.id,
      type: r.request_type,
      version: r.requested_version,
      status: r.status,
      created: date(r.createdAt),
      note: r.rejection_reason || r.reviewer_notes || '',
    })),
    ['id', 'type', 'version', 'status', 'created', 'note'],
  ));
  return { steps, general, requests: list };
}

/** First release → publish request; live app → update request with its pending changes. */
export async function submit(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = requireAppId(flags, readProject(cwd));
  const general = await api(config, `/apps/${appId}/settings`);
  const isUpdate = general?.status === 'PUBLISHED';
  const what = isUpdate ? 'an update' : 'the first release';
  if (!(await confirm(`Submit ${what} of ${general?.name || appId} for review?`, { yes: flags.yes }))) {
    log('Nothing submitted.');
    return null;
  }
  const request = isUpdate
    ? await api(config, `/apps/${appId}/requests/update`, { method: 'POST', body: flags.notes ? { notes: flags.notes } : {} })
    : await api(config, `/apps/${appId}/requests/publish`, { method: 'POST', body: {} });
  log(`Submitted ${what} for review (request ${request?.id}). Track it with \`vondera release status\`.`);
  return request;
}

export async function cancel(config, flags, requestId, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = requireAppId(flags, readProject(cwd));
  await api(config, `/apps/${appId}/requests/${requestId}/cancel`, { method: 'POST', body: {} });
  log(`Cancelled review request ${requestId}.`);
}
