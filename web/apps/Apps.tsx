import { Reconnect } from './Lookups.js';
import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Icon } from '../Icon.js';
import type { Project, Conversation } from '../../shared/types.js';
import { Surface } from './Surface.js';
import { defaults, type Card, type View, type Design, type Tables } from '../../shared/apps.js';
import { Sharing, Upload } from './Design.js';
import { Ask, Delivery, summary } from './Tools.js';
import './apps.css';

function Thumbnail({ card }: { card: Card }) {
  return (
    <div className="app-thumb" aria-hidden="true">
      <div>
        {card.thumbnail.map((w, i) => (
          <div className={'mini ' + w.kind} key={i}>
            <b>{w.title}</b>
            {w.kind === 'custom' ? (
              <p>{w.label}</p>
            ) : w.kind === 'metric' ? (
              <strong>{w.label}</strong>
            ) : w.kind === 'table' ? (
              <>
                <small>{w.label}</small>
                <hr />
                <hr />
              </>
            ) : w.kind === 'bar' ? (
              <div>
                {w.values.map((h, j) => (
                  <i
                    key={j}
                    style={{
                      height:
                        (100 * Math.abs(h)) / (Math.max(...w.values.map(Math.abs)) || 1) + '%',
                      opacity: h < 0 ? 0.5 : 1,
                    }}
                  />
                ))}
              </div>
            ) : (
              <svg viewBox="0 0 160 36">
                <path
                  d={w.values
                    .map(
                      (v, j) =>
                        (j ? 'L' : 'M') +
                        (j * 160) / Math.max(1, w.values.length - 1) +
                        ' ' +
                        (32 -
                          (28 * (v - Math.min(...w.values))) /
                            (Math.max(...w.values) - Math.min(...w.values) || 1)),
                    )
                    .join(' ')}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                />
              </svg>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
function Modal({ children, close }: { children: React.ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="app-modal" ref={ref} onCancel={close}>
      <button className="app-close" onClick={close} aria-label="Close dialog">
        <Icon name="close" />
      </button>
      {children}
    </dialog>
  );
}
type Props = {
  id: string;
  open: (id: string) => void;
  projects: Project[];
  admin: boolean;
  start: (project: string, chat?: Conversation) => void;
};
export function Apps(props: Props) {
  const { id, admin, projects, open, start } = props;
  const [cards, list] = useState<Card[]>(),
    [error, warn] = useState(''),
    [view, show] = useState<View>(),
    [create, choose] = useState(false);
  useEffect(() => {
    let live = true;
    warn('');
    if (id)
      void api<View>('/apps/' + id)
        .then((v) => {
          if (live) show(v);
        })
        .catch((e) => {
          if (live) warn(e.message);
        });
    else
      void api<Card[]>('/apps')
        .then((v) => {
          if (live) list(v);
        })
        .catch((e) => {
          if (live) warn(e.message);
        });
    return () => {
      live = false;
    };
  }, [id]);
  if (id && view?.id === id) return <Viewer {...props} view={view} show={show} />;
  return (
    <div className="frame-apps app-gallery">
      <div className="app-row">
        <h1>Apps</h1>
        <span className="app-spacer" />
        {id ? (
          <button onClick={() => open('')}>Back to Apps</button>
        ) : (
          admin && (
            <button className="primary" onClick={() => choose(true)}>
              <Icon name="plus" /> Create app
            </button>
          )
        )}
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : id || !cards ? (
        <p>Loading…</p>
      ) : !cards.length ? (
        <div className="app-empty">
          <Icon name="apps" size={40} />
          <h2>{admin ? 'Create your first app' : 'No apps shared yet'}</h2>
          <p>
            {admin
              ? 'Choose a project and describe the app you want in chat.'
              : 'Apps shared with you or your department will appear here.'}
          </p>
        </div>
      ) : (
        <div className="app-cards">
          {cards.map((c) => (
            <a
              key={c.id}
              href={'?app=' + c.id}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                e.preventDefault();
                open(c.id);
              }}
            >
              <Thumbnail card={c} />
              <h2>{c.name}</h2>
              <p>{c.description}</p>
              <small>Updated {new Date(c.updated).toLocaleString()}</small>
            </a>
          ))}
        </div>
      )}
      {create && (
        <Modal close={() => choose(false)}>
          <div className="app-form">
            <h2>Create app</h2>
            <p>Select a project to use its knowledge and tools in chat.</p>
            {projects.map((p) => (
              <button key={p.id} onClick={() => start(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
function Viewer({ view, show, open, start }: Props & { view: View; show: (v: View) => void }) {
  const [scope, set] = useState(() => defaults(view.layout)),
    [page, tab] = useState(0),
    [ask, toggle] = useState(false),
    [modal, dialog] = useState(''),
    [body, compose] = useState(''),
    [error, warn] = useState(''),
    [busy, work] = useState(false);
  const [design, edit] = useState<Design>(),
    [files, upload] = useState<Tables>({});
  const ref = useRef<HTMLDivElement>(null);
  const [appReady, markReady] = useState(false);
  const [appText, setAppText] = useState('');
  const base = '/apps/' + view.id,
    admin = '/admin' + base;
  useEffect(() => {
    let live = true;
    const sync = async () => {
      if (document.hidden || busy || modal) return;
      try {
        const status = await api<Card>(base + '/status');
        if (!live) return;
        if (status.updated !== view.updated || status.refresh !== view.refresh) {
          const next = await api<View>(base);
          if (!live) return;
          if (next.version !== view.version) {
            tab(0);
            set(defaults(next.layout));
          }
          show(next);
        }
      } catch (e) {
        if (live) {
          warn((e as Error).message);
          if ((e as Error).message === 'App unavailable.') open('');
        }
      }
    };
    const timer = setInterval(sync, 30000);
    window.addEventListener('focus', sync);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [base, view.updated, busy, modal]);
  const close = () => {
    dialog('');
    warn('');
    upload({});
  };
  const email = (text: string) => {
    compose(text);
    dialog('email');
  };
  async function run(job: () => Promise<void>) {
    work(true);
    warn('');
    try {
      await job();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      work(false);
    }
  }
  function editInChat() {
    return run(async () => {
      const chat = await api<Conversation>(admin + '/edit', 'POST', {});
      start(chat.projectId, chat);
    });
  }
  function refresh(files: Tables = {}) {
    void run(async () => {
      const v = await api<View>(base + '/refresh', 'POST', { files });
      show(v);
      close();
    });
  }
  return (
    <div ref={ref} className="frame-apps app-view">
      <div className="app-row app-toolbar">
        <button aria-label="Back to Apps" onClick={() => open('')}>
          <Icon name="left" /> Apps
        </button>
        <div className="app-spacer">
          <h2>{view.name}</h2>
          <small>Updated {new Date(view.updated).toLocaleString()}</small>
        </div>
        {view.edit && (
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                edit(await api(admin));
                dialog('manage');
              })
            }
          >
            Manage
          </button>
        )}
        {view.refresh && (!view.layout.program || Object.keys(view.data).length > 0) && (
          <button disabled={busy} onClick={() => refresh()}>
            {busy ? 'Working…' : 'Refresh data'}
          </button>
        )}
        {view.layout.program && (
          <button
            disabled={!appReady}
            onClick={() => ref.current?.querySelector('iframe')?.contentWindow?.print()}
          >
            Print layout
          </button>
        )}
        <button onClick={() => dialog('export')}>Export</button>
        <button
          onClick={() =>
            email(
              [summary(view, scope), view.layout.program ? appText : '']
                .filter(Boolean)
                .join('\n\n'),
            )
          }
        >
          Email
        </button>
        <button className="primary" aria-pressed={ask} onClick={() => toggle(!ask)}>
          Ask Frame
        </button>
        <button
          title="Presentation mode"
          aria-label="Presentation mode"
          onClick={() =>
            run(async () => {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await ref.current?.requestFullscreen();
            })
          }
        >
          <Icon name="wide" />
        </button>
      </div>
      {error && !modal && (
        <div className="app-row">
          <p role="alert">{error}</p>
          {view.edit && (
            <button disabled={busy} onClick={editInChat}>
              Open builder to repair
            </button>
          )}
        </div>
      )}
      <div className="app-body">
        <Surface
          onText={setAppText}
          onReady={markReady}
          data={view.data}
          layout={view.layout}
          scope={scope}
          set={set}
          page={page}
          setPage={tab}
        />
        {ask && (
          <Ask view={view} scope={scope} page={page} email={email} close={() => toggle(false)} />
        )}
      </div>
      {modal && (
        <Modal close={close}>
          {error && <p role="alert">{error}</p>}
          {modal === 'manage' && design ? (
            <div className="app-form">
              <h2>Manage app · v{view.version}</h2>
              <button className="primary" disabled={busy} onClick={editInChat}>
                Edit app in chat
              </button>
              {design.spec.sources.some((s) => s.type === 'mcp') && (
                <Reconnect
                  design={design}
                  saved={(v) => {
                    show(v);
                    close();
                  }}
                />
              )}
              <Sharing access={design.access} set={(access) => edit({ ...design, access })} />
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api(admin + '/access', 'PUT', {
                      version: view.version,
                      access: design.access,
                    });
                    close();
                  })
                }
              >
                Save access
              </button>
              {design.spec.sources
                .filter((s) => s.type === 'file')
                .map((s) => (
                  <Upload
                    key={s.name}
                    name={'Replace ' + s.name}
                    save={(rows) => upload((prev) => ({ ...prev, [s.name]: rows }))}
                  />
                ))}
              {!!Object.keys(files).length && (
                <button disabled={busy} onClick={() => refresh(files)}>
                  Replace files and refresh
                </button>
              )}
              <strong>Version history</strong>
              {design.versions.map((v) => (
                <div className="app-row" key={v.version}>
                  <span>
                    v{v.version} · {v.name}
                  </span>
                  <small>{new Date(v.updated).toLocaleString()}</small>
                  {v.version !== view.version && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          if (
                            !confirm(
                              'Publish this layout and its queries as a new version using current source data and access?',
                            )
                          )
                            return;
                          await api(admin + '/rollback', 'POST', {
                            version: view.version,
                            target: v.version,
                          });
                          const next = await api<View>(base);
                          tab(0);
                          set(defaults(next.layout));
                          show(next);
                          close();
                        })
                      }
                    >
                      Restore
                    </button>
                  )}
                </div>
              ))}
              <button
                className="danger-button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (
                      !window.confirm(
                        'Permanently delete “' +
                          design.spec.name +
                          '” for everyone? All versions, shared data and private Ask Frame chats will be deleted. Project conversations will remain. This cannot be undone.',
                      )
                    )
                      return;
                    await api(admin, 'DELETE', { version: design.version, confirm: true });
                    open('');
                  })
                }
              >
                Delete app
              </button>
            </div>
          ) : (
            <Delivery
              view={view}
              scope={scope}
              body={modal === 'email' ? body : undefined}
              close={close}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
