import React, { useState, useEffect } from 'react';
import { api } from './api.js';
import type { Runner } from '../server/runner.js';
type Snapshot = ReturnType<Runner['diagnosticsSnapshot']>;
const time = (n: number | null) =>
  n == null ? '—' : n < 1000 ? Math.round(n) + ' ms' : (n / 1000).toFixed(1) + ' s';
export function DiagnosticsPanel() {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    setError('');
    try {
      setSnapshot(await api<Snapshot>('/admin/diagnostics'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <section className="org-panel">
      <span className="settings-eyebrow">Local inference</span>
      <div className="org-row">
        <h2>Diagnostics</h2>
        <button type="button" onClick={() => void load()} disabled={busy}>
          Refresh
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {snapshot && (
        <>
          <div className="org-row">
            <strong>
              {snapshot.active} active request{snapshot.active === 1 ? '' : 's'}
            </strong>
            <span>{snapshot.waiting} queued</span>
          </div>
          <p className="muted">
            Last 500 finished runs since {new Date(snapshot.since).toLocaleString()}. History
            excludes incognito, prompts, results and tool inputs. Counts above include all live
            requests.
          </p>
          {!snapshot.profiles.length && (
            <div className="org-card">
              Send a message in a saved chat, then refresh to see performance by model.
            </div>
          )}
          {snapshot.profiles.map((p) => (
            <section className="org-card" key={JSON.stringify([p.profile, p.model])}>
              <span className="settings-eyebrow">{p.profile}</span>
              <h3>{p.model}</h3>
              <p>
                {p.runs} run{p.runs === 1 ? '' : 's'} · {p.requests} model request
                {p.requests === 1 ? '' : 's'} · {p.scheduled} scheduled · {p.failed} failed or
                interrupted · {p.stopped} stopped
              </p>
              <dl className="org-metrics">
                {Object.entries({
                  'First text · p95': time(p.firstText),
                  'Queue · p95': time(p.queue),
                  'Run time · p95': time(p.duration),
                  'Context · p95': p.context == null ? '—' : Math.round(p.context) + '%',
                  'Tokens/s · mean': p.speed?.toFixed(1) ?? '—',
                  'SQL queries': p.sql,
                  'MCP calls': p.mcp,
                  'PDF requests': p.reports,
                  'Tool errors': p.toolErrors,
                }).map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <p className="muted">
            95% of measured runs were at or below each p95 value. First text includes queueing and
            earlier tool work. Queue totals all model waits per run. Speed uses the last generation
            and may be estimated. Tool errors cover rejected SQL, MCP and PDF calls.
          </p>
        </>
      )}
    </section>
  );
}
