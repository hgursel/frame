import { Icon } from './Icon.js';
import React, { useEffect, useState } from 'react';
import {
  activeMcpServers,
  sameMcpAuth,
  type McpAuth,
  type ProjectMcpServer,
  type McpServer,
  type McpMode,
} from '../shared/mcp.js';
import { api } from './api.js';

export function ProjectMcp({ projectId }: { projectId: string }) {
  const [servers, setServers] = useState<ProjectMcpServer[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    setServers([]);
    setError('');
    api<typeof servers>(`/projects/${projectId}/mcp`)
      .then((v) => {
        if (live) setServers(v);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [projectId]);
  if (!servers.length && !error) return null;
  async function save(server: ProjectMcpServer, enabled: boolean, defaultEnabled: boolean) {
    setSaving(true);
    const updated = { ...server, enabled, defaultEnabled };
    const replace = (value: ProjectMcpServer) =>
      setServers((rows) => rows.map((row) => (row.id === server.id ? value : row)));
    replace(updated);
    try {
      await api(`/projects/${projectId}/mcp/${server.id}`, 'PUT', { enabled, defaultEnabled });
      setError('');
    } catch (e) {
      replace(server);
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="plugin-card project-mcp">
      <h2>MCP servers</h2>
      <p className="muted">
        Available servers appear in the chat menu. Only servers marked{' '}
        <strong>On by default</strong> start enabled.
      </p>
      <table aria-label="Project MCP servers">
        <thead>
          <tr>
            <th scope="col">Server</th>
            <th scope="col">Available</th>
            <th scope="col">On by default</th>
          </tr>
        </thead>
        <tbody>
          {servers.map((s) => (
            <tr key={s.id}>
              <th scope="row">{s.name}</th>
              <td>
                <input
                  type="checkbox"
                  aria-label={s.name + ' available'}
                  checked={s.enabled}
                  disabled={saving}
                  onChange={(e) => void save(s, e.target.checked, false)}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={s.name + ' on by default'}
                  checked={s.defaultEnabled}
                  disabled={saving || !s.enabled}
                  onChange={(e) => void save(s, true, e.target.checked)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <small aria-live="polite">
        {saving
          ? 'Saving…'
          : 'Changes save automatically. Scheduled tasks can use approved lookups from all available servers.'}
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
const blank = {
  name: '',
  kind: 'http' as McpServer['kind'],
  target: '',
  directory: '',
  args: [] as string[],
  enabled: false,
};
export function McpSettings() {
  const [servers, setServers] = useState<McpServer[]>([]);
  const [selected, setSelected] = useState('microsoft-learn');
  const [form, setForm] = useState(blank);
  const [args, setArgs] = useState('');
  const [auth, setAuth] = useState<McpAuth>();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const server = servers.find((s) => s.id === selected);
  const keepKey =
    !!server?.auth && server.target === form.target.trim() && sameMcpAuth(server.auth, auth);
  function select(items: McpServer[], id: string) {
    const saved = items.find((s) => s.id === id);
    const row = saved || blank;
    setAuth(saved?.auth);
    setApiKey('');
    setSelected(id);
    setForm({
      name: row.name,
      kind: row.kind,
      target: row.target,
      directory: row.directory || '',
      args: row.args,
      enabled: row.enabled,
    });
    setArgs(row.args.join('\n'));
    setError('');
    setNotice('');
  }
  const refresh = async (id: string) => {
    const items = await api<McpServer[]>('/admin/mcp');
    setServers(items);
    select(items, items.some((s) => s.id === id) ? id : (items[0]?.id ?? 'new'));
  };
  useEffect(() => {
    void refresh('microsoft-learn').catch((e) => setError(e.message));
  }, []);
  const action = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-panel mcp-settings">
      <h2>MCP servers</h2>
      <fieldset disabled={busy}>
        <label>
          Server
          <select value={selected} onChange={(e) => select(servers, e.target.value)}>
            {servers.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            ))}
            <option value="new">Add server…</option>
          </select>
        </label>
        {server && (
          <button
            className="danger-button"
            type="button"
            onClick={() =>
              void action(async () => {
                const usage = await api<{ name: string; apps: number }>(
                  '/admin/mcp/' + server.id + '/usage',
                );
                if (usage.name !== server.name)
                  throw new Error('This server changed. Reload settings before deleting it.');
                const impact = usage.apps
                  ? 'Published apps using this server: ' + usage.apps + '. '
                  : '';
                if (
                  !window.confirm(
                    'Delete “' +
                      server.name +
                      '” and its saved credentials from Frame? This removes it from every project and chat. ' +
                      impact +
                      'Affected apps keep their last data and cannot refresh until a publisher reconnects them in Manage.',
                  )
                )
                  return '';
                await api('/admin/mcp/' + server.id, 'DELETE', { name: usage.name, confirm: true });
                await refresh('');
                return 'Server deleted.';
              })
            }
          >
            Delete server
          </button>
        )}
        <details className="mcp-config" key={selected} open={!server?.tools.length}>
          <summary>Connection settings</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void action(async () => {
                const saved = await api<{ id: string }>(
                  server ? `/admin/mcp/${server.id}` : '/admin/mcp',
                  server ? 'PUT' : 'POST',
                  {
                    ...form,
                    auth: auth ?? null,
                    apiKey: auth ? apiKey || undefined : undefined,
                    directory: form.kind === 'stdio' ? form.directory || undefined : undefined,
                    args: form.kind === 'stdio' && args ? args.split('\n') : [],
                  },
                );
                setApiKey('');
                await refresh(saved.id);
                return 'Server saved.';
              });
            }}
          >
            <label>
              Name
              <input
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Transport
              <select
                value={form.kind}
                onChange={(e) => {
                  setAuth(undefined);
                  setApiKey('');
                  setForm({ ...form, kind: e.target.value as McpServer['kind'], target: '' });
                }}
              >
                <option value="http">Streamable HTTP</option>
                <option value="stdio">Local process (stdio)</option>
              </select>
            </label>
            <label>
              {form.kind === 'http' ? 'Endpoint URL' : 'Installed executable path'}
              <input
                required
                value={form.target}
                onChange={(e) => {
                  setApiKey('');
                  setForm({ ...form, target: e.target.value });
                }}
              />
            </label>
            {form.kind === 'http' && (
              <>
                <label>
                  Authentication
                  <select
                    value={auth?.type ?? 'none'}
                    onChange={(e) => {
                      setApiKey('');
                      const type = e.target.value;
                      setAuth(
                        type === 'header'
                          ? { type, header: 'X-API-Key' }
                          : type === 'bearer'
                            ? { type }
                            : undefined,
                      );
                    }}
                  >
                    <option value="none">None</option>
                    <option value="bearer">Bearer token</option>
                    <option value="header">API key in custom header</option>
                  </select>
                </label>
                {auth?.type === 'header' && (
                  <label>
                    Header name
                    <input
                      required
                      maxLength={100}
                      value={auth.header}
                      onChange={(e) => {
                        setApiKey('');
                        setAuth({ type: 'header', header: e.target.value });
                      }}
                    />
                  </label>
                )}
                {auth && (
                  <>
                    <label>
                      API key
                      <input
                        type="password"
                        autoComplete="new-password"
                        required={!keepKey}
                        maxLength={4096}
                        value={apiKey}
                        placeholder={
                          keepKey ? 'Leave blank to keep the saved key' : 'Enter API key'
                        }
                        onChange={(e) => setApiKey(e.target.value)}
                      />
                    </label>
                    <small>
                      {auth.type === 'bearer' ? 'Frame adds the Bearer prefix. ' : ''}
                      Use HTTPS to protect the key in transit.
                    </small>
                  </>
                )}
                {server?.auth && !auth && <p>Saving will remove the stored API key.</p>}
                {!!server?.tools.length && (apiKey || (server.auth && !keepKey)) && (
                  <p>
                    Changing authentication clears tool permissions. Test the saved connection and
                    review its tools again.
                  </p>
                )}
              </>
            )}
            {form.kind === 'stdio' && (
              <label>
                Read-only installation directory (optional)
                <input
                  placeholder="/opt/my-mcp-server"
                  value={form.directory}
                  onChange={(e) => setForm({ ...form, directory: e.target.value })}
                />
              </label>
            )}
            {form.kind === 'stdio' && (
              <label>
                Arguments (one per line)
                <textarea value={args} onChange={(e) => setArgs(e.target.value)} />
              </label>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              />
              Available to project owners
            </label>
            <div className="mcp-actions">
              <button className="primary">Save server</button>
              {server && (
                <button
                  type="button"
                  onClick={() =>
                    void action(async () => {
                      const found = await api<McpServer>(
                        `/admin/mcp/${server.id}/test`,
                        'POST',
                        {},
                      );
                      await refresh(server.id);
                      return `Connected. Found ${found.tools.length} tools.`;
                    })
                  }
                >
                  Test saved connection
                </button>
              )}
            </div>
          </form>
        </details>
        {server && (
          <>
            {!!server.tools.length && (
              <ToolPermissions
                key={JSON.stringify([
                  server.id,
                  ...server.tools.map((t) => [t.fingerprint, t.mode]),
                ])}
                server={server}
                save={(changes) =>
                  action(async () => {
                    await api(`/admin/mcp/${server.id}/tools`, 'PUT', changes);
                    const items = await api<McpServer[]>('/admin/mcp');
                    setServers(items);
                    return `Updated ${changes.length} tool permissions.`;
                  })
                }
              />
            )}
          </>
        )}
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function ToolPermissions({
  server,
  save,
}: {
  server: McpServer;
  save: (
    changes: Pick<McpServer['tools'][number], 'name' | 'fingerprint' | 'mode'>[],
  ) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [mode, setMode] = useState<McpMode>('off');
  const [review, setReview] = useState(false);
  const search = query.toLowerCase().trim();
  const tools = server.tools.filter((t) =>
    (t.name + ' ' + t.description).toLowerCase().includes(search),
  );
  const names = new Set(selected);
  const chosen = tools.filter((t) => names.has(t.name));
  const changes = chosen
    .filter((t) => t.mode !== mode)
    .map((t) => ({ name: t.name, fingerprint: t.fingerprint, previous: t.mode, mode }));
  const labels = { off: 'Off', lookup: 'Lookup', confirm: 'Action' };
  return (
    <section className="tool-permissions">
      <h3>Tool permissions</h3>
      <p className="muted">
        Lookup allows unattended use in schedules. Action requires confirmation for each call in
        chat.
      </p>
      <input
        type="search"
        aria-label="Search MCP tools"
        placeholder="Search tools and descriptions"
        value={query}
        disabled={review}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected([]);
        }}
      />
      <div className="bulk-actions">
        <button
          type="button"
          disabled={review || !tools.length}
          onClick={() => setSelected(tools.map((t) => t.name))}
        >
          {query ? 'Select all matches' : 'Select all'}
        </button>
        <button type="button" disabled={review || !selected.length} onClick={() => setSelected([])}>
          Deselect all
        </button>
        <span>
          {chosen.length} of {tools.length} selected
        </span>
        <select
          aria-label="Permission for selected tools"
          disabled={review}
          value={mode}
          onChange={(e) => setMode(e.target.value as McpMode)}
        >
          {(['off', 'lookup', 'confirm'] as const).map((key) => (
            <option key={key} value={key}>
              {labels[key]}
            </option>
          ))}
        </select>
        {!review && (
          <button
            type="button"
            className="primary"
            disabled={!changes.length}
            onClick={() => setReview(true)}
          >
            Review changes ({changes.length})
          </button>
        )}
      </div>
      {review ? (
        <div className="permission-review">
          <strong>
            Change {changes.length} tools on {server.name} to {labels[mode]}?
          </strong>
          {mode === 'lookup' && (
            <p role="alert">
              These tools can run without confirmation, including in scheduled tasks. Only approve
              read-only tools.
            </p>
          )}
          <ul>
            {changes.map((t) => (
              <li key={t.name}>
                {t.name} · {labels[t.previous]} → {labels[t.mode]}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setReview(false)}>
            Back
          </button>{' '}
          <button
            type="button"
            className="primary"
            onClick={async () => {
              await save(changes);
              setSelected([]);
              setReview(false);
            }}
          >
            Apply changes
          </button>
        </div>
      ) : (
        <div className="tool-rows">
          {!tools.length && <p>No matching tools.</p>}
          {tools.map((t) => (
            <article key={t.name}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={names.has(t.name)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, t.name]
                        : selected.filter((n) => n !== t.name),
                    )
                  }
                />
                {t.name}
              </label>
              <span data-mode={t.mode}>{labels[t.mode]}</span>
              <details>
                <summary>Review definition</summary>
                <p>{t.description}</p>
                <pre>{JSON.stringify(t.inputSchema, null, 2)}</pre>
              </details>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export function ChatMcp({
  servers,
  selection,
  disabled,
  change,
}: {
  servers: ProjectMcpServer[];
  selection?: string[] | null;
  disabled: boolean;
  change: (ids: string[] | null) => void;
}) {
  if (!servers.length) return null;
  const ids = servers.map((s) => s.id);
  const active = activeMcpServers(servers, selection).map((s) => s.id);
  return (
    <div className="chat-mcp">
      <label>
        <Icon name="plug" /> MCP{' '}
        <span>
          {active.length}/{ids.length}
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="MCP for this chat"
          disabled={disabled}
          checked={active.length > 0}
          onChange={(e) => {
            if (!e.target.checked) return change([]);
            const defaults = activeMcpServers(servers).map((s) => s.id);
            change(defaults.length ? defaults : ids);
          }}
        />
      </label>
      <details>
        <summary>Servers for this chat</summary>
        {servers.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={active.includes(s.id)}
              onChange={(e) => {
                const next = e.target.checked
                  ? [...active, s.id]
                  : active.filter((id) => id !== s.id);
                change(next);
              }}
            />
            {s.name}
          </label>
        ))}
        {selection && (
          <button type="button" disabled={disabled} onClick={() => change(null)}>
            Use project defaults
          </button>
        )}
      </details>
    </div>
  );
}
