import type { ChatImage } from './images.js';
import type { LibraryReference } from './library.js';
import type { SkillEntry } from './skills.js';
import type { ChartRef } from './charts.js';
import type { SqlApproval, SqlResult } from './plugins.js';
export interface ModelSettings {
  thinking?: import('./thinking.js').ThinkingSettings;
  maxConcurrentRequests?: number;
  supportsImages?: boolean;
  supportsTools?: boolean;
  baseUrl: string;
  modelId: string;
  contextWindow: number;
  maxTokens: number;
  instructions: string;
  autoCompaction: boolean;
  compactAtPercent: number;
  pruneToolOutputs: boolean;
}
export interface StoredSettings extends ModelSettings {
  apiKey: string;
}
export interface PublicSettings extends ModelSettings {
  hasApiKey: boolean;
}
export interface Project {
  defaultThinkingLevel?: string | null;
  ownerId?: string | null;
  id: string;
  name: string;
  instructions: string;
  toolsEnabled: boolean;
}
export interface Conversation {
  thinkingLevel?: string | null;
  pinned?: boolean;
  archived?: boolean;
  /** Null inherits the project’s default MCP selection. An empty list disables MCP. */
  mcpServers?: string[] | null;
  browserEnabled?: boolean | null;
  scheduled?: boolean;
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  incognito?: boolean;
}
export interface DisplayMessage {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  name?: string;
  failed?: boolean;
  thinking?: string;
  thinkingActive?: boolean;
  attachments?: { id: string; name: string }[];
  images?: { id: string }[];
  proposal?: { title: string; text: string; targetId?: string; revision?: string };
  emailDraftId?: string;
  excelProposalId?: string;
  knowledgeSourceId?: string;
  sqlResult?: SqlResult;
  chart?: ChartRef;
}
export interface ChatSnapshot {
  appBuilder?: boolean;
  browser?: import('./browser.js').BrowserState;
  scheduled?: import('./scheduled.js').ScheduledTask[];
  emails?: import('./email.js').EmailDraft[];
  question?: import('./questions.js').QuestionRequest;
  /** Monotonic server observation order; HTTP and SSE share this sequence. */
  revision?: number;
  /** Identifies the finished-message list; a ChatUpdate applies only to the same version. */
  messagesVersion?: number;
  /** The last message is still being generated. */
  streaming?: boolean;
  runId?: string;
  sqlApproval?: SqlApproval;
  messages: DisplayMessage[];
  running: boolean;
  status: string;
  error?: string;
  metrics?: ChatMetrics;
  memory?: { id: string; title: string; url?: string }[];
}
/** A streaming update: replaces only the in-progress last message of a same-version snapshot. */
export type ChatUpdate = Omit<ChatSnapshot, 'messages' | 'streaming'> & {
  messagesVersion: number;
  tail: DisplayMessage | null;
};
/** Project knowledge sent to the worker. Page text stays in the parent and is read on demand. */
export type KnowledgeEntry = NonNullable<WorkerInput['knowledge']>[number];
export type KnowledgePage = KnowledgeEntry & { text: string; projectId?: string };
export interface ChatMetrics {
  context: {
    tokens: number | null;
    window: number;
    estimated: boolean;
    threshold: number;
    auto: boolean;
    prunedTokens: number;
    compactions: number;
    lastCompaction?: { before: number; after: number; summary: string; at: string };
  };
  generation?: {
    tokens: number;
    seconds: number;
    tokensPerSecond: number | null;
    estimated: boolean;
  };
}
export interface WorkerInput {
  thinkingLevel?: string | null;
  mcp?: import('./mcp.js').McpRunTool[];
  browser?: boolean;
  scheduling?: { timezone: string; now: string };
  scheduledRun?: { recipients: string[]; attachments: string };
  email?: {
    displayName: string;
    email: string;
    domains: string[];
    recent: { id: string; status: string; subject: string; message: string }[];
  };
  sandbox?: import('../server/sandbox.js').Sandbox;
  excel?: import('./excel.js').ExcelModelContext;
  skills?: SkillEntry[];
  operation?: 'prompt' | 'compact';
  reference?: {
    pages: {
      id: string;
      title: string;
      text: string;
      description?: string;
      verified: boolean;
      truncated: boolean;
      method: boolean;
      citationUrl?: string;
      offset?: number;
      library?: LibraryReference;
    }[];
    schema: { id: string; name: string; text: string; truncated: boolean }[];
    schemaAt?: string;
  };
  reports?: { organization: string; template: string; instructions: string };
  charts?: boolean;
  mssql?: { databases: string[]; map?: string };
  cwd: string;
  agentDir: string;
  sessionFile: string;
  ephemeralEntries?: unknown[];
  artifactDir: string;
  settings: StoredSettings;
  project: Project;
  prompt: string;
  images?: ChatImage[];
  documents?: {
    id: string;
    name: string;
    text: string;
    source?: 'chat_upload' | 'project_knowledge';
  }[];
  pythonPath?: string;
  knowledge?: {
    id: string;
    name: string;
    revision: string;
    description?: string;
    tags?: string[];
    aliases?: string[];
    department?: { version: number; publishedAt: string; expires: string | null };
    verified?: boolean;
    method?: boolean;
    library?: LibraryReference;
  }[];
}
export interface KnowledgeDocument {
  conversationId?: string;
  knowledgeId?: string;
  id: string;
  projectId: string;
  name: string;
  kind: 'upload' | 'wiki';
  extension: string;
  bytes: number;
  revision: string;
  truncated: boolean;
  updatedAt: string;
}
export interface DocumentRuntimeStatus {
  upgradeAvailable?: boolean;
  state: 'ready' | 'missing' | 'installing' | 'error';
  message: string;
}
export type WorkerOutput =
  | { type: 'first_text' }
  | { type: 'plugin_call'; id: string; action: string; args: unknown }
  | {
      type: 'snapshot';
      messages: DisplayMessage[];
      tail?: DisplayMessage;
      status: string;
      metrics: ChatMetrics;
    }
  | { type: 'tail'; tail?: DisplayMessage; status: string; metrics: ChatMetrics }
  | { type: 'ephemeral_session'; entries: unknown[] }
  | { type: 'done'; error?: string }
  | { type: 'error'; error: string };
