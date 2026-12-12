import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import type { dashboard } from '../server/dashboard.js';
type Stats = ReturnType<typeof dashboard>;
export function Dashboard({ go }: { go: (tab: 'diagnostics' | 'plugins' | 'users') => void }) {
  const [stats, set] = useState<Stats>();
  const [error, fail] = useState('');
  const [busy, loading] = useState(false);
  const [focus, select] = useState(6);
  const load = async () => {
    loading(true);
    try {
      set(await api<Stats>('/admin/dashboard'));
      fail('');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      loading(false);
    }
  };
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (!document.hidden) void load();
    }, 60000);
    return () => clearInterval(t);
  }, []);
  if (!stats) return <p role="status">{error || 'Loading workspace activity…'}</p>;
  const { diagnostics, usage, notice } = stats;
  const current = usage[focus]!;
  const max = Math.max(1, ...usage.map((r) => r.total));
  const runs = usage.reduce((sum, r) => sum + r.total, 0);
  const failed = usage.reduce((sum, r) => sum + r.failed, 0);
  const date = (n: number, short = false) =>
    new Date(n).toLocaleDateString(
      'en-US',
      short
        ? { weekday: 'short', timeZone: 'UTC' }
        : { month: 'short', day: 'numeric', timeZone: 'UTC' },
    );
  return (
    <div className="workspace-dashboard">
      <div className="directory-head">
        <div>
          <h2>Workspace overview</h2>
          <small>Updated {new Date(stats.at).toLocaleTimeString()} · Refreshes every minute</small>
        </div>
        <button disabled={busy} onClick={load}>
          Refresh
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && notice.status !== 'current' && (
        <div className="sql-alert" role="status">
          <strong>
            {notice.status === 'changed' ? 'The SQL schema has changed' : 'SQL schema check failed'}
          </strong>
          <p>
            {notice.status === 'changed'
              ? notice.added.count +
                ' added · ' +
                notice.changed.count +
                ' changed · ' +
                notice.removed.count +
                ' removed. Review the source before republishing.'
              : 'Check the saved connection and metadata permissions.'}
          </p>
          <button onClick={() => go('plugins')}>Open MSSQL settings</button>
        </div>
      )}
      <div className="metric-grid">
        {[
          ['Active users', stats.active + ' / ' + stats.enabled, '7 days / enabled accounts'],
          ['Saved runs', runs, 'Last seven days'],
          ['Failed runs', failed, 'Includes interruptions'],
          ['Projects', stats.projects, stats.documents + ' documents'],
        ].map(([label, value, detail]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            <small>{detail}</small>
          </div>
        ))}
      </div>
      <section className="data-card">
        <div className="directory-head">
          <h3>Workspace activity</h3>
          <small>
            {date(usage[0]!.day)} – {date(usage[6]!.day)} · UTC
          </small>
        </div>
        <div className="usage-bars">
          {usage.map((r, i) => (
            <button
              key={i}
              aria-pressed={i === focus}
              aria-label={date(r.day) + ', ' + r.total + ' runs'}
              onClick={() => select(i)}
            >
              <b>{r.total}</b>
              <i style={{ height: Math.max(2, (90 * r.total) / max) }} />
              <span>{date(r.day, true)}</span>
            </button>
          ))}
        </div>
        <p aria-live="polite">
          <strong>{date(current.day)}</strong> · {current.completed} completed · {current.failed}{' '}
          failed or interrupted · {current.total - current.completed - current.failed} other
        </p>
        <small>Saved runs include scheduled tasks. Incognito activity is excluded.</small>
      </section>
      <div className="health-cards">
        <section className="data-card">
          <h3>Model activity</h3>
          <p>
            <strong>{diagnostics.active}</strong> active requests ·{' '}
            <strong>{diagnostics.waiting}</strong> queued
          </p>
          {diagnostics.profiles.slice(0, 3).map((p) => (
            <p key={JSON.stringify([p.profile, p.model])}>
              {p.model} · {p.speed == null ? 'No speed sample' : p.speed.toFixed(1) + ' tokens/s'} ·{' '}
              {p.failed} failed
            </p>
          ))}
          <small>Last 500 saved runs since restart</small>
          <button onClick={() => go('diagnostics')}>View diagnostics</button>
        </section>
        <section className="data-card">
          <h3>Shared SQL knowledge</h3>
          <p>
            {stats.published
              ? stats.published.count.toLocaleString() +
                ' objects · ' +
                stats.published.items.toLocaleString() +
                ' generated items'
              : stats.sqlEnabled
                ? 'No catalog published'
                : 'MSSQL disabled'}
          </p>
          {stats.coverage && stats.published && (
            <>
              <progress
                aria-label="Published SQL note coverage"
                value={stats.coverage.covered}
                max={stats.published.count || 1}
              />
              <p>
                {Math.round((100 * stats.coverage.covered) / (stats.published.count || 1))}% note
                coverage · {stats.coverage.reviewed} reviewed · {stats.coverage.low} low confidence
              </p>
            </>
          )}
          <small>
            {notice
              ? 'Last check ' + new Date(notice.at).toLocaleString()
              : 'No schema check recorded'}
          </small>
          <button onClick={() => go('plugins')}>Manage SQL knowledge</button>
        </section>
      </div>
    </div>
  );
}
