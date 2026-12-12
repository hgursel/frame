import React, { useEffect, useState } from 'react';
import { Differences, type Changes } from './SqlWorkbench.js';
import { api } from './api.js';
type Publication = {
  version: string;
  publishedAt: string;
  refreshedAt: string;
  count: number;
  items: number;
};
type AdminState = {
  history: Publication[];
  monitor: {
    hours: number;
    running: boolean;
    next?: number;
    notice?: Changes & { at: number; status: string };
  };
  publication?: Publication;
  projects: { id: string; name: string; count: number; at: string }[];
};
type Selection = { publication?: Publication; local: boolean; usingShared: boolean };
function Summary({ value }: { value: Publication }) {
  return (
    <p className="muted small">
      {value.count.toLocaleString()} objects · {value.items.toLocaleString()} generated items ·
      Published {new Date(value.publishedAt).toLocaleString()}
      <br />
      Catalog refreshed {new Date(value.refreshedAt).toLocaleString()}
    </p>
  );
}
export function PublishSql() {
  const route = '/plugins/mssql/publication';
  const [state, setState] = useState<AdminState>();
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, show] = useState<Changes & { revision: string; unchanged: number }>();
  const request = async (method: 'GET' | 'POST' | 'DELETE' | 'PUT', path = '', body?: unknown) => {
    const next = state?.publication;
    if (
      method === 'POST' &&
      !path &&
      !confirm(
        'Publish this snapshot to every MSSQL-enabled project using this connection, including future users? It includes unreviewed model notes and replaces any previous publication.',
      )
    )
      return;
    if (
      method === 'DELETE' &&
      !confirm('Withdraw shared knowledge? Projects will fall back to their own catalog, if any.')
    )
      return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await api<AdminState>(
        route + path,
        method,
        body ??
          (method === 'GET'
            ? undefined
            : { projectId: source, version: next?.version ?? null, revision: preview?.revision }),
      );
      setState(result);
      setSource(result.projects.find((p) => p.id === source)?.id || result.projects[0]?.id || '');
      show(undefined);
      if (path === '/restore') setNotice('Snapshot restored.');
      if (path === '/schedule') setNotice('Check schedule saved.');
      if (method !== 'GET' && !path)
        setNotice(
          method === 'POST' ? 'Shared SQL knowledge published.' : 'Shared SQL knowledge withdrawn.',
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void request('GET');
  }, []);
  const monitor = state?.monitor;
  const noticeData = monitor?.notice;
  useEffect(() => {
    if (!state?.monitor.running) return;
    const t = setTimeout(() => void request('GET'), 1800);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <section className="sql-publication" aria-label="Shared SQL knowledge">
      <div className="directory-head">
        <h3>Shared SQL knowledge</h3>
        <button disabled={busy} onClick={() => void request('GET')}>
          Refresh list
        </button>
      </div>
      {state?.publication ? (
        <Summary value={state.publication} />
      ) : (
        <p className="muted small">No published catalog for this connection.</p>
      )}
      <p>
        Publish a read-only snapshot from one of your projects. Every MSSQL-enabled project without
        a local catalog will use it automatically. Existing local catalogs stay in place.
      </p>
      <p className="muted small">
        Includes schema details, current object notes (including unreviewed notes), subject areas
        glossary entries and human descriptions. Excludes query history, results, private methods
        and search terms.
      </p>
      {!!state?.projects.length ? (
        <label>
          Source project
          <select
            value={source}
            disabled={busy}
            onChange={(e) => {
              setSource(e.target.value);
              show(undefined);
            }}
          >
            {state.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.count.toLocaleString()} objects ·{' '}
                {new Date(p.at).toLocaleDateString()}
              </option>
            ))}
          </select>
        </label>
      ) : (
        state && (
          <p className="muted">
            Initialize a catalog in one of your projects under Project settings → Plugins, then
            refresh this list.
          </p>
        )
      )}
      {source && (
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            setNotice('');
            try {
              show(await api(route + '/preview', 'POST', { projectId: source }));
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Preview changes
        </button>
      )}
      {preview && (
        <>
          <h4>Snapshot differences · {preview.unchanged} unchanged entries</h4>
          <Differences value={preview} />
        </>
      )}
      <div className="button-row">
        <button
          className="primary"
          disabled={!source || busy || (!!state?.publication && !preview)}
          onClick={() => void request('POST')}
        >
          {state?.publication ? 'Republish snapshot' : 'Publish snapshot'}
        </button>
        {state?.publication && (
          <button disabled={busy} onClick={() => void request('DELETE')}>
            Withdraw snapshot
          </button>
        )}
      </div>
      {monitor && (state?.publication || !!monitor.hours) && (
        <section className="data-card">
          <h3>Schema monitoring</h3>
          <p>
            Compare the published schema with live catalog definitions. Changes and failures appear
            on the admin dashboard. Checks leave the snapshot untouched.
          </p>
          <label>
            Check interval
            <select
              disabled={busy || monitor.running}
              value={monitor.hours}
              onChange={(e) => void request('PUT', '/schedule', { hours: Number(e.target.value) })}
            >
              <option value={0}>Off</option>
              <option value={6}>Every 6 hours</option>
              <option value={24}>Daily</option>
              <option value={168}>Weekly</option>
            </select>
          </label>
          {monitor.next && (
            <small>Next check when idle · {new Date(monitor.next).toLocaleString()}</small>
          )}
          {state?.publication && (
            <button
              disabled={busy || monitor.running}
              onClick={() => void request('POST', '/check', {})}
            >
              {monitor.running ? 'Checking…' : 'Check now'}
            </button>
          )}
          {noticeData && (
            <p>
              Last check · {new Date(noticeData.at).toLocaleString()} · {noticeData.status}
            </p>
          )}
          {noticeData?.status === 'changed' && <Differences value={noticeData} />}
        </section>
      )}
      {!!state?.history.length && (
        <details className="sql-toolbox">
          <summary>Publication history ({state.history.length})</summary>
          <p>
            Up to three prior snapshots are retained on this connection. Restoring a version makes
            it available to all shared projects.
          </p>
          {state.history.map((item) => (
            <div className="directory-head" key={item.version}>
              <span>
                {new Date(item.publishedAt).toLocaleString()} · {item.count} objects ·{' '}
                {item.version.slice(0, 8)}
              </span>
              <button
                disabled={busy}
                onClick={() => {
                  if (confirm('Restore this snapshot for all projects using shared SQL knowledge?'))
                    void request('POST', '/restore', {
                      version: state.publication?.version ?? null,
                      restore: item.version,
                    });
                }}
              >
                Restore snapshot
              </button>
            </div>
          ))}
        </details>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

export function CatalogChoice({
  projectId,
  children,
}: {
  projectId: string;
  children: (shared: boolean) => React.ReactNode;
}) {
  const [state, setState] = useState<Selection>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const route = '/projects/' + projectId + '/mssql/catalog';
  useEffect(() => {
    if (busy) return;
    let live = true;
    const load = () =>
      void api<Selection>(route)
        .then((s) => {
          if (live) {
            setState(s);
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [route, busy]);
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      setState(await api(route, 'PUT', { shared: !state?.usingShared }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {state?.publication && (
        <section className="sql-publication">
          <h3>
            {state.usingShared ? 'Shared SQL knowledge · Read-only' : 'Project SQL knowledge'}
          </h3>
          <Summary value={state.publication} />
          <p>
            {state.usingShared
              ? 'This project uses the administrator’s snapshot. No initialization or generation is needed.'
              : 'Shared SQL knowledge is available. Switching preserves your local catalog.'}
          </p>
          <button disabled={busy} onClick={() => void toggle()}>
            {state.usingShared ? 'Use project catalog' : 'Use shared catalog'}
          </button>
        </section>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {state && (
        <React.Fragment key={state.usingShared ? state.publication?.version : 'project'}>
          {children(state.usingShared)}
        </React.Fragment>
      )}
    </>
  );
}
