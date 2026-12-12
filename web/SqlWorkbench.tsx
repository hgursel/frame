import React, { useState, useEffect } from 'react';
import { api } from './api.js';
import type { SchemaObject } from '../shared/plugins.js';
import type { SqlIntelligence } from '../server/plugins/mssql/intelligence.js';
type Definition = { name: string; description: string };
type Info = {
  generation: string;
  databases: string[];
  manual: Definition[];
  glossary: Definition[];
  coverage: ReturnType<SqlIntelligence['coverage']>;
  lastRefresh?: Changes & { unchanged: number };
};
type Question = {
  id: string;
  question: string;
  reference: string;
  database: string;
  result?: { outcome: string; sql: string; generation: string; at: string; model: string };
};
type Related = ReturnType<SqlIntelligence['relationships']>;
export type Changes = Record<'added' | 'removed' | 'changed', { count: number; sample: string[] }>;
export function Differences({ value }: { value: Changes }) {
  return (
    <div className="diff-grid">
      {(['added', 'changed', 'removed'] as const).map((k) => (
        <details key={k}>
          <summary>
            {value[k].count} {k}
          </summary>
          {value[k].sample.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
          {value[k].count > value[k].sample.length && (
            <small>First {value[k].sample.length} shown</small>
          )}
        </details>
      ))}
    </div>
  );
}
function DefinitionEditor({
  root,
  object = '',
  generation,
  options,
  definitions,
  custom,
  onSave,
}: {
  root: string;
  object?: string;
  generation: string;
  options: string[];
  definitions: Definition[];
  custom: Definition[];
  onSave: () => Promise<void>;
}) {
  const [key, select] = useState('');
  const [description, update] = useState('');
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const [notice, setNotice] = useState('');
  function change(name: string) {
    select(name);
    update(definitions.find((d) => d.name === name)?.description || '');
    setNotice('');
  }
  async function save(value: string) {
    lock(true);
    fail('');
    setNotice('');
    try {
      await api(root + 'business', 'PUT', {
        generation,
        objectId: object,
        name: key.trim(),
        description: value.trim(),
      });
      await onSave();
      change('');
      setNotice(value ? 'Definition saved.' : 'Override removed.');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="sql-tools">
      <label>
        {object ? 'Choose column' : 'Existing glossary term'}
        <select value={options.includes(key) ? key : ''} onChange={(e) => change(e.target.value)}>
          <option value="">{object ? 'Select a column' : 'Add a new term'}</option>
          {options.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      {!object && (
        <label>
          Business term
          <input maxLength={128} value={key} onChange={(e) => change(e.target.value)} />
        </label>
      )}
      <label>
        {object ? 'Column description' : 'Business definition'}
        <textarea
          maxLength={1000}
          value={description}
          onChange={(e) => update(e.target.value)}
          placeholder="Explain the business meaning and any caveats."
        />
      </label>
      <div className="button-row">
        <button
          disabled={busy || !key.trim() || !description.trim()}
          onClick={() => void save(description)}
        >
          Save definition
        </button>
        {custom.some((d) => d.name === key) && (
          <button disabled={busy} onClick={() => void save('')}>
            Remove override
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function ObjectTools({
  root,
  doc,
  shared,
  reload,
}: {
  root: string;
  doc: SchemaObject;
  shared: boolean;
  reload: () => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<SchemaObject[]>([]);
  const [links, setLinks] = useState<Related>();
  const [target, setTarget] = useState('');
  const [error, fail] = useState('');
  useEffect(() => {
    let live = true;
    setLinks(undefined);
    fail('');
    void api<Related>(root + 'joins?from=' + doc.id + (target ? '&to=' + target : ''))
      .then((v) => {
        if (live) setLinks(v);
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [root, doc.id, target]);
  useEffect(() => {
    let live = true;
    setMatches([]);
    if (!query.trim()) return;
    const timer = setTimeout(
      () =>
        void api<{ objects: SchemaObject[] }>(root + 'schema?q=' + encodeURIComponent(query))
          .then((v) => {
            if (live)
              setMatches(
                v.objects.filter(
                  (o) => o.id !== doc.id && o.database === doc.database && !o.obsolete,
                ),
              );
          })
          .catch((e) => {
            if (live) fail(e.message);
          }),
      250,
    );
    return () => {
      clearTimeout(timer);
      live = false;
    };
  }, [root, doc.id, query]);
  return (
    <>
      <details className="sql-toolbox">
        <summary>Find a JOIN path</summary>
        <p>
          Choose another object in {doc.database}. Suggestions use declared foreign keys up to four
          steps away. Check for duplicated rows before aggregating.
        </p>
        {links?.legacy && <p>Refresh the source catalog to index its foreign keys.</p>}
        <input
          aria-label="Search JOIN target"
          placeholder="Search for another table"
          value={query}
          maxLength={200}
          onChange={(e) => {
            setQuery(e.target.value);
            setTarget('');
          }}
        />
        <div className="related-tables">
          {query
            ? matches.map((o) => (
                <button key={o.id} aria-pressed={o.id === target} onClick={() => setTarget(o.id)}>
                  {o.schema}.{o.name}
                </button>
              ))
            : links?.neighbors
                .filter((n) => n.id !== doc.id)
                .map((n, i) => (
                  <button
                    key={i}
                    title={n.constraint}
                    aria-pressed={n.id === target}
                    onClick={() => setTarget(n.id)}
                  >
                    {n.direction} {n.name}
                  </button>
                ))}
        </div>
        {query && !matches.length && <small>No matching tables in this database.</small>}
        {target && links && !links.paths.length && <p>No declared path found within four steps.</p>}
        {links?.paths.map((sql, i) => (
          <pre key={i}>{sql}</pre>
        ))}
        {error && <p role="alert">{error}</p>}
      </details>
      {!shared && doc.generation && !!doc.columns?.length && (
        <details className="sql-toolbox">
          <summary>Edit column descriptions</summary>
          <DefinitionEditor
            root={root}
            object={doc.id}
            generation={doc.generation}
            definitions={doc.business || []}
            custom={doc.business || []}
            options={doc.columns}
            onSave={reload}
          />
        </details>
      )}
    </>
  );
}
export function Workbench({ root, shared }: { root: string; shared: boolean }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info>();
  const [error, fail] = useState('');
  async function load() {
    setInfo(await api(root + 'insights'));
    fail('');
  }
  useEffect(() => {
    if (open) void load().catch((e) => fail(e.message));
  }, [root, open]);
  const c = info?.coverage;
  return (
    <>
      <details className="sql-knowledge" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Knowledge quality &amp; glossary</summary>
        {info && c && (
          <>
            <div className="directory-head">
              <h3>
                {c.total ? Math.round(((c.reviewed + c.unreviewed) * 100) / c.total) : 0}% note
                coverage
              </h3>
              <button onClick={() => void load().catch((e) => fail(e.message))}>
                Refresh coverage
              </button>
            </div>
            <progress max={c.total || 1} value={c.reviewed + c.unreviewed} />
            <p>
              {c.total} current objects · {c.reviewed} reviewed · {c.unreviewed} unreviewed ({c.low}{' '}
              low confidence)
            </p>
            <p>
              {c.missing} missing · {c.stale} stale · {c.rejected} rejected
            </p>
            {!!c.attention.length && (
              <p className="muted small">Check first · {c.attention.join(', ')}</p>
            )}
            {info.lastRefresh && (
              <>
                <h4>Last incremental refresh · {info.lastRefresh.unchanged} reused</h4>
                <Differences value={info.lastRefresh} />
              </>
            )}
            {info.generation && (
              <>
                <h3>Business glossary</h3>
                {shared ? (
                  <p>
                    This catalog is read-only. Use generated knowledge search to look up
                    definitions.
                  </p>
                ) : (
                  <>
                    <p>
                      Definitions override generated terms and survive regeneration. Only include
                      information suitable for publication.
                    </p>
                    <DefinitionEditor
                      root={root}
                      generation={info.generation}
                      options={info.glossary.map((v) => v.name)}
                      definitions={info.glossary}
                      custom={info.manual}
                      onSave={load}
                    />
                  </>
                )}
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </details>
      <details
        className="sql-knowledge"
        onToggle={(e) => {
          if (e.currentTarget.open) void load().catch((e) => fail(e.message));
        }}
      >
        <summary>SQL accuracy tests</summary>
        {info && <Benchmarks root={root} info={info} />}
        {!info && error && <p role="alert">{error}</p>}
      </details>
    </>
  );
}
function Benchmarks({ root, info }: { root: string; info: Info }) {
  const [tests, set] = useState<Question[]>([]);
  const [busy, lock] = useState('');
  const [error, fail] = useState('');
  const route = root + 'benchmarks';
  const run = async (method: string, path = '', body?: unknown) => {
    lock(path || method);
    fail('');
    try {
      set(await api<Question[]>(route + path, method, body));
      return true;
    } catch (e) {
      fail((e as Error).message);
      return false;
    } finally {
      lock('');
    }
  };
  useEffect(() => {
    void run('GET');
  }, [route]);
  const current = tests.filter((t) => t.result?.generation === info.generation);
  return (
    <div className="sql-tools">
      <p>
        Compare a model’s SELECT with a reference using parsed SQL structure. Equivalent rewrites
        may differ. No SQL runs and the reference stays out of the prompt. Tests are private to this
        project.
      </p>
      <strong>
        {current.filter((t) => t.result?.outcome === 'Match').length} matched out of{' '}
        {current.length} tested on this catalog · {tests.length} saved
      </strong>
      {tests.map((t) => (
        <section className="data-card" key={t.id}>
          <strong>{t.question}</strong>
          <small>{t.database}</small>
          {t.result && (
            <p>
              {t.result.outcome} · {t.result.model} · {new Date(t.result.at).toLocaleString()}
              {t.result.generation !== info.generation ? ' · Previous catalog' : ''}
            </p>
          )}
          <details>
            <summary>Compare SQL</summary>
            <small>Reference</small>
            <pre>{t.reference}</pre>
            {t.result && (
              <>
                <small>Model response</small>
                <pre>{t.result.sql || 'No SQL returned'}</pre>
              </>
            )}
          </details>
          <div className="button-row">
            <button disabled={!!busy} onClick={() => void run('POST', '/run', { id: t.id })}>
              Run test
            </button>
            <button
              disabled={!!busy}
              onClick={() => {
                if (confirm('Delete this saved question and result?'))
                  void run('DELETE', '', { id: t.id });
              }}
            >
              Delete test
            </button>
          </div>
        </section>
      ))}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const f = e.currentTarget;
          if (await run('POST', '', Object.fromEntries(new FormData(f)))) f.reset();
        }}
      >
        <label>
          Benchmark database
          <select name="database">
            {info.databases.map((db) => (
              <option key={db}>{db}</option>
            ))}
          </select>
        </label>
        <label>
          Benchmark question
          <input name="question" required maxLength={800} />
        </label>
        <label>
          Reference SELECT
          <textarea
            name="reference"
            required
            maxLength={4000}
            placeholder="Use synthetic values only."
          />
        </label>
        <button disabled={!!busy}>Save question</button>
      </form>
      {busy === '/run' && <p role="status">Checking the model response…</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
