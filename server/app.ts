import { appsApi } from './apps/api.js';
import { placementSchema } from '../shared/browser.js';
import { checkThinking, levelValue, thinkingSchema } from './thinking.js';
import { McpService } from './mcp/service.js';
import { mcpApi } from './mcp/api.js';
import { Browsers } from './browser/service.js';
import { browserApi, browserDeviceRoute } from './browser/api.js';
import { dashboard } from './dashboard.js';
import { Scheduled, scheduledApi } from './scheduled.js';
import { Email, emailApi } from './email.js';
import { installAuthorization, usernameSchema } from './auth.js';
import { chatAttachments } from './chat-attachments.js';
import { chatFilesApi } from './chat-files-api.js';
import { imagesSchema } from './images.js';
import { Departments } from './departments.js';
import { KnowledgeLibrary, libraryApi } from './library/service.js';
import { ExcelSessions } from './excel/service.js';
import { excelApi } from './excel/api.js';
import { libraryDownloadsApi } from './library/downloads.js';
import { Skills, skillsApi } from './skills.js';
import { recall, validSqlMethod } from './maintenance/recall.js';
import { Incognito } from './incognito.js';
import { Maintenance } from './maintenance/service.js';
import { maintenanceApi } from './maintenance/api.js';
import { ReportsPlugin } from './plugins/reports/service.js';
import { reportsApi } from './plugins/reports/api.js';
import { projectPluginsApi } from './plugins/api.js';
import { ChartsPlugin } from './plugins/charts/service.js';
import { chartsApi } from './plugins/charts/api.js';
import { MssqlPlugin } from './plugins/mssql/service.js';
import { mssqlApi } from './plugins/mssql/api.js';
import type { SqlDriver } from './plugins/mssql/driver.js';
import { LocalGenerator, type Generator } from './plugins/mssql/generate.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import staticFiles from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import multipart from '@fastify/multipart';
import { z } from 'zod';
import { mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import { deleteWorkspaceData, recoverDeletions } from './deletion.js';
import { Store } from './store.js';
import { Runner } from './runner.js';
import { PythonRuntime } from './python.js';
import { Knowledge } from './knowledge.js';
import { Wiki } from './wiki.js';
import { knowledgeApi } from './knowledge-api.js';
import {
  digest,
  equal,
  localEndpoint,
  openArtifact,
  randomToken,
  verifyPassword,
} from './security.js';

const uuid = z.string().uuid();
const projectSchema = z.object({
  defaultThinkingLevel: levelValue.nullish(),
  name: z.string().trim().min(1).max(80),
  instructions: z.string().max(16000).default(''),
  toolsEnabled: z
    .boolean()
    .default(true)
    .transform(() => true),
});
const modelSchema = z
  .object({
    baseUrl: z.string().transform((value, ctx) => {
      try {
        return localEndpoint(value);
      } catch (error) {
        ctx.addIssue({ code: 'custom', message: (error as Error).message });
        return z.NEVER;
      }
    }),
    maxConcurrentRequests: z.number().int().min(1).max(32).default(2),
    thinking: thinkingSchema.optional(),
    supportsImages: z.boolean().default(true),
    supportsTools: z.boolean().default(true),
    modelId: z.string().trim().min(1).max(200),
    contextWindow: z.number().int().min(2048).max(2_000_000),
    maxTokens: z.number().int().min(128).max(131072),
    autoCompaction: z.boolean().default(true),
    compactAtPercent: z.number().int().min(50).max(90).default(75),
    pruneToolOutputs: z.boolean().default(true),
    instructions: z.string().max(16000),
    apiKey: z.string().max(4096).optional(),
  })
  .refine(
    (v) => v.maxTokens + Math.max(256, Math.ceil(v.contextWindow * 0.03)) < v.contextWindow,
    'Leave space for input and template overhead below the context window',
  );
const credentialsSchema = z.object({
  username: usernameSchema.default('admin'),
  password: z.string().min(12).max(256),
  token: z.string().max(256).optional(),
});

export async function createApp(options: {
  dataDir: string;
  origin: string;
  setupToken: string;
  webDir?: string;
  sqlDriver?: SqlDriver;
  generator?: Generator;
  libraryFetch?: typeof fetch;
}) {
  const origin = new URL(options.origin).origin;
  const store = new Store(path.resolve(options.dataDir));
  recoverDeletions(store);
  let runner: Runner;

  const backgroundGenerator: Generator = {
    async complete(request, signal) {
      const id = `background:${randomUUID()}`;
      const settings = store.projectSettings(request.projectId);
      const capacity = runner.capacityFor(settings);
      const generator = options.generator ?? new LocalGenerator(() => settings);
      await capacity.acquire(id, signal);
      try {
        return await generator.complete(request, signal);
      } finally {
        capacity.release(id);
      }
    },
  };
  const mssql = new MssqlPlugin(store, options.sqlDriver, backgroundGenerator);
  const python = new PythonRuntime(store.root);
  const knowledge = new Knowledge(store, python);
  const library = new KnowledgeLibrary(store);
  const charts = new ChartsPlugin(store, knowledge);
  mssql.captureChartData = (conversation, operation, database, result) => {
    const project = store.conversation(conversation)?.projectId;
    return project && charts.enabled() && charts.projectEnabled(project)
      ? charts.capture(conversation, operation, database, result)
      : undefined;
  };
  const reports = new ReportsPlugin(store, python, charts);
  const skills = new Skills(store);
  // Private Tools was removed in favor of Skills; drop its stored registrations once.
  store.db.prepare("DELETE FROM meta WHERE key='private-tools:settings'").run();
  store.db.prepare("DELETE FROM project_plugins WHERE plugin='private-tools'").run();
  runner = new Runner(store, mssql, charts, reports, skills, knowledge);
  runner.mcp = new McpService(store, () => skills.settings().folders);
  const browser = new Browsers(store);
  runner.browser = browser;
  browser.on('change', (id: string) => runner.emit(id));
  const email = new Email(store);
  runner.email = email;
  email.on('change', (id: string) => runner.emit(id));
  const excel = new ExcelSessions(store);
  runner.excel = excel;
  mssql.captureExcelData = (conversation, operation, result) =>
    excel.capture(conversation, operation, result);
  // Enrichment shares one local model with chat, so it pauses instead of competing for it.
  mssql.publication.startTimer(
    () => mssql.settings(),
    () => !!(runner.active.size || mssql.schema.jobs.size || mssql.notes.jobs.size),
  );
  mssql.notes.busy = () => runner.active.size > 0;
  const wiki = new Wiki(knowledge);
  const departments = new Departments(store);
  const projectCatalog = async (projectId: string) => [
    ...(await wiki.catalog(projectId)).map((page) => ({ ...page, projectId })),
    ...library.catalog(projectId),
    ...departments.catalog(projectId),
  ];
  runner.departmentPages = (id) => departments.catalog(id);
  const maintenance = new Maintenance(store, wiki, runner, backgroundGenerator);
  await maintenance.initialize();
  mssql.notes.methodCatalog = (projectId) => {
    try {
      const settings = mssql.requireProject(projectId);
      const source = mssql.catalogId(projectId, settings);
      mssql.schema.ensureSource(source, settings);
      if (mssql.schema.status(source).state !== 'ready') return [];
      return maintenance.methods
        .catalog(projectId, mssql.schema.generation(source), (m) => validSqlMethod(mssql, m))
        .filter(
          (m) =>
            m.text.startsWith('Database: ') &&
            settings.databases.includes(m.text.split('\n')[0]!.slice(10)),
        );
    } catch {
      return [];
    }
  };
  const scheduled = new Scheduled(store, runner, email, async (id, runId, task) => {
    await knowledge.write(task.projectId, async () => {
      const runtime = await python.status();
      const catalog = await projectCatalog(task.projectId);
      const recalled = recall(
        maintenance.methods,
        mssql,
        task.projectId,
        task.instructions,
        catalog,
        store.projectSettings(task.projectId).contextWindow,
      );
      scheduled.authorizeRun(id);
      runner.start(
        id,
        runId,
        task.instructions,
        undefined,
        runtime.state === 'ready' ? python.executable : undefined,
        recalled.catalog,
        'prompt',
        recalled.reference,
      );
    });
  });
  runner.scheduled = scheduled;
  scheduled.startTimer();
  const incognito = new Incognito(store, runner, knowledge);
  maintenance.startTimer();
  const streams = new Set<ServerResponse>();
  const app = Fastify({ bodyLimit: 128 * 1024, logger: false, trustProxy: false });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  });
  const authLimit = { rateLimit: { max: 5, timeWindow: '1 minute' } };
  const publicRoutes = new Set(['/api/auth/status', '/api/auth/setup', '/api/auth/login']);
  app.setErrorHandler((error: any, _request, reply) => {
    const validation = error instanceof z.ZodError;
    const status = validation ? 400 : error.statusCode || 500;
    const message = validation
      ? error.issues.map((i: any) => i.message).join('; ')
      : status < 500
        ? error.message
        : 'Request failed. Check configuration and try again.';
    reply.code(status).send({ error: message });
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header(
      'Content-Security-Policy',
      request.url.split('?')[0] === '/excel.html'
        ? "default-src 'self'; script-src 'self' https://officeapis.public.onecdn.static.microsoft https://appsforoffice.microsoft.com; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
        : "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
    );
    if (/^\/assets\/app-runtime-[\w-]+\.js$/.test(request.url.split('?')[0]!))
      reply.header(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; frame-ancestors 'none'",
      );
    if (request.headers.host !== new URL(origin).host)
      return reply.code(403).send({ error: 'Unexpected host' });
    const route = request.url.split('?')[0]!;
    if (!route.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    const extensionOrigin = /^chrome-extension:\/\/[a-p]{32}$/.test(request.headers.origin || '');
    const extensionRoute =
      route === '/api/browser/device/pair' ||
      browserDeviceRoute(
        route,
        request.method === 'OPTIONS'
          ? String(request.headers['access-control-request-method'])
          : request.method,
      );
    if (extensionOrigin && extensionRoute) {
      reply.header('Access-Control-Allow-Origin', request.headers.origin!).header('Vary', 'Origin');
      if (request.method === 'OPTIONS')
        return reply
          .header('Access-Control-Allow-Methods', 'GET, POST, DELETE')
          .header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
          .code(204)
          .send();
    }
    if (route === '/api/browser/device/pair' && request.method === 'POST') {
      if (!extensionOrigin)
        return reply.code(403).send({ error: 'Pair from the Chrome extension.' });
      return;
    }
    if (request.headers.authorization?.startsWith('Bearer ')) {
      if (!origin.startsWith('https:') || !browserDeviceRoute(route, request.method))
        return reply.code(403).send({ error: 'This operation is unavailable to browser devices.' });
      browser.authenticate(request.headers.authorization.slice(7));
      return;
    }
    if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== origin)
      return reply.code(403).send({ error: 'Same-origin request required' });
    if (request.headers['sec-fetch-site'] === 'cross-site')
      return reply.code(403).send({ error: 'Cross-site request rejected' });
    if (publicRoutes.has(route)) return;
    const token = request.cookies.frame_session;
    const login =
      token &&
      store.db
        .prepare('SELECT token FROM logins WHERE token=? AND expires>?')
        .get(digest(token), Date.now());
    if (!login) return reply.code(401).send({ error: 'Sign in to Frame' });
  });
  const sessionCookie = {
    path: '/',
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: origin.startsWith('https:'),
    maxAge: 8 * 3600,
  };
  installAuthorization(
    app,
    store,
    (token) => store.user(browser.authenticate(token).userId) as any,
  );
  browserApi(app, browser, runner, origin);
  emailApi(app, email);
  scheduledApi(app, scheduled);
  appsApi(app, runner, python.executable, email, options.generator, backgroundGenerator);
  // Empty, scriptless display document. Only the parent creates vetted DOM nodes here.
  app.get('/api/apps-display', (_req, reply) =>
    reply
      .header('X-Frame-Options', 'SAMEORIGIN')
      .header(
        'Content-Security-Policy',
        "sandbox allow-same-origin allow-modals; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      )
      .type('text/html')
      .send('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>'),
  );
  app.get('/api/auth/status', async () => ({
    setupRequired: !store.db.prepare('SELECT id FROM users LIMIT 1').get(),
  }));
  app.post('/api/auth/setup', { config: authLimit }, async (request, reply) => {
    if (store.db.prepare('SELECT id FROM users LIMIT 1').get())
      return reply.code(409).send({ error: 'Already initialized' });
    const data = credentialsSchema.parse(request.body);
    if (!data.token || !equal(data.token, options.setupToken))
      return reply.code(403).send({ error: 'Incorrect setup token' });
    const user = store.createUser(data.username, data.password, 'admin', false);
    store.db.prepare('UPDATE projects SET ownerId=? WHERE ownerId IS NULL').run(user.id);
    return { ok: true };
  });
  app.post('/api/auth/login', { config: authLimit }, async (request, reply) => {
    const { username, password } = credentialsSchema.parse(request.body);
    const user = store.db
      .prepare('SELECT * FROM users WHERE username=? AND disabled=0')
      .get(username) as any;
    if (!user || !verifyPassword(password, user.password))
      return reply.code(401).send({ error: 'Incorrect username or password' });
    const token = randomToken();
    store.db.prepare('DELETE FROM logins WHERE expires<=?').run(Date.now());
    store.db
      .prepare('INSERT INTO logins(token,expires,userId) VALUES (?, ?, ?)')
      .run(digest(token), Date.now() + 8 * 3600_000, user.id);
    reply.setCookie('frame_session', token, sessionCookie);
    return { ok: true };
  });
  app.post('/api/auth/logout', async (request, reply) => {
    store.db
      .prepare('DELETE FROM logins WHERE token=?')
      .run(digest(request.cookies.frame_session || ''));
    reply.clearCookie('frame_session', { path: '/' });
    return { ok: true };
  });
  const selectedProfile = (query: unknown) =>
    z.object({ profile: z.union([z.uuid(), z.literal('default')]).default('default') }).parse(query)
      .profile;
  // The chat logo belongs to the workspace UI. Keep image data out of model settings.
  app.get('/api/workspace-logo', () => ({ logo: store.meta('workspace-logo') || '' }));
  app.put('/api/admin/instructions', { bodyLimit: 1500000 }, (request) => {
    const { instructions, logo } = z
      .object({ instructions: z.string().max(16000), logo: z.string().max(1200000).optional() })
      .parse(request.body);
    if (logo) imagesSchema.parse([{ mimeType: 'image/png', data: logo }]);
    store.saveSettings({ ...store.settings(), instructions });
    if (logo !== undefined) store.setMeta('workspace-logo', logo);
    return { ok: true };
  });
  app.get('/api/admin/dashboard', () => dashboard(mssql, runner));
  app.get('/api/admin/diagnostics', () => runner.diagnosticsSnapshot());
  app.get('/api/admin/model-profiles', () =>
    store.db.prepare('SELECT id,name FROM model_profiles ORDER BY name').all(),
  );
  app.get<{ Params: { id: string } }>('/api/admin/model-profiles/:id', (request) => {
    const { apiKey, ...settings } = store.profileSettings(request.params.id);
    return { ...settings, hasApiKey: !!apiKey };
  });
  app.post('/api/admin/model-profiles', (request) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(request.body);
    const value = modelSchema.parse(request.body);
    if (store.db.prepare('SELECT id FROM model_profiles WHERE name=?').get(name))
      throw Object.assign(new Error('This profile name is in use.'), { statusCode: 409 });
    const id = randomUUID();
    store.db
      .prepare('INSERT INTO model_profiles VALUES (?,?,?)')
      .run(id, name, JSON.stringify({ ...value, apiKey: value.apiKey || '' }));
    return { id };
  });
  app.get('/api/settings', async (request) => {
    const { apiKey, ...settings } = store.userSettings(request.user.id);
    return request.user.role === 'admin'
      ? { ...settings, hasApiKey: !!apiKey }
      : { ...settings, baseUrl: '', instructions: '', hasApiKey: false };
  });
  app.put('/api/settings', async (request) => {
    if (runner.active.size || mssql.notes.jobs.size)
      throw Object.assign(new Error('Stop running tasks before changing settings.'), {
        statusCode: 409,
      });
    const value = modelSchema.parse(request.body);
    const profile = selectedProfile(request.query);
    const prior = store.profileSettings(profile);
    const settings = { ...value, apiKey: value.apiKey ?? prior.apiKey };
    if (profile === 'default') store.saveSettings(settings);
    else
      store.db
        .prepare('UPDATE model_profiles SET settings=? WHERE id=?')
        .run(JSON.stringify(settings), profile);
    return { ok: true };
  });
  app.post(
    '/api/settings/test',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      const settings = store.profileSettings(selectedProfile(_request.query));
      try {
        const response = await fetch(`${localEndpoint(settings.baseUrl)}/models`, {
          headers: settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {},
          signal: AbortSignal.timeout(5000),
          redirect: 'error',
        });
        if (!response.ok)
          return reply.code(502).send({ error: `Model endpoint returned HTTP ${response.status}` });
        // Bound response size even for an accidentally misconfigured local service.
        const reader = response.body!.getReader();
        let text = '';
        const decoder = new TextDecoder();
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          text += decoder.decode(part.value, { stream: true });
          if (text.length > 1_000_000) {
            await reader.cancel();
            throw new Error('Too large');
          }
        }
        const json = JSON.parse(text);
        const models = z
          .array(z.object({ id: z.string() }))
          .parse(json.data)
          .map((m) => m.id);
        return {
          ok: true,
          models,
          selectedModelFound: models.includes(settings.modelId),
          note: 'Discovery succeeded. A chat/tool test is still required.',
        };
      } catch {
        return reply.code(502).send({
          error:
            'Could not query the local endpoint. Check address, authentication, and model server availability.',
        });
      }
    },
  );
  app.get('/api/projects', async (request) => store.projectsForUser(request.user.id));
  app.post('/api/projects', async (request) => {
    const input = projectSchema.parse(request.body);
    checkThinking(store.userSettings(request.user.id).thinking, input.defaultThinkingLevel);
    return store.createProject(input, request.user.id);
  });
  app.put<{ Params: { id: string } }>('/api/projects/:id', async (request, reply) => {
    const id = uuid.parse(request.params.id);
    if (!store.project(id)) return reply.code(404).send({ error: 'Project not found' });
    if (runner.projectBusy(id))
      return reply.code(409).send({ error: 'Stop this project’s task first' });
    const input = projectSchema.parse(request.body);
    checkThinking(store.projectSettings(id).thinking, input.defaultThinkingLevel);
    return store.updateProject(id, input);
  });
  app.delete<{ Params: { id: string } }>('/api/projects/:id', (request, reply) => {
    const id = uuid.parse(request.params.id);
    if (!store.project(id)) return reply.code(404).send({ error: 'Project not found' });
    z.object({ confirm: z.literal(true) }).parse(request.body);
    return deleteWorkspaceData(store, runner, knowledge, id);
  });
  app.delete<{ Params: { id: string } }>('/api/conversations/:id', (request, reply) => {
    const id = uuid.parse(request.params.id);
    const conversation = store.conversation(id);
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });
    z.object({ confirm: z.literal(true) }).parse(request.body);
    return deleteWorkspaceData(store, runner, knowledge, conversation.projectId, id);
  });
  app.get('/api/conversations', async (request) => store.conversationsForUser(request.user.id));
  const selection = z.array(z.string().min(1).max(100)).max(500).nullable().optional();
  function checkSelection(project: string, ids?: string[] | null) {
    if (!ids) return;
    const allowed = new Set(
      runner
        .mcp!.project(project)
        .filter((s) => s.enabled)
        .map((s) => s.id),
    );
    if (ids.some((id) => !allowed.has(id)))
      throw Object.assign(new Error('MCP server unavailable in this project.'), {
        statusCode: 409,
      });
  }
  app.patch<{ Params: { id: string } }>('/api/conversations/:id', (request) => {
    const id = conversationId(request.params.id);
    const chat = store.conversation(id)!;
    const patch = z
      .object({
        title: z.string().trim().min(1).max(160).optional(),
        pinned: z.boolean().optional(),
        archived: z.boolean().optional(),
        browserEnabled: z.boolean().nullish(),
        mcpServers: selection,
        thinkingLevel: levelValue.nullish(),
      })
      .strict()
      .parse(request.body);
    if (
      chat.scheduled ||
      (chat.incognito && Object.keys(patch).some((key) => key !== 'thinkingLevel'))
    )
      throw Object.assign(new Error('Only saved chats can be updated.'), { statusCode: 409 });
    if (patch.thinkingLevel !== undefined) {
      if (runner.active.has(id))
        throw Object.assign(
          new Error('Wait for this response to finish before changing thinking.'),
          { statusCode: 409 },
        );
      checkThinking(store.projectSettings(chat.projectId).thinking, patch.thinkingLevel);
    }
    if (patch.mcpServers !== undefined && runner.active.has(id))
      throw Object.assign(new Error('Wait for this response to finish before changing MCP.'), {
        statusCode: 409,
      });
    if (patch.browserEnabled !== undefined) {
      if (runner.active.has(id))
        throw Object.assign(new Error('Wait for this task to finish.'), { statusCode: 409 });
      if (!(patch.browserEnabled ?? browser.defaultOn(chat.projectId))) browser.detach(id);
    }
    checkSelection(chat.projectId, patch.mcpServers);
    return store.updateConversation(id, patch);
  });
  app.post('/api/conversations', async (request, reply) => {
    const {
      projectId,
      incognito: temporary,
      mcpServers,
      browserEnabled,
      thinkingLevel,
    } = z
      .object({
        projectId: uuid,
        incognito: z.boolean().default(false),
        browserEnabled: z.boolean().nullish(),
        mcpServers: selection,
        thinkingLevel: levelValue.optional(),
      })
      .parse(request.body);
    if (!store.project(projectId)) return reply.code(404).send({ error: 'Project not found' });
    if (temporary && store.incognitoIds().length >= 8)
      return reply.code(409).send({ error: 'End an existing incognito chat first.' });
    if (!temporary) checkSelection(projectId, mcpServers);
    if (thinkingLevel) checkThinking(store.projectSettings(projectId).thinking, thinkingLevel);
    const chat = store.createConversation(projectId, temporary);
    if (temporary) incognito.touch(chat.id);
    if (thinkingLevel || (!temporary && (mcpServers || browserEnabled != null)))
      return store.updateConversation(chat.id, {
        browserEnabled: temporary ? null : browserEnabled,
        mcpServers: temporary ? null : mcpServers,
        thinkingLevel,
      });
    return chat;
  });
  const conversationId = (id: string) => {
    uuid.parse(id);
    if (!store.conversation(id) || incognito.ending.has(id))
      throw Object.assign(new Error('Conversation not found'), { statusCode: 404 });
    return id;
  };
  app.post<{ Params: { id: string } }>('/api/conversations/:id/heartbeat', (request) => {
    const id = conversationId(request.params.id);
    incognito.touch(id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/conversations/:id/end', (request) => {
    const id = conversationId(request.params.id);
    if (!store.conversation(id)?.incognito)
      throw Object.assign(new Error('Only incognito chats use this action.'), { statusCode: 400 });
    incognito.end(id);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/conversations/:id', async (request) =>
    runner.snapshot(conversationId(request.params.id)),
  );
  app.post<{ Params: { id: string } }>(
    '/api/conversations/:id/messages',
    { bodyLimit: 12 * 1024 * 1024 },
    async (request, reply) => {
      const id = conversationId(request.params.id);
      const { requestId, text, documentIds, images, browserDevice, placement, appBuilder } = z
        .object({
          requestId: uuid,
          appBuilder: z.boolean().optional(),
          browserDevice: uuid.optional(),
          placement: placementSchema.optional(),
          text: z.string().trim().max(32000),
          images: imagesSchema,
          documentIds: z.array(uuid).max(5).default([]),
        })
        .refine(
          (value) => !!value.text || value.images.length > 0 || value.documentIds.length > 0,
          'Enter a message or attach a file or image.',
        )
        .parse(request.body);
      if (store.db.prepare('SELECT id FROM runs WHERE id=?').get(requestId))
        return reply.code(202).send(runner.start(id, requestId, text));
      if (store.conversation(id)?.scheduled)
        throw Object.assign(new Error('Scheduled run history is read-only.'), { statusCode: 409 });
      const project = store.project(store.conversation(id)!.projectId)!;
      return knowledge.write(project.id, async () => {
        const documents = await chatAttachments(knowledge, id, project.id, documentIds);
        const runtime = project.toolsEnabled ? await python.status() : undefined;
        const catalog = await projectCatalog(project.id);
        const recent =
          runner
            .snapshot(id)
            .messages.filter((m) => m.role === 'user')
            .at(-1)?.text || '';
        const query = text.length < 80 ? `${recent.slice(0, 300)} ${text}` : text;
        const recalled = recall(
          maintenance.methods,
          mssql,
          project.id,
          query,
          catalog,
          store.projectSettings(project.id).contextWindow,
        );
        const chat = store.conversation(id)!;
        if (!runner.active.has(id) && !chat.incognito) {
          const enabled =
            browser.projectEnabled(project.id) &&
            (chat.browserEnabled ?? browser.defaultOn(project.id));
          if (enabled) {
            if (!browserDevice || !placement)
              throw Object.assign(new Error('Choose a paired Chrome device or turn Browser off.'), {
                statusCode: 409,
              });
            browser.startChat(request.user.id, id, browserDevice, placement);
          } else if (browserDevice)
            throw Object.assign(new Error('Browser settings changed. Refresh this chat.'), {
              statusCode: 409,
            });
          else if (browser.state(id).device) browser.detach(id);
        }
        const started = runner.start(
          id,
          requestId,
          text ||
            (documentIds.length
              ? 'Please review the attached file(s).'
              : 'Please describe the attached image(s).'),
          documents,
          runtime?.state === 'ready' ? python.executable : undefined,
          recalled.catalog,
          'prompt',
          recalled.reference,
          images,
          undefined,
          appBuilder,
        );
        if (!store.conversation(id)?.incognito) maintenance.methods.used(recalled.ids);
        return reply.code(202).send(started);
      });
    },
  );
  app.get<{ Params: { id: string; hash: string } }>(
    '/api/conversations/:id/images/:hash',
    async (request, reply) => {
      const id = conversationId(request.params.id);
      const hash = z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .parse(request.params.hash);
      const image = runner.image(id, hash);
      if (!image) return reply.code(404).send({ error: 'Image not found in this conversation.' });
      return reply
        .header('Cache-Control', 'no-store')
        .type(image.mimeType)
        .send(Buffer.from(image.data, 'base64'));
    },
  );
  app.post<{ Params: { id: string; questionId: string } }>(
    '/api/conversations/:id/questions/:questionId',
    async (request) =>
      runner.questions.answer(
        conversationId(request.params.id),
        uuid.parse(request.params.questionId),
        request.body,
      ),
  );
  app.post<{ Params: { id: string } }>('/api/conversations/:id/stop', async (request) => {
    const { runId } = z.object({ runId: uuid.optional() }).parse(request.body || {});
    runner.stop(conversationId(request.params.id), runId);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/conversations/:id/compact', async (request, reply) => {
    const id = conversationId(request.params.id);
    const { requestId } = z.object({ requestId: uuid }).parse(request.body);
    return reply
      .code(202)
      .send(runner.start(id, requestId, '', undefined, undefined, undefined, 'compact'));
  });
  app.get<{ Params: { id: string } }>('/api/conversations/:id/events', async (request, reply) => {
    const id = conversationId(request.params.id);
    if (runner.listenerCount(id) >= 8)
      return reply.code(429).send({ error: 'Too many open tabs for this conversation' });
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    reply.hijack();
    streams.add(reply.raw);
    // While a run streams, a tab holding the current finished messages receives only the tail.
    let sentVersion: number | undefined;
    const publish = () => {
      if (reply.raw.destroyed) return;
      if (!store.conversation(id)) {
        reply.raw.end();
        return;
      }
      const login = store.db
        .prepare('SELECT token FROM logins WHERE token=? AND expires>?')
        .get(digest(request.cookies.frame_session || ''), Date.now());
      if (!login) {
        reply.raw.end();
        return;
      }
      if (reply.raw.writableLength > 2_000_000) {
        reply.raw.destroy();
        return;
      }
      const update = runner.update(id);
      const value = update && update.messagesVersion === sentVersion ? update : runner.snapshot(id);
      sentVersion = value.messagesVersion;
      reply.raw.write(`data: ${JSON.stringify(value)}\n\n`);
    };
    runner.on(id, publish);
    publish();
    const heartbeat = setInterval(() => {
      const login = store.db
        .prepare('SELECT token FROM logins WHERE token=? AND expires>?')
        .get(digest(request.cookies.frame_session || ''), Date.now());
      if (!login) reply.raw.end();
      else reply.raw.write(': heartbeat\n\n');
    }, 15000);
    reply.raw.on('close', () => {
      clearInterval(heartbeat);
      runner.off(id, publish);
      streams.delete(reply.raw);
    });
  });
  app.get<{ Params: { id: string } }>('/api/conversations/:id/artifacts', async (request) => {
    const id = conversationId(request.params.id);
    const root = store.artifacts(store.conversation(id)!);
    await mkdir(root, { recursive: true, mode: 0o700 });
    const entries = await readdir(root, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && !e.name.startsWith('.') && !mssql.isAutomaticExport(id, e.name))
      .map((e) => ({ name: e.name }));
  });
  app.get<{ Params: { id: string; name: string } }>(
    '/api/conversations/:id/artifacts/:name',
    async (request, reply) => {
      const id = conversationId(request.params.id);
      try {
        const { file, size } = await openArtifact(
          store.artifacts(store.conversation(id)!),
          request.params.name,
        );
        reply.header('Content-Type', 'application/octet-stream');
        reply.header('Content-Length', size);
        reply.header(
          'Content-Disposition',
          `attachment; filename*=UTF-8''${encodeURIComponent(request.params.name).replace(/'/g, '%27')}`,
        );
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
        return reply.send(file.createReadStream({ autoClose: true }));
      } catch {
        return reply.code(404).send({ error: 'Artifact unavailable' });
      }
    },
  );
  departments.routes(app, projectCatalog);
  mcpApi(app, runner.mcp);
  maintenanceApi(app, maintenance);
  chatFilesApi(app, knowledge, wiki, runner);
  knowledgeApi(app, knowledge, wiki, runner);
  libraryApi(app, library, runner, knowledge);
  libraryDownloadsApi(app, library, options.libraryFetch);
  excelApi(app, excel, runner, knowledge, origin, async (projectId, query) => {
    const catalog = await projectCatalog(projectId);
    return recall(
      maintenance.methods,
      mssql,
      projectId,
      query,
      catalog,
      store.projectSettings(projectId).contextWindow,
    );
  });
  mssqlApi(app, mssql, runner);
  projectPluginsApi(app, runner, mssql, charts, reports);
  skillsApi(app, skills);
  reportsApi(app, reports, runner);
  chartsApi(app, charts, runner);
  wiki.schemaFiles = (id) => {
    try {
      const settings = mssql.requireProject(id);
      const source = mssql.catalogId(id, settings);
      mssql.schema.ensureSource(source, settings);
      return mssql.exportPages(source, settings.databases);
    } catch {
      return {};
    }
  };
  if (options.webDir && existsSync(options.webDir)) {
    await app.register(staticFiles, { root: options.webDir, wildcard: false });
  }
  app.addHook('preClose', async () => {
    for (const stream of streams) stream.end();
    await maintenance.close();
    await scheduled.close();
    await runner.close();
    await email.close();
    await reports.close();
    await python.close();
    await mssql.close();
    incognito.close();
  });
  app.addHook('onClose', async () => {
    browser.close();
    store.close();
  });
  return {
    app,
    browser,
    store,
    runner,
    knowledge,
    library,
    excel,
    wiki,
    python,
    mssql,
    charts,
    reports,
    skills,
    maintenance,
    incognito,
    email,
    scheduled,
  };
}
