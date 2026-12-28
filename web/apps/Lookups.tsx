import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import type { Definition, Design, Tables, View } from '../../shared/apps.js';

export type Lookup = { alias: string; name: string; serverName: string };
type Binding = { alias: string; path: string; args: string };
export type Settings = Record<string, Binding>;
export function applyLookups(spec: Definition, settings: Settings): Definition {
  return {
    ...spec,
    sources: spec.sources.map((s) => {
      if (s.type !== 'mcp' || !Object.hasOwn(settings, s.name)) return s;
      const b = settings[s.name];
      let args;
      try {
        args = JSON.parse(b.args || '{}');
      } catch {}
      if (!args || typeof args !== 'object' || Array.isArray(args))
        throw new Error('Enter a JSON object for the arguments of “' + s.name + '”.');
      return { ...s, alias: b.alias, path: b.path, args };
    }),
  };
}

export function LookupFields({
  projectId,
  spec,
  settings,
  onChange,
  onLoaded,
  disabled,
}: {
  projectId: string;
  spec: Definition;
  settings: Settings;
  onChange: (s: Settings) => void;
  onLoaded?: (tools: Lookup[]) => void;
  disabled: boolean;
}) {
  const [options, list] = useState<Lookup[]>(),
    [error, warn] = useState('');
  useEffect(() => {
    let live = true;
    void api<Lookup[]>('/admin/app-lookups/' + projectId)
      .then((tools) => {
        if (live) {
          list(tools);
          onLoaded?.(tools);
        }
      })
      .catch((e) => {
        if (live) warn(e.message);
      });
    return () => {
      live = false;
    };
  }, [projectId, onLoaded]);
  if (error) return <p role="alert">{error}</p>;
  if (!options) return <small>Loading project lookups…</small>;
  if (!options.length)
    return (
      <p role="alert">
        No lookups available. Review tool permissions in Admin → MCP and make the server available
        in the project.
      </p>
    );
  return (
    <>
      {spec.sources.map((s) => {
        if (s.type !== 'mcp') return null;
        const binding = settings[s.name] ?? {
          alias: s.alias,
          path: s.path,
          args: JSON.stringify(s.args, null, 2),
        };
        const update = (changes: Partial<Binding>) =>
          onChange({ ...settings, [s.name]: { ...binding, ...changes } });
        const current = options.some((t) => t.alias === binding.alias);
        return (
          <fieldset className="app-lookup" key={s.name} disabled={disabled}>
            <legend>{s.name}</legend>
            <label>
              MCP lookup
              <select value={binding.alias} onChange={(e) => update({ alias: e.target.value })}>
                {!current && (
                  <option disabled value={binding.alias}>
                    Unavailable · Select a lookup
                  </option>
                )}
                {options.map((t) => (
                  <option key={t.alias} value={t.alias}>
                    {t.serverName} · {t.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Result path
              <input
                value={binding.path}
                maxLength={300}
                placeholder="Automatic, or data.items"
                onChange={(e) => update({ path: e.target.value })}
              />
            </label>
            <details open={binding.alias !== s.alias || undefined}>
              <summary>Lookup arguments</summary>
              <small>Testing sends these arguments to the selected server.</small>
              <textarea
                aria-label={'Arguments for ' + s.name}
                value={binding.args}
                rows={4}
                onChange={(e) => update({ args: e.target.value })}
              />
            </details>
          </fieldset>
        );
      })}
    </>
  );
}

export function Reconnect({ design, saved }: { design: Design; saved: (v: View) => void }) {
  const [settings, set] = useState<Settings>({}),
    [preview, tested] = useState<Tables>(),
    [busy, work] = useState(false),
    [error, warn] = useState('');
  async function run(save: boolean) {
    work(true);
    warn('');
    try {
      const spec = applyLookups(design.spec, settings);
      const body = {
        spec,
        projectId: design.projectId,
        id: design.id,
        access: design.access,
        version: design.version,
      };
      if (save) {
        await api('/admin/apps/publish', 'POST', body);
        saved(await api<View>('/apps/' + design.id));
      } else {
        tested(undefined);
        tested((await api<{ data: Tables }>('/admin/apps/preview', 'POST', body)).data);
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      work(false);
    }
  }
  return (
    <details className="app-reconnect">
      <summary>MCP connections</summary>
      <div className="app-form">
        <small>
          Review the lookup and arguments for each source. Testing reads all sources without
          changing the published data.
        </small>
        <LookupFields
          projectId={design.projectId}
          spec={design.spec}
          settings={settings}
          disabled={busy}
          onChange={(s) => {
            set(s);
            tested(undefined);
            warn('');
          }}
        />
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} onClick={() => run(false)}>
          {busy ? 'Checking…' : 'Test connections'}
        </button>
        {preview && (
          <>
            {design.spec.sources
              .filter((s) => s.type === 'mcp')
              .map((s) => (
                <div key={s.name}>
                  <strong>
                    {s.name} · {preview[s.name].length} rows
                  </strong>
                  <pre>{JSON.stringify(preview[s.name].slice(0, 2), null, 2).slice(0, 2000)}</pre>
                </div>
              ))}
            <small>
              Saving reruns the sources and publishes a new version for the current audience.
            </small>
            <button
              disabled={busy || !Object.keys(settings).length}
              className="primary"
              onClick={() => run(true)}
            >
              Save as new version
            </button>
          </>
        )}
      </div>
    </details>
  );
}
