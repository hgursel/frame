import { appPrompt } from './apps/prompt.js';
import { McpService, McpRun } from './mcp/service.js';
import { BrowserFiles, analyzeBrowserFiles } from './browser/files.js';
import type { Browsers } from './browser/service.js';
import type { Scheduled } from './scheduled.js';
import type { Email } from './email.js';
import { Diagnostics, type RunSample } from './diagnostics.js';
import { ModelCapacity } from './model-capacity.js';
import { mkdirSync } from 'node:fs';
import type { Knowledge } from './knowledge.js';
import type { ExcelSessions } from './excel/service.js';
import type { ExcelTurn } from '../shared/excel.js';
import { classify, commandSchema } from './plugins/mssql/policy.js';
import { z } from 'zod';
import { Questions } from './questions.js';
import { RunDeadline } from './run-deadline.js';
import { imageId } from './images.js';
import type { ReportsPlugin } from './plugins/reports/service.js';
import type { Skills } from './skills.js';
import type { ChartsPlugin } from './plugins/charts/service.js';
import type { MssqlPlugin } from './plugins/mssql/service.js';
import { fork, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ChatSnapshot,
  ChatUpdate,
  DisplayMessage,
  KnowledgePage,
  WorkerOutput,
  WorkerInput,
} from '../shared/types.js';
import { readKnowledge, searchKnowledge } from './knowledge-discovery.js';
import { readHistory, readSessionBranch } from './history.js';
import { Store } from './store.js';
import { emptyMetrics, metricsKey } from './context.js';

type ActiveRun = {
  queued?: boolean;
  images?: WorkerInput['images'];
  process: ChildProcess;
  projectId: string;
  runId: string;
  /** Finished messages; `tail` is the message still being generated. */
  snapshot: ChatSnapshot;
  tail?: DisplayMessage;
  messagesVersion: number;
  /** Full-text catalog captured at the start of the turn, served to the worker on demand. */
  knowledge: KnowledgePage[];
  stopRequested: boolean;
  pluginAbort: AbortController;
};
export class Runner extends EventEmitter {
  readonly diagnostics = new Diagnostics();
  diagnosticsSnapshot() {
    const queues = [...this.queues.values()].map((q) => q.capacity.counts());
    return {
      ...this.diagnostics.summary(),
      active: queues.reduce((n, q) => n + q.active, 0),
      waiting: queues.reduce((n, q) => n + q.waiting, 0),
    };
  }
  private queues = new Map<string, { capacity: ModelCapacity; limit: number }>();
  capacityFor(settings: ReturnType<Store['settings']>) {
    let queue = this.queues.get(settings.baseUrl);
    if (!queue) {
      const entry: { limit: number; capacity: ModelCapacity } = {
        limit: settings.maxConcurrentRequests || 2,
        capacity: new ModelCapacity(() => entry.limit),
      };
      this.queues.set(settings.baseUrl, entry);
      queue = entry;
    }
    queue.limit = this.store.endpointLimit(settings);
    return queue.capacity;
  }
  get capacity() {
    return this.capacityFor(this.store.settings());
  }
  browser?: Browsers;
  departmentPages?: (project: string) => KnowledgePage[];
  mcp?: McpService;
  excel?: ExcelSessions;
  email?: Email;
  scheduled?: Scheduled;
  readonly questions = new Questions();
  private revision = Date.now() * 1000;
  readonly ephemeral = new Map<string, { entries: unknown[]; snapshot?: ChatSnapshot }>();
  readonly active = new Map<string, ActiveRun>();
  constructor(
    readonly store: Store,
    readonly mssql?: MssqlPlugin,
    readonly charts?: ChartsPlugin,
    readonly reports?: ReportsPlugin,
    readonly skills?: Skills,
    readonly uploads?: Knowledge,
  ) {
    super();
    this.setMaxListeners(100);
    this.questions.on('change', (id: string) => this.emit(id));
    store.ephemeralBranch = (id) => (this.ephemeral.get(id)?.entries || []) as any[];
    mssql?.on('change', (id: string) => this.emit(id));
  }
  snapshot(id: string): ChatSnapshot {
    const live = this.active.get(id);
    if (live) {
      const sqlApproval = this.mssql?.approval(id);
      return {
        ...live.snapshot,
        browser: this.browser?.state(id),
        scheduled: this.scheduled?.forConversation(id),
        emails: this.email?.list(id),
        messages: live.tail ? [...live.snapshot.messages, live.tail] : live.snapshot.messages,
        streaming: !!live.tail,
        messagesVersion: live.messagesVersion,
        sqlApproval,
        question: this.questions.get(id),
        status:
          live.queued && !live.stopRequested
            ? 'Queued for model'
            : this.browser?.state(id).review && !live.stopRequested
              ? this.browser.state(id).review?.handoff
                ? 'Waiting for browser user'
                : 'Awaiting browser approval'
              : this.questions.get(id) && !live.stopRequested
                ? 'Waiting for your answer'
                : sqlApproval && !live.stopRequested
                  ? 'Awaiting SQL approval'
                  : live.snapshot.status,
        runId: live.runId,
        revision: ++this.revision,
      };
    }
    if (this.store.conversation(id)?.incognito)
      return {
        ...(this.ephemeral.get(id)?.snapshot || { messages: [], running: false, status: 'Ready' }),
        messagesVersion: this.revision + 1,
        revision: ++this.revision,
      };
    const project = this.store.project(this.store.conversation(id)!.projectId)!;
    const settings = this.store.userSettings(project.ownerId);
    const saved = this.store.meta(`metrics:${id}`);
    const cached = saved ? JSON.parse(saved) : undefined;
    const last = this.store.db
      .prepare(
        'SELECT status, error FROM runs WHERE conversationId=? ORDER BY createdAt DESC, rowid DESC LIMIT 1',
      )
      .get(id) as { status: string; error?: string } | undefined;
    return {
      messagesVersion: this.revision + 1,
      revision: ++this.revision,
      appBuilder: this.store.meta('apps-chat:' + id) === 'builder',
      emails: this.email?.list(id),
      scheduled: this.scheduled?.forConversation(id),
      memory: JSON.parse(this.store.meta(`memory:${id}`) || '[]'),
      messages: readHistory(this.store.sessionFile(id)),
      running: false,
      status: last?.status || 'Ready',
      error: last?.error || undefined,
      metrics:
        cached?.key === metricsKey(settings, project) ? cached.metrics : emptyMetrics(settings),
    };
  }
  /** The in-progress message of a live run, for listeners that already hold its finished messages. */
  update(id: string): ChatUpdate | undefined {
    const live = this.active.get(id);
    if (!live) return;
    const { messages: _, streaming: __, ...snapshot } = this.snapshot(id);
    return { ...snapshot, messagesVersion: live.messagesVersion, tail: live.tail ?? null };
  }
  image(id: string, hash: string) {
    const active = this.active.get(id)?.images?.find((image) => imageId(image) === hash);
    if (active) return active;
    const entries = this.store.conversation(id)?.incognito
      ? this.ephemeral.get(id)?.entries || []
      : readSessionBranch(this.store.sessionFile(id));
    for (const entry of entries as any[]) {
      if (
        entry.type !== 'message' ||
        !['user', 'toolResult'].includes(entry.message?.role) ||
        !Array.isArray(entry.message.content)
      )
        continue;
      for (const part of entry.message.content)
        if (
          part.type === 'image' &&
          ['image/png', 'image/jpeg'].includes(part.mimeType) &&
          imageId(part) === hash
        )
          return part;
    }
  }
  projectBusy(id: string) {
    return [...this.active.values()].some((run) => run.projectId === id);
  }
  start(
    id: string,
    runId: string,
    prompt: string,
    documents?: WorkerInput['documents'],
    pythonPath?: string,
    knowledge: KnowledgePage[] = [],
    operation: WorkerInput['operation'] = 'prompt',
    reference?: WorkerInput['reference'],
    images?: WorkerInput['images'],
    excel?: ExcelTurn,
    startBuilder = false,
  ) {
    const existing = this.store.db
      .prepare('SELECT conversationId, status FROM runs WHERE id=?')
      .get(runId) as { conversationId: string; status: string } | undefined;
    if (existing) {
      if (existing.conversationId !== id)
        throw Object.assign(new Error('Request ID already used'), { statusCode: 409 });
      return { id: runId, status: existing.status, duplicate: true };
    }
    const conversation = this.store.conversation(id)!;
    const scheduledTask = conversation.scheduled ? this.scheduled?.authorizeRun(id) : undefined;
    if (conversation.scheduled && !scheduledTask) throw new Error('Scheduled run unavailable.');
    const originalProject = this.store.project(conversation.projectId)!;
    const admin =
      originalProject.ownerId && this.store.user(originalProject.ownerId)?.role === 'admin';
    if (!admin && /^\s*\/skill:/.test(prompt))
      throw Object.assign(new Error('Skills are available only to administrators.'), {
        statusCode: 403,
      });
    if (excel && !this.excel?.projectEnabled(originalProject.id))
      throw Object.assign(new Error('Excel is disabled for this project.'), { statusCode: 403 });
    if (this.excel?.has(id) && !excel && operation !== 'compact')
      throw Object.assign(new Error('Continue this conversation in Frame for Excel.'), {
        statusCode: 409,
      });
    const browserContext =
      !conversation.incognito &&
      !scheduledTask &&
      !excel &&
      this.browser?.state(id).enabled &&
      !!this.browser?.state(id).device;
    const project =
      conversation.incognito || excel || browserContext
        ? { ...originalProject, toolsEnabled: false }
        : originalProject;
    if (this.mssql?.schema.jobs.has(project.id))
      throw Object.assign(new Error('Wait for schema initialization to finish.'), {
        statusCode: 409,
      });
    if (this.active.has(id))
      throw Object.assign(new Error('This conversation already has an active response.'), {
        statusCode: 409,
      });
    const settings = this.store.userSettings(project.ownerId);
    const capacity = this.capacityFor(settings);
    const profileName = this.store.profileName(project.ownerId);
    if (!settings.modelId)
      throw Object.assign(new Error('Configure your local model in Settings first.'), {
        statusCode: 400,
      });
    if (images?.length && settings.supportsImages === false)
      throw Object.assign(new Error('Image input is disabled for this model.'), {
        statusCode: 400,
      });
    const workDir = path.join(this.store.artifacts(conversation), 'work');
    mkdirSync(workDir, { recursive: true, mode: 0o700 });
    this.emit('foreground');
    if (conversation.incognito && !this.ephemeral.has(id)) this.ephemeral.set(id, { entries: [] });
    const sandbox = {
      writable: this.store.artifacts(conversation),
      hidden: [
        this.store.root,
        ...(this.skills?.settings().folders || []),
        fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../' : '../../', import.meta.url)),
      ],
      readonly: [
        path.join(this.store.projectPath(project.id), 'knowledge'),
        path.join(this.store.projectPath(project.id), 'uploads', id),
        ...(project.toolsEnabled
          ? (this.skills?.context(project.id) || []).map((s) => s.baseDir)
          : []),
        ...(pythonPath ? [path.dirname(path.dirname(pythonPath))] : []),
      ],
      pythonPath,
    };
    const history = conversation.incognito
      ? this.snapshot(id).messages
      : readHistory(this.store.sessionFile(id));
    // Keep the full validation snapshot in the parent. Only a bounded, deduplicated section goes to Pi.
    const excelContext =
      excel &&
      this.excel?.context(
        id,
        runId,
        excel,
        Math.max(
          0,
          Math.min(
            64000,
            Math.floor((settings.contextWindow - settings.maxTokens) * 0.25) -
              JSON.stringify([history, reference, settings.instructions, project.instructions])
                .length,
          ),
        ),
      );
    this.store.db
      .prepare('INSERT INTO runs VALUES (?, ?, ?, NULL, ?)')
      .run(runId, id, 'running', Date.now());
    if (operation !== 'compact' && conversation.title === 'New conversation')
      this.store.db
        .prepare('UPDATE conversations SET title=? WHERE id=?')
        .run(prompt.slice(0, 70), id);
    const workerFile = fileURLToPath(
      new URL(
        import.meta.url.endsWith('.ts') ? './pi-worker.ts' : './pi-worker.js',
        import.meta.url,
      ),
    );
    let child: ChildProcess;
    try {
      child = fork(workerFile, [], {
        cwd: workDir,
        detached: true,
        execArgv: workerFile.endsWith('.ts') ? ['--import', import.meta.resolve('tsx')] : [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        env: {
          PATH: process.env.PATH,
          LANG: 'C.UTF-8',
          PI_OFFLINE: '1',
          PI_TELEMETRY: '0',
          DO_NOT_TRACK: '1',
          PI_ARTIFACT_DIR: this.store.artifacts(conversation),
          PI_CODING_AGENT_DIR: path.join(this.store.root, 'agent', id),
          ...(pythonPath ? { FRAME_PYTHON: pythonPath } : {}),
        },
      });
    } catch {
      this.store.db
        .prepare(
          "UPDATE runs SET status='failed', error='Could not start agent process' WHERE id=?",
        )
        .run(runId);
      throw new Error('Could not start agent process');
    }
    const active: ActiveRun = {
      process: child,
      images,
      projectId: project.id,
      runId,
      snapshot: {
        ...this.snapshot(id),
        messages: history,
        error: undefined,
        running: true,
        status: operation === 'compact' ? 'Compacting context' : 'Preparing conversation',
      },
      messagesVersion: ++this.revision,
      knowledge,
      stopRequested: false,
      pluginAbort: new AbortController(),
    };
    active.snapshot.memory =
      reference?.pages
        .filter((p) => p.method || p.library || p.citationUrl)
        .map((p) => ({ id: p.id, title: p.title, url: p.citationUrl || p.library?.url })) || [];
    if (!conversation.incognito)
      this.store.setMeta(`memory:${id}`, JSON.stringify(active.snapshot.memory));
    // Builder turns see the same project lookups as schedules, regardless of chat defaults.
    const building =
      !!admin &&
      !conversation.incognito &&
      !excel &&
      !scheduledTask &&
      (startBuilder ||
        this.store.meta('apps-chat:' + id) === 'builder' ||
        /\b(?:create|build|design|make|update|edit|revise|turn)\b[^.!?\n]{0,90}\b(?:frame app|app|dashboard)\b/i.test(
          prompt,
        ));
    if (building) {
      this.store.setMeta('apps-chat:' + id, 'builder');
      active.snapshot.appBuilder = true;
    }
    const mcp =
      this.mcp && !conversation.incognito && !excel && settings.supportsTools !== false
        ? new McpRun(
            this.mcp,
            project.id,
            !!scheduledTask || building,
            active.pluginAbort.signal,
            conversation.mcpServers,
          )
        : undefined;
    this.active.set(id, active);
    const started = performance.now();
    const sample: RunSample = {
      profile: profileName,
      model: settings.modelId,
      scheduled: !!scheduledTask,
      status: 'running',
      duration: 0,
      queue: 0,
      requests: 0,
      sql: 0,
      mcp: 0,
      reports: 0,
      toolErrors: 0,
    };
    let completed = false;
    let error: string | undefined;
    const deadline = new RunDeadline(() => {
      error = 'Task reached the 60-minute limit and was stopped.';
      this.stop(id);
    });
    child.on('message', (event: WorkerOutput) => {
      if (this.active.get(id) !== active) return;
      if (event.type === 'first_text') {
        sample.firstText ??= performance.now() - started;
        return;
      }
      if (event.type === 'ephemeral_session') {
        if (conversation.incognito)
          this.ephemeral.set(id, { ...this.ephemeral.get(id), entries: event.entries });
        return;
      }
      if (active.stopRequested) return;
      if (event.type === 'plugin_call') {
        const tracked =
          event.action === 'mcp_call'
            ? 'mcp'
            : event.action === 'query'
              ? 'sql'
              : event.action === 'reports_create'
                ? 'reports'
                : undefined;
        if (tracked) sample[tracked]++;
        void Promise.resolve()
          .then<unknown>(() => {
            if (active.stopRequested) throw new Error('Task stopped.');
            if (scheduledTask) this.scheduled!.authorizeRun(id);
            if (event.action === 'mcp_call') {
              if (!mcp) throw new Error('MCP is unavailable in this conversation.');
              return mcp.invoke(event.args, this.questions, id, runId, deadline);
            }
            if (event.action.startsWith('browser_')) {
              if (!browserContext || !this.browser)
                throw new Error('Attach a browser to this conversation.');
              if (event.action === 'browser_python' && this.uploads)
                return analyzeBrowserFiles(
                  this.uploads,
                  id,
                  event.args,
                  sandbox,
                  active.pluginAbort.signal,
                );
              const files = this.uploads
                ? new BrowserFiles(
                    this.uploads,
                    id,
                    new Set(
                      [...(documents || []), ...history.flatMap((m) => m.attachments || [])].map(
                        (d) => d.id,
                      ),
                    ),
                  )
                : undefined;
              deadline.pause();
              return this.browser
                .invoke(id, runId, event.action, event.args, active.pluginAbort.signal, files)
                .finally(() => deadline.resume());
            }
            if (event.action === 'schedule_prepare') {
              if (scheduledTask || conversation.incognito || excel || !this.scheduled)
                throw new Error('Scheduling is unavailable here.');
              return this.scheduled.prepare(id, event.args);
            }
            if (event.action === 'scheduled_fail' && scheduledTask) {
              const { reason } = z
                .object({ reason: z.string().trim().min(1).max(2000) })
                .parse(event.args);
              this.store.db
                .prepare('UPDATE scheduled_runs SET error=? WHERE conversationId=?')
                .run(reason, id);
              return { ok: true };
            }
            if (event.action === 'scheduled_email') {
              if (!scheduledTask || !this.scheduled)
                throw new Error('Scheduled delivery is unavailable here.');
              return this.scheduled.prepareEmail(id, event.args);
            }
            if (
              scheduledTask &&
              ![
                'model_acquire',
                'model_release',
                'knowledge_search',
                'knowledge_read',
                'reports_sources',
                'reports_create',
                'charts_sources',
                'charts_import',
                'charts_transform',
                'charts_create',
                'charts_datasets',
                'schema_search',
                'schema_read',
                'notes_search',
                'query',
              ].includes(event.action)
            )
              throw new Error('This action is unavailable in unattended tasks.');
            if (event.action === 'model_acquire') {
              sample.requests++;
              const waitingSince = performance.now();
              active.queued = true;
              active.snapshot.status = 'Queued for model';
              this.emit(id);
              return capacity
                .acquire(runId, active.pluginAbort.signal)
                .finally(() => {
                  sample.queue += performance.now() - waitingSince;
                })
                .then(() => {
                  if (active.stopRequested) {
                    capacity.release(runId);
                    throw new Error('Task stopped');
                  }
                  active.queued = false;
                  active.snapshot.status = 'Waiting for model';
                  this.emit(id);
                  return { ok: true };
                });
            }
            if (event.action === 'model_release') {
              capacity.release(runId);
              return { ok: true };
            }

            if (event.action === 'excel_propose') {
              if (!excel || !this.excel)
                throw new Error('Workbook tools require an Excel session.');
              return this.excel.propose(id, runId, excel.selection, event.args);
            }
            if (event.action === 'excel_read_workbook' || event.action === 'excel_edit_workbook') {
              if (!excel || !this.excel)
                throw new Error('Workbook tools require an Excel session.');
              return event.action === 'excel_read_workbook'
                ? this.excel.readWorkbook(id, runId, event.args, active.pluginAbort.signal)
                : this.excel.proposeWorkbook(id, runId, event.args, active.pluginAbort.signal);
            }
            if (event.action === 'excel_read_selection') {
              if (!excel || !this.excel)
                throw new Error('Workbook tools require an Excel session.');
              return this.excel.read(id, runId, excel.selection, event.args);
            }
            if (event.action.startsWith('email_')) {
              if (!this.email || !this.email.modelContext(id))
                throw new Error('Email unavailable.');
              if (event.action === 'email_recipients')
                return this.email.lookup(
                  id,
                  z.object({ query: z.string() }).parse(event.args).query,
                );
              if (event.action === 'email_outputs') return this.email.outputs(id);
              if (event.action === 'email_prepare') return this.email.prepare(id, event.args);
              throw new Error('Email tool unavailable. Only the user can send a reviewed draft.');
            }
            if (event.action === 'ask_user_question') {
              if (this.questions.get(id)) throw new Error('Answer the pending questions first.');
              deadline.pause();
              try {
                return this.questions
                  .ask(id, runId, event.args, active.pluginAbort.signal)
                  .finally(() => deadline.resume());
              } catch (error) {
                deadline.resume();
                throw error;
              }
            }
            if (event.action === 'chat_file_read') {
              const args = z
                .object({
                  id: z.uuid(),
                  offset: z.number().int().min(0).default(0),
                  length: z.number().int().min(1).max(12000).default(6000),
                })
                .parse(event.args);
              const attached = [
                ...(documents || []),
                ...history.flatMap((m) => m.attachments || []),
              ];
              if (!attached.some((d) => d.id === args.id) || !this.uploads)
                throw new Error('File was not attached to this conversation.');
              const chatFiles = this.uploads.forConversation(id);
              // Legacy attachments did not distinguish uploads from knowledge.
              // Only allow this compatibility path for explicitly attached IDs;
              // never search other conversations or projects.
              const source = chatFiles.list(project.id).some((d) => d.id === args.id)
                ? chatFiles
                : this.uploads.list(project.id).some((d) => d.id === args.id)
                  ? this.uploads
                  : undefined;
              if (!source)
                throw new Error(
                  'Attached file is no longer available in this conversation or project.',
                );
              return source.read(project.id, args.id).then((doc) => ({
                id: doc.id,
                name: doc.name,
                source: source === chatFiles ? 'chat_upload' : 'project_knowledge',
                readTool: source === chatFiles ? 'read_chat_file' : 'read_knowledge',
                text: doc.text.slice(args.offset, args.offset + args.length),
                nextOffset:
                  args.offset + args.length < doc.text.length ? args.offset + args.length : null,
                truncated: doc.truncated,
              }));
            }
            if (event.action === 'knowledge_search' || event.action === 'knowledge_read') {
              // A revoked or replaced publication cannot be read from an older turn snapshot.
              const accessible = new Map(
                this.departmentPages?.(project.id).map((p) => [p.id, p.revision]),
              );
              const catalog = active.knowledge.filter(
                (p) => !p.department || accessible.get(p.id) === p.revision,
              );
              return event.action === 'knowledge_search'
                ? searchKnowledge(catalog, event.args)
                : readKnowledge(catalog, event.args, settings.contextWindow);
            }
            if (event.action === 'reports_sources' && this.reports)
              return this.reports.sources(id, event.args);
            if (event.action === 'reports_create' && this.reports)
              return this.reports.create(id, event.args, active.pluginAbort.signal);
            if (event.action === 'charts_sources' && this.charts)
              return this.charts.listSources(id, event.args);
            if (event.action === 'charts_import' && this.charts)
              return this.charts.importSource(id, event.args);
            if (event.action === 'charts_transform' && this.charts)
              return this.charts.transform(id, event.args);
            if (event.action === 'charts_create' && this.charts)
              return this.charts.create(id, event.args);
            if (event.action === 'charts_datasets' && this.charts) return this.charts.list(id);
            if (!this.mssql) throw new Error('Plugin unavailable');
            if (
              (excel || scheduledTask) &&
              event.action === 'query' &&
              classify(commandSchema.parse(event.args), this.mssql.requireProject(project.id)) !==
                'read'
            )
              throw new Error(
                'This task supports read-only SQL. Use Frame chat for database changes.',
              );
            return this.mssql.invoke(id, runId, event.action, event.args);
          })
          .then(
            (result) => {
              if (child.connected && this.active.get(id) === active && !active.stopRequested)
                child.send({ type: 'plugin_result', id: event.id, result }, () => {});
            },
            (error) => {
              if (tracked) sample.toolErrors++;
              if (child.connected && this.active.get(id) === active && !active.stopRequested)
                child.send(
                  {
                    type: 'plugin_result',
                    id: event.id,
                    error: error instanceof Error ? error.message : 'Plugin tool failed',
                  },
                  () => {},
                );
            },
          );
      } else if (event.type === 'snapshot') {
        active.snapshot = {
          memory: active.snapshot.memory,
          messages: event.messages,
          running: true,
          status: active.stopRequested ? 'Stopping' : event.status,
          metrics: event.metrics,
        };
        active.tail = event.tail;
        active.messagesVersion = ++this.revision;
        this.emit(id);
      } else if (event.type === 'tail') {
        active.tail = event.tail;
        active.snapshot.status = active.stopRequested ? 'Stopping' : event.status;
        active.snapshot.metrics = event.metrics;
        this.emit(id);
      } else {
        completed = event.type === 'done';
        error ||= event.error && `Model profile “${profileName}”. ${event.error}`;
      }
    });
    let finished = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (finished) return;
      finished = true;
      deadline.close();
      this.questions.finish(runId);
      this.browser?.cancel(id);
      active.pluginAbort.abort();
      capacity.release(runId);
      this.mssql?.cancelRun(runId);
      this.killGroup(child);
      const status = error
        ? 'failed'
        : active.stopRequested
          ? 'stopped'
          : completed && code === 0 && !signal
            ? 'completed'
            : 'interrupted';
      if (status !== 'completed') this.excel?.cancel(id);
      if (status === 'interrupted')
        error = `Agent process exited unexpectedly (${signal ? `signal ${signal}` : `exit code ${code ?? 'unknown'}`}). Review history before retrying.`;
      this.store.db
        .prepare('UPDATE runs SET status=?, error=? WHERE id=?')
        .run(status, error || null, runId);
      if (conversation.incognito)
        this.ephemeral.set(id, {
          entries: this.ephemeral.get(id)?.entries || [],
          snapshot: {
            ...active.snapshot,
            messages: active.tail
              ? [...active.snapshot.messages, active.tail]
              : active.snapshot.messages,
            running: false,
            status,
            error,
          },
        });
      if (!conversation.incognito && operation === 'prompt') {
        const metrics = active.snapshot.metrics;
        const tokens = metrics?.context.tokens;
        this.diagnostics.record({
          ...sample,
          status,
          duration: performance.now() - started,
          context: tokens == null ? undefined : (100 * tokens) / settings.contextWindow,
          speed: metrics?.generation?.tokensPerSecond ?? undefined,
        });
      }
      if (active.snapshot.metrics && !conversation.incognito)
        this.store.setMeta(
          `metrics:${id}`,
          JSON.stringify({
            key: metricsKey(settings, originalProject),
            metrics: active.snapshot.metrics,
          }),
        );
      this.active.delete(id);
      this.emit(id);
      this.emit('finished', runId, { status, error });
    };
    child.once('error', () => {
      error = 'Agent process failed to start.';
    });
    // Unlike exit, close follows delivery of buffered IPC messages.
    child.once('close', finish);
    child.send(
      {
        cwd: workDir,
        sandbox,
        agentDir: path.join(this.store.root, 'agent', id),
        sessionFile: this.store.sessionFile(id),
        ephemeralEntries: conversation.incognito
          ? this.ephemeral.get(id)?.entries || []
          : undefined,
        artifactDir: this.store.artifacts(conversation),
        settings,
        thinkingLevel: scheduledTask ? undefined : conversation.thinkingLevel,
        project: building
          ? {
              ...project,
              instructions: project.instructions + appPrompt(this.store, mcp?.tools ?? [], id),
            }
          : project,
        prompt,
        documents,
        images,
        browser: !!browserContext,
        mcp: mcp?.tools,
        excel: excelContext,
        scheduling:
          !conversation.incognito && !excel && !scheduledTask && this.scheduled
            ? { timezone: this.scheduled.timezone(), now: new Date().toISOString() }
            : undefined,
        scheduledRun: scheduledTask
          ? { recipients: scheduledTask.recipients, attachments: scheduledTask.attachments }
          : undefined,
        email: scheduledTask ? undefined : this.email?.modelContext(id),
        pythonPath,
        // Metadata only: page text is served through knowledge_search/knowledge_read.
        knowledge: knowledge.map(({ text: _, ...entry }) => entry),
        reference,
        // Skills are read and run with host tools, so they are offered only when those are on.
        skills: project.toolsEnabled ? this.skills?.context(project.id) : undefined,
        operation,
        reports:
          !excel && this.reports?.enabled() && this.reports.projectEnabled(project.id)
            ? this.reports.context(project.id)
            : undefined,
        charts: !excel && !!this.charts?.enabled() && this.charts.projectEnabled(project.id),
        mssql:
          this.mssql?.projectEnabled(project.id) && this.mssql.settings().enabled
            ? {
                databases: this.mssql.settings().databases,
                map: this.mssql.knowledgeMap(project.id),
              }
            : undefined,
      },
      (sendError) => {
        if (sendError) {
          error = 'Could not initialize agent process.';
          this.killGroup(child);
        }
      },
    );
    this.emit(id);
    return { id: runId, status: 'running', duplicate: false };
  }
  stop(id: string, expectedRunId?: string) {
    const run = this.active.get(id);
    if (!run) return;
    if (expectedRunId && run.runId !== expectedRunId)
      throw Object.assign(
        new Error('This task has already ended. Refresh before stopping another task.'),
        { statusCode: 409 },
      );
    if (run.stopRequested) return;
    this.excel?.cancel(id);
    this.browser?.cancel(id);
    run.stopRequested = true;
    run.pluginAbort.abort();
    this.mssql?.cancelRun(run.runId);
    run.snapshot.status = 'Stopping';
    this.emit(id);
    if (run.process.connected) run.process.send({ type: 'abort' }, () => {});
    setTimeout(() => {
      if (this.active.get(id) === run) this.killGroup(run.process);
    }, 3000).unref();
  }
  private killGroup(child: ChildProcess) {
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* Already exited. */
      }
    }
  }
  async close() {
    const exits = [...this.active.values()].map(
      (run) => new Promise<void>((resolve) => run.process.once('close', () => resolve())),
    );
    for (const id of this.active.keys()) this.stop(id);
    await Promise.all(exits);
  }
}
