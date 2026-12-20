import { api as defaultApi } from './api.js';
import { UsageError } from './errors.js';
import { readProject, table } from './project.js';

export async function apps(config, flags, { log = console.log, api = defaultApi } = {}) {
  const list = (await api(config, '/apps')) || [];
  log(table(
    list.map((a) => ({ id: a.id, name: a.name, status: a.status, version: a.version, category: a.category })),
    ['id', 'name', 'status', 'version', 'category'],
  ));
  return list;
}

export async function stores(config, flags, { log = console.log, api = defaultApi } = {}) {
  const list = (await api(config, '/test-flight/stores'))?.stores || [];
  log(table(
    list.map((s) => ({ id: s.store_id, name: s.store_name, country: s.country, email: s.store_email })),
    ['id', 'name', 'country', 'email'],
  ));
  return list;
}

const num = (v) => (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '-');

/** Installs, revenue and churn for one app (--app / linked folder) or all apps. */
export async function stats(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = flags.app || readProject(cwd).data.app_id;
  const query = new URLSearchParams(Object.entries({ from: flags.from, to: flags.to }).filter(([, v]) => v)).toString();
  const base = appId ? `/apps/${appId}/analytics/performance-overview` : '/analytics/performance-overview';
  const o = (await api(config, query ? `${base}?${query}` : base)) || {};
  log(appId ? `App ${appId}` : 'All apps');
  log(table([
    { metric: 'Installs (period)', value: num(o.totalInstalls) },
    { metric: 'Active installs', value: num(o.activeInstalls) },
    { metric: 'Lifetime installs', value: num(o.lifetimeInstalls) },
    { metric: 'Uninstalls', value: num(o.totalUninstalls) },
    { metric: 'Churn rate %', value: num(o.churnRate) },
    { metric: 'Revenue', value: num(o.totalRevenue) },
    { metric: 'Listing views', value: num(o.totalViews) },
    { metric: 'Conversion %', value: num(o.conversionRate) },
  ], ['metric', 'value']));
  return o;
}

export async function reviews(config, flags, { log = console.log, api = defaultApi, cwd } = {}) {
  const appId = flags.app || readProject(cwd).data.app_id;
  if (!appId) throw new UsageError('Pass --app <id> or run inside a linked folder.');
  const page = Number(flags.page) || 1;
  const data = await api(config, `/apps/${appId}/reviews?pageNo=${page}&limit=10`);
  for (const r of data?.items || []) {
    log(`${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}  ${r.storeName}  ${String(r.createdAt || '').slice(0, 10)}${r.edited ? ' (edited)' : ''}`);
    if (r.comment) log(`  ${r.comment}`);
  }
  if (!data?.items?.length) log('No reviews yet.');
  else log(`\nPage ${data.currentPage}/${data.totalPages} (${data.totalItems} reviews). Next: --page ${page + 1}`);
  return data;
}
