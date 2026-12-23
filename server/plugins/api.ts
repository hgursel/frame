import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Runner } from '../runner.js';
import type { MssqlPlugin } from './mssql/service.js';
import type { ChartsPlugin } from './charts/service.js';
import type { ReportsPlugin } from './reports/service.js';
export function projectPluginsApi(
  app: FastifyInstance,
  runner: Runner,
  sql: MssqlPlugin,
  charts: ChartsPlugin,
  reports: ReportsPlugin,
) {
  const project = (id: string) => {
    z.string().uuid().parse(id);
    if (!sql.store.project(id))
      throw Object.assign(new Error('Project not found.'), { statusCode: 404 });
    return id;
  };
  const snapshot = (id: string) => ({
    browser: runner.browser?.projectEnabled(id) ?? false,
    browserDefault: runner.browser?.defaultOn(id) ?? false,
    browserSystemEnabled: runner.browser?.enabled() ?? false,
    excel: runner.excel?.projectEnabled(id) ?? false,
    mssql: sql.projectEnabled(id),
    systemEnabled: sql.settings().enabled,
    charts: charts.projectEnabled(id),
    chartsSystemEnabled: charts.enabled(),
    reports: reports.projectEnabled(id),
    reportsSystemEnabled: reports.enabled(),
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/plugins', (req) =>
    snapshot(project(req.params.id)),
  );
  app.put<{ Params: { id: string } }>('/api/projects/:id/plugins', (req) => {
    const id = project(req.params.id);
    if (
      runner.projectBusy(id) ||
      sql.schema.jobs.has(id) ||
      sql.notes.jobs.has(id) ||
      sql.intelligence.running.has(id) ||
      reports.busy(id)
    )
      throw Object.assign(new Error('Stop active tasks before changing project plugins.'), {
        statusCode: 409,
      });
    const value = z
      .object({
        browserDefault: z.boolean().optional(),
        browser: z.boolean().optional(),
        excel: z.boolean().optional(),
        mssql: z.boolean().optional(),
        charts: z.boolean().optional(),
        reports: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    if (value.browser !== undefined)
      sql.store.db
        .prepare("INSERT OR REPLACE INTO project_plugins VALUES (?,'browser',?)")
        .run(id, Number(value.browser));
    if (value.browserDefault !== undefined)
      sql.store.setMeta('browser:default:' + id, String(value.browserDefault));
    if (value.browser === false || value.browserDefault === false) {
      for (const row of sql.store.db
        .prepare('SELECT id,browserEnabled FROM conversations WHERE projectId=?')
        .all(id))
        if (value.browser === false || row.browserEnabled == null)
          runner.browser?.detach(String(row.id));
    }
    if (value.excel !== undefined)
      sql.store.db
        .prepare("INSERT OR REPLACE INTO project_plugins VALUES (?,'excel',?)")
        .run(id, Number(value.excel));
    if (value.mssql !== undefined) sql.setProject(id, value.mssql);
    if (value.charts !== undefined) charts.setProject(id, value.charts);
    if (value.reports !== undefined) reports.setProject(id, value.reports);
    return snapshot(id);
  });
}
