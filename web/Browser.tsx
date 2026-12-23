import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import type { BrowserState } from '../shared/browser.js';
import './browser.css';
type Device = { id: string; name: string; seen: number; expires: number };
const preferences = {
  otherScreen: 'Use the other monitor when available',
  maximize: 'Maximize new task windows',
  notify: 'Notify me in Chrome when Frame needs me',
};
const pref = (key: string) => localStorage.getItem('frame-browser-' + key) !== 'off';
export async function browserTarget() {
  const devices = (await api<Device[]>('/browser/devices')).filter((d) => d.expires > Date.now());
  const chosen =
    devices.find((d) => d.id === localStorage.getItem('frame-browser-device')) ??
    (devices.length === 1 ? devices[0] : undefined);
  if (chosen && Date.now() - chosen.seen >= 20_000)
    throw new Error('Open your paired Chrome profile, then send the message again.');
  if (!chosen) throw new Error('Choose a paired Chrome device in Settings → Frame for Browser.');
  return {
    browserDevice: chosen.id,
    placement: {
      otherScreen: pref('otherScreen'),
      maximize: pref('maximize'),
      notify: pref('notify'),
      screenX: window.screenX + window.outerWidth / 2,
      screenY: window.screenY + window.outerHeight / 2,
    },
  };
}
export function BrowserControls({
  chatId,
  running = false,
}: {
  chatId: string;
  running?: boolean;
}) {
  const [state, setState] = useState<BrowserState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!chatId) return;
    let live = true,
      fetching = false;
    setState(undefined);
    setError('');
    const refresh = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const s = await api<BrowserState>(`/conversations/${chatId}/browser`);
        if (live) setState(s);
      } catch (e) {
        if (live) setError((e as Error).message);
      } finally {
        fetching = false;
      }
    };
    void refresh();
    const t = setInterval(() => void refresh(), 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [chatId]);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      setState(await api(`/conversations/${chatId}/browser`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!state?.device || !state.enabled) return error ? <p role="alert">{error}</p> : null;
  if (!state) return null;
  const review = state.review;
  return (
    <section className="browser-controls" aria-label="Browser connection">
      <div className="browser-toolbar">
        {state.device && (
          <>
            <strong>Browser</strong>
            <span>
              {state.device.name} · {state.connected ? 'Connected' : 'Offline'}
            </span>
          </>
        )}
        {running && !review && (
          <button
            disabled={busy}
            onClick={() =>
              void act(() => api(`/conversations/${chatId}/browser/takeover`, 'POST', {}))
            }
          >
            Take control
          </button>
        )}
        {!running && state.device && (
          <button
            disabled={busy}
            onClick={() => void act(() => api(`/conversations/${chatId}/browser`, 'DELETE'))}
          >
            Release tabs
          </button>
        )}
      </div>
      {!!state.tabs.length && (
        <details>
          <summary>
            {state.tabs.length} task {state.tabs.length === 1 ? 'tab' : 'tabs'}
          </summary>
          <ul>
            {state.tabs.map((t) => (
              <li key={t.id}>
                <strong>{t.title || t.url}</strong>
                <small>{t.url}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
      {review && (
        <section
          className="browser-review"
          aria-label={review.handoff ? 'Browser handoff' : 'Review browser changes'}
        >
          <h3>{review.handoff ? 'Your browser needs you' : 'Review browser changes'}</h3>
          <p>{review.summary}</p>
          {!review.handoff && (
            <>
              <p>
                Approve only the listed actions. A batch can finish partially; completed changes may
                not be reversible.
              </p>
              <ol>
                {review.actions.map((p, i) => (
                  <li key={i}>
                    <strong>
                      {p.action.kind} · {p.label}
                    </strong>
                    <small>{p.url}</small>
                    {p.destination && (
                      <small>
                        {p.action.kind === 'upload' ? 'Destination' : 'Download link'} ·{' '}
                        {p.destination}
                      </small>
                    )}
                    {p.action.value !== undefined && <pre>{p.action.value}</pre>}
                    {p.action.key && <span>Key: {p.action.key}</span>}
                    <small>{p.reason}</small>
                  </li>
                ))}
              </ol>
            </>
          )}
          <div className="browser-toolbar">
            <button
              className="primary"
              disabled={busy || !state.connected}
              onClick={() =>
                void act(() =>
                  api(`/conversations/${chatId}/browser/reviews/${review.id}`, 'POST', {
                    runId: review.runId,
                    approve: true,
                  }),
                )
              }
            >
              {review.handoff
                ? 'Continue'
                : review.actions[0]?.action.kind === 'download'
                  ? 'Import file'
                  : review.actions[0]?.action.kind === 'upload'
                    ? 'Approve upload'
                    : 'Approve listed actions'}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void act(() =>
                  review.takeover
                    ? api(`/conversations/${chatId}/stop`, 'POST', { runId: review.runId })
                    : api(`/conversations/${chatId}/browser/reviews/${review.id}`, 'POST', {
                        runId: review.runId,
                        approve: false,
                      }),
                )
              }
            >
              {review.takeover ? 'Stop task' : 'Cancel'}
            </button>
          </div>
        </section>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function BrowserSettings({ admin = false }: { admin?: boolean }) {
  const [config, setConfig] = useState<{ enabled: boolean; https: boolean; origin: string }>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    const [c, d] = await Promise.all([api<any>('/browser/config'), api<any>('/browser/devices')]);
    setConfig(c);
    setDevices(d);
  };
  useEffect(() => {
    void refresh().catch((e) => setError(e.message));
  }, []);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="browser-settings">
      <h2>Frame for Browser</h2>
      <p>
        Use your existing Chrome sign-ins in a separate window for each chat. Review actions and
        file transfers here in Frame.
      </p>
      {admin && config && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={config.enabled}
            disabled={busy || !config.https}
            onChange={(e) => {
              const enabled = e.target.checked;
              void act(async () => {
                await api('/admin/browser', 'PUT', { enabled });
              });
            }}
          />
          Enable Frame for Browser for all users
        </label>
      )}
      {config && !config.https && <p>Trusted HTTPS is required.</p>}
      {config?.enabled ? (
        <>
          <ol>
            <li>
              <a href="/api/browser/extension" download>
                Download the Chrome extension
              </a>
              , unzip it, then open Chrome → Extensions → Manage Extensions → Developer mode → Load
              unpacked.
            </li>
            <li>
              Open the Frame extension from the Chrome toolbar. Enter <code>{config.origin}</code>{' '}
              and a pairing code below.
            </li>
            <li>
              Make Browser available in Project settings → Plugins. Turn it on in the chat’s + menu
              and ask Frame to open a website.
            </li>
          </ol>
          {!admin && (
            <>
              {Object.entries(preferences).map(([key, title]) => (
                <label key={key} className="checkbox">
                  <input
                    type="checkbox"
                    defaultChecked={pref(key)}
                    onChange={(e) =>
                      localStorage.setItem('frame-browser-' + key, e.target.checked ? 'on' : 'off')
                    }
                  />{' '}
                  {title}
                </label>
              ))}
            </>
          )}
          <button
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const r = await api<{ code: string }>('/browser/pair-code', 'POST', {});
                setCode(r.code);
              })
            }
          >
            Create pairing code
          </button>
          {code && (
            <label>
              One-time pairing code · expires in 10 minutes
              <input readOnly value={code} onFocus={(e) => e.target.select()} />
              <small>Keep this code private. It connects a browser to your account.</small>
            </label>
          )}
        </>
      ) : (
        <p>An administrator must enable browser capability first.</p>
      )}
      {!!devices.length && (
        <>
          <h3>Your paired browsers</h3>
          <ul>
            {devices.map((d) => (
              <li key={d.id}>
                <label className="checkbox">
                  <input
                    type="radio"
                    name="browserDevice"
                    disabled={d.expires <= Date.now()}
                    defaultChecked={
                      devices.length === 1 || localStorage.getItem('frame-browser-device') === d.id
                    }
                    onChange={() => localStorage.setItem('frame-browser-device', d.id)}
                  />{' '}
                  {d.name} ·{' '}
                  {d.expires <= Date.now()
                    ? 'Expired'
                    : Date.now() - d.seen < 20000
                      ? 'Connected'
                      : 'Offline'}
                </label>
                <button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api(`/browser/devices/${d.id}`, 'DELETE');
                    })
                  }
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted small">
        Uses your existing website sessions. Page captures stay in the conversation and are excluded
        from automatic learning. Chrome must be running and reachable. Device pairing expires after
        30 days.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function BrowserCapture({ chatId, imageId }: { chatId: string; imageId: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    void api<{ data: string; mimeType: string }>(
      `/conversations/${chatId}/browser/images/${imageId}`,
    )
      .then((r) => {
        if (live) setSrc(`data:${r.mimeType};base64,${r.data}`);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [chatId, imageId]);
  return src ? (
    <img
      className="browser-capture"
      src={src}
      alt="Browser screenshot captured during this task"
      loading="lazy"
    />
  ) : (
    <small>Screenshot unavailable</small>
  );
}
