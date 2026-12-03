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
    <section className="settings-panel">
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
          <button className="primary">Save server</button>
        </form>
        {server && (
          <>
            <button
              onClick={() =>
                void action(async () => {
                  const found = await api<McpServer>(`/admin/mcp/${server.id}/test`, 'POST', {});
                  await refresh(server.id);
                  return `Connected. Found ${found.tools.length} tools.`;
                })
              }
            >
              Test saved connection
            </button>
            {!!server.tools.length && <h3>Tool permissions</h3>}
            {server.tools.map((t) => (
              <article key={t.name}>
                <label>
                  {t.name}
                  <select
                    value={t.mode}
                    onChange={(e) => {
                      const mode = e.target.value as McpMode;
                      void action(async () => {
                        await api(`/admin/mcp/${server.id}/tools`, 'PUT', {
                          name: t.name,
                          fingerprint: t.fingerprint,
                          mode,
                        });
                        await refresh(server.id);
                        return 'Tool permission saved.';
                      });
                    }}
                  >
                    <option value="off">Off</option>
                    <option value="lookup">Lookup · allow in chat and schedules</option>
                    <option value="confirm">Action · confirm each call in chat</option>
                  </select>
                </label>
                <details>
                  <summary>Review definition</summary>
                  <p>{t.description}</p>
                  <pre>{JSON.stringify(t.inputSchema, null, 2)}</pre>
                </details>
              </article>
            ))}
          </>
        )}
      </fieldset>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
