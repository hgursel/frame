import { LookupFields, applyLookups, type Settings } from './Lookups.js';
import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Board } from '../../shared/AppBoard.js';
import {
  definition,
  defaults,
  type Tables,
  type Audience,
  type Design,
  type Row,
  type Scope,
} from '../../shared/apps.js';

export function RestSettings() {
  const [list, show] = useState<{ id: string; name: string; url: string; auth: string }[]>([]),
    [error, notice] = useState('');
  async function load() {
    show(await api('/admin/app-connections'));
  }
  useEffect(() => {
    void load().catch((e) => notice(e.message));
  }, []);
  return (
    <div className="app-form">
      <h2>REST APIs</h2>
      <p>
        Register fixed HTTPS GET endpoints for Apps. Store credentials in the key field only. Apps
        can share results with people who have no access to the connection.
      </p>
      {list.map((c) => (
        <div className="app-row" key={c.id}>
          <strong>{c.name}</strong>
          <small>
            {c.url} · {c.auth}
          </small>
          <button
            onClick={async () => {
              if (!confirm('Remove this endpoint? Apps using it will stop refreshing.')) return;
              try {
                await api('/admin/app-connections/' + c.id, 'DELETE');
                await load();
              } catch (e) {
                notice((e as Error).message);
              }
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <form
        className="app-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          try {
            await api('/admin/app-connections', 'POST', Object.fromEntries(new FormData(f)));
            f.reset();
            notice('');
            await load();
          } catch (e) {
            notice((e as Error).message);
          }
        }}
      >
        <label>
          Name
          <input name="name" required />
        </label>
        <label>
          Endpoint URL
          <input name="url" type="url" placeholder="https://example.org/api/records" required />
        </label>
        <label>
          Authentication
          <select name="auth">
            <option value="none">None</option>
            <option>Bearer</option>
            <option>X-API-Key</option>
          </select>
        </label>
        <label>
          API key
          <input type="password" autoComplete="new-password" name="secret" />
        </label>
        <button className="primary">Add connection</button>
      </form>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function Sharing({ access, set }: { access: Audience; set: (v: Audience) => void }) {
  const [choices, load] = useState<{
      users: { id: string; username: string; displayName: string }[];
      departments: { id: string; name: string }[];
    }>(),
    [error, warn] = useState('');
  useEffect(() => {
    void Promise.all([api<any[]>('/admin/users'), api<any[]>('/admin/departments')])
      .then(([users, departments]) =>
        load({ users: users.filter((u) => !u.disabled), departments }),
      )
      .catch((e) => warn(e.message));
  }, []);
  return (
    <div className="app-form">
      <strong>Who can open this app?</strong>
      <small>
        Viewers can access every returned row and column, including fields hidden by filters.
      </small>
      <label>
        <input
          type="checkbox"
          checked={access.everyone}
          onChange={(e) => set({ ...access, everyone: e.target.checked })}
        />{' '}
        Everyone in Frame
      </label>
      {error && <p role="alert">{error}</p>}
      {!access.everyone &&
        choices &&
        (['users', 'departments'] as const).map((group) => (
          <details key={group}>
            <summary>
              {group === 'users' ? 'Individuals' : 'Departments'} · {access[group].length}
            </summary>
            <div className="app-options">
              {choices[group].map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={access[group].includes(c.id)}
                    onChange={(e) =>
                      set({
                        ...access,
                        [group]: e.target.checked
                          ? [...access[group], c.id]
                          : access[group].filter((id) => id !== c.id),
                      })
                    }
                  />{' '}
                  {'name' in c ? c.name : c.displayName || c.username}
                </label>
              ))}
            </div>
          </details>
        ))}
      <label>
        <input
          type="checkbox"
          checked={access.refresh}
          onChange={(e) => set({ ...access, refresh: e.target.checked })}
        />{' '}
        Allow viewers to refresh shared data
      </label>
    </div>
  );
}
export function Upload({ name, save }: { name: string; save: (rows: Row[]) => void }) {
  const [status, set] = useState('');
  return (
    <label>
      {name}
      <input
        type="file"
        accept=".csv,.tsv,.json,.xlsx"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const data = new FormData();
          data.set('file', f);
          set('Reading…');
          try {
            const rows = await api<Row[]>('/admin/app-file', 'POST', data);
            save(rows);
            set(rows.length + ' rows ready');
          } catch (e) {
            set((e as Error).message);
          }
        }}
      />
      <small>{status}</small>
    </label>
  );
}
export function Preview({
  raw,
  projectId,
  chat,
  open,
}: {
  raw: string;
  projectId: string;
  chat: string;
  open: (id: string) => void;
}) {
  const [lookups, changeLookups] = useState<Settings>({});
  const [closed, close] = useState(false),
    [old, design] = useState<Design | null>(),
    [access, share] = useState<Audience>({
      everyone: false,
      departments: [],
      users: [],
      refresh: false,
    });
  const [files, upload] = useState<Tables>({}),
    [preview, load] = useState<{ raw: string; data: Tables }>(),
    [scope, set] = useState<Scope>({ search: '', filters: {} }),
    [page, tab] = useState(0);
  const [busy, work] = useState(false),
    [error, warn] = useState('');
  useEffect(() => {
    let live = true;
    void api<{ design: Design | null }>('/admin/app-design/' + chat)
      .then(({ design: d }) => {
        if (live) {
          design(d);
          if (d) share(d.access);
        }
      })
      .catch((e) => warn(e.message));
    return () => {
      live = false;
    };
  }, [chat]);
  useEffect(() => {
    close(false);
    changeLookups({});
    load(undefined);
    tab(0);
    warn('');
  }, [raw]);
  if (closed)
    return (
      <button className="app-reopen" onClick={() => close(false)}>
        Preview app
      </button>
    );
  let parsed;
  try {
    parsed = definition.safeParse(JSON.parse(raw));
  } catch {}
  const data = raw === preview?.raw ? preview.data : undefined;
  const spec = parsed?.data;
  let reviewed = spec;
  try {
    if (spec) reviewed = applyLookups(spec, lookups);
  } catch {
    // The arguments may be incomplete while typing. Test shows the specific error.
    reviewed = undefined;
  }
  async function run(publish: boolean) {
    if (!spec) return;
    work(true);
    warn('');
    try {
      const result = await api<{ data: Tables; id: string }>(
        '/admin/apps/' + (publish ? 'publish' : 'preview'),
        'POST',
        {
          spec: applyLookups(spec, lookups),
          access,
          projectId,
          chat,
          id: old?.id,
          version: old?.version ?? 0,
          files,
        },
      );
      if (publish) open(result.id);
      else {
        load({ raw, data: result.data });
        set(defaults(spec));
        tab(0);
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      work(false);
    }
  }
  return (
    <div className="app-preview app-form">
      <div className="app-row">
        <small>APP PREVIEW {old ? '· Editing v' + old.version : '· Draft'}</small>
        <span className="app-spacer" />
        <button onClick={() => close(true)}>Close</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!spec ? (
        <p role="alert">
          Ask Frame to repair the app definition.{' '}
          {parsed?.error?.issues.map((i) => i.path.join('.') + ' ' + i.message).join(', ') ||
            'Invalid JSON.'}
        </p>
      ) : (
        <>
          <h2>{spec.name}</h2>
          <p>{spec.description}</p>
          <details open={!data}>
            <summary>Review sources · {spec.sources.length}</summary>
            <pre>
              {reviewed
                ? JSON.stringify(reviewed.sources, null, 2)
                : 'Check lookup arguments for valid JSON.'}
            </pre>
          </details>
          {spec.sources.some((s) => s.type === 'mcp') && (
            <LookupFields
              projectId={projectId}
              spec={spec}
              settings={lookups}
              disabled={busy}
              onChange={(s) => {
                changeLookups(s);
                load(undefined);
                warn('');
              }}
            />
          )}
          {spec.sources
            .filter((s) => s.type === 'file')
            .map((s) => (
              <Upload
                key={s.name}
                name={s.name + (old ? ' · Optional replacement' : '')}
                save={(rows) => {
                  upload((prev) => ({ ...prev, [s.name]: rows }));
                  load(undefined);
                }}
              />
            ))}
          <button
            disabled={busy || old === undefined}
            className={data ? '' : 'primary'}
            onClick={() => run(false)}
          >
            {busy ? 'Checking…' : 'Test sources and preview'}
          </button>
          {data && (
            <>
              <Board layout={spec} data={data} scope={scope} set={set} page={page} setPage={tab} />
              {old ? (
                <p>This revision keeps current sharing permissions. Change them in Manage.</p>
              ) : (
                <Sharing access={access} set={share} />
              )}
              <button className="primary" disabled={busy} onClick={() => run(true)}>
                Publish app
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
