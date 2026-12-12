import { Icon } from './Icon.js';
import React, { useEffect, useState } from 'react';
import type { McpServer, McpMode } from '../shared/mcp.js';
import { api } from './api.js';

export function ProjectMcp({ projectId }: { projectId: string }) {
  const [servers, setServers] = useState<{ id: string; name: string; enabled: boolean }[]>([]);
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
  return (
    <section>
      <h3>MCP servers</h3>
      {servers.map((s) => (
        <label className="check" key={s.id}>
          <input
            type="checkbox"
            checked={s.enabled}
            disabled={saving}
            onChange={async (e) => {
              const enabled = e.target.checked;
              setSaving(true);
              setServers((v) => v.map((row) => (row.id === s.id ? { ...row, enabled } : row)));
              try {
                await api(`/projects/${projectId}/mcp/${s.id}`, 'PUT', { enabled });
                setError('');
              } catch (e) {
                setServers((v) => v.map((row) => (row.id === s.id ? s : row)));
                setError((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          />
          {s.name}
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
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
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const server = servers.find((s) => s.id === selected);
  function select(items: McpServer[], id: string) {
    const row = items.find((s) => s.id === id) || blank;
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
    select(items, id);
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
                    directory: form.kind === 'stdio' ? form.directory || undefined : undefined,
                    args: form.kind === 'stdio' && args ? args.split('\n') : [],
                  },
                );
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
                onChange={(e) =>
                  setForm({ ...form, kind: e.target.value as McpServer['kind'], target: '' })
                }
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
                onChange={(e) => setForm({ ...form, target: e.target.value })}
              />
            </label>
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

export type ChatServer = { id: string; name: string; enabled: boolean };
export function ChatMcp({
  servers,
  selection,
  disabled,
  change,
}: {
  servers: ChatServer[];
  selection?: string[] | null;
  disabled: boolean;
  change: (ids: string[] | null) => void;
}) {
  if (!servers.length) return null;
  const ids = servers.map((s) => s.id);
  const active = ids.filter((id) => !selection || selection.includes(id));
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
          onChange={(e) => change(e.target.checked ? null : [])}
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
                change(next.length === ids.length ? null : next);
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
