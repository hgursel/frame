import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { McpService } from './service.js';
export function mcpApi(app: FastifyInstance, mcp: McpService) {
  app.get('/api/admin/mcp', () => mcp.list());
  app.post('/api/admin/mcp', (req) => mcp.save(req.body));
  type Server = { Params: { server: string } };
  app.get<Server>('/api/admin/mcp/:server/usage', (req) => mcp.usage(req.params.server));
  app.delete<Server>('/api/admin/mcp/:server', (req) => {
    const { name } = z.object({ name: z.string(), confirm: z.literal(true) }).parse(req.body);
    return mcp.remove(req.params.server, name);
  });
  app.put<Server>('/api/admin/mcp/:server', (req) => mcp.save(req.body, req.params.server));
  app.post<Server>('/api/admin/mcp/:server/test', async (req) => {
    try {
      return await mcp.test(req.params.server);
    } catch (error) {
      const denied =
        error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403);
      throw Object.assign(
        new Error(
          denied
            ? 'MCP access denied. Check the authentication method, key and server permissions.'
            : 'MCP discovery failed. Check the endpoint or installed executable and its arguments.',
        ),
        { statusCode: 422 },
      );
    }
  });
  app.put<Server>('/api/admin/mcp/:server/tools', (req) => {
    mcp.review(req.params.server, req.body);
    return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/projects/:id/mcp', (req) => mcp.project(req.params.id));
  app.put<{ Params: { id: string; server: string } }>('/api/projects/:id/mcp/:server', (req) => {
    const { enabled, defaultEnabled } = z
      .object({
        enabled: z.boolean(),
        defaultEnabled: z.boolean().optional(),
      })
      .refine(
        (v) => v.enabled || !v.defaultEnabled,
        'Make this server available before turning it on by default.',
      )
      .parse(req.body);
    mcp.select(req.params.id, req.params.server, enabled, defaultEnabled);
    return { ok: true };
  });
}
