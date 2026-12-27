import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { z } from 'zod';
import type { Store } from '../store.js';
import type { RunDeadline } from '../run-deadline.js';
import type { Questions } from '../questions.js';
import {
  activeMcpServers,
  sameMcpAuth,
  type ProjectMcpServer,
  type McpRunTool,
  type McpServer,
  type McpTool,
} from '../../shared/mcp.js';
import { connect, discover, type ConnectionConfig } from './client.js';

const unavailable = () =>
  Object.assign(new Error('MCP tool unavailable or changed. Review the server in Admin → MCP.'), {
    statusCode: 409,
  });
const header = z
  .string()
  .max(100)
  .refine(
    (name) =>
      /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name) &&
      !/^(?:mcp-|proxy-|sec-|content-|accept$|authorization$|connection$|cookie$|host$|last-event-id$|origin$|transfer-encoding$|upgrade$|te$|trailer$|expect$|user-agent$|referer$|forwarded$|x-forwarded-)/i.test(
        name,
      ),
    'Use a dedicated API key header such as X-API-Key.',
  );
const config = z
  .object({
    name: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    kind: z.enum(['http', 'stdio']),
    target: z.string().trim().min(1).max(2048),
    auth: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('bearer') }).strict(),
        z.object({ type: z.literal('header'), header }).strict(),
      ])
      .nullish(),
    apiKey: z
      .string()
      .max(4096)
      .regex(/^[\x21-\x7e]+$/, 'Enter a valid API key without whitespace.')
      .optional(),
    directory: z.string().max(2048).optional(),
    args: z.array(z.string().max(2048)).max(32).default([]),
  })
  .strict()
  .superRefine((s, ctx) => {
    if ((s.apiKey && !s.auth) || (s.auth && s.kind !== 'http'))
      ctx.addIssue({ code: 'custom', message: 'API keys require Streamable HTTP authentication.' });
    if (s.kind === 'http') {
      if (
        !URL.canParse(s.target) ||
        !['https:', 'http:'].includes(new URL(s.target).protocol) ||
        new URL(s.target).username ||
        new URL(s.target).password ||
        s.args.length ||
        s.directory
      )
        ctx.addIssue({
          code: 'custom',
          message: 'Enter an HTTP(S) endpoint without embedded credentials or command arguments.',
        });
    } else if (
      !path.isAbsolute(s.target) ||
      (s.directory && !path.isAbsolute(s.directory)) ||
      [s.target, ...s.args].some((v) => v.includes('\0'))
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Enter an absolute executable path and separate arguments.',
      });
  });
function publicServer({ apiKey, ...server }: ConnectionConfig): McpServer {
  return server;
}
type Settings = Omit<ConnectionConfig, 'tools' | 'id'>;
function sameAuth(a: Settings, b: Settings) {
  return a.apiKey === b.apiKey && sameMcpAuth(a.auth, b.auth);
}
function sameEndpoint(a: Settings, b: Settings) {
  return (
    a.directory === b.directory &&
    a.kind === b.kind &&
    a.target === b.target &&
    JSON.stringify(a.args) === JSON.stringify(b.args)
  );
}
function toolAlias(id: string, name: string) {
  return (
    'mcp_' +
    createHash('sha256')
      .update(JSON.stringify([id, name]))
      .digest('hex')
      .slice(0, 12) +
    '_' +
    name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 45)
  );
}
export class McpService {
  constructor(
    readonly store: Store,
    readonly skillDirs: () => string[],
  ) {
    store.db
      .exec(`CREATE TABLE IF NOT EXISTS mcp_servers(id TEXT PRIMARY KEY, config TEXT NOT NULL, tools TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS project_mcp(projectId TEXT REFERENCES projects(id) ON DELETE CASCADE,serverId TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE,PRIMARY KEY(projectId,serverId));`);
    // Existing project selections were active in all chats without an override.
    if (
      !store.db
        .prepare("SELECT 1 FROM pragma_table_info('project_mcp') WHERE name='defaultEnabled'")
        .get()
    )
      store.db.exec('ALTER TABLE project_mcp ADD COLUMN defaultEnabled INTEGER NOT NULL DEFAULT 1');
    if (!store.meta('mcp:learn-removed'))
      store.db.prepare('INSERT OR IGNORE INTO mcp_servers(id,config) VALUES (?,?)').run(
        'microsoft-learn',
        JSON.stringify({
          name: 'Microsoft Learn',
          kind: 'http',
          target: 'https://learn.microsoft.com/api/mcp',
          args: [],
          enabled: false,
        }),
      );
  }
  list(): McpServer[] {
    return this.store.db
      .prepare('SELECT * FROM mcp_servers ORDER BY rowid')
      .all()
      .map((row) =>
        publicServer({
          id: row.id,
          ...JSON.parse(String(row.config)),
          tools: JSON.parse(String(row.tools)),
        }),
      );
  }
  connectionConfig(id: string): ConnectionConfig {
    const row = this.store.db.prepare('SELECT config,tools FROM mcp_servers WHERE id=?').get(id);
    if (!row) throw unavailable();
    return { id, ...JSON.parse(String(row.config)), tools: JSON.parse(String(row.tools)) };
  }
  get(id: string) {
    return publicServer(this.connectionConfig(id));
  }
  save(input: unknown, id?: string) {
    const { auth, apiKey, ...base } = config.parse(input);
    const prior = id ? this.connectionConfig(id) : undefined;
    // Omitted auth preserves older clients' settings. Explicit null removes the key.
    const value: Settings = { ...base };
    if (base.kind === 'http') value.auth = auth === undefined ? prior?.auth : (auth ?? undefined);
    if (value.auth) {
      value.apiKey = apiKey;
      if (!apiKey && prior?.target === base.target && sameMcpAuth(prior.auth, value.auth))
        value.apiKey = prior.apiKey;
      if (!value.apiKey)
        throw Object.assign(
          new Error('Enter an API key for this endpoint and authentication method.'),
          { statusCode: 400 },
        );
    }
    const serverId = prior?.id ?? randomUUID();
    if (!prior) {
      this.store.db
        .prepare('INSERT INTO mcp_servers(id,config) VALUES (?,?)')
        .run(serverId, JSON.stringify(value));
    } else {
      const changed = !sameEndpoint(prior, value);
      if (changed) this.store.db.prepare('DELETE FROM project_mcp WHERE serverId=?').run(prior.id);
      this.store.db
        .prepare(
          "UPDATE mcp_servers SET config=?, tools=CASE WHEN ? THEN '[]' ELSE tools END WHERE id=?",
        )
        .run(JSON.stringify(value), Number(changed || !sameAuth(prior, value)), prior.id);
    }
    return { id: serverId };
  }
  usage(id: string) {
    const server = this.get(id);
    const aliases = server.tools.map((t) => toolAlias(id, t.name));
    const apps = this.store.db
      .prepare(
        `SELECT count(*) AS n FROM frame_apps
      WHERE EXISTS (SELECT 1 FROM json_each(frame_apps.spec,'$.sources') src
        WHERE json_extract(src.value,'$.type')='mcp'
          AND json_extract(src.value,'$.alias') IN (SELECT value FROM json_each(?)))`,
      )
      .get(JSON.stringify(aliases));
    return { name: server.name, apps: Number(apps?.n ?? 0) };
  }
  remove(id: string, name: string) {
    if (this.get(id).name !== name) throw unavailable();
    const db = this.store.db;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (id === 'microsoft-learn') this.store.setMeta('mcp:learn-removed', '1');
      // Keep explicit empty overrides. Null would silently re-enable other defaults.
      db.prepare(
        `UPDATE conversations SET mcpServers=(
        SELECT json_group_array(value) FROM json_each(conversations.mcpServers) WHERE value<>?
      ) WHERE mcpServers IS NOT NULL AND EXISTS (
        SELECT 1 FROM json_each(conversations.mcpServers) WHERE value=?)`,
      ).run(id, id);
      db.prepare('DELETE FROM mcp_servers WHERE id=?').run(id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { ok: true };
  }
  hidden() {
    return [
      this.store.root,
      fileURLToPath(
        new URL(import.meta.url.endsWith('.ts') ? '../../' : '../../../', import.meta.url),
      ),
      ...this.skillDirs(),
    ];
  }
  project(id: string): ProjectMcpServer[] {
    const selected = new Map(
      this.store.db
        .prepare('SELECT serverId,defaultEnabled FROM project_mcp WHERE projectId=?')
        .all(id)
        .map((r) => [String(r.serverId), !!r.defaultEnabled]),
    );
    return this.list()
      .filter((s) => s.enabled)
      .map((s) => ({
        id: s.id,
        name: s.name,
        enabled: selected.has(s.id),
        defaultEnabled: selected.get(s.id) ?? false,
      }));
  }
  select(projectId: string, id: string, enabled: boolean, defaultEnabled?: boolean) {
    if (enabled && !this.get(id).enabled) throw unavailable();
    if (!enabled) {
      this.store.db
        .prepare('DELETE FROM project_mcp WHERE projectId=? AND serverId=?')
        .run(projectId, id);
    } else if (defaultEnabled === undefined) {
      // Older clients only send availability. Preserve an existing chat default.
      this.store.db
        .prepare('INSERT OR IGNORE INTO project_mcp(projectId,serverId) VALUES (?,?)')
        .run(projectId, id);
    } else {
      this.store.db
        .prepare(
          `INSERT INTO project_mcp(projectId,serverId,defaultEnabled) VALUES (?,?,?)
           ON CONFLICT(projectId,serverId) DO UPDATE SET defaultEnabled=excluded.defaultEnabled`,
        )
        .run(projectId, id, Number(defaultEnabled));
    }
  }
  context(projectId: string, scheduled: boolean, selection?: string[] | null): McpRunTool[] {
    const servers = this.project(projectId);
    const active = scheduled
      ? servers.filter((s) => s.enabled)
      : activeMcpServers(servers, selection);
    const selected = new Set(active.map((s) => s.id));
    return this.list()
      .filter((s) => selected.has(s.id))
      .flatMap((s) =>
        s.tools
          .filter((t) => t.mode === 'lookup' || (!scheduled && t.mode === 'confirm'))
          .map((t) => ({
            ...t,
            serverId: s.id,
            serverName: s.name,
            alias: toolAlias(s.id, t.name),
          })),
      );
  }
  record(server: ConnectionConfig, discovered: McpTool[]) {
    const current = this.connectionConfig(server.id);
    if (!sameEndpoint(current, server) || !sameAuth(current, server)) throw unavailable();
    const tools = discovered.map((t) => ({
      ...t,
      mode:
        current.tools.find((old) => old.name === t.name && old.fingerprint === t.fingerprint)
          ?.mode || 'off',
    }));
    this.store.db
      .prepare('UPDATE mcp_servers SET tools=? WHERE id=?')
      .run(JSON.stringify(tools), server.id);
  }
  async test(id: string) {
    const s = this.connectionConfig(id);
    const signal = AbortSignal.timeout(20_000);
    const connection = await connect(s, this.hidden(), signal);
    try {
      this.record(s, await discover(connection.client, signal));
      return this.get(id);
    } finally {
      await connection.close();
    }
  }
  review(id: string, input: unknown) {
    const policy = z.object({
      fingerprint: z.string(),
      name: z.string(),
      mode: z.enum(['off', 'lookup', 'confirm']),
      previous: z.enum(['off', 'lookup', 'confirm']).optional(),
    });
    const changes = Array.isArray(input)
      ? z.array(policy).min(1).parse(input)
      : [policy.parse(input)];
    const server = this.get(id);
    const byName = new Map(server.tools.map((t) => [t.name, t]));
    // Validate the complete selection before writing the server's tool list once.
    for (const change of changes) {
      const tool = byName.get(change.name);
      if (
        !tool ||
        tool.fingerprint !== change.fingerprint ||
        (change.previous && tool.mode !== change.previous)
      )
        throw unavailable();
      tool.mode = change.mode;
      byName.delete(change.name);
    }
    this.store.db
      .prepare('UPDATE mcp_servers SET tools=? WHERE id=?')
      .run(JSON.stringify(server.tools), id);
  }
}
export class McpRun {
  private connections = new Map<string, ReturnType<typeof connect>>();
  readonly tools: McpRunTool[];
  constructor(
    readonly service: McpService,
    readonly projectId: string,
    readonly scheduled: boolean,
    readonly signal: AbortSignal,
    private readonly servers?: string[] | null,
  ) {
    this.tools = service.context(projectId, scheduled, servers);
    signal.addEventListener('abort', () => void this.close(), { once: true });
  }
  async close() {
    const pending = [...this.connections.values()];
    this.connections.clear();
    await Promise.allSettled(pending.map(async (p) => (await p).close()));
  }
  async invoke(
    input: unknown,
    questions: Questions,
    conversationId: string,
    runId: string,
    deadline?: RunDeadline,
  ) {
    return formatMcpResult(await this.call(input, { questions, conversationId, runId, deadline }));
  }
  // Apps need complete tabular data, never a shortened excerpt intended for a chat prompt.
  async lookup(alias: string, args: Record<string, unknown>) {
    if (!this.scheduled) throw unavailable();
    return this.call({ alias, args });
  }
  private async call(
    input: unknown,
    interactive?: {
      questions: Questions;
      conversationId: string;
      runId: string;
      deadline?: RunDeadline;
    },
  ) {
    const { alias, args } = z
      .object({ alias: z.string(), args: z.record(z.string(), z.unknown()) })
      .parse(input);
    const offered = this.tools.find((t) => t.alias === alias);
    if (!offered) throw unavailable();
    const verify = () => {
      this.signal.throwIfAborted();
      const current = this.service
        .context(this.projectId, this.scheduled, this.servers)
        .find((t) => t.alias === alias);
      if (!current || current.fingerprint !== offered.fingerprint || current.mode !== offered.mode)
        throw unavailable();
    };
    verify();
    const server = this.service.connectionConfig(offered.serverId);
    let pending = this.connections.get(server.id);
    if (!pending) {
      pending = connect(server, this.service.hidden(), this.signal).then((connection) => {
        connection.client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
          this.service.record(server, await discover(connection.client, this.signal));
        });
        return connection;
      });
      this.connections.set(server.id, pending);
      void pending.catch(() => this.connections.delete(server.id));
    }
    const { client, server: connected } = await pending;
    if (!sameEndpoint(connected, server) || !sameAuth(connected, server)) throw unavailable();
    const refresh = async () => {
      this.service.record(server, await discover(client, this.signal));
      verify();
    };
    await refresh();
    if (offered.mode === 'confirm') {
      if (!interactive) throw unavailable();
      const { questions, conversationId, runId, deadline } = interactive;
      const question = `Allow ${server.name} to run ${offered.name}?`;
      const display = JSON.stringify(args, null, 2);
      if (display.length > 128_000) throw new Error('Arguments exceed the approval display limit.');
      const pendingAnswer = questions.ask(
        conversationId,
        runId,
        {
          questions: [
            {
              id: 'action',
              header: 'MCP approval',
              question,
              options: [{ label: 'Decline' }, { label: 'Approve this call' }],
            },
          ],
        },
        this.signal,
        { server: server.name, tool: offered.name, arguments: display },
      );
      deadline?.pause();
      const answer = (await pendingAnswer.finally(() => deadline?.resume())) as {
        cancelled: boolean;
        answers: { selected: string[]; text: string }[];
      };
      if (
        answer.cancelled ||
        answer.answers[0]?.selected[0] !== 'Approve this call' ||
        answer.answers[0]?.text
      )
        throw new Error('MCP action declined.');
      await refresh();
    }
    verify();
    const result = await client.callTool({ name: offered.name, arguments: args }, undefined, {
      signal: this.signal,
      timeout: 60_000,
    });
    verify();
    return result;
  }
}

/** Some servers send the same JSON as structured data and as a compatibility text block. */
export function formatMcpResult(result: Record<string, unknown>) {
  const structured = result.structuredContent ?? result.toolResult;
  const text = Array.isArray(result.content)
    ? result.content.filter((c) => c?.type === 'text').map((c) => String(c.text))
    : [];
  if (structured !== undefined && text.length === 1) {
    try {
      if (JSON.stringify(JSON.parse(text[0]!)) === JSON.stringify(structured)) text.length = 0;
    } catch {
      /* Keep distinct human-readable text alongside the structured result. */
    }
  }
  const payload = JSON.stringify({
    isError: !!result.isError,
    ...(text.length ? { content: text } : {}),
    structuredContent: structured,
  });
  if (payload.length <= 32000) return payload;
  return JSON.stringify({
    isError: !!result.isError,
    truncated: true,
    excerpt: payload.slice(0, 24000),
  });
}
