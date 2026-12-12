import { randomUUID } from 'node:crypto';
import type { Store } from '../../store.js';
import type { MssqlSettings } from '../../../shared/plugins.js';
import type { SchemaCache } from './schema.js';
import { factHashOf, type SchemaNotes } from './notes.js';
import { fail } from './policy.js';

// Project identifiers are UUIDs. The reserved key has no project, account, or SQL credentials.
const shared = 'workspace-mssql';
export class PublishedCatalog {
  constructor(
    private store: Store,
    private schema: SchemaCache,
    private notes: SchemaNotes,
  ) {}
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
    return { publication: this.current(settings), projects: settings.enabled ? projects : [] };
  }
  private clear() {
    this.schema.removeCatalog(shared);
    for (const table of ['mssql_notes', 'mssql_pages', 'mssql_notes_state'])
      this.store.db.prepare('DELETE FROM ' + table + ' WHERE projectId=?').run(shared);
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
      this.clear();
      if (project) this.copy(project, settings);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  private copy(id: string, settings: MssqlSettings) {
    const db = this.store.db;
    this.schema.ensureSource(id, settings);
    const status = this.schema.status(id);
    if (status.state !== 'ready' || !status.count || this.notes.jobs.has(id))
      throw fail('Finish a successful schema refresh before publishing.', 409);
    const now = new Date().toISOString();
    const version = randomUUID();
    this.schema.copyCatalog(id, shared, version);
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
    for (const row of rows.iterate(shared, id)) {
      if (row.factHash !== factHashOf(String(row.text))) continue;
      const note = JSON.parse(String(row.note));
      note.aliases = note.aliases.filter((a: string) => !gaps.has(a.toLowerCase()));
      insert.run(
        shared,
        row.databaseName!,
        row.schemaName!,
        row.name!,
        row.factHash,
        JSON.stringify(note),
        row.modelId!,
        row.at!,
        row.state!,
      );
      if (note.aliases.length) this.notes.indexAliases(shared, String(row.id), note);
      count++;
    }
    const pages = db
      .prepare(
        `INSERT INTO mssql_pages SELECT lower(hex(randomblob(32))),?,kind,title,body,at,modelId,state FROM mssql_pages
     WHERE projectId=? AND kind IN ('domain','glossary') AND state IN ('proposed','accepted')`,
      )
      .run(shared, id);
    count += Number(pages.changes);
    db.prepare('INSERT INTO mssql_notes_state VALUES(?,?,?,?,?,?)').run(
      shared,
      'ready',
      count,
      now,
      null,
      'Published',
    );
    this.store.setMeta('mssql-published-at', now);
  }
}
