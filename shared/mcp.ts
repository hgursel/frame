export type McpMode = 'off' | 'lookup' | 'confirm';
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  fingerprint: string;
  mode: McpMode;
}
export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  kind: 'http' | 'stdio';
  target: string;
  args: string[];
  directory?: string;
  tools: McpTool[];
}
export interface McpRunTool extends McpTool {
  serverId: string;
  serverName: string;
  alias: string;
}
