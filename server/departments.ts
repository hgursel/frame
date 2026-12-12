import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Store } from './store.js';
import type { DepartmentPage } from '../shared/departments.js';
import type { KnowledgePage } from '../shared/types.js';
import { citationUrl, sourceKey } from './knowledge-discovery.js';

const unavailable = () =>
  Object.assign(new Error('This source has changed or is no longer available.'), {
    statusCode: 404,
  });
const conflict = () =>
  Object.assign(new Error('This item changed. Reload before editing.'), { statusCode: 409 });
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\x00-\x1f\x7f]+$/);
const membersSchema = z.object({
  name: label,
  members: z
    .array(z.uuid())
    .max(500)
    .transform((ids) => [...new Set(ids)]),
});
const pageSchema = z.object({
  title: label,
  text: z
    .string()
    .trim()
    .min(1)
    .max(120000)
    .refine((s) => !s.includes('\0') && Buffer.byteLength(s) <= 120000),
  expires: z.iso.date().nullable(),
});
const today = () => new Date().toISOString().slice(0, 10);
type Page = DepartmentPage & { text: string; department: string; name: string };
type Id = { Params: { id: string } };

export class Departments {
  constructor(private store: Store) {
    store.db.exec(`
    CREATE TABLE IF NOT EXISTS departments(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS department_members(department TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE, userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(department,userId));
    CREATE TABLE IF NOT EXISTS department_projects(projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, department TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE, PRIMARY KEY(projectId,department));
    CREATE TABLE IF NOT EXISTS department_pages(id TEXT PRIMARY KEY, department TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE, title TEXT NOT NULL,text TEXT NOT NULL, version INTEGER NOT NULL, publishedAt TEXT NOT NULL, expires TEXT);
    CREATE INDEX IF NOT EXISTS department_pages_group ON department_pages(department);
  `);
  }
  private save(id: string, body: unknown, create: boolean) {
    const { name, members } = membersSchema.parse(body);
    const db = this.store.db;
    if (db.prepare('SELECT 1 FROM departments WHERE name=? AND id<>?').get(name, id))
      throw Object.assign(new Error('Department name already in use.'), { statusCode: 409 });
    if (members.some((m) => !this.store.user(m))) throw unavailable();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (create) db.prepare('INSERT INTO departments VALUES(?,?,1)').run(id, name);
      else {
        const { version } = z.object({ version: z.number().int() }).parse(body);
        if (
          !db
            .prepare('UPDATE departments SET name=?, version=version+1 WHERE id=? AND version=?')
            .run(name, id, version).changes
        )
          throw conflict();
      }
      const remove = db.prepare('DELETE FROM department_members WHERE department=? AND userId=?');
      const detach = db.prepare(
        'DELETE FROM department_projects WHERE department=? AND projectId IN (SELECT id FROM projects WHERE ownerId=?)',
      );
      for (const row of db
        .prepare('SELECT userId FROM department_members WHERE department=?')
        .all(id)) {
        const user = String(row.userId);
        if (!members.includes(user)) {
          remove.run(id, user);
          detach.run(id, user);
        }
      }
      const add = db.prepare('INSERT OR IGNORE INTO department_members VALUES(?,?)');
      for (const member of members) add.run(id, member);
      db.exec('COMMIT');
      return { id };
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  private available(project: string) {
    return this.store.db
      .prepare(
        `SELECT d.id,d.name, x.projectId IS NOT NULL AS enabled FROM departments d
   JOIN department_members m ON d.id=m.department JOIN projects p ON p.ownerId=m.userId
   JOIN users u ON u.id=p.ownerId AND u.disabled=0
   LEFT JOIN department_projects x ON x.department=d.id AND x.projectId=p.id WHERE p.id=? ORDER BY d.name`,
      )
      .all(project) as unknown as { id: string; name: string; enabled: number }[];
  }
  catalog(project: string): KnowledgePage[] {
    const pages = this.store.db
      .prepare(
        `SELECT a.*, d.name FROM department_pages a JOIN departments d ON d.id=a.department
   JOIN department_projects x ON x.department=d.id JOIN projects p ON x.projectId=p.id
   JOIN department_members m ON m.department=d.id AND m.userId=p.ownerId
   JOIN users u ON u.id=p.ownerId AND u.disabled=0
   WHERE p.id=? AND (a.expires IS NULL OR a.expires>=?) ORDER BY d.name,a.title`,
      )
      .all(project, today()) as unknown as Page[];
    return pages.map((p) => ({
      id: 'department:' + p.id,
      name: p.name + ' / ' + p.title,
      revision: String(p.version),
      text: p.text,
      department: { version: p.version, publishedAt: p.publishedAt, expires: p.expires },
      projectId: project,
    }));
  }
  routes(app: FastifyInstance, catalog: (id: string) => Promise<KnowledgePage[]>) {
    const db = this.store.db;
    const pages = db.prepare(
      'SELECT id,title,version,publishedAt,expires FROM department_pages WHERE department=? ORDER BY title',
    );
    app.get('/api/admin/departments', () =>
      db
        .prepare('SELECT * FROM departments ORDER BY name')
        .all()
        .map((d) => ({
          ...d,
          members: db
            .prepare('SELECT userId FROM department_members WHERE department=?')
            .all(d.id!)
            .map((m) => m.userId),
          pages: pages.all(d.id!),
        })),
    );
    app.post('/api/admin/departments', (req) => this.save(randomUUID(), req.body, true));
    app.put<Id>('/api/admin/departments/:id', (req) => this.save(req.params.id, req.body, false));
    app.delete<Id>('/api/admin/departments/:id', (req) => {
      const { version } = z.object({ version: z.number().int() }).parse(req.body);
      if (
        !db
          .prepare(
            'DELETE FROM departments WHERE id=? AND version=? AND NOT EXISTS(SELECT 1 FROM department_pages WHERE department=?)',
          )
          .run(req.params.id, version, req.params.id).changes
      )
        throw conflict();
      return { ok: true };
    });
    app.get<Id>('/api/admin/department-pages/:id', (req) => {
      const page = db.prepare('SELECT * FROM department_pages WHERE id=?').get(req.params.id);
      if (!page) throw unavailable();
      return page;
    });
    app.post<Id>('/api/admin/departments/:id/pages', { bodyLimit: 512 * 1024 }, (req) => {
      const { title, text, expires } = pageSchema.parse(req.body);
      if (!db.prepare('SELECT 1 FROM departments WHERE id=?').get(req.params.id))
        throw unavailable();
      const id = randomUUID();
      db.prepare('INSERT INTO department_pages VALUES(?,?,?,?,1,?,?)').run(
        id,
        req.params.id,
        title,
        text,
        new Date().toISOString(),
        expires,
      );
      return { id };
    });
    app.put<Id>('/api/admin/department-pages/:id', { bodyLimit: 512 * 1024 }, (req) => {
      const { title, text, expires, version } = pageSchema
        .extend({ version: z.number().int() })
        .parse(req.body);
      if (
        !db
          .prepare(
            'UPDATE department_pages SET title=?,text=?,expires=?,version=version+1,publishedAt=? WHERE id=? AND version=?',
          )
          .run(title, text, expires, new Date().toISOString(), req.params.id, version).changes
      )
        throw conflict();
      return { ok: true };
    });
    app.delete<Id>('/api/admin/department-pages/:id', (req) => {
      const { version } = z.object({ version: z.number().int() }).parse(req.body);
      if (
        !db
          .prepare('DELETE FROM department_pages WHERE id=? AND version=?')
          .run(req.params.id, version).changes
      )
        throw conflict();
      return { ok: true };
    });
    app.get<Id>('/api/projects/:id/departments', (req) => {
      const docs = this.catalog(req.params.id);
      return this.available(req.params.id).map((d) => ({
        ...d,
        enabled: !!d.enabled,
        pages: pages
          .all(d.id)
          .filter((row) => !row.expires || String(row.expires) >= today())
          .map((row) => {
            const doc = docs.find((p) => p.id === 'department:' + row.id);
            return { ...row, url: doc && citationUrl(doc, 0, doc.text.length) };
          }),
      }));
    });
    app.put<Id>('/api/projects/:id/departments', (req) => {
      const { department, enabled } = z
        .object({ department: z.uuid(), enabled: z.boolean() })
        .parse(req.body);
      if (!this.available(req.params.id).some((d) => d.id === department)) throw unavailable();
      db.prepare(
        enabled
          ? 'INSERT OR IGNORE INTO department_projects VALUES(?,?)'
          : 'DELETE FROM department_projects WHERE projectId=? AND department=?',
      ).run(req.params.id, department);
      return { ok: true };
    });
    app.get<{ Params: { id: string; key: string; offset: string; length: string } }>(
      '/api/projects/:id/passages/:key/:offset/:length',
      async (req, reply) => {
        const { id, key, offset, length } = z
          .object({
            id: z.uuid(),
            key: z.string().regex(/^[a-f0-9]{32}$/),
            offset: z.coerce.number().int().nonnegative(),
            length: z.coerce.number().int().min(1).max(120000),
          })
          .parse(req.params);
        const doc = (await catalog(id)).find((p) => sourceKey(p) === key);
        if (!doc || offset >= doc.text.length || offset + length > doc.text.length)
          throw unavailable();
        reply.header('Cache-Control', 'private, no-store');
        return {
          title: doc.name,
          text: doc.text.slice(offset, offset + length),
          offset,
          total: doc.text.length,
          ...doc.department,
        };
      },
    );
  }
}
