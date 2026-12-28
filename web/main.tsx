import { Apps } from './apps/Apps.js';
import { Preview } from './apps/Design.js';
import { appBlock } from '../shared/apps.js';
import { DepartmentAdmin, DepartmentAccess } from './Departments.js';
import { DiagnosticsPanel } from './Diagnostics.js';
import { NewChatLogo, LogoPicker } from './WorkspaceBrand.js';
import { WorkflowPicker } from './Workflows.js';
import { Icon } from './Icon.js';
import { SidebarResize, RenameChat, useComposerHeight, editPictures } from './ChatLayout.js';
import { McpSettings, ProjectMcp, ChatMcp } from './Mcp.js';
import { activeMcpServers, type ProjectMcpServer } from '../shared/mcp.js';
import { selectedLevel, type ThinkingSettings } from '../shared/thinking.js';
import { BrowserControls, browserTarget } from './Browser.js';
import { UserSettings, useAppearance } from './UserSettings.js';
import { ScheduledPanel, ScheduleCards, ScheduledSettings } from './Scheduled.js';
import { EmailSettings } from './Email.js';
import { AccountGate, UsersSettings, useUser } from './Accounts.js';
import { QuestionCard } from './QuestionCard.js';
import { ConversationPanel } from './ConversationPanel.js';
import './workspace.css';
import { useChatImages, ImagePreviews, type DraftImage } from './ChatImages.js';
import { requestId } from './browser-compat.js';
import { KnowledgeLibraryPanel, LibraryReader } from './Library.js';
import { MaintenanceSettingsPanel } from './Maintenance.js';
import './maintenance.css';
import { PluginCatalog } from './PluginCatalog.js';
import './charts.css';
import { ProjectPlugins, SqlApprovalCard } from './Plugins.js';
import { ProjectSkillsSettings, SkillsSettings, useSkillPicker } from './Skills.js';
import './plugins.css';
import { SidebarMenu } from './SidebarMenu.js';
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AttachmentPicker } from './AttachmentPicker.js';
import type {
  ChatSnapshot,
  ChatUpdate,
  Conversation,
  Project,
  PublicSettings,
  KnowledgeDocument,
} from '../shared/types.js';
import { api } from './api.js';
import { applyUpdate } from './snapshots.js';
import { ConversationMessages } from './ConversationMessages.js';
import { ContextPanel, Throughput } from './ContextPanel.js';
import { KnowledgePanel, SaveKnowledge, DocumentTools } from './Knowledge.js';
import './style.css';
import './chat.css';
import './refinements.css';
import './activity.css';
import './settings.css';
import './refresh.css';
import './organization.css';
import './workspace-admin.css';
import './sql-dashboard.css';
import { ThinkingEditor, ThinkingSlider } from './Thinking.js';
import './thinking.css';
import { Dashboard } from './Dashboard.js';

function Logo() {
  return (
    <span className="brand frame-wordmark" aria-label="Frame">
      Frame
    </span>
  );
}
function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    const out = () => setAuthenticated(false);
    window.addEventListener('frame-signed-out', out);
    void api<{ setupRequired: boolean }>('/auth/status')
      .then((status) => {
        setSetup(status.setupRequired);
        return api('/auth/me')
          .then(() => setAuthenticated(true))
          .catch(() => {});
      })
      .finally(() => setChecking(false));
    return () => window.removeEventListener('frame-signed-out', out);
  }, []);
  if (checking)
    return (
      <main className="auth">
        <Logo />
        <p>Opening your workspace…</p>
      </main>
    );
  return authenticated ? (
    <AccountGate>
      <Workspace />
    </AccountGate>
  ) : (
    <Login
      setup={setup}
      onDone={() => {
        setSetup(false);
        setAuthenticated(true);
      }}
    />
  );
}
function Login({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <main className="auth login-page">
      <h1 className="login-brand">
        <Logo />
      </h1>
      <div className="auth-card">
        <span className="eyebrow">YOUR INFRASTRUCTURE. YOUR INTELLIGENCE.</span>
        {setup && (
          <>
            <h2>Make room for better work.</h2>
            <p>Create the administrator account for this Frame installation.</p>
          </>
        )}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            setBusy(true);
            try {
              if (setup) await api('/auth/setup', 'POST', { username, password, token });
              await api('/auth/login', 'POST', { username, password });
              onDone();
            } catch (e) {
              setError(String((e as Error).message));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Username
            <input
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          {setup && (
            <label>
              Setup token
              <input
                required
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoComplete="off"
              />
              <small>Shown once per startup in the server console, until setup is complete.</small>
            </label>
          )}
          <label>
            Password
            <input
              required
              minLength={12}
              maxLength={256}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={setup ? 'new-password' : 'current-password'}
            />
            <small>At least 12 characters.</small>
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button className="primary" disabled={busy}>
            {busy ? 'Please wait…' : setup ? 'Create workspace' : 'Sign in'} <span>→</span>
          </button>
        </form>
      </div>
      <p className="footnote">Self-hosted · Local models · No cloud fallback</p>
    </main>
  );
}

function Workspace() {
  const user = useUser();
  const displayName = user?.displayName.trim() || user?.username || '';
  const nameParts = displayName.split(/\s+/);
  const initials =
    (Array.from(nameParts[0] || '')[0] || '') +
    (nameParts.length > 1 ? Array.from(nameParts.at(-1)!)[0] || '' : '');
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth > 760);
  const [theme, setTheme] = useAppearance();
  const [globalSearch, setGlobalSearch] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [archive, setArchive] = useState(false);
  const [rename, setRename] = useState<Conversation>();
  const wideKey = `frame-wide-${user?.id}`;
  const [wide, setWide] = useState(() => localStorage.getItem(wideKey) === 'true');
  const jumpDismissed = useRef(false);
  const scrollArea = useRef<HTMLElement>(null);
  const pinned = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const compactRequest = useRef<{ chat: string; id: string } | undefined>(undefined);
  const [compacting, setCompacting] = useState(false);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        window.innerWidth <= 760 &&
        !event.defaultPrevented &&
        !document.querySelector('dialog[open]')
      )
        setSidebarOpen(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  const [projects, setProjects] = useState<Project[]>([]);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [projectId, setProjectId] = useState('');
  useEffect(() => {
    if (user && projectId && projects.some((p) => p.id === projectId))
      localStorage.setItem(`frame-project-${user.id}`, projectId);
  }, [projectId, projects, user?.id]);
  const currentProject = useRef(projectId);
  currentProject.current = projectId;
  const [chatId, setChatId] = useState('');
  const [incognitoId, setIncognitoId] = useState('');
  const [loadedChatId, setLoadedChatId] = useState('');
  const [switchingPrivacy, setSwitchingPrivacy] = useState(false);
  const currentChat = useRef(chatId);
  currentChat.current = chatId;
  const [page, setPage] = useState<
    'chat' | 'settings' | 'admin' | 'project' | 'knowledge' | 'scheduled' | 'apps'
  >(new URLSearchParams(location.search).has('app') ? 'apps' : 'chat');
  const [builderProject, setBuilderProject] = useState('');
  const [turn, setTurn] = useState<{ chat: string; from: number; id: string }>();
  const [appId, setAppId] = useState(() => new URLSearchParams(location.search).get('app') || '');
  function openApp(id: string) {
    setAppId(id);
    setPage('apps');
    history.pushState(null, '', location.pathname + '?app=' + encodeURIComponent(id));
  }
  useEffect(() => {
    const navigate = () => {
      const id = new URLSearchParams(location.search).get('app');
      setAppId(id || '');
      setPage(id === null ? 'chat' : 'apps');
    };
    window.addEventListener('popstate', navigate);
    return () => window.removeEventListener('popstate', navigate);
  }, []);
  useEffect(() => {
    if (page !== 'apps' && new URLSearchParams(location.search).has('app'))
      history.replaceState(null, '', location.pathname);
  }, [page]);
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [chatFiles, setChatFiles] = useState<KnowledgeDocument[]>([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const allDocuments = [...documents, ...chatFiles];
  const [attached, setAttached] = useState<string[]>([]);
  const [documentUploading, setUploading] = useState(false);
  const chatImages = useChatImages(`${projectId}:${chatId}`);
  const uploading = documentUploading || chatImages.busy;
  const [saveIndex, setSaveIndex] = useState<number>();
  const refreshDocuments = async () => {
    if (projectId) {
      const docs = await api<KnowledgeDocument[]>(`/projects/${projectId}/documents`);
      if (currentProject.current !== projectId) return;
      setDocuments(docs);
      setAttached((ids) =>
        ids.filter(
          (id) => docs.some((doc) => doc.id === id) || chatFiles.some((doc) => doc.id === id),
        ),
      );
    }
  };
  useEffect(() => {
    let live = true;
    setAttached([]);
    setUploading(false);
    setDocuments([]);
    setSaveIndex(undefined);
    if (projectId)
      void api<KnowledgeDocument[]>(`/projects/${projectId}/documents`)
        .then((d) => {
          if (live) setDocuments(d);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    return () => {
      live = false;
    };
  }, [projectId]);
  useEffect(() => {
    if (page === 'knowledge' || page === 'chat')
      void refreshDocuments().catch((e) => setError(e.message));
  }, [page]);
  const [snapshot, setSnapshot] = useState<ChatSnapshot>({
    messages: [],
    running: false,
    status: 'Ready',
  });
  // Streaming updates merge into the latest snapshot synchronously, not a stale render's copy.
  const snapshotRef = useRef(snapshot);
  const showSnapshot = (value: ChatSnapshot) => {
    snapshotRef.current = value;
    setSnapshot(value);
  };
  const [draft, setDraft] = useState('');
  const workflow = useRef<HTMLDialogElement>(null);
  const composer = useComposerHeight(draft, page === 'chat');
  const [editing, setEditing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [lastSubmitted, setLastSubmitted] = useState<{
    chatId: string;
    text: string;
    documentIds: string[];
    images: DraftImage[];
  }>();
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [stoppingChat, setStoppingChat] = useState('');
  /** Returns false when a streaming update needs a full snapshot first. */
  const applySnapshot = (id: string, value: ChatSnapshot | ChatUpdate) => {
    if (currentChat.current !== id) return true;
    const next = applyUpdate(snapshotRef.current, value);
    if (!next) return false;
    if (next !== snapshotRef.current) showSnapshot(next);
    setLoadedChatId(id);
    return true;
  };
  useEffect(() => {
    setChatFiles([]);
    setAttached([]);
    if (!chatId) return;
    let live = true;
    void api<KnowledgeDocument[]>(`/conversations/${chatId}/files`)
      .then((files) => {
        if (live)
          setChatFiles((current) => [
            ...files,
            ...current.filter(
              (d) => d.conversationId === chatId && !files.some((f) => f.id === d.id),
            ),
          ]);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [chatId]);
  const [artifacts, setArtifacts] = useState<{ name: string }[]>([]);
  const [settings, setSettings] = useState<PublicSettings>();
  const [pending, setPending] = useState<{
    id: string;
    chatId: string;
    text: string;
    documentIds: string[];
    images: DraftImage[];
  }>();
  const project = projects.find((p) => p.id === projectId);
  const isIncognito = !!chatId && incognitoId === chatId;
  const skillPicker = useSkillPicker(
    user?.role === 'admin' ? projectId : undefined,
    draft,
    setDraft,
    isIncognito ? 'Skills are unavailable in incognito chats.' : undefined,
  );
  const [servers, setServers] = useState<ProjectMcpServer[]>([]);
  const [browserProject, setBrowserProject] = useState<{
    browser: boolean;
    browserDefault: boolean;
  }>();
  const [draftBrowser, setDraftBrowser] = useState<boolean | null>(null);
  const [newSelection, setNewSelection] = useState<string[] | null>(null);
  const [savingControls, setSavingControls] = useState(false);
  const [draftLevel, setDraftLevel] = useState<string>();
  const [incognitoLevel, setIncognitoLevel] = useState<string>();
  const activeChat = chats.find((c) => c.id === chatId);
  const browserOverride = chatId ? activeChat?.browserEnabled : draftBrowser;
  const browserOn =
    !isIncognito && browserProject?.browser && (browserOverride ?? browserProject.browserDefault);
  const selection = chatId ? activeChat?.mcpServers : newSelection;
  const chatList = chats
    .filter(
      (c) =>
        (c.projectId === projectId || (globalSearch && chatSearch.trim())) &&
        !!c.archived === archive &&
        c.title.toLowerCase().includes(chatSearch.toLowerCase()),
    )
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  useEffect(() => {
    setArchive(false);
    setChatSearch('');
    setGlobalSearch(false);
  }, [projectId]);
  useEffect(() => {
    setNewSelection(null);
    setDraftBrowser(null);
    setDraftLevel(undefined);
    if (editing) {
      setEditing(false);
      setDraft('');
    }
  }, [projectId, chatId]);
  useEffect(() => {
    let live = true;
    setServers([]);
    setBrowserProject(undefined);
    if (projectId && page === 'chat' && !isIncognito && settings?.supportsTools !== false) {
      void api<{ browser: boolean; browserDefault: boolean }>(`/projects/${projectId}/plugins`)
        .then((p) => {
          if (live) setBrowserProject(p);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
      void api<ProjectMcpServer[]>(`/projects/${projectId}/mcp`)
        .then((rows) => {
          if (!live) return;
          const available = rows.filter((s) => s.enabled);
          setServers(available);
          // Project settings can revoke a server while a new chat is still a draft.
          setNewSelection((ids) => ids?.filter((id) => available.some((s) => s.id === id)) ?? null);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    }
    return () => {
      live = false;
    };
  }, [projectId, page, isIncognito, settings?.supportsTools]);
  async function updateChat(id: string, patch: Partial<Conversation>) {
    const chat = await api<Conversation>(`/conversations/${id}`, 'PATCH', patch);
    setChats((list) => list.map((c) => (c.id === id ? chat : c)));
  }
  async function changeControls(
    patch: Pick<Conversation, 'mcpServers' | 'thinkingLevel' | 'browserEnabled'>,
  ) {
    if (!chatId) {
      if (patch.browserEnabled !== undefined) setDraftBrowser(patch.browserEnabled);
      if (patch.mcpServers !== undefined) setNewSelection(patch.mcpServers);
      if (patch.thinkingLevel !== undefined) setDraftLevel(patch.thinkingLevel ?? undefined);
      return;
    }
    setSavingControls(true);
    try {
      await updateChat(chatId, patch);
      if (isIncognito && currentChat.current === chatId)
        setIncognitoLevel(patch.thinkingLevel ?? undefined);
    } catch (e) {
      if (currentChat.current === chatId) setError((e as Error).message);
    } finally {
      setSavingControls(false);
    }
  }
  async function editMessage(message: ChatSnapshot['messages'][number]) {
    if (
      (draft || attached.length || chatImages.images.length) &&
      !window.confirm('Replace your unsent draft with this message?')
    )
      return;
    setRestoring(true);
    try {
      const pictures = await editPictures(chatId, message);
      if (currentChat.current !== chatId) return;
      setDraft(message.text);
      setAttached((message.attachments || []).map((a) => a.id));
      chatImages.setImages(pictures);
      setError('');
      setEditing(true);
      composer.current?.focus();
    } catch (e) {
      if (currentChat.current === chatId) setError((e as Error).message);
    } finally {
      setRestoring(false);
    }
  }
  // A saved conversation also has an empty snapshot until its history loads.
  const isNewChat =
    (!chatId || loadedChatId === chatId) &&
    !snapshot.messages.length &&
    !snapshot.running &&
    !sending;
  const canChangePrivacy =
    !!projectId &&
    !switchingPrivacy &&
    !restoring &&
    !savingControls &&
    !sending &&
    !pending &&
    !uploading &&
    !snapshot.running &&
    (!chatId ||
      (loadedChatId === chatId && !snapshot.messages.length && snapshot.status === 'Ready'));
  useEffect(() => {
    pinned.current = true;
    jumpDismissed.current = false;
    setShowJump(false);
  }, [chatId]);
  useEffect(() => {
    if (pinned.current && scrollArea.current)
      scrollArea.current.scrollTop = scrollArea.current.scrollHeight;
  }, [snapshot, page, artifacts]);
  const refresh = async () => {
    const [p, c, s] = await Promise.all([
      api<Project[]>('/projects'),
      api<Conversation[]>('/conversations'),
      api<PublicSettings>('/settings'),
    ]);
    setProjects(p);
    setChats(c);
    setSettings(s);
    setDraftLevel((level) =>
      s.thinking?.enabled && s.thinking.levels.some((l) => l.enabled && l.value === level)
        ? level
        : undefined,
    );
    const linked = new URLSearchParams(location.search).get('conversation');
    if (linked && !currentChat.current) {
      const selected = c.find((chat) => chat.id === linked);
      if (selected) {
        setProjectId(selected.projectId);
        setChatId(selected.id);
        currentChat.current = selected.id;
      }
    }
    setProjectId((prev) => {
      const preferred = prev || (user ? localStorage.getItem(`frame-project-${user.id}`) : '');
      return p.some((project) => project.id === preferred) ? preferred! : p[0]?.id || '';
    });
    const selected = currentChat.current;
    if (selected && c.some((chat) => chat.id === selected)) {
      const updated = await api<ChatSnapshot>(`/conversations/${selected}`);
      applySnapshot(selected, updated);
    }
  };
  useEffect(() => {
    const reload = () => void refresh().catch((e) => setError(e.message));
    reload();
    window.addEventListener('frame-profile-updated', reload);
    return () => window.removeEventListener('frame-profile-updated', reload);
  }, []);
  useEffect(() => {
    showSnapshot({ messages: [], running: false, status: 'Ready' });
    setArtifacts([]);
    setConnected(false);
    setLoadedChatId('');
    setError('');
    if (!chatId) return;
    let live = true;
    let healthy = false;
    let lastEvent = 0;
    let lastReconcile = 0;
    let polling = false;
    let receivedRevision = 0;
    const receive = (value: ChatSnapshot | ChatUpdate) => {
      if (!live || currentChat.current !== chatId) return;
      if ((value.revision ?? 0) < receivedRevision) return;
      receivedRevision = value.revision ?? 0;
      if (!applySnapshot(chatId, value)) void reconcile();
    };
    const reconcile = async () => {
      if (polling || !live) return;
      polling = true;
      try {
        receive(await api<ChatSnapshot>(`/conversations/${chatId}`));
      } catch (e) {
        if (live) setError((e as Error).message);
      } finally {
        lastReconcile = Date.now();
        polling = false;
      }
    };
    const stream = new EventSource(`/api/conversations/${chatId}/events`);
    stream.onmessage = (event) => {
      if (!live || currentChat.current !== chatId) return;
      try {
        receive(JSON.parse(event.data));
        healthy = true;
        lastEvent = Date.now();
        setConnected(true);
      } catch {
        healthy = false;
        setConnected(false);
        void reconcile();
      }
    };
    stream.onerror = () => {
      if (!live) return;
      healthy = false;
      setConnected(false);
      void reconcile();
    };
    // A proxy can leave SSE open but buffered. Reconcile stalled active streams too.
    const poll = setInterval(() => {
      // POST/HTTP responses can start a new run while SSE still looks idle. Read
      // the current UI snapshot, not the last state received by this stream.
      const staleAfter = snapshotRef.current.running ? 3000 : 15000;
      if (!healthy || Date.now() - Math.max(lastEvent, lastReconcile) > staleAfter)
        void reconcile();
    }, 2000);
    void reconcile();
    return () => {
      live = false;
      clearInterval(poll);
      stream.close();
    };
  }, [chatId]);
  useEffect(() => {
    if (!chatId || snapshot.running) return;
    let live = true;
    if (browserOn)
      void api<KnowledgeDocument[]>(`/conversations/${chatId}/files`)
        .then((files) => {
          if (live) setChatFiles(files);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    void api<{ name: string }[]>(`/conversations/${chatId}/artifacts`)
      .then((items) => {
        if (live && currentChat.current === chatId) setArtifacts(items);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    void api<Conversation[]>('/conversations')
      .then(setChats)
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [chatId, snapshot.running]);
  useEffect(() => {
    if (!incognitoId) return;
    const end = () => {
      void fetch(`/api/conversations/${incognitoId}/end`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        keepalive: true,
      }).catch(() => {});
    };
    const heartbeat = setInterval(() => {
      void api(`/conversations/${incognitoId}/heartbeat`, 'POST', {}).catch(() => {});
    }, 30000);
    window.addEventListener('pagehide', end);
    return () => {
      clearInterval(heartbeat);
      window.removeEventListener('pagehide', end);
      end();
    };
  }, [incognitoId]);
  useEffect(() => {
    if (incognitoId && chatId !== incognitoId) {
      setIncognitoId('');
      setDraft('');
      setAttached([]);
      setLastSubmitted(undefined);
      setPending(undefined);
    }
  }, [chatId, incognitoId]);
  const newChat = async (
    temporary = false,
    thinkingLevel?: string,
    mcpServers: string[] | null = null,
    browserEnabled: boolean | null = null,
  ) => {
    if (!projectId) {
      setPage('project');
      return;
    }
    const selectedChat = currentChat.current;
    const chat = await api<Conversation>('/conversations', 'POST', {
      projectId,
      incognito: temporary,
      thinkingLevel,
      browserEnabled: temporary ? null : browserEnabled,
      mcpServers: temporary ? null : mcpServers,
    });
    if (!temporary) setChats((prev) => [chat, ...prev]);
    if (currentProject.current !== projectId || currentChat.current !== selectedChat) {
      if (temporary) await api(`/conversations/${chat.id}/end`, 'POST', {});
      return;
    }
    setArchive(false);
    setChatSearch('');
    setIncognitoId(temporary ? chat.id : '');
    setIncognitoLevel(temporary ? (chat.thinkingLevel ?? undefined) : undefined);
    setChatId(chat.id);
    currentChat.current = chat.id;
    setPage('chat');
    return chat.id;
  };
  const builderReady =
    user?.role === 'admin' &&
    !!chatId &&
    loadedChatId === chatId &&
    !isIncognito &&
    page === 'chat';
  const builderMode =
    (builderReady && snapshot.appBuilder) ||
    (!chatId && builderProject === projectId && !!projectId);
  const appIndex = builderReady
    ? snapshot.messages.findLastIndex((m) => m.role === 'assistant' && appBlock(m.text))
    : -1;
  const appText = appIndex >= 0 ? appBlock(snapshot.messages[appIndex].text) : undefined;
  const freshTurn =
    builderMode &&
    turn?.chat === chatId &&
    appIndex >= turn.from &&
    !snapshot.running &&
    !snapshot.error
      ? turn.id
      : undefined;
  useEffect(() => {
    if (page !== 'chat' || chatId !== turn?.chat) setTurn(undefined);
  }, [page, chatId]);
  useEffect(() => {
    if (chatId || page !== 'chat' || builderProject !== projectId) setBuilderProject('');
  }, [page, projectId, chatId]);
  const submit = async () => {
    if (
      savingControls ||
      restoring ||
      (!draft.trim() && !chatImages.images.length && !attached.length && !pending) ||
      sending ||
      uploading ||
      switchingPrivacy ||
      snapshot.running
    )
      return;
    setSending(true);
    setError('');
    try {
      const target = browserOn ? await browserTarget() : {};
      const id =
        pending?.chatId || chatId || (await newChat(false, draftLevel, newSelection, draftBrowser));
      if (!id) return;
      const request = pending || {
        id: requestId(),
        chatId: id,
        text: draft.trim(),
        documentIds: attached,
        images: chatImages.images,
      };
      setTurn({ chat: id, from: chatId === id ? snapshot.messages.length : 0, id: request.id });
      setPending(request);
      await api(`/conversations/${id}/messages`, 'POST', {
        ...target,
        requestId: request.id,
        appBuilder: !chatId && builderProject === projectId,
        text: request.text,
        documentIds: request.documentIds,
        images: request.images.map(({ name: _, ...image }) => image),
      });
      if (currentChat.current === id) {
        pinned.current = true;
        jumpDismissed.current = false;
        setEditing(false);
        setShowJump(false);
      }
      setLastSubmitted(request);
      setPending((current) => (current?.id === request.id ? undefined : current));
      if (currentChat.current === id) {
        setDraft((current) => (current.trim() === request.text ? '' : current));
        setAttached([]);
        chatImages.setImages([]);
      }
      const updated = await api<ChatSnapshot>(`/conversations/${id}`);
      applySnapshot(id, updated);
    } catch (e) {
      setError(
        `${(e as Error).message} Retry uses the same request ID to prevent duplicate execution.`,
      );
    } finally {
      setSending(false);
    }
  };
  const stop = async () => {
    if (!chatId || stoppingChat === chatId) return;
    const id = chatId;
    setStoppingChat(id);
    setError('');
    try {
      await api(`/conversations/${id}/stop`, 'POST', { runId: snapshot.runId });
      applySnapshot(id, await api<ChatSnapshot>(`/conversations/${id}`));
    } catch (e) {
      if (currentChat.current === id) setError((e as Error).message);
    } finally {
      setStoppingChat((current) => (current === id ? '' : current));
    }
  };
  const remove = async (kind: 'projects' | 'conversations', id: string, name: string) => {
    const message =
      kind === 'projects'
        ? `Permanently delete project “${name}”? All its conversations, knowledge, uploads, and generated files will be removed. This cannot be undone.`
        : `Permanently delete conversation “${name}” and its uploaded and generated files? Shared project knowledge will be kept. This cannot be undone.`;
    if (!window.confirm(message)) return;
    try {
      await api(`/${kind}/${id}`, 'DELETE', { confirm: true });
      if (
        (kind === 'projects' && currentProject.current === id) ||
        (kind === 'conversations' && currentChat.current === id)
      ) {
        currentChat.current = '';
        setChatId('');
        setPending(undefined);
        setDraft('');
        setAttached([]);
        setLastSubmitted(undefined);
        showSnapshot({ messages: [], running: false, status: 'Ready' });
        setPage('chat');
        if (kind === 'projects') {
          currentProject.current = '';
          setProjectId('');
        }
      }
      await refresh();
    } catch (error) {
      setPage('chat');
      setError((error as Error).message);
    }
  };
  const compact = async () => {
    if (!chatId || compacting || snapshot.running) return;
    const id = chatId;
    if (compactRequest.current?.chat !== id) compactRequest.current = { chat: id, id: requestId() };
    setCompacting(true);
    setError('');
    try {
      await api(`/conversations/${id}/compact`, 'POST', { requestId: compactRequest.current.id });
      compactRequest.current = undefined;
      const updated = await api<ChatSnapshot>(`/conversations/${id}`);
      applySnapshot(id, updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCompacting(false);
    }
  };
  return (
    <div
      className={`workspace ${wide ? 'wide-reading' : ''} ${sidebarOpen ? 'sidebar-open' : 'sidebar-closed'}`}
    >
      {rename && (
        <RenameChat
          chat={rename}
          close={() => setRename(undefined)}
          save={(title) => updateChat(rename.id, { title })}
        />
      )}
      {sidebarOpen && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className="sidebar"
        id="workspace-navigation"
        onClick={(event) => {
          if (window.innerWidth <= 760 && (event.target as HTMLElement).closest('button'))
            setSidebarOpen(false);
        }}
      >
        <SidebarResize storageKey={`frame-sidebar-${user?.id}`} />
        <button
          className="frame-home"
          aria-label="Frame home"
          onClick={() => {
            if (!projectId) {
              const remembered = user && localStorage.getItem(`frame-project-${user.id}`);
              setProjectId(projects.find((p) => p.id === remembered)?.id || projects[0]?.id || '');
            }
            currentChat.current = '';
            setChatId('');
            setDraftLevel(undefined);
            setNewSelection(null);
            setDraftBrowser(null);
            setPage('chat');
            setDraft('');
            setAttached([]);
            chatImages.setImages([]);
            setPending(undefined);
            setLastSubmitted(undefined);
            setError('');
            setPanelOpen(false);
          }}
        >
          <Logo />
        </button>
        <div className="nav-heading">
          Projects
          <button
            title="Create project"
            aria-label="Create project"
            onClick={() => {
              setProjectId('');
              setPage('project');
            }}
          >
            <Icon name="plus" size={18} />
          </button>
        </div>
        <nav className="project-list" aria-label="Projects">
          {projects.map((p) => (
            <div className="sidebar-row" key={p.id}>
              <button
                className={`project-link ${projectId === p.id ? 'selected' : ''}`}
                onClick={() => {
                  setProjectId(p.id);
                  setChatId('');
                  setPage('chat');
                  setPending(undefined);
                }}
              >
                <Icon name="folder" />
                <span>{p.name}</span>
              </button>
              <SidebarMenu label={`Project menu: ${p.name}`}>
                <button
                  onClick={() => {
                    setProjectId(p.id);
                    setChatId('');
                    setPending(undefined);
                    setPage('project');
                  }}
                >
                  Project settings
                </button>
                <button
                  onClick={() => {
                    setProjectId(p.id);
                    setChatId('');
                    setPending(undefined);
                    setPage('knowledge');
                  }}
                >
                  Knowledge
                </button>
                <button className="danger" onClick={() => void remove('projects', p.id, p.name)}>
                  Delete project
                </button>
              </SidebarMenu>
            </div>
          ))}
        </nav>
        <div className="nav-heading">
          {archive ? 'Archived' : 'Conversations'}
          <button
            type="button"
            className="archive-filter"
            title={archive ? 'Show conversations' : 'Show archived conversations'}
            aria-label={archive ? 'Show conversations' : 'Show archived conversations'}
            aria-pressed={archive}
            onClick={(e) => {
              e.stopPropagation();
              setArchive(!archive);
              setChatSearch('');
            }}
          >
            <Icon name="archive" size={16} />
          </button>
          <button
            title="New conversation"
            aria-label="New conversation"
            onClick={() => {
              setPending(undefined);
              void newChat().catch((e) => setError(e.message));
            }}
          >
            <Icon name="plus" size={18} />
          </button>
        </div>
        <input
          className="chat-search"
          aria-label="Search conversations"
          placeholder="Search conversations"
          value={chatSearch}
          onChange={(e) => setChatSearch(e.target.value)}
        />
        {chatSearch.trim() && projects.length > 1 && (
          <label className="search-scope">
            <input
              type="checkbox"
              checked={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.checked)}
            />
            Search all my projects
          </label>
        )}
        <nav className="chat-list" aria-label="Conversations">
          {chatList.map((c) => (
            <div className="sidebar-row" key={c.id}>
              <button
                className={chatId === c.id ? 'selected' : ''}
                onClick={() => {
                  if (projectId !== c.projectId) {
                    if (
                      (draft || attached.length || chatImages.images.length || pending) &&
                      !confirm('Discard the current draft and switch projects?')
                    )
                      return;
                    setDraft('');
                    setAttached([]);
                    setProjectId(c.projectId);
                  }
                  setChatId(c.id);
                  setPage('chat');
                  setPending(undefined);
                }}
              >
                {c.pinned && <Icon name="pin" size={15} />}
                <span title={c.title}>
                  {c.title}
                  {globalSearch && chatSearch.trim() && (
                    <small className="result-project">
                      {projects.find((p) => p.id === c.projectId)?.name}
                    </small>
                  )}
                </span>
              </button>
              <SidebarMenu label={`Conversation menu: ${c.title}`}>
                <button onClick={() => setRename(c)}>
                  <Icon name="edit" /> Rename
                </button>
                <button
                  onClick={() =>
                    void updateChat(c.id, { pinned: !c.pinned }).catch((e) => setError(e.message))
                  }
                >
                  <Icon name="pin" /> {c.pinned ? 'Unpin' : 'Pin'}
                </button>
                <button
                  onClick={() =>
                    void updateChat(c.id, { archived: !c.archived })
                      .then(() => {
                        if (currentChat.current === c.id) setArchive(!c.archived);
                      })
                      .catch((e) => setError(e.message))
                  }
                >
                  <Icon name="archive" /> {c.archived ? 'Unarchive' : 'Archive'}
                </button>
                <button
                  className="danger"
                  onClick={() => void remove('conversations', c.id, c.title)}
                >
                  <Icon name="trash" /> Delete conversation
                </button>
              </SidebarMenu>
            </div>
          ))}
          {!chatList.length && (
            <p className="muted small">
              {chatSearch
                ? 'No matching conversations.'
                : archive
                  ? 'No archived conversations.'
                  : 'Your conversations will appear here.'}
            </p>
          )}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-row sidebar-account">
            <div className="sidebar-user" title={user?.username}>
              <span className="user-avatar" aria-hidden="true">
                {initials.toUpperCase()}
              </span>
              <strong>{displayName}</strong>
            </div>
            <SidebarMenu label="Account menu" placement="above">
              <button onClick={() => setPage('scheduled')}>
                <Icon name="clock" /> Scheduled Tasks
              </button>
              <button onClick={() => openApp('')}>
                <Icon name="apps" /> Apps
              </button>
              <button onClick={() => setPage('settings')}>
                <Icon name="settings" /> Settings
              </button>
              {user?.role === 'admin' && (
                <button onClick={() => setPage('admin')}>
                  <Icon name="settings" /> Admin
                </button>
              )}
              <button
                className="account-sign-out"
                onClick={() =>
                  void api('/auth/logout', 'POST', {}).then(() =>
                    window.dispatchEvent(new Event('frame-signed-out')),
                  )
                }
              >
                <Icon name="logout" /> Sign Out
              </button>
            </SidebarMenu>
          </div>
        </div>
      </aside>
      <main className="main">
        <header>
          <div className="header-location">
            <button
              className="nav-toggle"
              aria-label="Toggle navigation"
              aria-expanded={sidebarOpen}
              aria-controls="workspace-navigation"
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <rect x="3" y="4" width="18" height="16" rx="3" />
                <path d="M9 4v16" />
              </svg>
            </button>
            <span className="muted">Workspace</span>
            <span className="slash">/</span>
            {page === 'apps'
              ? 'Apps'
              : page === 'scheduled'
                ? 'Scheduled Tasks'
                : page === 'settings'
                  ? 'Settings'
                  : page === 'admin'
                    ? 'Admin Settings'
                    : project?.name || 'Getting started'}
          </div>
          {['settings', 'admin', 'project', 'scheduled'].includes(page) && (
            <button onClick={() => setPage('chat')}>Back to chat</button>
          )}
          {page === 'chat' && (
            <div className="chat-header-actions">
              <button
                className="wide-toggle"
                title="Wide reading mode"
                aria-label="Wide reading mode"
                aria-pressed={wide}
                onClick={() => {
                  localStorage.setItem(wideKey, String(!wide));
                  setWide(!wide);
                }}
              >
                <Icon name={wide ? 'narrow' : 'wide'} size={19} />
              </button>
              <button
                className="incognito-toggle"
                aria-label="Incognito chat"
                aria-pressed={isIncognito}
                disabled={!canChangePrivacy}
                title={
                  canChangePrivacy
                    ? isIncognito
                      ? 'Turn off incognito'
                      : 'Turn on incognito'
                    : 'Choose incognito before the first message. Start a new conversation to change it.'
                }
                onClick={async () => {
                  if (!canChangePrivacy) return;
                  setSwitchingPrivacy(true);
                  setError('');
                  try {
                    await newChat(
                      !isIncognito,
                      isIncognito ? incognitoLevel : (activeChat?.thinkingLevel ?? draftLevel),
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setSwitchingPrivacy(false);
                  }
                }}
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path
                    d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-5.5a9 9 0 0 1-.9-4A8.5 8.5 0 0 1 12.5 3 8.5 8.5 0 0 1 21 11.5Z"
                    strokeDasharray="3 3"
                  />
                </svg>
              </button>
              <button
                aria-label="Outputs and sources"
                aria-haspopup="dialog"
                aria-expanded={panelOpen}
                onClick={() => setPanelOpen((v) => !v)}
              >
                <Icon name="folder" /> Files
                {artifacts.length + chatFiles.length
                  ? ` · ${artifacts.length + chatFiles.length}`
                  : ''}
              </button>
            </div>
          )}
        </header>
        {page === 'apps' ? (
          <Apps
            key={appId}
            id={appId}
            admin={user?.role === 'admin'}
            projects={projects}
            open={openApp}
            start={(projectId, chat) => {
              if (
                (draft || attached.length || chatImages.images.length || pending) &&
                !window.confirm('Replace the unsent chat draft?')
              )
                return;
              setTurn(undefined);
              setBuilderProject(chat ? '' : projectId);
              if (chat) {
                setChats((prev) => [chat, ...prev.filter((c) => c.id !== chat.id)]);
                void api<ChatSnapshot>('/conversations/' + chat.id)
                  .then((s) => applySnapshot(chat.id, s))
                  .catch((e) => setError(e.message));
              }
              setProjectId(projectId);
              setChatId(chat?.id ?? '');
              setPage('chat');
              setPanelOpen(false);
              setAttached([]);
              chatImages.setImages([]);
              setPending(undefined);
              setEditing(false);
              setDraft(chat ? '' : 'Create a Frame app that ');
            }}
          />
        ) : page === 'settings' ? (
          <UserSettings theme={theme} onThemeChange={setTheme} />
        ) : page === 'admin' && user?.role === 'admin' && settings ? (
          <Settings onSaved={refresh} configured={!!settings.modelId} />
        ) : page === 'scheduled' ? (
          <ScheduledPanel projects={projects} />
        ) : page === 'knowledge' && project ? (
          <KnowledgePanel
            key={projectId}
            projectId={projectId}
            documents={documents}
            refresh={refreshDocuments}
            onAttach={(id) => {
              setAttached((prev) => [...new Set([...prev, id])].slice(0, 5));
              setPage('chat');
            }}
          />
        ) : page === 'project' ? (
          <ProjectForm
            key={project?.id || 'new'}
            project={project}
            thinking={settings?.thinking}
            onSaved={async (p) => {
              await refresh();
              if (!project) {
                setProjectId(p.id);
                setChatId('');
                setPage('chat');
              }
            }}
          />
        ) : (
          <div className="chat-workspace">
            <div className={`chat-layout ${isNewChat ? 'empty-chat' : ''}`}>
              <section
                className="conversation"
                aria-label="Conversation"
                ref={scrollArea}
                onScroll={() => {
                  const el = scrollArea.current!;
                  pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
                  if (pinned.current) jumpDismissed.current = false;
                  setShowJump(!pinned.current && !jumpDismissed.current);
                }}
              >
                <div className="conversation-inner">
                  {incognitoId === chatId && !!chatId && (
                    <div className="incognito-notice">
                      <strong>Incognito</strong>
                      <span>
                        Not saved to history or learned. Temporary tool files are removed when you
                        leave, end this chat, or after 30 minutes without a heartbeat. Host tools
                        are disabled.
                      </span>
                      <button
                        onClick={() => {
                          setChatId('');
                          setIncognitoId('');
                        }}
                      >
                        End chat
                      </button>
                    </div>
                  )}
                  {isNewChat && (
                    <div className="welcome">
                      <h1>
                        {builderMode ? (
                          chatId ? (
                            'Edit your app'
                          ) : (
                            'Build an app'
                          )
                        ) : (
                          <>
                            Hi <span>{nameParts[0]}</span>
                          </>
                        )}
                      </h1>
                      {!settings?.modelId && user?.role === 'admin' && (
                        <button className="setup-link" onClick={() => setPage('admin')}>
                          Configure the model connection →
                        </button>
                      )}
                      {!projectId && (
                        <button className="setup-link" onClick={() => setPage('project')}>
                          Create your first project →
                        </button>
                      )}
                    </div>
                  )}
                  <ConversationMessages
                    key={chatId}
                    snapshot={snapshot}
                    chatId={chatId}
                    connected={connected}
                    stopping={stoppingChat === chatId}
                    onSave={setSaveIndex}
                    showEmails
                    onEdit={
                      !snapshot.running &&
                      !sending &&
                      !pending &&
                      !uploading &&
                      !restoring &&
                      loadedChatId === chatId
                        ? editMessage
                        : undefined
                    }
                    canSave={!incognitoId || incognitoId !== chatId}
                  />
                  {snapshot.sqlApproval && (
                    <SqlApprovalCard
                      key={snapshot.sqlApproval.id}
                      approval={snapshot.sqlApproval}
                      chatId={chatId}
                    />
                  )}
                  <ScheduleCards
                    tasks={snapshot.scheduled || []}
                    onOpen={() => setPage('scheduled')}
                    refresh={() => {
                      void api<ChatSnapshot>(`/conversations/${chatId}`)
                        .then((value) => applySnapshot(chatId, value))
                        .catch((e) => setError(e.message));
                    }}
                  />
                  {snapshot.question && (
                    <QuestionCard
                      key={snapshot.question.id}
                      request={snapshot.question}
                      chatId={chatId}
                    />
                  )}
                  {snapshot.error && (
                    <>
                      <p className="error" role="alert">
                        {snapshot.error}
                      </p>
                      {lastSubmitted?.chatId === chatId && (
                        <button
                          className="restore-draft"
                          onClick={() => {
                            setDraft(lastSubmitted.text);
                            setAttached(lastSubmitted.documentIds);
                            chatImages.setImages(lastSubmitted.images);
                            setPending(undefined);
                          }}
                        >
                          Restore last message to draft
                        </button>
                      )}
                    </>
                  )}
                </div>
              </section>
              <div className="composer-area">
                {chatId && !isIncognito && (
                  <BrowserControls chatId={chatId} running={snapshot.running} />
                )}
                {showJump && (
                  <div className="jump-latest">
                    <button
                      onClick={() => {
                        pinned.current = true;
                        setShowJump(false);
                        scrollArea.current?.scrollTo({
                          top: scrollArea.current.scrollHeight,
                          behavior: 'instant',
                        });
                      }}
                    >
                      <Icon name="down" size={15} /> Latest message
                    </button>
                    <button
                      aria-label="Dismiss latest message"
                      onClick={() => {
                        jumpDismissed.current = true;
                        setShowJump(false);
                      }}
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                )}
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
                {skillPicker.element}
                <form
                  className="composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  {editing && (
                    <div className="edit-note">
                      Editing a copy · Send as a new message
                      <button
                        type="button"
                        aria-label="Cancel editing"
                        disabled={sending || !!pending}
                        onClick={() => {
                          setEditing(false);
                          setDraft('');
                          setAttached([]);
                          chatImages.setImages([]);
                        }}
                      >
                        <Icon name="close" />
                      </button>
                    </div>
                  )}
                  {!!(pending?.images || chatImages.images).length && (
                    <ImagePreviews
                      images={pending?.images || chatImages.images}
                      disabled={snapshot.running || !!pending || uploading || sending}
                      onRemove={(index) =>
                        chatImages.setImages((images) => images.filter((_, i) => i !== index))
                      }
                    />
                  )}
                  {!!attached.length && (
                    <div className="composer-attachments">
                      {attached.map((id) => (
                        <span key={id}>
                          <span>{allDocuments.find((d) => d.id === id)?.name || 'Document'}</span>
                          <button
                            type="button"
                            aria-label={`Remove attachment ${allDocuments.find((d) => d.id === id)?.name || 'document'}`}
                            disabled={snapshot.running || !!pending || uploading}
                            onClick={() =>
                              setAttached((ids) => ids.filter((value) => value !== id))
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                  <WorkflowPicker
                    dialog={workflow}
                    onSelect={(text) => {
                      const prefix = draft ? draft + '\n\n' : '';
                      if (prefix.length + text.length > 32000) {
                        setError('There is not enough space for this template in the draft.');
                        return;
                      }
                      setDraft(prefix + text);
                      requestAnimationFrame(() => {
                        const box = composer.current;
                        if (box) {
                          box.focus();
                          box.setSelectionRange(
                            prefix.length + text.indexOf('['),
                            prefix.length + text.indexOf(']') + 1,
                          );
                        }
                      });
                    }}
                  />
                  <textarea
                    ref={composer}
                    rows={1}
                    readOnly={restoring}
                    aria-label="Message Frame"
                    placeholder={
                      builderMode
                        ? 'Describe your app or ask for a change…'
                        : 'Ask Frame anything about your work…'
                    }
                    value={draft}
                    maxLength={32000}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (pending) {
                        chatImages.setImages(pending.images);
                        setPending(undefined);
                      }
                    }}
                    onPaste={(e) => {
                      const files = [...e.clipboardData.items]
                        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
                        .map((item) => item.getAsFile())
                        .filter((file): file is File => !!file);
                      if (!files.length) return;
                      e.preventDefault();
                      if (
                        !projectId ||
                        snapshot.running ||
                        pending ||
                        sending ||
                        uploading ||
                        switchingPrivacy
                      )
                        return;
                      void chatImages.add(files).catch((e) => setError(e.message));
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || skillPicker.onKeyDown(e)) return;
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (!snapshot.running) void submit();
                      }
                    }}
                  />
                  <div className="composer-footer">
                    <AttachmentPicker
                      key={projectId}
                      onImages={(files) => {
                        void chatImages.add(files).catch((e) => setError(e.message));
                      }}
                      projectId={projectId}
                      allowUpload={true}
                      documents={documents}
                      attached={attached}
                      disabled={
                        !projectId ||
                        snapshot.running ||
                        !!pending ||
                        sending ||
                        switchingPrivacy ||
                        uploading
                      }
                      onBusy={setUploading}
                      onToggle={(id) =>
                        setAttached((ids) =>
                          ids.includes(id)
                            ? ids.filter((value) => value !== id)
                            : [...ids, id].slice(0, 5),
                        )
                      }
                      onUploadFiles={async (files) => {
                        const id =
                          chatId || (await newChat(false, draftLevel, newSelection, draftBrowser));
                        if (!id) throw new Error('Choose a project first.');
                        try {
                          for (const file of files) {
                            const form = new FormData();
                            form.append('file', file);
                            const doc = await api<KnowledgeDocument>(
                              `/conversations/${id}/files`,
                              'POST',
                              form,
                            );
                            if (currentChat.current === id) {
                              setChatFiles((docs) => [doc, ...docs.filter((d) => d.id !== doc.id)]);
                              setAttached((ids) => [...new Set([...ids, doc.id])].slice(0, 5));
                            }
                          }
                        } finally {
                          setUploading(false);
                        }
                      }}
                    >
                      <button
                        type="button"
                        disabled={
                          restoring ||
                          !!pending ||
                          sending ||
                          uploading ||
                          snapshot.running ||
                          switchingPrivacy
                        }
                        onClick={(e) => {
                          e.currentTarget.closest('details')?.removeAttribute('open');
                          workflow.current?.showModal();
                        }}
                      >
                        <Icon name="saved" /> Prompt templates
                      </button>
                      {!isIncognito && !builderMode && (
                        <ChatMcp
                          servers={servers}
                          selection={selection}
                          disabled={
                            savingControls ||
                            sending ||
                            !!pending ||
                            snapshot.running ||
                            uploading ||
                            switchingPrivacy ||
                            restoring
                          }
                          change={(ids) => changeControls({ mcpServers: ids })}
                        />
                      )}
                      {!isIncognito && browserProject?.browser && (
                        <div className="chat-mcp">
                          <label>
                            Browser <span>{browserOn ? 'On' : 'Off'}</span>
                            <input
                              type="checkbox"
                              role="switch"
                              aria-label="Browser for this chat"
                              checked={!!browserOn}
                              disabled={
                                savingControls ||
                                sending ||
                                !!pending ||
                                snapshot.running ||
                                uploading ||
                                restoring ||
                                switchingPrivacy
                              }
                              onChange={(e) =>
                                void changeControls({ browserEnabled: e.target.checked })
                              }
                            />
                          </label>
                          {browserOverride != null && (
                            <button
                              type="button"
                              disabled={savingControls || sending || !!pending || snapshot.running}
                              onClick={() => void changeControls({ browserEnabled: null })}
                            >
                              Use project default
                            </button>
                          )}
                        </div>
                      )}
                    </AttachmentPicker>
                    {settings?.thinking?.enabled && (
                      <ThinkingSlider
                        key={projectId + ':' + chatId}
                        config={settings.thinking}
                        projectDefault={project?.defaultThinkingLevel}
                        choice={
                          isIncognito
                            ? incognitoLevel
                            : chatId
                              ? activeChat?.thinkingLevel
                              : draftLevel
                        }
                        disabled={
                          !projectId ||
                          savingControls ||
                          sending ||
                          !!pending ||
                          snapshot.running ||
                          uploading ||
                          switchingPrivacy ||
                          restoring
                        }
                        onSelect={(thinkingLevel) => void changeControls({ thinkingLevel })}
                      />
                    )}
                    {browserOn && (
                      <span className="mcp-count" title="Manage Browser in the + menu">
                        Browser · On
                      </span>
                    )}
                    {!isIncognito && !!servers.length && (
                      <span
                        className="mcp-count"
                        title={
                          builderMode
                            ? 'App builder uses approved project lookups'
                            : 'Change servers in the + menu'
                        }
                      >
                        <Icon name="plug" size={14} /> MCP ·{' '}
                        {builderMode
                          ? 'Project lookups'
                          : activeMcpServers(servers, selection).length || 'Off'}
                      </span>
                    )}
                    {snapshot.running ? (
                      <button
                        type="button"
                        className="send"
                        aria-label="Stop generation"
                        disabled={stoppingChat === chatId || snapshot.status === 'Stopping'}
                        title="Stop generation"
                        onClick={() => void stop()}
                      >
                        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                          <rect x="1" y="1" width="12" height="12" rx="2" fill="currentColor" />
                        </svg>
                      </button>
                    ) : (
                      <button
                        className="send"
                        disabled={
                          sending ||
                          savingControls ||
                          restoring ||
                          uploading ||
                          switchingPrivacy ||
                          (!draft.trim() &&
                            !chatImages.images.length &&
                            !attached.length &&
                            !pending) ||
                          !projectId ||
                          !settings?.modelId
                        }
                        aria-label="Send message"
                      >
                        {sending ? '…' : <Icon name="up" size={20} />}
                      </button>
                    )}
                  </div>
                </form>
                <div className="composer-metrics">
                  <ContextPanel
                    metrics={snapshot.metrics}
                    settings={settings}
                    running={snapshot.running || compacting}
                    canCompact={
                      !!chatId &&
                      snapshot.messages.some((m) => m.role === 'assistant') &&
                      !!settings?.modelId
                    }
                    onCompact={() => void compact()}
                    onSettings={user?.role === 'admin' ? () => setPage('admin') : undefined}
                    settingsLabel="Model settings"
                  />
                  <Throughput
                    metrics={snapshot.metrics}
                    running={
                      snapshot.running && ['Responding', 'Thinking'].includes(snapshot.status)
                    }
                  />
                </div>
                <p className="footnote">
                  Frame can make mistakes. Review important answers and tool actions.
                </p>
              </div>
              {isNewChat && <NewChatLogo />}
            </div>
            {builderReady && (builderMode || appText) && (
              <Preview
                key={chatId}
                raw={appText}
                turn={freshTurn}
                running={snapshot.running}
                consume={() => setTurn(undefined)}
                projectId={projectId}
                chat={chatId}
                open={openApp}
              />
            )}
            {panelOpen && (
              <>
                <ConversationPanel
                  key={chatId}
                  chatId={chatId}
                  projectId={projectId}
                  snapshot={snapshot}
                  files={chatFiles}
                  documents={documents}
                  artifacts={artifacts}
                  attached={attached}
                  incognito={isIncognito}
                  onClose={() => setPanelOpen(false)}
                  onSaved={(fileId, knowledgeId) => {
                    setChatFiles((files) =>
                      files.map((f) => (f.id === fileId ? { ...f, knowledgeId } : f)),
                    );
                    void refreshDocuments();
                  }}
                  onAttach={(id) =>
                    setAttached((ids) =>
                      ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id].slice(0, 5),
                    )
                  }
                />
              </>
            )}
          </div>
        )}
      </main>
      {saveIndex !== undefined && chatId && (
        <SaveKnowledge
          key={`${chatId}-${saveIndex}`}
          projectId={projectId}
          chatId={chatId}
          index={saveIndex}
          documents={documents}
          onClose={() => setSaveIndex(undefined)}
          onSaved={refreshDocuments}
        />
      )}
    </div>
  );
}

function Settings({ onSaved, configured }: { onSaved: () => Promise<void>; configured: boolean }) {
  const [form, setForm] = useState<PublicSettings>();
  const [logo, setLogo] = useState<string>();
  const [logoVersion, setLogoVersion] = useState(0);
  const [processingLogo, setProcessingLogo] = useState(false);
  const [profile, setProfile] = useState('default');
  const [profileName, setProfileName] = useState('');
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const refreshProfiles = () =>
    api<{ id: string; name: string }[]>('/admin/model-profiles').then(setProfiles);
  const selectProfile = async (id: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = await api<PublicSettings>(
        `/admin/model-profiles/${id === 'new' ? 'default' : id}`,
      );
      setForm(
        id === 'new'
          ? { ...saved, baseUrl: '', modelId: '', hasApiKey: false, thinking: undefined }
          : saved,
      );
      setProfile(id);
      setKey('');
      setClear(false);
      setProfileName('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void refreshProfiles().catch((e) => setError(e.message));
    let active = true;
    api<PublicSettings>('/admin/model-profiles/default')
      .then((saved) => {
        if (active) setForm(saved);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const tabs = [
    'dashboard',
    'users',
    'model',
    'instructions',
    'mcp',
    'plugins',
    'skills',
    'knowledge',
    'library',
    'email',
    'scheduled',
    'departments',
    'diagnostics',
  ] as const;
  const [tab, setTab] = useState<(typeof tabs)[number]>(configured ? 'dashboard' : 'model');
  const [visited, setVisited] = useState(new Set<string>(['model']));
  const [sqlShortcut, setSqlShortcut] = useState(0);
  const selectTab = (name: (typeof tabs)[number]) => {
    setTab(name);
    setVisited((v) => new Set([...v, name]));
  };
  const [key, setKey] = useState('');
  const [clear, setClear] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!form)
    return (
      <section className="settings-panel">
        <h1>Admin Settings</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button disabled={busy} onClick={() => void selectProfile('default')}>
              Retry
            </button>
          </>
        ) : (
          <p role="status">Loading model settings…</p>
        )}
      </section>
    );
  return (
    <section className="settings-panel settings-page" data-topic={tab}>
      <h1>Admin Settings</h1>
      <p className="muted">Manage your workspace, local model, knowledge, and connected tools.</p>
      <div className="settings-layout">
        <div
          className="settings-tabs"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Settings topics"
        >
          {tabs.map((name, i) => (
            <button
              key={name}
              type="button"
              id={`tab-${name}`}
              role="tab"
              aria-selected={tab === name}
              aria-controls={`settings-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => selectTab(name)}
              onKeyDown={(e) => {
                const index =
                  e.key === 'ArrowRight' || e.key === 'ArrowDown'
                    ? (i + 1) % tabs.length
                    : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                      ? (i + tabs.length - 1) % tabs.length
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? tabs.length - 1
                          : -1;
                if (index >= 0) {
                  e.preventDefault();
                  selectTab(tabs[index]!);
                  document.getElementById(`tab-${tabs[index]}`)?.focus();
                }
              }}
            >
              {name === 'mcp'
                ? 'MCP'
                : name === 'library'
                  ? 'Knowledge Library'
                  : name[0]!.toUpperCase() + name.slice(1)}
            </button>
          ))}
        </div>
        <div className="settings-content">
          <div
            role="tabpanel"
            id="settings-dashboard"
            aria-labelledby="tab-dashboard"
            hidden={tab !== 'dashboard'}
          >
            {tab === 'dashboard' && (
              <Dashboard
                go={(topic) => {
                  if (topic === 'plugins') setSqlShortcut((n) => n + 1);
                  selectTab(topic);
                }}
              />
            )}
          </div>
          <div
            role="tabpanel"
            id="settings-departments"
            aria-labelledby="tab-departments"
            hidden={tab !== 'departments'}
          >
            {visited.has('departments') && <DepartmentAdmin />}
          </div>
          <div
            role="tabpanel"
            id="settings-diagnostics"
            aria-labelledby="tab-diagnostics"
            hidden={tab !== 'diagnostics'}
          >
            {tab === 'diagnostics' && <DiagnosticsPanel />}
          </div>
          <div
            id="settings-scheduled"
            role="tabpanel"
            aria-labelledby="tab-scheduled"
            hidden={tab !== 'scheduled'}
          >
            {visited.has('scheduled') && <ScheduledSettings />}
          </div>
          <div role="tabpanel" id="settings-mcp" aria-labelledby="tab-mcp" hidden={tab !== 'mcp'}>
            {visited.has('mcp') && <McpSettings />}
          </div>
          <div
            id="settings-users"
            role="tabpanel"
            aria-labelledby="tab-users"
            hidden={tab !== 'users'}
          >
            {visited.has('users') && <UsersSettings />}
          </div>
          <form
            hidden={!['model', 'instructions'].includes(tab)}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              setNotice('');
              try {
                const { hasApiKey: _, ...values } = form;
                const payload = {
                  ...values,
                  ...(key || clear ? { apiKey: clear ? '' : key } : {}),
                };
                if (tab === 'instructions') {
                  await api('/admin/instructions', 'PUT', {
                    instructions: form.instructions,
                    logo,
                  });
                  if (logo !== undefined) {
                    setLogo(undefined);
                    setLogoVersion((n) => n + 1);
                  }
                } else if (profile === 'new') {
                  const created = await api<{ id: string }>('/admin/model-profiles', 'POST', {
                    ...payload,
                    name: profileName,
                  });
                  await refreshProfiles();
                  window.dispatchEvent(new Event('frame-model-profiles'));
                  await selectProfile(created.id);
                } else {
                  await api('/settings?profile=' + profile, 'PUT', payload);
                  setForm({ ...form, hasApiKey: clear ? false : !!key || form.hasApiKey });
                }
                await onSaved();
                setKey('');
                setClear(false);
                setNotice('Settings saved. New tasks use this configuration.');
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset
              id="settings-model"
              role="tabpanel"
              aria-labelledby="tab-model"
              hidden={tab !== 'model'}
              disabled={tab !== 'model' || busy}
              className="settings-topic"
            >
              <div className="settings-section-heading">
                <h2>Local model</h2>
                <label>
                  Server profile
                  <select value={profile} onChange={(e) => void selectProfile(e.target.value)}>
                    <option value="default">Workspace default</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                    <option value="new">Add server profile…</option>
                  </select>
                </label>
                {profile === 'new' && (
                  <label>
                    Profile name
                    <input
                      required
                      maxLength={80}
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                    />
                  </label>
                )}
                <p>Connect Frame to your organization’s local inference endpoint.</p>
              </div>
              <label>
                Endpoint URL
                <input
                  required
                  value={form.baseUrl}
                  onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
                />
                <small>
                  Example: http://127.0.0.1:8080/v1 · localhost refers to the Frame server, not your
                  browser.
                </small>
              </label>
              <label>
                Model ID
                <input
                  required
                  placeholder="The model ID served by your endpoint"
                  value={form.modelId}
                  onChange={(e) => setForm({ ...form, modelId: e.target.value })}
                />
              </label>
              <label>
                Endpoint token (optional)
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={
                    form.hasApiKey
                      ? 'Saved token — leave blank to keep'
                      : 'No authentication token required by default'
                  }
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={clear}
                  onChange={(e) => setClear(e.target.checked)}
                />
                Remove saved endpoint token
              </label>
              <div className="settings-section-heading">
                <h2>Context & generation</h2>
                <p>Control how much the model can read, write, and retain during a conversation.</p>
              </div>
              <div className="form-row">
                <label>
                  Context window
                  <input
                    required
                    type="number"
                    min={2048}
                    max={2000000}
                    value={form.contextWindow}
                    onChange={(e) => setForm({ ...form, contextWindow: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Maximum output tokens
                  <input
                    required
                    type="number"
                    min={128}
                    max={131072}
                    value={form.maxTokens}
                    onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })}
                  />
                </label>
              </div>
              <small>
                Match the context supported per request by your model server. Model size is not
                context size.
              </small>
              <label>
                Concurrent model requests
                <input
                  type="number"
                  min={1}
                  max={32}
                  value={form.maxConcurrentRequests ?? 2}
                  onChange={(e) =>
                    setForm({ ...form, maxConcurrentRequests: Number(e.target.value) })
                  }
                />
              </label>
              <small>
                Requests above this limit wait in a queue. Choose a capacity tested with your
                server.
              </small>
              <label>
                <input
                  type="checkbox"
                  checked={form.supportsImages !== false}
                  onChange={(e) => setForm({ ...form, supportsImages: e.target.checked })}
                />
                Model supports image input
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={form.supportsTools !== false}
                  onChange={(e) => setForm({ ...form, supportsTools: e.target.checked })}
                />
                Model supports tool calling
              </label>
              <ThinkingEditor
                config={form.thinking}
                change={(thinking) => setForm({ ...form, thinking })}
              />
              <fieldset className="context-settings">
                <legend>Context management</legend>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={form.autoCompaction}
                    onChange={(e) => setForm({ ...form, autoCompaction: e.target.checked })}
                  />
                  Automatically compact older context
                </label>
                <label>
                  Compact at used percentage
                  <input
                    type="number"
                    min={50}
                    max={90}
                    required
                    value={form.compactAtPercent}
                    onChange={(e) => setForm({ ...form, compactAtPercent: Number(e.target.value) })}
                  />
                </label>
                <small>
                  Default: 75%. Frame may start earlier to reserve your output limit and template
                  headroom. Recent exchanges stay in context; older history becomes a checkpoint.
                </small>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={form.pruneToolOutputs}
                    onChange={(e) => setForm({ ...form, pruneToolOutputs: e.target.checked })}
                  />
                  Shorten older read-only tool outputs
                </label>
                <small>
                  Keeps the latest two user turns, errors, and results from tools that make changes.
                  Full results stay in conversation history.
                </small>
              </fieldset>
            </fieldset>
            <fieldset
              id="settings-instructions"
              role="tabpanel"
              aria-labelledby="tab-instructions"
              hidden={tab !== 'instructions'}
              disabled={tab !== 'instructions' || busy}
              className="settings-topic"
            >
              <div className="settings-section-heading">
                <h2>Workspace instructions</h2>
                <p>
                  Set shared guidance for every project. Project instructions add their own context.
                </p>
              </div>
              {visited.has('instructions') && (
                <LogoPicker
                  key={logoVersion}
                  value={logo}
                  change={setLogo}
                  loading={setProcessingLogo}
                />
              )}
              <label>
                Organization instructions
                <textarea
                  rows={4}
                  value={form.instructions}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                />
              </label>
            </fieldset>
            <div className="button-row settings-actions">
              <button className="primary" disabled={busy || processingLogo}>
                Save settings
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setError('');
                  setNotice('');
                  setBusy(true);
                  try {
                    if (profile === 'new') throw new Error('Save the profile before testing.');
                    const result = await api<{ models: string[]; selectedModelFound: boolean }>(
                      '/settings/test?profile=' + profile,
                      'POST',
                      {},
                    );
                    setNotice(
                      `Saved endpoint connected. Models: ${result.models.join(', ')}.${result.selectedModelFound ? '' : ' The configured model ID was not found.'} Test chat and tools separately.`,
                    );
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Test saved connection
              </button>
            </div>
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </form>
          <div
            id="settings-plugins"
            role="tabpanel"
            aria-labelledby="tab-plugins"
            hidden={tab !== 'plugins'}
          >
            {visited.has('plugins') && <PluginCatalog sqlShortcut={sqlShortcut} />}
          </div>
          <div
            id="settings-skills"
            role="tabpanel"
            aria-labelledby="tab-skills"
            hidden={tab !== 'skills'}
          >
            {visited.has('skills') && (
              <>
                <SkillsSettings />
                <DocumentTools />
              </>
            )}
          </div>
          <div
            id="settings-email"
            role="tabpanel"
            aria-labelledby="tab-email"
            hidden={tab !== 'email'}
          >
            {visited.has('email') && <EmailSettings />}
          </div>
          <div
            id="settings-library"
            role="tabpanel"
            aria-labelledby="tab-library"
            hidden={tab !== 'library'}
          >
            {visited.has('library') && <KnowledgeLibraryPanel />}
          </div>
          <div
            id="settings-knowledge"
            role="tabpanel"
            aria-labelledby="tab-knowledge"
            hidden={tab !== 'knowledge'}
          >
            {visited.has('knowledge') && <MaintenanceSettingsPanel />}
          </div>
        </div>
      </div>
    </section>
  );
}
function ProjectForm({
  project,
  thinking,
  onSaved,
}: {
  project?: Project;
  thinking?: ThinkingSettings;
  onSaved: (p: Project) => Promise<void>;
}) {
  const user = useUser();
  const [name, setName] = useState(project?.name || '');
  const [instructions, setInstructions] = useState(project?.instructions || '');
  const levels = thinking?.enabled ? thinking.levels.filter((l) => l.enabled) : [];
  const [defaultLevel, setDefaultLevel] = useState(
    levels.find((l) => l.value === project?.defaultThinkingLevel)?.value ?? '',
  );
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('general');
  const tabs = project
    ? ['general', 'knowledge', 'plugins', ...(user?.role === 'admin' ? ['skills'] : [])]
    : ['general'];
  return (
    <section className="settings-panel settings-page">
      <span className="eyebrow">{project?.name || 'GIVE YOUR WORK A HOME'}</span>
      <h1>{project ? 'Project settings' : 'New project'}</h1>
      <p className="muted">Manage your project’s instructions, knowledge, and tools.</p>
      <div className="settings-layout">
        <div
          className="settings-tabs"
          role="tablist"
          aria-orientation="vertical"
          aria-label="Project settings topics"
        >
          {tabs.map((name, i) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`project-tab-${name}`}
              aria-selected={tab === name}
              aria-controls={`project-settings-${name}`}
              tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}
              onKeyDown={(e) => {
                const next =
                  e.key === 'ArrowDown' || e.key === 'ArrowRight'
                    ? (i + 1) % tabs.length
                    : e.key === 'ArrowUp' || e.key === 'ArrowLeft'
                      ? (i + tabs.length - 1) % tabs.length
                      : e.key === 'Home'
                        ? 0
                        : e.key === 'End'
                          ? tabs.length - 1
                          : -1;
                if (next >= 0) {
                  e.preventDefault();
                  setTab(tabs[next]!);
                  document.getElementById(`project-tab-${tabs[next]}`)?.focus();
                }
              }}
            >
              {name === 'knowledge'
                ? 'Knowledge & Library'
                : name[0]!.toUpperCase() + name.slice(1)}
            </button>
          ))}
        </div>
        <div className="settings-content">
          <div
            id="project-settings-general"
            role="tabpanel"
            aria-labelledby="project-tab-general"
            hidden={tab !== 'general'}
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError('');
                setNotice('');
                setBusy(true);
                try {
                  const p = await api<Project>(
                    project ? `/projects/${project.id}` : '/projects',
                    project ? 'PUT' : 'POST',
                    {
                      name,
                      instructions,
                      defaultThinkingLevel: levels.length ? defaultLevel || null : undefined,
                    },
                  );
                  await onSaved(p);
                  setNotice('Project saved.');
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Project name
                <input
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {!!levels.length && (
                <label className="project-thinking">
                  Default thinking level
                  <select
                    aria-label="Default thinking level"
                    value={defaultLevel}
                    onChange={(e) => {
                      setDefaultLevel(e.target.value);
                      setNotice('');
                    }}
                  >
                    <option value="">Use admin setting ({selectedLevel(thinking)?.label})</option>
                    {levels.map((level) => (
                      <option key={level.value} value={level.value}>
                        {level.label}
                      </option>
                    ))}
                  </select>
                  <small>
                    Applies to new and existing chats unless you choose a level in the chat.
                    Scheduled tasks keep the admin setting.
                  </small>
                </label>
              )}
              <label>
                Project instructions
                <textarea
                  rows={10}
                  maxLength={16000}
                  placeholder="What should Frame know about this project?"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                />
              </label>
              <div className="settings-actions">
                <button className="primary" disabled={busy}>
                  {project ? 'Save project' : 'Create project'}
                </button>
                {notice && (
                  <p className="notice" role="status">
                    {notice}
                  </p>
                )}
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
              </div>
            </form>
          </div>
          {project && (
            <>
              <div
                id="project-settings-knowledge"
                role="tabpanel"
                aria-labelledby="project-tab-knowledge"
                hidden={tab !== 'knowledge'}
              >
                <DepartmentAccess key={project.id} projectId={project.id} />
                <KnowledgeLibraryPanel projectId={project.id} collapsed />
              </div>
              <div
                id="project-settings-plugins"
                role="tabpanel"
                aria-labelledby="project-tab-plugins"
                hidden={tab !== 'plugins'}
              >
                <ProjectPlugins projectId={project.id} />
                <ProjectMcp key={project.id} projectId={project.id} />
              </div>
              {user?.role === 'admin' && (
                <div
                  id="project-settings-skills"
                  role="tabpanel"
                  aria-labelledby="project-tab-skills"
                  hidden={tab !== 'skills'}
                >
                  <ProjectSkillsSettings projectId={project.id} />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <LibraryReader />
  </React.StrictMode>,
);
