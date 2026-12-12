import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { zipSync, strToU8 } from 'fflate';
import type { Runner } from '../../runner.js';
import { objectId, businessEdit, benchmark } from './intelligence.js';
import { columnNames } from './notes.js';
import { fail, identifier } from './policy.js';
import type { MssqlPlugin } from './service.js';
export function mssqlApi(app: FastifyInstance, plugin: MssqlPlugin, runner: Runner) {
  const project = (id: string) => {
    z.string().uuid().parse(id);
    if (!plugin.store.project(id)) throw fail('Project not found', 404);
    return id;
  };
  const idle = (id?: string) => {
    if (
      id
        ? runner.projectBusy(id) ||
          plugin.schema.jobs.has(id) ||
          plugin.notes.jobs.has(id) ||
          plugin.intelligence.running.has(id)
        : runner.active.size ||
          plugin.schema.jobs.size ||
          plugin.notes.jobs.size ||
          plugin.intelligence.running.size ||
          plugin.publication.checking ||
          plugin.controllers.size
    )
      throw fail(
        'Stop active tasks, schema imports, and knowledge generation before changing plugin settings.',
        409,
      );
  };
  const publication = '/api/plugins/mssql/publication';
  app.get(publication, (r) => plugin.publication.admin(r.user.id, plugin.settings()));
  app.post(publication + '/preview', (r) => {
    const { projectId } = z.object({ projectId: z.uuid() }).parse(r.body);
    if (!plugin.store.ownsProject(r.user.id, projectId)) throw fail('Project not found', 404);
    idle(projectId);
    return plugin.publication.preview(plugin.requireProject(projectId), projectId);
  });
  app.post(publication + '/restore', (r) => {
    const v = z.object({ version: z.uuid().nullable(), restore: z.uuid() }).parse(r.body);
    idle();
    plugin.publication.restore(plugin.settings(), v.version, v.restore);
    return plugin.publication.admin(r.user.id, plugin.settings());
  });
  app.put(publication + '/schedule', (r) => {
    const { hours } = z
      .object({ hours: z.union([z.literal(0), z.literal(6), z.literal(24), z.literal(168)]) })
      .parse(r.body);
    if (plugin.publication.checking) throw fail('Wait for the current check.', 409);
    plugin.publication.schedule(hours);
    return plugin.publication.admin(r.user.id, plugin.settings());
  });
  app.post(publication + '/check', (r) => {
    const s = plugin.settings();
    if (!plugin.publication.current(s)) throw fail('Publish a snapshot first.', 409);
    void plugin.publication.tick(s, true).catch(() => {});
    return plugin.publication.admin(r.user.id, s);
  });
  app.post(publication, (r) => {
    const { projectId, version, revision } = z
      .object({
        projectId: z.uuid(),
        version: z.uuid().nullable(),
        revision: z.string().optional(),
      })
      .parse(r.body);
    if (!plugin.store.ownsProject(r.user.id, projectId)) throw fail('Project not found', 404);
    idle();
    const settings = plugin.requireProject(projectId);
    if (revision && plugin.publication.preview(settings, projectId).revision !== revision)
      throw fail('Source changed. Preview the latest differences first.', 409);
    plugin.publication.replace(settings, version, projectId);
    return plugin.publication.admin(r.user.id, settings);
  });
  app.delete(publication, (r) => {
    const { version } = z.object({ version: z.uuid() }).parse(r.body);
    idle();
    const settings = plugin.settings();
    plugin.publication.replace(settings, version);
    return plugin.publication.admin(r.user.id, settings);
  });
  type Scope = { Params: { id: string } };
  app.get<Scope>('/api/projects/:id/mssql/catalog', (r) => {
    const id = project(r.params.id);
    return plugin.publication.info(id, plugin.requireProject(id));
  });
  app.put<Scope>('/api/projects/:id/mssql/catalog', (r) => {
    const id = project(r.params.id);
    idle(id);
    return plugin.publication.choose(
      id,
      plugin.requireProject(id),
      z.object({ shared: z.boolean() }).parse(r.body).shared,
    );
  });
  const writable = (id: string) => {
    if (plugin.catalogId(id, plugin.requireProject(id)) !== id)
      throw fail('Shared SQL knowledge is read-only. Switch to project knowledge to edit.', 409);
  };
  const scope = (id: string) => {
    const settings = plugin.requireProject(project(id)),
      source = plugin.catalogId(id, settings);
    plugin.schema.ensureSource(source, settings);
    return { settings, source };
  };
  const root = '/api/projects/:id/mssql/';
  app.get<Scope>(root + 'insights', (r) => {
    const id = r.params.id,
      { settings, source } = scope(id);
    const manual = plugin.intelligence.definitions(source, '');
    return {
      generation: plugin.schema.generation(source),
      databases: settings.databases,
      manual,
      glossary: plugin.notes
        .pages(source, 'glossary')
        .map((p) => ({ name: p.title, description: p.body })),
      coverage: plugin.intelligence.coverage(source),
      lastRefresh: JSON.parse(plugin.store.meta('sql-refresh:' + source) || 'null'),
    };
  });
  app.put<Scope>(root + 'business', (r) => {
    const id = project(r.params.id);
    idle(id);
    writable(id);
    return plugin.intelligence.edit(id, businessEdit.parse(r.body));
  });
  app.get<Scope>(root + 'joins', (r) => {
    const { source } = scope(r.params.id);
    const { from, to } = z.object({ from: objectId, to: objectId.optional() }).parse(r.query);
    return plugin.intelligence.relationships(source, from, to);
  });
  app.get<Scope>(root + 'benchmarks', (r) => {
    scope(r.params.id);
    return plugin.intelligence.list(r.params.id);
  });
  app.post<Scope>(root + 'benchmarks', (r) => {
    scope(r.params.id);
    return plugin.intelligence.save(r.params.id, benchmark.parse(r.body));
  });
  app.delete<Scope>(root + 'benchmarks', (r) => {
    scope(r.params.id);
    idle(r.params.id);
    return plugin.intelligence.remove(r.params.id, z.object({ id: z.uuid() }).parse(r.body).id);
  });
  app.post<Scope>(root + 'benchmarks/run', (r) => {
    scope(r.params.id);
    idle(r.params.id);
    return plugin.intelligence.run(r.params.id, z.object({ id: z.uuid() }).parse(r.body).id);
  });
  app.get('/api/plugins/mssql', () => plugin.publicSettings());
  app.put('/api/plugins/mssql', async (r) => {
    idle();
    return plugin.save(r.body);
  });
  app.post('/api/plugins/mssql/test', async (r) => {
    const v = z.object({ database: identifier, login: z.enum(['read', 'write']) }).parse(r.body);
    return plugin.test(v.database, v.login);
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/mssql/schema/status', (r) =>
    plugin.schema.status(plugin.catalogId(project(r.params.id))),
  );
  app.post<{ Params: { id: string } }>('/api/projects/:id/mssql/schema', async (r, reply) => {
    const id = project(r.params.id);
    idle(id);
    const s = plugin.requireProject(id);
    writable(id);
    return reply
      .code(202)
      .send(
        plugin.schema.start(
          id,
          s,
          z.object({ incremental: z.boolean().default(false) }).parse(r.body || {}).incremental,
        ),
      );
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/mssql/schema/cancel', async (r) => {
    plugin.schema.cancel(project(r.params.id));
    return { ok: true };
  });
  app.get<{ Params: { id: string }; Querystring: { q?: string; offset?: string } }>(
    '/api/projects/:id/mssql/schema',
    (r) => {
      const id = project(r.params.id),
        s = plugin.requireProject(id);
      const source = plugin.catalogId(id, s);
      plugin.schema.ensureSource(source, s);
      const q = z
        .string()
        .max(200)
        .parse(r.query.q || '');
      const offset = z.coerce
        .number()
        .int()
        .min(0)
        .max(50000)
        .parse(r.query.offset || 0);
      return plugin.schema.search(source, s.databases, q, offset);
    },
  );
  app.get<{ Params: { id: string; object: string } }>(
    '/api/projects/:id/mssql/schema/objects/:object',
    (r) => {
      const id = project(r.params.id),
        s = plugin.requireProject(id);
      const source = plugin.catalogId(id, s);
      plugin.schema.ensureSource(source, s);
      const doc = plugin.schema.read(
        source,
        s.databases,
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(r.params.object),
      );
      return {
        ...doc,
        columns: columnNames(doc.text),
        business: plugin.intelligence.definitions(source, doc.id),
        generation: plugin.schema.generation(source),
        text: doc.text + plugin.notesSection(source, doc),
        noteVersion: source === id && plugin.notes.version(id, doc.database, doc.schema, doc.name),
      };
    },
  );
  app.get<{ Params: { id: string } }>('/api/projects/:id/mssql/notes/status', (r) =>
    plugin.notes.status(plugin.catalogId(project(r.params.id))),
  );
  app.post<{ Params: { id: string } }>('/api/projects/:id/mssql/notes', async (r, reply) => {
    const id = project(r.params.id);
    idle(id);
    const s = plugin.requireProject(id);
    plugin.schema.ensureSource(id, s);
    writable(id);
    return reply.code(202).send(plugin.notes.start(id, s));
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/mssql/notes/cancel', async (r) => {
    plugin.notes.cancel(project(r.params.id));
    return { ok: true };
  });
  app.get<{ Params: { id: string }; Querystring: { q?: string; kind?: string } }>(
    '/api/projects/:id/mssql/notes/pages',
    (r) => {
      const id = project(r.params.id);
      const settings = plugin.requireProject(id),
        source = plugin.catalogId(id, settings);
      plugin.schema.ensureSource(source, settings);
      const v = z
        .object({
          q: z.string().max(200).default(''),
          kind: z.enum(['domain', 'glossary', 'recipe', 'codes', 'any']).default('any'),
        })
        .parse({ q: r.query.q || '', kind: r.query.kind || 'any' });
      return plugin.notes.search(source, v.q, v.kind, id);
    },
  );
  app.get<{ Params: { id: string } }>('/api/projects/:id/mssql/notes/gaps', (r) => {
    const id = project(r.params.id);
    const settings = plugin.requireProject(id);
    plugin.schema.ensureSource(plugin.catalogId(id, settings), settings);
    return { gaps: plugin.notes.gaps(id) };
  });
  app.post<{ Params: { id: string } }>('/api/projects/:id/mssql/notes/decide', async (r) => {
    const id = project(r.params.id);
    plugin.schema.ensureSource(id, plugin.requireProject(id));
    idle(id);
    writable(id);
    const v = z
      .object({
        database: identifier,
        schema: identifier,
        name: identifier,
        accept: z.boolean(),
        version: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .parse(r.body);
    return plugin.notes.decide(id, v.database, v.schema, v.name, v.accept, v.version);
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/mssql/schema/export', async (r, reply) => {
    const id = project(r.params.id),
      s = plugin.requireProject(id);
    const source = plugin.catalogId(id, s);
    plugin.schema.ensureSource(source, s);
    const pages = plugin.exportPages(source, s.databases);
    const index =
      '---\nokf_version: "0.2"\n---\n\n# MSSQL schema knowledge\n\n' +
      Object.keys(pages)
        .map((p) => `- [${p}](${p})`)
        .join('\n');
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', 'attachment; filename="frame-sql-schema.zip"')
      .send(
        Buffer.from(
          zipSync(
            Object.fromEntries(
              Object.entries({ 'index.md': index, ...pages }).map(([p, s]) => [p, strToU8(s)]),
            ),
            { level: 1 },
          ),
        ),
      );
  });
  app.post<{ Params: { id: string; approval: string } }>(
    '/api/conversations/:id/sql-approvals/:approval',
    async (r) => {
      const { runId, approve } = z
        .object({ runId: z.string().uuid(), approve: z.boolean() })
        .parse(r.body);
      return plugin.decide(
        z.string().uuid().parse(r.params.id),
        z.string().uuid().parse(r.params.approval),
        runId,
        approve,
      );
    },
  );
}
