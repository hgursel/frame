import type { Runner } from './runner.js';
import type { MssqlPlugin } from './plugins/mssql/service.js';

// Aggregated saved activity only. No conversation text, names, prompts or result data.
export function dashboard(sql: MssqlPlugin, runner: Runner, now = Date.now()) {
  const db = sql.store.db;
  const day = 86400000;
  const start = Math.floor(now / day) * day - 6 * day;
  const rows = db
    .prepare(
      `SELECT CAST((r.createdAt-?)/86400000 AS INTEGER) bucket,
   count(*) total, SUM(r.status='completed') completed, SUM(r.status IN ('failed','interrupted')) failed
   FROM runs r JOIN conversations c ON c.id=r.conversationId
   WHERE r.createdAt BETWEEN ? AND ? AND c.incognito=0 GROUP BY bucket`,
    )
    .all(start, start, now);
  const usage = Array.from({ length: 7 }, (_, i) => {
    const row = rows.find((r) => Number(r.bucket) === i);
    return {
      day: start + i * day,
      total: Number(row?.total || 0),
      completed: Number(row?.completed || 0),
      failed: Number(row?.failed || 0),
    };
  });
  const count = (query: string) => Number(db.prepare(query).get()!.n);
  const enabled = count('SELECT count(*) n FROM users WHERE disabled=0');
  const active = Number(
    db
      .prepare(
        `SELECT count(DISTINCT p.ownerId) n FROM runs r JOIN conversations c ON c.id=r.conversationId JOIN projects p ON p.id=c.projectId JOIN users u ON u.id=p.ownerId
 WHERE c.incognito=0 AND u.disabled=0 AND r.createdAt BETWEEN ? AND ?`,
      )
      .get(start, now)!.n,
  );
  const settings = sql.settings();
  const published = sql.publication.current(settings);
  return {
    at: now,
    usage,
    enabled,
    active,
    projects: count('SELECT count(*) n FROM projects'),
    documents: count('SELECT count(*) n FROM documents'),
    sqlEnabled: settings.enabled,
    published,
    coverage: published ? sql.publication.coverage() : null,
    notice: published ? sql.publication.monitor().notice : null,
    diagnostics: runner.diagnosticsSnapshot(),
  };
}
