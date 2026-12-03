import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { invoke } from '../plugin-rpc.js';
import type { McpRunTool } from '../../shared/mcp.js';
export function mcpTools(tools: McpRunTool[]) {
  return tools.map((t) =>
    defineTool({
      name: t.alias,
      label: t.serverName + ' · ' + t.name,
      description: t.description,
      parameters: Type.Unsafe<Record<string, unknown>>(t.inputSchema),
      async execute(_id, args, signal) {
        const text = await invoke('mcp_call', { alias: t.alias, args }, signal);
        return { content: [{ type: 'text' as const, text }], details: {} };
      },
    }),
  );
}
