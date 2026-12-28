import { LookupFields, applyLookups, type Settings, type Lookup } from './Lookups.js';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Surface } from './Surface.js';
import {
  parseDesign,
  defaults,
  type Tables,
  type Audience,
  type Design,
  type Definition,
  type View,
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
  turn,
  running,
  consume,
  projectId,
  chat,
  open,
}: {
  raw?: string;
  turn?: string;
  running: boolean;
  consume: () => void;
  projectId: string;
  chat: string;
  open: (id: string) => void;
}) {
  const [ready, markReady] = useState(false);
  const [tools, list] = useState<Lookup[]>();
  const [old, design] = useState<Design | null>();
  const [spec, select] = useState<Definition>();
  const [saved, remember] = useState<Definition>();
  const [published, cache] = useState<View>();
  const [tested, test] = useState<Tables>();
  const [files, upload] = useState<Tables>({});
  const [lookups, changeLookups] = useState<Settings>({});
  const [access, share] = useState<Audience>({
    everyone: false,
    departments: [],
    users: [],
    refresh: false,
  });
  const [page, tab] = useState(0);
  const [scope, set] = useState<Scope>({ search: '', filters: {} });
  const [closed, close] = useState(false),
    [busy, work] = useState(''),
    [error, warn] = useState(''),
    [note, report] = useState('');
  const generation = useRef(0);
  function show(next: Definition) {
    generation.current++;
    markReady(false);
    changeLookups({});
    select(next);
    test(undefined);
    work('');
    warn('');
    report('');
    tab(0);
    set(defaults(next));
    close(false);
  }
  function parse(text: string) {
    try {
      return parseDesign(text);
    } catch {
      warn(
        'Frame returned an incomplete app. Ask it for a complete JSON manifest, a line containing --- and a JavaScript body that returns HTML.',
      );
    }
  }
  useEffect(() => {
    let live = true;
    void (async () => {
      const result = await api<{ design: Design | null; draft?: Definition }>(
        '/admin/app-design/' + chat,
      );
      const d = result.design;
      const v = d ? await api<View>('/apps/' + d.id) : undefined;
      if (!live) return;
      if (v && v.version !== d?.version)
        throw new Error('The app changed. Reopen Edit to continue.');
      if (d) share(d.access);
      cache(v);
      remember(result.draft);
      const next = d?.spec ?? result.draft ?? (raw && !running ? parse(raw) : undefined);
      if (next) show(next);
      design(d);
    })().catch((e) => {
      if (live) warn(e.message);
    });
    return () => {
      live = false;
      generation.current++;
    };
  }, [chat]);
  useEffect(() => {
    if (old === undefined || !turn || !raw || running) return;
    consume();
    const next = parse(raw);
    if (!next) return;
    show(next);
    const missing = next.sources.some(
      (s) =>
        s.type === 'file' &&
        !files[s.name] &&
        !old?.spec.sources.some((o) => o.type === 'file' && o.name === s.name),
    );
    if (!missing) void run(next, false, {});
  }, [old, turn, raw, running]);
  async function run(next: Definition, publish: boolean, settings: Settings = lookups) {
    const key = ++generation.current;
    work(publish ? 'Publishing…' : 'Testing sources and checking the layout…');
    warn('');
    report('');
    if (!publish) test(undefined);
    try {
      const result = await api<{
        data: Tables;
        id: string;
        spec: Definition;
        repaired: boolean;
        codeRepaired?: boolean;
      }>('/admin/apps/' + (publish ? 'publish' : 'build'), 'POST', {
        spec: applyLookups(next, settings),
        access,
        projectId,
        chat,
        id: old?.id,
        version: old?.version ?? 0,
        files,
      });
      if (key !== generation.current) return;
      if (publish) {
        open(result.id);
        return;
      }
      show(result.spec);
      remember(result.spec);
      test(result.data);
      report(
        result.codeRepaired
          ? 'Frame repaired the application code and retested it. Review the preview before publishing.'
          : result.repaired
            ? 'Frame repaired the lookup and verified the result. Review the new source settings before publishing.'
            : 'All sources and pages passed. Review the data before publishing.',
      );
    } catch (e) {
      if (key === generation.current) warn((e as Error).message);
    } finally {
      if (key === generation.current) work('');
    }
  }
  if (closed)
    return (
      <button className="app-reopen" onClick={() => close(false)}>
        Preview app
      </button>
    );
  const current =
    !!old && spec === old.spec && !Object.keys(lookups).length && !Object.keys(files).length;
  const data = tested ?? (current ? published?.data : undefined);
  const disabled = !!busy || running || old === undefined;
  const mcp = spec?.sources.some((s) => s.type === 'mcp');
  let reviewed = spec;
  try {
    if (spec) reviewed = applyLookups(spec, lookups);
  } catch {
    reviewed = undefined;
  }
  return (
    <aside className="app-preview app-form" aria-label="App builder">
      <div className="app-row">
        <small>APP BUILDER {old ? '· v' + old.version : ''}</small>
        <span className="app-spacer" />
        {old && <button onClick={() => open(old.id)}>View app</button>}
        <button onClick={() => close(true)}>Close</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{busy}</p>}
      {!spec ? (
        <p>
          {running
            ? 'Frame is working on your app…'
            : old === undefined
              ? 'Opening your workspace…'
              : 'Describe the app in chat. Frame will check its sources and show the dashboard here.'}
        </p>
      ) : (
        <>
          <h2>{spec.name}</h2>
          {spec.description && <p>{spec.description}</p>}
          {current && !tested && (
            <small>
              Published data · {new Date(published!.updated).toLocaleString()} · Describe your
              changes in chat.
            </small>
          )}
          {current && saved && !tested && (
            <button disabled={disabled} onClick={() => show(saved)}>
              Resume saved draft
            </button>
          )}
          {note && (
            <p className="app-test-note" role="status">
              {note}
            </p>
          )}
          <div className="app-source-status">
            {(reviewed ?? spec).sources.map((s, i) => {
              const tool = s.type === 'mcp' ? tools?.find((t) => t.alias === s.alias) : undefined;
              return (
                <div key={i}>
                  <strong>{s.name}</strong> ·{' '}
                  {s.type === 'mcp' && tools
                    ? tool
                      ? tool.serverName + ' / ' + tool.name
                      : 'Lookup unavailable'
                    : s.type.toUpperCase()}{' '}
                  ·{' '}
                  {data?.[s.name]
                    ? data[s.name].length.toLocaleString() + ' rows'
                    : 'Awaiting test'}
                </div>
              );
            })}
          </div>
          {data && (
            <Surface
              onReady={markReady}
              layout={spec}
              data={data}
              scope={scope}
              set={set}
              page={page}
              setPage={tab}
            />
          )}
          <details>
            <summary>Source settings · {spec.sources.length}</summary>
            {mcp && (
              <LookupFields
                projectId={projectId}
                spec={spec}
                settings={lookups}
                onLoaded={list}
                disabled={disabled}
                onChange={(s) => {
                  changeLookups(s);
                  test(undefined);
                  warn('');
                  report('');
                }}
              />
            )}
            <pre>
              {reviewed
                ? JSON.stringify(reviewed.sources, null, 2)
                : 'Check lookup arguments for valid JSON.'}
            </pre>
          </details>
          {spec.program && (
            <details>
              <summary>Application code</summary>
              <small>
                Viewers can inspect this code. Keep credentials and private source details out of
                it.
              </small>
              <pre>{spec.program}</pre>
            </details>
          )}
          <fieldset className="app-files" disabled={disabled}>
            {spec.sources
              .filter((s) => s.type === 'file')
              .map((s) => (
                <Upload
                  key={s.name}
                  name={s.name + (old ? ' · Optional replacement' : '')}
                  save={(rows) => {
                    upload((prev) => ({ ...prev, [s.name]: rows }));
                    test(undefined);
                    warn('');
                    report('');
                  }}
                />
              ))}
          </fieldset>
          <button
            disabled={disabled}
            className={data ? '' : 'primary'}
            onClick={() => run(spec, false)}
          >
            {current && mcp && !tested ? 'Test and repair sources' : 'Test sources and preview'}
          </button>
          {tested && (
            <>
              {old ? (
                <p>This revision keeps current sharing permissions.</p>
              ) : (
                <Sharing access={access} set={share} />
              )}
              <button
                className="primary"
                disabled={disabled || (!!spec.program && !ready)}
                onClick={() => run(spec, true)}
              >
                {old ? 'Publish new version' : 'Publish app'}
              </button>
            </>
          )}
        </>
      )}
    </aside>
  );
}
