import React, { useEffect, useState } from 'react';
import { api } from './api.js';
type Publication = {
  version: string;
  publishedAt: string;
  refreshedAt: string;
  count: number;
  items: number;
};
type AdminState = {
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
  const request = async (method: 'GET' | 'POST' | 'DELETE') => {
    const next = state?.publication;
    if (
      method === 'POST' &&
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
        route,
        method,
        method === 'GET' ? undefined : { projectId: source, version: next?.version ?? null },
      );
      setState(result);
      setSource(result.projects.find((p) => p.id === source)?.id || result.projects[0]?.id || '');
      if (method !== 'GET')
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
        and glossary entries. Excludes query history, results, private methods and search terms.
      </p>
      {!!state?.projects.length ? (
        <label>
          Source project
          <select value={source} onChange={(e) => setSource(e.target.value)}>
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
      <div className="button-row">
        <button className="primary" disabled={!source || busy} onClick={() => void request('POST')}>
          {state?.publication ? 'Republish snapshot' : 'Publish snapshot'}
        </button>
        {state?.publication && (
          <button disabled={busy} onClick={() => void request('DELETE')}>
            Withdraw snapshot
          </button>
        )}
      </div>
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
