import { renderText } from './custom.js';
import { draftRepair, repairProgram } from './builder.js';
import { deleteRecordsAndFiles } from '../deletion.js';
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Runner } from '../runner.js';
import type { Email } from '../email.js';
import { appCommand } from '../python.js';
import { type Generator } from '../plugins/mssql/generate.js';
import { Board } from '../../shared/AppBoard.js';
import {
  definition,
  defaults,
  thumbnail,
  scopeSchema,
  audience,
  rowsSchema,
  type Card,
  type View,
  type Audience,
  type Definition,
  type Tables,
} from '../../shared/apps.js';
import { fail, resolveData, endpoint } from './data.js';
import { exportSchema, output } from './output.js';
import { session, history, investigate } from './analysis.js';

type Stored = {
  id: string;
  owner: string;
  project: string;
  spec: string;
  version: number;
  updated: string;
  access: string;
  thumbnail: string;
};
const identify = (req: FastifyRequest) => z.object({ id: z.uuid() }).parse(req.params).id;
const version = z.number().int().nonnegative();
const change = z.object({
  id: z.uuid().optional(),
  chat: z.uuid().optional(),
  projectId: z.uuid(),
  version,
  spec: definition,
  access: audience,
  files: z.record(z.string(), rowsSchema).default({}),
});
async function checkPages(layout: Definition, data: Tables) {
  if (layout.program) return renderText(layout, data);
  for (let page = 0; page < layout.pages.length; page++) {
    renderToStaticMarkup(
      createElement(Board, {
        layout,
        data,
        scope: defaults(layout),
        page,
        set: () => {},
        setPage: () => {},
      }),
    );
  }
}
const limits = { bodyLimit: 9500000 };
export function appsApi(
  app: FastifyInstance,
  runner: Runner,
  python: string,
  email: Email,
  generator?: Generator,
  builderModel?: Generator,
) {
  const { store } = runner,
    { db } = store;
  db.exec(`
 CREATE TABLE IF NOT EXISTS app_connections(id TEXT PRIMARY KEY,name TEXT,url TEXT,auth TEXT,secret TEXT);
 CREATE TABLE IF NOT EXISTS frame_apps(id TEXT PRIMARY KEY,owner TEXT,project TEXT,spec TEXT,version INTEGER,updated TEXT,access TEXT,data TEXT,thumbnail TEXT);
 CREATE TABLE IF NOT EXISTS app_versions(app TEXT,version INTEGER,spec TEXT,updated TEXT,PRIMARY KEY(app,version));
 CREATE TABLE IF NOT EXISTS app_designs(chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,app TEXT,version INTEGER);
 CREATE TABLE IF NOT EXISTS app_drafts(chat TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,app TEXT,version INTEGER,spec TEXT);
 CREATE TABLE IF NOT EXISTS app_threads(id TEXT PRIMARY KEY,app TEXT,user TEXT,title TEXT,updated TEXT);
 `);
  if (
    !db
      .prepare('PRAGMA table_info(frame_apps)')
      .all()
      .some((column) => column.name === 'thumbnail')
  )
    db.exec("ALTER TABLE frame_apps ADD COLUMN thumbnail TEXT DEFAULT '[]'");
  const busy = new Set<string>();
  async function exclusive<T>(id: string, job: () => Promise<T>) {
    if (busy.has(id)) throw fail('Another operation is already in progress.', 409);
    busy.add(id);
    try {
      return await job();
    } finally {
      busy.delete(id);
    }
  }
  const select = 'SELECT id,owner,project,spec,version,updated,access,thumbnail FROM frame_apps';
  const missing = () => fail('App unavailable.', 404);
  const current = (id: string) => db.prepare(select + ' WHERE id=?').get(id) as Stored | undefined;
  function card(r: Stored, req: FastifyRequest): Card | undefined {
    const access: Audience = JSON.parse(r.access),
      user = req.user;
    const edit = user.role === 'admin' && r.owner === user.id;
    if (
      !edit &&
      !access.everyone &&
      !access.users.includes(user.id) &&
      !access.departments.some((d) =>
        db
          .prepare('SELECT 1 FROM department_members WHERE department=? AND userId=?')
          .get(d, user.id),
      )
    )
      return;
    const spec: Definition = JSON.parse(r.spec);
    return {
      id: r.id,
      name: spec.name,
      description: spec.description,
      thumbnail: JSON.parse(r.thumbnail),
      updated: r.updated,
      version: r.version,
      edit,
      refresh: edit || access.refresh,
    };
  }
  function get(req: FastifyRequest, id = identify(req), edit = false) {
    const row = current(id),
      info = row && card(row, req);
    if (!row || !info || (edit && !info.edit)) throw missing();
    return { row, info };
  }
  function view(req: FastifyRequest, id = identify(req)): View {
    const { row, info } = get(req, id);
    const { sources, ...layout }: Definition = JSON.parse(row.spec);
    const data = JSON.parse(
      String(db.prepare('SELECT data FROM frame_apps WHERE id=?').get(id)!.data),
    );
    return { ...info, layout, data };
  }
  function design(req: FastifyRequest, id: string) {
    const { row } = get(req, id, true);
    return {
      id,
      projectId: row.project,
      version: row.version,
      spec: JSON.parse(row.spec),
      access: JSON.parse(row.access),
      versions: db
        .prepare(
          "SELECT version,updated,json_extract(spec,'$.name') name FROM app_versions WHERE app=? ORDER BY version DESC",
        )
        .all(id),
    };
  }
  function checkOwner(id: string, user: string) {
    if (
      !store.ownsProject(user, id) ||
      store.user(user)?.role !== 'admin' ||
      store.user(user)?.disabled
    )
      throw fail('Development project unavailable.', 409);
  }
  app.get('/api/apps', (req) =>
    (db.prepare(select + ' ORDER BY updated DESC').all() as Stored[])
      .map((r) => card(r, req))
      .filter(Boolean),
  );
  app.get('/api/apps/:id/status', (req) => get(req).info);
  app.get('/api/apps/:id', (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return view(req);
  });
  app.get('/api/admin/app-lookups/:id', (req) => {
    const project = identify(req);
    checkOwner(project, req.user.id);
    return runner
      .mcp!.context(project, true)
      .map(({ alias, serverName, name }) => ({ alias, serverName, name }));
  });
  app.get('/api/admin/apps/:id', (req) => design(req, identify(req)));
  app.get('/api/admin/app-design/:id', (req) => {
    const chat = identify(req);
    if (!store.ownsConversation(req.user.id, chat)) throw missing();
    const d = db.prepare('SELECT app,version FROM app_designs WHERE chat=?').get(chat);
    const current = d ? design(req, String(d.app)) : null;
    const saved = db.prepare('SELECT spec,app,version FROM app_drafts WHERE chat=?').get(chat);
    const draft =
      saved && saved.app === (current?.id ?? null) && saved.version === (current?.version ?? 0)
        ? JSON.parse(String(saved.spec))
        : undefined;
    return { design: current, draft };
  });
  app.post('/api/admin/apps/:id/edit', (req) => {
    const id = identify(req),
      { row } = get(req, id, true);
    checkOwner(row.project, req.user.id);
    const prior = db
      .prepare(
        `SELECT d.chat FROM app_designs d JOIN conversations c ON c.id=d.chat
        WHERE d.app=? AND c.projectId=? AND c.scheduled=0 AND c.incognito=0
        ORDER BY EXISTS(SELECT 1 FROM app_drafts f WHERE f.chat=d.chat) DESC,
        d.version DESC, EXISTS(SELECT 1 FROM runs r WHERE r.conversationId=d.chat) DESC, d.rowid DESC LIMIT 1`,
      )
      .get(id, row.project);
    const chat = prior
      ? store.conversation(String(prior.chat))!
      : store.createConversation(row.project);
    db.prepare('INSERT OR REPLACE INTO app_designs VALUES(?,?,?)').run(chat.id, id, row.version);
    store.setMeta('apps-chat:' + chat.id, 'builder');
    return store.updateConversation(chat.id, {
      archived: false,
      ...(!prior ? { title: 'Edit ' + JSON.parse(row.spec).name } : {}),
    });
  });
  app.get('/api/admin/app-connections', () =>
    db.prepare('SELECT id,name,url,auth FROM app_connections ORDER BY name').all(),
  );
  app.post('/api/admin/app-connections', (req) => {
    const c = endpoint.parse(req.body);
    if (c.auth !== 'none' && !c.secret) throw fail('Enter an API key.');
    const id = randomUUID();
    db.prepare('INSERT INTO app_connections VALUES(?,?,?,?,?)').run(
      id,
      c.name,
      c.url,
      c.auth,
      c.auth === 'none' ? '' : c.secret,
    );
    return { id };
  });
  app.delete('/api/admin/app-connections/:id', (req) => ({
    removed: !!db.prepare('DELETE FROM app_connections WHERE id=?').run(identify(req)).changes,
  }));
  app.post('/api/admin/app-file', async (req) => {
    const file = await req.file(),
      kind = file?.filename.split('.').pop()?.toLowerCase();
    if (!file || !kind || !['xlsx', 'csv', 'tsv', 'json'].includes(kind))
      throw fail('Select a CSV, TSV, JSON or XLSX file.');
    const data = await file.toBuffer();
    if (data.length > 8000000) throw fail('File exceeds 8 MB.');
    return rowsSchema.parse(
      await appCommand(python, { op: 'read', kind, data: data.toString('base64') }),
    );
  });
  async function publish(
    req: FastifyRequest,
    input: z.infer<typeof change>,
    preview = false,
    build = false,
  ) {
    const { projectId, spec, access, files, chat } = input;
    const id = input.id ?? randomUUID(),
      user = req.user.id;
    return exclusive(input.id ?? chat ?? id, async () => {
      function check() {
        checkOwner(projectId, user);
        if (
          chat &&
          (!store.ownsConversation(user, chat) ||
            store.conversation(chat)?.projectId !== projectId ||
            store.conversation(chat)?.incognito)
        )
          throw missing();
        if (input.id) {
          if (
            chat &&
            db.prepare('SELECT app FROM app_designs WHERE chat=?').get(chat)?.app !== input.id
          )
            throw missing();
          const { row } = get(req, id, true);
          if (row.version !== input.version || row.project !== projectId)
            throw fail('A newer version exists. Reopen Edit App.', 409);
        } else if (chat && db.prepare('SELECT app FROM app_designs WHERE chat=?').get(chat))
          throw fail('Reopen the design before publishing again.', 409);
      }
      check();
      const previous: Definition | undefined = input.id ? JSON.parse(current(id)!.spec) : undefined;
      const cache = input.id ? view(req, id).data : {};
      const old = Object.fromEntries(
        (previous?.sources ?? [])
          .filter((s) => s.type === 'file')
          .map((s) => [s.name, cache[s.name]]),
      );
      if (build && (!chat || !builderModel || store.conversation(chat)?.scheduled)) throw missing();
      const original = JSON.stringify(spec);
      const repair = build ? draftRepair(runner, builderModel!, projectId, spec, check) : undefined;
      const data = await resolveData(
        store,
        runner,
        runner.mssql!,
        projectId,
        spec,
        files,
        old,
        repair,
      );
      // Only a publisher's draft test may repair code. Never rewrite a published app on refresh.
      let previewText: string | undefined;
      let codeRepaired = false;
      try {
        previewText = await checkPages(spec, data);
      } catch (error) {
        if (
          !build ||
          !spec.program ||
          !(error instanceof Error) ||
          !('statusCode' in error) ||
          error.statusCode !== 422
        )
          throw error;
        check();
        const program = await repairProgram(
          builderModel!,
          projectId,
          spec.program,
          data,
          error.message,
        );
        if (!program) throw error;
        spec.program = program;
        previewText = await checkPages(spec, data);
        codeRepaired = true;
      }
      check();
      if (preview) {
        if (!build) return { data };
        const body = JSON.stringify(spec);
        db.prepare('INSERT OR REPLACE INTO app_drafts VALUES(?,?,?,?)').run(
          chat!,
          input.id ?? null,
          input.version,
          body,
        );
        return { data, spec, repaired: body !== original, codeRepaired };
      }
      const next = input.version + 1,
        updated = new Date().toISOString(),
        body = JSON.stringify(spec);
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO frame_apps VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET spec=excluded.spec,version=excluded.version,updated=excluded.updated,access=excluded.access,data=excluded.data,thumbnail=excluded.thumbnail',
        ).run(
          id,
          user,
          projectId,
          body,
          next,
          updated,
          input.id ? current(id)!.access : JSON.stringify(access),
          JSON.stringify(data),
          JSON.stringify(thumbnail(spec, data, previewText)),
        );
        db.prepare('INSERT INTO app_versions VALUES(?,?,?,?)').run(id, next, body, updated);
        db.prepare('DELETE FROM app_drafts WHERE app=? OR chat=?').run(id, chat ?? null);
        if (chat)
          db.prepare('INSERT OR REPLACE INTO app_designs VALUES(?,?,?)').run(chat, id, next);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return { id, version: next };
    });
  }
  app.post('/api/admin/apps/build', limits, (req) =>
    publish(req, change.parse(req.body), true, true),
  );
  app.post('/api/admin/apps/preview', limits, (req) => publish(req, change.parse(req.body), true));
  app.post('/api/admin/apps/publish', limits, (req) => publish(req, change.parse(req.body)));
  app.post('/api/admin/apps/:id/rollback', (req) => {
    const id = identify(req),
      { row } = get(req, id, true),
      body = z.object({ version, target: version }).parse(req.body);
    const old = db
      .prepare('SELECT spec FROM app_versions WHERE app=? AND version=?')
      .get(id, body.target);
    if (!old) throw missing();
    return publish(
      req,
      change.parse({
        id,
        projectId: row.project,
        version: body.version,
        spec: JSON.parse(String(old.spec)),
        access: JSON.parse(row.access),
      }),
    );
  });
  app.put('/api/admin/apps/:id/access', (req) => {
    const id = identify(req);
    get(req, id, true);
    const payload = z.object({ version, access: audience }).parse(req.body);
    if (
      busy.has(id) ||
      !db
        .prepare('UPDATE frame_apps SET access=? WHERE id=? AND version=?')
        .run(JSON.stringify(payload.access), id, payload.version).changes
    )
      throw fail('Reopen the app and try again.', 409);
    return { ok: true };
  });
  app.post('/api/apps/:id/refresh', limits, (req) => {
    const id = identify(req);
    return exclusive(id, async () => {
      const { row, info } = get(req, id);
      if (!info.refresh) throw fail('Refresh permission required.', 403);
      checkOwner(row.project, row.owner);
      if (
        !info.edit &&
        Object.keys(
          z.object({ files: z.record(z.string(), z.unknown()).default({}) }).parse(req.body ?? {})
            .files,
        ).length
      )
        throw fail('Only the publisher can replace files.', 403);
      const files = info.edit
        ? z.object({ files: z.record(z.string(), rowsSchema).default({}) }).parse(req.body ?? {})
            .files
        : {};
      const data = await resolveData(
        store,
        runner,
        runner.mssql!,
        row.project,
        JSON.parse(row.spec),
        files,
        view(req).data,
      );
      const spec: Definition = JSON.parse(row.spec);
      const previewText = await checkPages(spec, data);
      if (!get(req, id).info.refresh) throw missing();
      checkOwner(row.project, row.owner);
      db.prepare('UPDATE frame_apps SET data=?,thumbnail=?,updated=? WHERE id=?').run(
        JSON.stringify(data),
        JSON.stringify(thumbnail(spec, data, previewText)),
        new Date().toISOString(),
        id,
      );
      return view(req);
    });
  });
  app.get('/api/apps/:id/threads', (req) =>
    db
      .prepare(
        'SELECT id,title,updated FROM app_threads WHERE user=? AND app=? ORDER BY updated DESC',
      )
      .all(req.user.id, get(req).row.id),
  );
  function checkThread(req: FastifyRequest, thread: string) {
    if (
      !db
        .prepare('SELECT 1 FROM app_threads WHERE user=? AND app=? AND id=?')
        .get(req.user.id, get(req).row.id, thread)
    )
      throw missing();
  }
  app.get('/api/apps/:id/threads/:thread', (req) => {
    const { thread } = z.object({ thread: z.uuid() }).parse(req.params);
    checkThread(req, thread);
    return history(session(store.root, thread));
  });
  app.post('/api/apps/:id/ask', async (req) => {
    const { question, scope, thread, page, updated } = z
      .object({
        question: z.string().trim().min(1).max(2000),
        scope: scopeSchema,
        thread: z.uuid().optional(),
        page: version,
        updated: z.string(),
      })
      .parse(req.body);
    const v = view(req),
      user = req.user.id;
    if (thread) checkThread(req, thread);
    const key = thread ?? randomUUID();
    return exclusive(key, async () => {
      if (v.updated !== updated) throw fail('The data has changed. Reopen this app.', 409);
      const s = session(store.root, key);
      const answer = await investigate(
        runner,
        python,
        user,
        v,
        scope,
        page,
        history(s),
        question,
        generator,
      );
      if (get(req).row.updated !== updated)
        throw fail('Data changed during analysis. Reopen this app.', 409);
      s.appendMessage({ role: 'user', content: question, timestamp: Date.now() });
      s.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text: answer }],
        api: 'openai-completions',
        provider: 'frame-local',
        model: store.userSettings(user).modelId,
        usage: {
          input: 0,
          output: 0,
          totalTokens: 0,
          cacheRead: 0,
          cacheWrite: 0,
          cost: { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0 },
        },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      s.appendCustomEntry('app-turn', { question, answer, updated });
      db.prepare(
        'INSERT INTO app_threads VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated',
      ).run(key, v.id, user, question.slice(0, 90), new Date().toISOString());
      return { id: key, turns: history(s) };
    });
  });
  app.post('/api/apps/:id/export', async (req, reply) => {
    const file = await output(python, runner.reports!, view(req), exportSchema.parse(req.body));
    get(req);
    return reply
      .header('Content-Disposition', 'attachment; filename="' + file.filename + '"')
      .type('application/octet-stream')
      .send(file.content);
  });
  const drafts = new Map<
    string,
    {
      user: string;
      app: string;
      updated: string;
      expires: number;
      message: ReturnType<Email['appMessage']>;
      attachment?: z.infer<typeof exportSchema>;
    }
  >();
  app.delete('/api/admin/apps/:id', (req) => {
    const id = identify(req);
    const { row } = get(req, id, true);
    const input = z.object({ confirm: z.literal(true), version }).parse(req.body);
    if (row.version !== input.version || busy.has(id))
      throw fail('The app changed or is busy. Reopen Manage to delete it.', 409);
    const files = db
      .prepare('SELECT id FROM app_threads WHERE app=?')
      .all(id)
      .map((t) => 'app-sessions/' + z.uuid().parse(t.id) + '.jsonl');
    deleteRecordsAndFiles(
      store,
      files,
      () => {
        db.prepare('DELETE FROM app_threads WHERE app=?').run(id);
        db.prepare('DELETE FROM app_versions WHERE app=?').run(id);
        db.prepare('DELETE FROM app_drafts WHERE app=?').run(id);
        db.prepare('DELETE FROM app_designs WHERE app=?').run(id);
        db.prepare('DELETE FROM frame_apps WHERE id=?').run(id);
      },
      () => {
        for (const [token, draft] of drafts) if (draft.app === id) drafts.delete(token);
      },
    );
    return { ok: true };
  });
  app.post('/api/apps/:id/email', (req) => {
    const v = view(req),
      { to, subject, body, attachment } = z
        .object({
          to: z.array(z.string()),
          subject: z.string(),
          body: z.string(),
          attachment: exportSchema.optional(),
        })
        .parse(req.body);
    const message = email.appMessage({ to, subject, body, attachments: [] });
    for (const [key, d] of drafts)
      if (d.expires < Date.now() || d.user === req.user.id) drafts.delete(key);
    const token = randomUUID();
    drafts.set(token, {
      app: v.id,
      user: req.user.id,
      message,
      updated: v.updated,
      attachment,
      expires: Date.now() + 300000,
    });
    return { token, message, attachment };
  });
  app.post('/api/apps/:id/email/send', async (req) => {
    const v = view(req),
      { token } = z.object({ token: z.uuid(), confirm: z.literal(true) }).parse(req.body),
      draft = drafts.get(token);
    if (
      !draft ||
      draft.app !== v.id ||
      draft.user !== req.user.id ||
      draft.expires < Date.now() ||
      draft.updated !== v.updated
    )
      throw fail('Review the email again.', 409);
    drafts.delete(token);
    const attachment = draft.attachment
      ? await output(python, runner.reports!, v, draft.attachment)
      : undefined;
    if (
      get(req).row.updated !== v.updated ||
      JSON.stringify(
        email.appMessage({
          to: draft.message.to,
          body: draft.message.body,
          subject: draft.message.subject,
          attachments: [],
        }).from,
      ) !== JSON.stringify(draft.message.from)
    )
      throw fail('Review the email again.', 409);
    return email.sendApp(
      {
        to: draft.message.to,
        body: draft.message.body,
        subject: draft.message.subject,
        attachments: [],
      },
      attachment,
    );
  });
}
