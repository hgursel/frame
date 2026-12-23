export type McpMode = 'off' | 'lookup' | 'confirm';
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  fingerprint: string;
  mode: McpMode;
}
export type McpAuth = { type: 'bearer' } | { type: 'header'; header: string };
export function sameMcpAuth(a?: McpAuth, b?: McpAuth) {
  return a?.type === 'header'
    ? b?.type === 'header' && a.header.toLowerCase() === b.header.toLowerCase()
    : a?.type === b?.type;
}
export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  kind: 'http' | 'stdio';
  target: string;
  /** Only the method and header name are returned for a saved credential. */
  auth?: McpAuth;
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
