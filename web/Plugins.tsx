import { ObjectTools, Workbench } from './SqlWorkbench.js';
import { CatalogChoice, PublishSql } from './SqlPublication.js';
import { ReportsSettings } from './Reports.js';
import React, { useEffect, useState, useRef } from 'react';
import { api } from './api.js';
import { RichMarkdown } from './RichMarkdown.js';
import type {
  PublicMssqlSettings,
  SqlApproval,
  SqlResult,
  SchemaStatus,
  SchemaObject,
  NotesStatus,
  NotesPage,
} from '../shared/plugins.js';
export function PluginSettings() {
  const [form, setForm] = useState<PublicMssqlSettings>();
  const [passwords, setPasswords] = useState({ read: '', write: '' });
  const [clear, setClear] = useState({ read: false, write: false });
  const [databases, setDatabases] = useState('');
  const [procedures, setProcedures] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void api<PublicMssqlSettings>('/plugins/mssql')
      .then((v) => {
        if (live) {
          setForm(v);
          setDatabases(v.databases.join('\n'));
          setProcedures(
            v.procedures.map((p) => [p.database, p.schema, p.name].join(' | ')).join('\n'),
          );
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!form) return <p>{error || 'Loading plugins…'}</p>;
  const change = <K extends keyof PublicMssqlSettings>(key: K, value: PublicMssqlSettings[K]) =>
    setForm({ ...form, [key]: value });
  return (
    <section className="plugin-card">
      <h2>Microsoft SQL Server</h2>
      <p className="muted">Built-in plugin · SQL Authentication</p>
      <p className="muted small">
        Read-only access through the shared SQL login. Frame blocks writes and procedure execution
        for all users.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          setNotice('');
          try {
            const list = procedures
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
              .map((line) => {
                const parts = line.split('|').map((s) => s.trim());
                if (parts.length !== 3 || parts.some((s) => !s))
                  throw new Error(
                    'Enter procedures as Database | Schema | Procedure, one per line.',
                  );
                return { database: parts[0]!, schema: parts[1]!, name: parts[2]! };
              });
            const value = await api<PublicMssqlSettings>('/plugins/mssql', 'PUT', {
              ...form,
              databases: databases
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean),
              procedures: list,
              read: {
                username: form.read.username,
                ...(clear.read || passwords.read
                  ? { password: clear.read ? '' : passwords.read }
                  : {}),
              },
              write: {
                username: form.write.username,
                ...(clear.write || passwords.write
                  ? { password: clear.write ? '' : passwords.write }
                  : {}),
              },
            });
            setForm(value);
            setPasswords({ read: '', write: '' });
            setClear({ read: false, write: false });
            setRevision((n) => n + 1);
            setNotice('MSSQL settings saved. Enable the plugin separately for each project.');
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="settings-topic">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => change('enabled', e.target.checked)}
            />
            Enable MSSQL system-wide
          </label>
          <div className="form-row">
            <label>
              SQL Server host
              <input
                aria-label="SQL Server host"
                value={form.server}
                onChange={(e) => change('server', e.target.value)}
                placeholder="sql-dev.example.internal"
              />
            </label>
            <label>
              SQL Server port
              <input
                type="number"
                min="1"
                max="65535"
                value={form.port}
                onChange={(e) => change('port', Number(e.target.value))}
              />
            </label>
          </div>
          <label>
            Allowed databases
            <textarea
              aria-label="Allowed databases"
              value={databases}
              onChange={(e) => setDatabases(e.target.value)}
              placeholder="One database name per line"
            />
          </label>
          {(['read'] as const).map((kind) => (
            <fieldset key={kind} className="login-group">
              <legend>{kind === 'read' ? 'Read-only SQL login' : 'Write SQL login'}</legend>
              <label>
                Username
                <input
                  aria-label={`${kind} SQL username`}
                  autoComplete="off"
                  value={form[kind].username}
                  onChange={(e) => change(kind, { ...form[kind], username: e.target.value })}
                />
              </label>
              <label>
                Password
                <input
                  aria-label={`${kind} SQL password`}
                  type="password"
                  autoComplete="new-password"
                  value={passwords[kind]}
                  placeholder={
                    form[kind].hasPassword ? 'Saved — leave blank to keep' : 'Not configured'
                  }
                  onChange={(e) => setPasswords({ ...passwords, [kind]: e.target.value })}
                />
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={clear[kind]}
                  onChange={(e) => setClear({ ...clear, [kind]: e.target.checked })}
                />
                Remove saved {kind} password
              </label>
            </fieldset>
          ))}
          <p className="muted small">
            Use a SQL Server login restricted to SELECT and permitted metadata. Frame disables
            writes and stored procedures for all users.
          </p>
          <h3>Connection and result limits</h3>
          <p className="muted small">
            Connections are encrypted. Install your organization's CA on the Frame host for
            certificate validation.
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={form.trustServerCertificate}
              onChange={(e) => change('trustServerCertificate', e.target.checked)}
            />
            Trust server certificate without validation
          </label>
          <div className="form-row">
            <label>
              Query timeout (seconds)
              <input
                type="number"
                min="5"
                max="120"
                value={form.timeoutSeconds}
                onChange={(e) => change('timeoutSeconds', Number(e.target.value))}
              />
            </label>
            <label>
              Maximum result rows
              <input
                type="number"
                min="1"
                max="5000"
                value={form.maxRows}
                onChange={(e) => change('maxRows', Number(e.target.value))}
              />
            </label>
          </div>
          <div className="settings-actions">
            <button className="primary">Save MSSQL settings</button>
          </div>
        </fieldset>
      </form>
      <div className="button-row">
        {(['read'] as const).map((login) => (
          <button
            key={login}
            disabled={busy || !form.databases.length}
            onClick={async () => {
              setError('');
              setNotice('');
              setBusy(true);
              try {
                const results = [];
                for (const database of form.databases) {
                  const r = await api<SqlResult>('/plugins/mssql/test', 'POST', {
                    database,
                    login,
                  });
                  const row = r.rows[0];
                  const elevated = login === 'read' && row?.slice(2).some((v) => v === 1);
                  results.push(
                    `${database}: connected${elevated ? ' — WARNING: read login has elevated role membership; restrict it in SQL Server' : ''}`,
                  );
                }
                setNotice(
                  results.join('\n') + '\nConnection checks do not prove the login is read-only.',
                );
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Test saved {login} login
          </button>
        ))}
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
      <PublishSql key={revision} />
    </section>
  );
}
export function ProjectPlugins({ projectId }: { projectId: string }) {
  const [browser, setBrowser] = useState(false);
  const [browserDefault, setBrowserDefault] = useState(false);
  const [browserSystem, setBrowserSystem] = useState(false);
  const [excel, setExcel] = useState(false);
  const [reports, setReports] = useState(false);
  const [reportsSystem, setReportsSystem] = useState(false);
  const [charts, setCharts] = useState(false);
  const [chartsSystem, setChartsSystem] = useState(false);
  const [savedSql, setSavedSql] = useState(false);
  const [savedVersion, setSavedVersion] = useState(0);
  const [enabled, setEnabled] = useState(false),
    [system, setSystem] = useState(false),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  useEffect(() => {
    let live = true;
    void api<{
      browser: boolean;
      browserDefault: boolean;
      browserSystemEnabled: boolean;
      excel: boolean;
      mssql: boolean;
      systemEnabled: boolean;
      charts: boolean;
      chartsSystemEnabled: boolean;
      reports: boolean;
      reportsSystemEnabled: boolean;
    }>(`/projects/${projectId}/plugins`)
      .then((v) => {
        if (live) {
          setBrowser(v.browser);
          setBrowserDefault(v.browserDefault);
          setBrowserSystem(v.browserSystemEnabled);
          setExcel(v.excel);
          setEnabled(v.mssql);
          setSavedSql(v.mssql && v.systemEnabled);
          setSystem(v.systemEnabled);
          setCharts(v.charts);
          setReports(v.reports);
          setReportsSystem(v.reportsSystemEnabled);
          setChartsSystem(v.chartsSystemEnabled);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [projectId]);
  return (
    <section className="plugin-card">
      <h2>Project plugins</h2>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={browser}
          disabled={!loaded || busy}
          onChange={(e) => setBrowser(e.target.checked)}
        />
        Frame for Browser · Available in this project
      </label>
      {browser && (
        <label className="checkbox">
          <input
            type="checkbox"
            disabled={!loaded || busy}
            checked={browserDefault}
            onChange={(e) => setBrowserDefault(e.target.checked)}
          />{' '}
          Enable Browser by default
        </label>
      )}
      <p className="muted small">
        Use a dedicated Chrome window from the chat’s + menu.{' '}
        {browserSystem
          ? 'Browser is enabled system-wide.'
          : 'An administrator must enable Browser first.'}
      </p>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={excel}
          disabled={!loaded || busy}
          onChange={(e) => setExcel(e.target.checked)}
        />
        Frame for Excel
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          aria-label="Enable Reports for this project"
          disabled={!loaded || busy}
          checked={reports}
          onChange={(e) => setReports(e.target.checked)}
        />
        Reports
      </label>
      <p className="muted small">
        Branded PDF reports with conversation charts and tables.{' '}
        {reportsSystem
          ? 'Reports is enabled system-wide.'
          : 'An administrator must enable Reports first.'}
      </p>
      <details>
        <summary>Customize report design</summary>
        <ReportsSettings projectId={projectId} />
      </details>
      <label className="checkbox">
        <input
          type="checkbox"
          aria-label="Enable Charts for this project"
          disabled={!loaded || busy}
          checked={charts}
          onChange={(e) => setCharts(e.target.checked)}
        />
        Charts
      </label>
      <p className="muted small">
        Charts from SQL results, CSV files, and Markdown tables, only when you ask.{' '}
        {chartsSystem
          ? 'Charts is enabled system-wide.'
          : 'An administrator must enable Charts first.'}
      </p>
      <label className="checkbox">
        <input
          type="checkbox"
          aria-label="Enable MSSQL for this project"
          disabled={!loaded || busy}
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Microsoft SQL Server
      </label>
      <p className="muted small">
        Uses system database and operation permissions.{' '}
        {system
          ? 'MSSQL is enabled system-wide.'
          : 'An administrator must configure and enable MSSQL first.'}
      </p>
      <div className="settings-actions">
        <button
          disabled={!loaded || busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              await api(`/projects/${projectId}/plugins`, 'PUT', {
                browser,
                browserDefault,
                excel,
                mssql: enabled,
                charts,
                reports,
              });
              setSavedSql(enabled && system);
              setNotice('Project plugins saved.');
              setSavedVersion((v) => v + 1);
            } catch (e) {
              setError((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Save project plugins
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {savedSql && (
        <CatalogChoice key={`${projectId}-${savedVersion}`} projectId={projectId}>
          {(shared) => (
            <>
              <SchemaPanel projectId={projectId} shared={shared} />
              <SqlGeneratedKnowledge projectId={projectId} shared={shared} />
              <Workbench root={'/projects/' + projectId + '/mssql/'} shared={shared} />
            </>
          )}
        </CatalogChoice>
      )}
    </section>
  );
}
export function SqlKnowledge({ projectId }: { projectId: string }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    void api<{ mssql: boolean; systemEnabled: boolean }>(`/projects/${projectId}/plugins`)
      .then((v) => {
        if (live) setEnabled(v.mssql && v.systemEnabled);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [projectId]);
  return enabled ? (
    <CatalogChoice projectId={projectId} key={projectId}>
      {(shared) => <SchemaPanel projectId={projectId} shared={shared} />}
    </CatalogChoice>
  ) : null;
}
function SchemaPanel({ projectId, shared }: { projectId: string; shared: boolean }) {
  const [status, setStatus] = useState<SchemaStatus>(),
    [query, setQuery] = useState(''),
    [offset, setOffset] = useState(0),
    [objects, setObjects] = useState<SchemaObject[]>([]),
    [total, setTotal] = useState(0),
    [selected, setSelected] = useState<SchemaObject>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const selectedRequest = useRef(0);
  useEffect(
    () => () => {
      selectedRequest.current++;
    },
    [projectId],
  );
  const refresh = async () =>
    setStatus(await api<SchemaStatus>(`/projects/${projectId}/mssql/schema/status`));
  useEffect(() => {
    let live = true;
    const poll = () =>
      void api<SchemaStatus>(`/projects/${projectId}/mssql/schema/status`)
        .then((v) => {
          if (live) setStatus(v);
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [projectId]);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void api<{ objects: SchemaObject[]; total: number }>(
        `/projects/${projectId}/mssql/schema?q=${encodeURIComponent(query)}&offset=${offset}`,
      )
        .then((v) => {
          if (live) {
            setObjects(v.objects);
            setTotal(v.total);
            setError('');
          }
        })
        .catch((e) => {
          if (live) setError(e.message);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [projectId, query, offset, status?.at, status?.state]);
  const startRefresh = async (incremental: boolean) => {
    setBusy(true);
    setError('');
    setSelected(undefined);
    selectedRequest.current++;
    try {
      await api('/projects/' + projectId + '/mssql/schema', 'POST', { incremental });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const reviewNote = async (accept: boolean) => {
    if (!selected) return;
    const n = ++selectedRequest.current;
    setError('');
    try {
      await api(`/projects/${projectId}/mssql/notes/decide`, 'POST', {
        database: selected.database,
        schema: selected.schema,
        name: selected.name,
        accept,
        version: selected.noteVersion,
      });
      if (n !== selectedRequest.current) return;
      const value = await api<SchemaObject>(
        `/projects/${projectId}/mssql/schema/objects/${selected.id}`,
      );
      if (n === selectedRequest.current) setSelected(value);
    } catch (error) {
      if (n === selectedRequest.current) setError((error as Error).message);
    }
  };
  return (
    <details className="sql-knowledge">
      <summary>
        SQL schema knowledge {status ? `· ${status.count} objects · ${status.state}` : ''}
      </summary>
      <p className="muted small">
        Tables, views, keys, relationships, indexes and procedure parameters from the SQL Server
        catalog.
      </p>
      {status?.progress && (
        <p role="status">
          {status.state === 'ready' ? 'Completed' : status.progress}
          {status.state === 'ready' && status.at
            ? ` · ${new Date(status.at).toLocaleString()}`
            : ''}
        </p>
      )}
      {status?.at && (
        <p className="muted small">
          Last completed refresh: {new Date(status.at).toLocaleString()}
        </p>
      )}
      {status?.error && <p className="error">{status.error}</p>}
      {status?.state === 'stale' && (
        <p className="notice">Schema may have changed. Refresh before relying on it.</p>
      )}
      <div className="button-row">
        {!shared && (
          <button
            disabled={busy || status?.state === 'running'}
            onClick={() => void startRefresh(false)}
          >
            {status?.count ? 'Refresh schema' : 'Initialize database knowledge'}
          </button>
        )}
        {!shared && !!status?.count && status.state !== 'stale' && (
          <button
            disabled={busy || status.state === 'running'}
            onClick={() => void startRefresh(true)}
          >
            Refresh changed objects
          </button>
        )}
        {!shared && status?.state === 'running' && (
          <button
            onClick={() =>
              void api(`/projects/${projectId}/mssql/schema/cancel`, 'POST', {})
                .then(refresh)
                .catch((e) => setError(e.message))
            }
          >
            Cancel schema refresh
          </button>
        )}
        <a href={`/api/projects/${projectId}/mssql/schema/export`}>Export schema as OKF</a>
      </div>
      <input
        aria-label="Search SQL schema knowledge"
        placeholder="Search tables, columns, or relationships…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOffset(0);
        }}
      />
      <p className="muted small">
        {total} matching objects{query ? ', most relevant first' : ', most prominent first'}
      </p>
      <div className="schema-results">
        {objects.map((o) => (
          <button
            key={o.id}
            onClick={async () => {
              const n = ++selectedRequest.current;
              try {
                const value = await api<SchemaObject>(
                  `/projects/${projectId}/mssql/schema/objects/${o.id}`,
                );
                if (n === selectedRequest.current) setSelected(value);
              } catch (e) {
                if (n === selectedRequest.current) setError((e as Error).message);
              }
            }}
          >
            {o.database}.{o.schema}.{o.name}
            <small>{o.summary || o.kind}</small>
          </button>
        ))}
      </div>
      <div className="button-row">
        <button disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 20))}>
          Previous objects
        </button>
        <button disabled={offset + 20 >= total} onClick={() => setOffset(offset + 20)}>
          Next objects
        </button>
      </div>
      {selected && (
        <section className="schema-preview">
          <h3>
            {selected.database}.{selected.schema}.{selected.name}
          </h3>
          {selected.obsolete && <p>Obsolete or no longer visible.</p>}
          {!selected.obsolete && (
            <ObjectTools
              key={selected.id}
              root={'/projects/' + projectId + '/mssql/'}
              doc={selected}
              shared={shared}
              reload={async () => {
                const n = ++selectedRequest.current;
                const doc = await api<SchemaObject>(
                  '/projects/' + projectId + '/mssql/schema/objects/' + selected.id,
                );
                if (n === selectedRequest.current) setSelected(doc);
              }}
            />
          )}
          <RichMarkdown text={selected.text} />
          {!shared && selected.text.includes('## Notes') && (
            <div className="button-row">
              <button onClick={() => void reviewNote(true)}>Mark note reviewed</button>
              <button onClick={() => void reviewNote(false)}>Reject note</button>
            </div>
          )}
        </section>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </details>
  );
}
function SqlGeneratedKnowledge({
  projectId,
  shared = false,
}: {
  projectId: string;
  shared?: boolean;
}) {
  const [status, setStatus] = useState<NotesStatus>(),
    [pages, setPages] = useState<NotesPage[]>([]),
    [gaps, setGaps] = useState<{ term: string; seen: number; resolved?: string }[]>([]),
    [query, setQuery] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const poll = () =>
      void api<NotesStatus>(`/projects/${projectId}/mssql/notes/status`)
        .then((v) => live && setStatus(v))
        .catch(() => {});
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [projectId]);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void api<{ pages: NotesPage[] }>(
        `/projects/${projectId}/mssql/notes/pages?q=${encodeURIComponent(query)}`,
      )
        .then((v) => live && setPages(v.pages))
        .catch((e) => live && setError(e.message));
      void api<{ gaps: typeof gaps }>(`/projects/${projectId}/mssql/notes/gaps`)
        .then((v) => live && setGaps(v.gaps))
        .catch(() => {});
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [projectId, query, status?.at, status?.state]);
  return (
    <details className="sql-knowledge">
      <summary>
        Generated database knowledge {status ? `· ${status.count} items · ${status.state}` : ''}
      </summary>
      <p className="muted small">
        The local model explains objects, subject areas and recurring terms from catalog metadata.
        Verify interpretations against the schema. Reusable query methods stay private to this
        project.
      </p>
      {status?.progress && (
        <p role="status">
          {status.state === 'ready' ? 'Completed' : status.progress}
          {status.state === 'ready' && status.at
            ? ` · ${new Date(status.at).toLocaleString()}`
            : ''}
        </p>
      )}
      {status?.error && <p className="error">{status.error}</p>}
      <div className="button-row">
        {!shared && (
          <button
            disabled={busy || status?.state === 'running'}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await api(`/projects/${projectId}/mssql/notes`, 'POST', {});
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {status?.count ? 'Update generated knowledge' : 'Generate database knowledge'}
          </button>
        )}
        {!shared && status?.state === 'running' && (
          <button
            onClick={() =>
              void api(`/projects/${projectId}/mssql/notes/cancel`, 'POST', {}).catch((e) =>
                setError(e.message),
              )
            }
          >
            Cancel
          </button>
        )}
      </div>
      <input
        aria-label="Search generated database knowledge"
        placeholder="Search subject areas, glossary, recipes…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="schema-results">
        {pages.map((p) => (
          <article key={p.id}>
            <h4>
              {p.title} <small>{p.kind}</small>
            </h4>
            <RichMarkdown text={p.body} />
          </article>
        ))}
      </div>
      {!!gaps.length && (
        <p className="muted small">
          Searches that found nothing:{' '}
          {gaps
            .map((g) => `${g.term}${g.resolved ? ` → ${g.resolved}` : ''} (${g.seen})`)
            .join(', ')}
        </p>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </details>
  );
}
export function SqlApprovalCard({ approval, chatId }: { approval: SqlApproval; chatId: string }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="sql-approval" aria-label="SQL change approval">
      <h3>
        Approve SQL{' '}
        {approval.kind === 'procedure'
          ? 'procedure'
          : approval.kind === 'schema'
            ? 'schema change'
            : 'data change'}
        ?
      </h3>
      <p>
        Database: <strong>{approval.database}</strong> · Write login
      </p>
      <pre>{approval.sql}</pre>
      {!!approval.parameters.length && <pre>{JSON.stringify(approval.parameters, null, 2)}</pre>}
      <p className="muted small">
        Approval applies once to this exact request. Procedures can change data internally.
        Cancelling an executing change may leave an uncertain outcome; verify before retrying.
      </p>
      <div className="button-row">
        {[false, true].map((approve) => (
          <button
            key={String(approve)}
            disabled={busy || Date.now() >= approval.expiresAt}
            className={approve ? 'danger-button' : ''}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                await api(`/conversations/${chatId}/sql-approvals/${approval.id}`, 'POST', {
                  runId: approval.runId,
                  approve,
                });
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {approve ? 'Approve SQL change' : 'Deny SQL change'}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </section>
  );
}
export function SqlResultTable({ result, chatId }: { result: SqlResult; chatId: string }) {
  return (
    <div className="sql-result">
      <p>
        {result.affected} affected rows{result.truncated ? ' · Result limit reached' : ''}
      </p>
      <div className="markdown-table">
        <table>
          <thead>
            <tr>
              {result.columns.map((c, i) => (
                <th key={i}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v == null ? 'NULL' : String(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Bounded preview. CSV contains the returned rows up to the configured limit.
      </p>
      {result.chartNotice && <p className="notice">{result.chartNotice}</p>}
      {result.artifactNotice && <p className="notice">{result.artifactNotice}</p>}
      {result.csv && (
        <a href={`/api/conversations/${chatId}/artifacts/${encodeURIComponent(result.csv)}`}>
          Download SQL results CSV
        </a>
      )}
    </div>
  );
}
