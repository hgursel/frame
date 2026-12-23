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

export interface ProjectMcpServer {
  id: string;
  name: string;
  /** Available for selection in the project. */
  enabled: boolean;
  defaultEnabled: boolean;
}

// A manual list (even an empty one) replaces the defaults but cannot grant access.
export function activeMcpServers(servers: ProjectMcpServer[], selection?: string[] | null) {
  return servers.filter(
    (s) => s.enabled && (selection == null ? s.defaultEnabled : selection.includes(s.id)),
  );
}
