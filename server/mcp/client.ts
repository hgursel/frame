import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inside } from '../security.js';
import { sandboxArgs } from '../sandbox.js';
import type { McpServer, McpTool } from '../../shared/mcp.js';

export type ConnectionConfig = McpServer & { apiKey?: string };

function authHeaders({ auth, apiKey }: ConnectionConfig) {
  if (!auth) return;
  if (!apiKey) throw new Error('Missing MCP API key.');
  return auth.type === 'bearer' ? { Authorization: `Bearer ${apiKey}` } : { [auth.header]: apiKey };
}

/** Bound discovery and result bodies before the SDK parses JSON or SSE messages. */
async function fetchMcp(
  url: string | URL | Request,
  init: RequestInit | undefined,
  run: AbortSignal,
  authenticated: boolean,
) {
  const cleanup = init?.method === 'DELETE';
  const signal = AbortSignal.any([
    ...(init?.signal ? [init.signal] : []),
    ...(cleanup ? [] : [run]),
    AbortSignal.timeout(cleanup ? 3000 : 60000),
  ]);
  const response = await fetch(url, { ...init, redirect: 'error', signal });
  // The SDK includes failed response bodies in errors. A proxy may echo request headers.
  if (authenticated && !response.ok) {
    await response.body?.cancel();
    return new Response(`HTTP ${response.status}`, { status: response.status });
  }
  if (!response.body) return response;
  let bytes = 0;
  const bounded = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(part, controller) {
        bytes += part.byteLength;
        if (bytes > 4_000_000) throw new Error('MCP response exceeded the size limit.');
        controller.enqueue(part);
      },
    }),
  );
  return new Response(bounded, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export async function connect(server: ConnectionConfig, hidden: string[], signal: AbortSignal) {
  const client = new Client({ name: 'frame', version: '1' });
  let work: string | undefined;
  let http: StreamableHTTPClientTransport | undefined;
  async function close() {
    try {
      if (http?.sessionId) await http.terminateSession().catch(() => {});
    } finally {
      try {
        await client.close();
      } finally {
        if (work) await rm(work, { recursive: true, force: true });
      }
    }
  }
  try {
    const mounts: string[] = [];
    if (server.kind === 'stdio' && server.directory) {
      const dir = await realpath(server.directory);
      if (
        dir !== path.resolve(server.directory) ||
        dir === '/' ||
        hidden.some((p) => inside(dir, p) || inside(p, dir))
      )
        throw new Error(
          'Choose a dedicated MCP installation directory outside Frame and its skills.',
        );
      mounts.push(dir);
    }
    const transport =
      server.kind === 'http'
        ? (http = new StreamableHTTPClientTransport(new URL(server.target), {
            requestInit: { headers: authHeaders(server) },
            fetch: (url, init) => fetchMcp(url, init, signal, !!server.auth),
          }))
        : new StdioClientTransport({
            command: 'bwrap',
            args: sandboxArgs(
              {
                writable: (work = await mkdtemp(path.join(tmpdir(), 'frame-mcp-'))),
                readonly: mounts,
                hidden,
              },
              [server.target, ...server.args],
            ),
            env: { PATH: '/usr/bin:/bin' },
            stderr: 'ignore',
            maxBufferSize: 2_000_000,
          });
    await client.connect(transport, { signal, timeout: 10_000 });
    return { client, close, server };
  } catch (error) {
    await close();
    throw error;
  }
}
export async function discover(client: Client, signal: AbortSignal): Promise<McpTool[]> {
  const tools: McpTool[] = [];
  let cursor: string | undefined;
  const seen = new Set<string>();
  do {
    const page = await client.listTools({ cursor }, { signal, timeout: 10_000 });
    for (const tool of page.tools) {
      if (
        tools.length >= 200 ||
        !tool.name ||
        seen.has(tool.name) ||
        JSON.stringify(tool).length > 64_000
      )
        throw new Error('Invalid or oversized MCP tool catalog.');
      seen.add(tool.name);
      tools.push({
        name: tool.name,
        description: tool.description || tool.name,
        inputSchema: tool.inputSchema,
        fingerprint: createHash('sha256').update(JSON.stringify(tool)).digest('hex'),
        mode: 'off',
      });
    }
    cursor = page.nextCursor;
    if (cursor && !page.tools.length) throw new Error('Invalid MCP pagination.');
  } while (cursor);
  return tools;
}
