import { createHash, randomUUID } from 'node:crypto';
import type { Store } from '../../store.js';
import type { MssqlSettings } from '../../../shared/plugins.js';
import { compactChanges, type ChangeSet, type SchemaCache } from './schema.js';
import { columnNames, factHashOf, type SchemaNotes } from './notes.js';
import { fail } from './policy.js';

// Project identifiers are UUIDs. The reserved key has no project, account, or SQL credentials.
const shared = 'workspace-mssql';
export class PublishedCatalog {
  constructor(
    private store: Store,
    private schema: SchemaCache,
    private notes: SchemaNotes,
  ) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS mssql_history(version TEXT PRIMARY KEY, publishedAt TEXT, archivedAt TEXT)',
    );
  }
  private readonly tables = [
    'mssql_schema',
    'mssql_schema_state',
    'mssql_notes',
    'mssql_pages',
    'mssql_notes_state',
    'mssql_business',
  ];
  private move(from: string, to: string) {
    for (const table of this.tables)
      this.store.db.prepare('UPDATE ' + table + ' SET projectId=? WHERE projectId=?').run(to, from);
  }
  private archive(settings: MssqlSettings) {
    const current = this.current(settings);
    if (!current) return;
    this.move(shared, 'history:' + current.version);
    this.store.db
      .prepare('INSERT INTO mssql_history VALUES(?,?,?)')
      .run(current.version, current.publishedAt || current.refreshedAt, new Date().toISOString());
  }
  private trim(limit = 3) {
    const db = this.store.db;
    for (const row of db
      .prepare('SELECT version FROM mssql_history ORDER BY rowid DESC LIMIT -1 OFFSET ?')
      .all(limit)) {
      this.clear('history:' + row.version);
      db.prepare('DELETE FROM mssql_history WHERE version=?').run(row.version!);
    }
  }
  reset() {
    this.clear();
    this.trim(0);
    this.store.db.exec(
      "DELETE FROM meta WHERE key IN ('sql-monitor','sql-notification') OR key LIKE 'sql-refresh:%'",
    );
  }
  history(settings: MssqlSettings) {
    if (!settings.enabled) return [];
    return this.store.db
      .prepare(
        `SELECT h.version,h.publishedAt,h.archivedAt,s.count,s.at AS refreshedAt
      FROM mssql_history h JOIN mssql_schema_state s ON s.projectId='history:'||h.version
      WHERE s.source=? ORDER BY h.rowid DESC`,
      )
      .all(this.schema.source(settings));
  }
  restore(settings: MssqlSettings, expected: string | null, version: string) {
    if (
      (this.current(settings)?.version ?? null) !== expected ||
      !this.history(settings).some((h) => h.version === version)
    )
      throw fail('Snapshot changed or unavailable.', 409);
    const db = this.store.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      this.archive(settings);
      this.move('history:' + version, shared);
      db.prepare('DELETE FROM mssql_history WHERE version=?').run(version);
      db.prepare('UPDATE mssql_schema_state SET generation=? WHERE projectId=?').run(
        version,
        shared,
      );
      this.store.setMeta('mssql-published-at', new Date().toISOString());
      this.clearNotice();
      this.trim();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  // Compare precisely the data a recipient would see. Stage inside a savepoint so
  // exclusions and alias sanitization cannot diverge from the publication logic.
  preview(settings: MssqlSettings, id: string) {
    const db = this.store.db;
    const collect = (project: string) => {
      const items = new Map<string, string>();
      const put = (label: string, data: unknown) =>
        items.set(label, createHash('sha256').update(JSON.stringify(data)).digest('hex'));
      for (const r of db
        .prepare(
          `SELECT s.databaseName,s.schemaName,s.name,s.text,n.state,n.note,n.modelId FROM mssql_schema s LEFT JOIN mssql_notes n USING(projectId,databaseName,schemaName,name) WHERE s.projectId=? ORDER BY s.id`,
        )
        .iterate(project)) {
        const label = [r.databaseName, r.schemaName, r.name]
          .map((x) => '[' + String(x).replaceAll(']', ']]') + ']')
          .join('.');
        put(label, factHashOf(String(r.text)));
        if (r.note) put('Note · ' + label, [r.note, r.state, r.modelId]);
      }
      for (const r of db
        .prepare(
          `SELECT b.name,b.description,s.databaseName,s.schemaName,s.name AS object FROM mssql_business b LEFT JOIN mssql_schema s ON s.projectId=b.projectId AND s.id=b.objectId WHERE b.projectId=? ORDER BY b.objectId,b.name`,
        )
        .iterate(project)) {
        put(
          r.object
            ? 'Column · ' + [r.databaseName, r.schemaName, r.object, r.name].join('.')
            : 'Definition · ' + r.name,
          r.description,
        );
      }
      for (const r of db
        .prepare(
          'SELECT title,kind,body,modelId FROM mssql_pages WHERE projectId=? ORDER BY kind,title,body',
        )
        .iterate(project)) {
        let label = r.kind + ' · ' + r.title;
        while (items.has(label)) label += '*';
        put(label, [r.body, r.modelId]);
      }
      return items;
    };
    db.exec('SAVEPOINT preview_catalog');
    try {
      this.copy(id, settings, 'sql-preview');
      const before = collect(shared),
        after = collect('sql-preview');
      const diff: ChangeSet = { added: [], changed: [], removed: [], unchanged: 0 };
      for (const [name, hash] of after) {
        if (!before.has(name)) diff.added.push(name);
        else if (before.get(name) !== hash) diff.changed.push(name);
        else diff.unchanged++;
      }
      for (const name of before.keys()) if (!after.has(name)) diff.removed.push(name);
      return {
        ...compactChanges(diff),
        unchanged: diff.unchanged,
        revision: createHash('sha256')
          .update(JSON.stringify([id, this.schema.generation(id), ...after]))
          .digest('hex'),
      };
    } finally {
      db.exec('ROLLBACK TO preview_catalog; RELEASE preview_catalog');
    }
  }
  private timer?: ReturnType<typeof setInterval>;
  private controller?: AbortController;
  checking?: Promise<void>;
  monitor() {
    const schedule = JSON.parse(this.store.meta('sql-monitor') || '{"hours":0}');
    return {
      ...schedule,
      running: !!this.checking,
      notice: JSON.parse(this.store.meta('sql-notification') || 'null'),
    };
  }
  schedule(hours: number) {
    this.store.setMeta(
      'sql-monitor',
      JSON.stringify({ hours, next: hours ? Date.now() + hours * 3600000 : null }),
    );
  }
  private clearNotice() {
    this.store.db.exec("DELETE FROM meta WHERE key='sql-notification'");
  }
  startTimer(settings: () => MssqlSettings, busy: () => boolean) {
    this.timer = setInterval(() => {
      if (!busy() && this.monitor().hours) void this.tick(settings()).catch(() => {});
    }, 60000);
    this.timer.unref();
  }
  async tick(settings: MssqlSettings, manual = false) {
    const current = this.current(settings);
    const { hours, next } = this.monitor();
    if (!current || this.checking || (!manual && (!hours || next > Date.now()))) return;
    const controller = new AbortController();
    this.controller = controller;
    const version = current.version;
    this.checking = (async () => {
      try {
        const { diff } = await this.schema.changes(
          shared,
          settings,
          AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]),
        );
        if (!controller.signal.aborted && this.current(settings)?.version === version) {
          this.store.setMeta(
            'sql-notification',
            JSON.stringify({
              at: Date.now(),
              version,
              ...compactChanges(diff),
              status:
                diff.added.length + diff.changed.length + diff.removed.length
                  ? 'changed'
                  : 'current',
            }),
          );
        }
      } catch {
        if (!controller.signal.aborted)
          this.store.setMeta(
            'sql-notification',
            JSON.stringify({ version, at: Date.now(), status: 'failed' }),
          );
      } finally {
        if (!controller.signal.aborted) this.schedule(hours);
        this.checking = undefined;
      }
    })();
    await this.checking;
  }
  async close() {
    clearInterval(this.timer);
    this.controller?.abort();
    await this.checking;
  }

  coverage() {
    // Only current, non-rejected notes are copied into a publication.
    const r = this.store.db
      .prepare(
        `SELECT count(*) AS covered, SUM(state='accepted') AS reviewed,
      SUM(state='proposed' AND json_extract(note,'$.confidence')='low') AS low
      FROM mssql_notes WHERE projectId=?`,
      )
      .get(shared)!;
    return { covered: Number(r.covered), reviewed: Number(r.reviewed), low: Number(r.low) };
  }
  current(settings: MssqlSettings) {
    if (!settings.enabled) return;
    const row = this.store.db
      .prepare(
        "SELECT generation, count, at FROM mssql_schema_state WHERE projectId=? AND state='ready' AND source=?",
      )
      .get(shared, this.schema.source(settings));
    if (!row) return;
    return {
      version: String(row.generation),
      count: Number(row.count),
      refreshedAt: String(row.at),
      publishedAt: this.store.meta('mssql-published-at'),
      items: this.notes.status(shared).count,
    };
  }
  info(id: string, settings: MssqlSettings) {
    const publication = this.current(settings);
    const selected = this.store.db
      .prepare("SELECT enabled FROM project_plugins WHERE projectId=? AND plugin='mssql-shared'")
      .get(id);
    const local = !!this.schema.generation(id);
    return {
      publication,
      local,
      usingShared: !!publication && (selected ? !!selected.enabled : !local),
    };
  }
  source(id: string, settings: MssqlSettings) {
    return this.info(id, settings).usingShared ? shared : id;
  }
  choose(id: string, settings: MssqlSettings, enabled: boolean) {
    if (enabled && !this.current(settings))
      throw fail('No matching published schema is available.', 409);
    this.store.db
      .prepare("INSERT OR REPLACE INTO project_plugins VALUES(?,'mssql-shared',?)")
      .run(id, Number(enabled));
    return this.info(id, settings);
  }
  admin(user: string, settings: MssqlSettings) {
    const projects = this.store.db
      .prepare(
        `SELECT p.id,p.name,s.count,s.at
    FROM projects p JOIN project_plugins x ON p.id=x.projectId AND x.plugin='mssql' AND x.enabled=1
    JOIN mssql_schema_state s ON p.id=s.projectId
    WHERE p.ownerId=? AND s.state='ready' AND s.count>0 AND s.source=? ORDER BY p.name`,
      )
      .all(user, this.schema.source(settings));
    return {
      publication: this.current(settings),
      projects: settings.enabled ? projects : [],
      history: this.history(settings),
      monitor: this.monitor(),
    };
  }
  private clear(target = shared) {
    this.schema.removeCatalog(target);
    for (const table of ['mssql_notes', 'mssql_pages', 'mssql_notes_state', 'mssql_business'])
      this.store.db.prepare('DELETE FROM ' + table + ' WHERE projectId=?').run(target);
    if (target === shared)
      this.store.db.prepare("DELETE FROM meta WHERE key='mssql-published-at'").run();
  }
  // Replace the independent snapshot in one transaction. Never expose the publisher's
  // methods, query history, failed searches, obsolete objects, or raw search index.
  replace(settings: MssqlSettings, expected: string | null, project?: string) {
    if ((this.current(settings)?.version ?? null) !== expected)
      throw fail('The publication changed. Refresh the catalog and try again.', 409);
    const db = this.store.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      this.archive(settings);
      this.clear();
      this.clearNotice();
      if (project) this.copy(project, settings);
      this.trim();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  private copy(id: string, settings: MssqlSettings, target = shared) {
    const db = this.store.db;
    this.schema.ensureSource(id, settings);
    const status = this.schema.status(id);
    if (status.state !== 'ready' || !status.count || this.notes.jobs.has(id))
      throw fail('Finish a successful schema refresh before publishing.', 409);
    const now = new Date().toISOString();
    const version = randomUUID();
    this.schema.copyCatalog(id, target, version);
    const gaps = new Set(
      db
        .prepare('SELECT term FROM mssql_gaps WHERE projectId=?')
        .all(id)
        .map((r) => String(r.term).toLowerCase()),
    );
    const insert = db.prepare('INSERT INTO mssql_notes VALUES(?,?,?,?,?,?,?,?,?)');
    let count = 0;
    const rows = db.prepare(`SELECT n.*,s.id,s.text FROM mssql_schema s CROSS JOIN mssql_notes n ON
     n.databaseName=s.databaseName AND n.schemaName=s.schemaName AND n.name=s.name
     WHERE s.projectId=? AND n.projectId=? AND n.state IN ('accepted','proposed')`);
    for (const row of rows.iterate(target, id)) {
      if (row.factHash !== factHashOf(String(row.text))) continue;
      const note = JSON.parse(String(row.note));
      note.aliases = note.aliases.filter((a: string) => !gaps.has(a.toLowerCase()));
      insert.run(
        target,
        row.databaseName!,
        row.schemaName!,
        row.name!,
        row.factHash,
        JSON.stringify(note),
        row.modelId!,
        row.at!,
        row.state!,
      );
      if (note.aliases.length) this.notes.indexAliases(target, String(row.id), note);
      count++;
    }
    const save = db.prepare('INSERT INTO mssql_business VALUES(?,?,?,?,?,?)');
    for (const r of db
      .prepare(
        `SELECT b.*,s.text FROM mssql_business b LEFT JOIN mssql_schema s ON s.projectId=? AND s.id=b.objectId WHERE b.projectId=? AND b.source=?`,
      )
      .iterate(target, id, this.schema.source(settings))) {
      if (!r.objectId || (r.text && columnNames(String(r.text)).includes(String(r.name))))
        save.run(target, r.objectId!, r.name!, r.description!, r.at!, r.source!);
    }
    const pages = db
      .prepare(
        `INSERT INTO mssql_pages SELECT lower(hex(randomblob(32))),?,kind,title,body,at,modelId,state FROM mssql_pages
     WHERE projectId=? AND kind IN ('domain','glossary') AND state IN ('proposed','accepted')`,
      )
      .run(target, id);
    count += Number(pages.changes);
    db.prepare('INSERT INTO mssql_notes_state VALUES(?,?,?,?,?,?)').run(
      target,
      'ready',
      count,
      now,
      null,
      'Published',
    );
    this.store.setMeta('mssql-published-at', now);
  }
}
