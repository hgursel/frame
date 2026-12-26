import React, { useState } from 'react';
import {
  filtered,
  grouped,
  series,
  display,
  type Tables,
  type Row,
  type Widget,
  type Layout,
  type Scope,
} from './apps.js';

function Grid({ rows, widget }: { rows: Row[]; widget: Widget }) {
  const [sort, order] = useState({ key: '', direction: 1 }),
    [index, page] = useState(0);
  const cols = widget.columns ?? Array.from(new Set(rows.flatMap(Object.keys)));
  const sorted = sort.key
    ? [...rows].sort(
        (a, b) =>
          sort.direction *
          String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), 'en', {
            numeric: true,
          }),
      )
    : rows;
  const last = Math.max(0, Math.ceil(rows.length / 12) - 1),
    current = Math.min(index, last);
  return (
    <>
      <div className="app-grid-scroll">
        <table>
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c}>
                  <button
                    onClick={() => {
                      order({ key: c, direction: sort.key === c ? -sort.direction : 1 });
                      page(0);
                    }}
                  >
                    {c} {sort.key === c ? (sort.direction === 1 ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.slice(current * 12, current * 12 + 12).map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c}>{String(r[c] ?? '')}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="app-row">
        <small>{rows.length.toLocaleString()} rows</small>
        <span className="app-spacer" />
        <button disabled={!current} onClick={() => page(current - 1)}>
          Previous
        </button>
        {current + 1} / {last + 1}
        <button disabled={current === last} onClick={() => page(current + 1)}>
          Next
        </button>
      </div>
    </>
  );
}
function Chart({
  w,
  rows,
  scope,
  set,
}: {
  w: Widget;
  rows: Row[];
  scope: Scope;
  set: (s: Scope) => void;
}) {
  const group = grouped(w, scope).group!;
  const all = series(rows, { ...w, group }),
    points = all.slice(0, 40);
  const lo = Math.min(0, ...points.map((p) => p.value)),
    hi = Math.max(0, ...points.map((p) => p.value));
  const y = (n: number) => 155 - ((n - lo) / (hi - lo || 1)) * 126;
  const width = Math.max(540, points.length * 88 + 20);
  const step = (width - 20) / points.length;
  const select = (v: string) => set({ ...scope, filters: { ...scope.filters, [group]: v } });
  return (
    <>
      <small>
        {group}
        {points.length < all.length ? ' · First 40 of ' + all.length : ''} · Select a point to
        filter
      </small>
      <div className="app-plot">
        <svg
          viewBox={'0 0 ' + width + ' 192'}
          style={{ minWidth: Math.max(320, points.length * 78) }}
          aria-label={w.title}
        >
          {[0, 1, 2, 3].map((n) => (
            <path
              key={n}
              d={'M8 ' + (29 + n * 42) + ' H' + (width - 8)}
              stroke="currentColor"
              opacity=".09"
            />
          ))}
          {w.kind === 'line' && (
            <polyline
              points={points.map((p, i) => 10 + (i + 0.5) * step + ',' + y(p.value)).join(' ')}
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
            />
          )}
          {points.map(({ label, value }, i) => {
            const x = 10 + (i + 0.5) * step,
              amount = display(value, w);
            return (
              <g
                key={label}
                tabIndex={0}
                role="button"
                aria-label={group + ' ' + label + ' ' + amount}
                onClick={() => select(label)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') select(label);
                }}
              >
                <title>{label + ' · ' + amount}</title>
                <rect x={x - step / 2} width={step} height="190" fill="transparent" />
                {w.kind === 'bar' ? (
                  <rect
                    rx="4"
                    x={x - Math.min(29, step * 0.35)}
                    width={Math.min(58, step * 0.7)}
                    y={Math.min(y(0), y(value))}
                    height={Math.max(1, Math.abs(y(value) - y(0)))}
                    fill="currentColor"
                  />
                ) : (
                  <circle cx={x} cy={y(value)} r="5" fill="currentColor" />
                )}
                <text x={x} y={y(value) - 9}>
                  {amount}
                </text>
                <text x={x} y={178}>
                  {label.length > 14 ? label.slice(0, 12) + '…' : label || 'Blank'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </>
  );
}
export function Board({
  data,
  layout,
  scope,
  set,
  page,
  setPage,
}: {
  data: Tables;
  layout: Layout;
  scope: Scope;
  set: (s: Scope) => void;
  page: number;
  setPage: (n: number) => void;
}) {
  const view = filtered(data, scope);
  const change = (key: string, value?: string) => {
    const filters = { ...scope.filters };
    if (value === undefined) delete filters[key];
    else filters[key] = value;
    set({ ...scope, filters });
  };
  return (
    <div className="app-board">
      {layout.pages.length > 1 && (
        <nav className="app-row">
          {layout.pages.map((p, i) => (
            <button key={i} aria-pressed={page === i} onClick={() => setPage(i)}>
              {p.title}
            </button>
          ))}
        </nav>
      )}
      <div className="app-row app-tools">
        <input
          type="search"
          placeholder="Search all tables"
          aria-label="Search all tables"
          value={scope.search}
          maxLength={300}
          onChange={(e) => set({ ...scope, search: e.target.value })}
        />
        {layout.filters.map(({ field }) => (
          <select
            key={field}
            aria-label={field}
            value={scope.filters[field] ?? ''}
            onChange={(e) => change(field, e.target.value || undefined)}
          >
            <option value="">All · {field}</option>
            {[
              ...new Set(
                Object.values(data)
                  .flatMap((rs) => rs.map((r) => String(r[field] ?? '')))
                  .filter(Boolean),
              ),
            ]
              .sort()
              .map((v) => (
                <option key={v}>{v}</option>
              ))}
          </select>
        ))}
        {Object.entries(scope.filters).map(([k, v]) => (
          <button key={k} onClick={() => change(k)}>
            {k} · {v} ×
          </button>
        ))}
      </div>
      <div className="app-canvas">
        {layout.pages[page].widgets.map((w, i) => {
          const rows = view[w.source];
          return (
            <section
              className={
                'app-tile ' +
                (w.width ??
                  (w.kind === 'table' ? 'full' : w.kind === 'metric' ? 'quarter' : 'half'))
              }
              key={page + '-' + i}
            >
              <h3>{w.title}</h3>
              {w.kind === 'metric' ? (
                <strong>{display(series(rows, w)[0]?.value ?? 0, w)}</strong>
              ) : !rows.length ? (
                <p>No matching rows</p>
              ) : w.kind === 'table' ? (
                <Grid widget={w} rows={rows} />
              ) : (
                <Chart w={w} rows={rows} scope={scope} set={set} />
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
