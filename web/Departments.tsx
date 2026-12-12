import React, { useState, useEffect } from 'react';
import { api } from './api.js';
import { openLibraryPage } from './Library.js';
import type { Department, DepartmentPage, ProjectDepartment } from '../shared/departments.js';
type User = { id: string; username: string; disabled: number };
const blank = { title: '', text: '', expires: '', id: '', version: 0 };
export function DepartmentAdmin() {
  const [list, setList] = useState<Department[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [group, setGroup] = useState<Department>();
  const [page, setPage] = useState<typeof blank>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [loaded, setLoaded] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const load = async () => {
    const [groups, people] = await Promise.all([
      api<Department[]>('/admin/departments'),
      api<User[]>('/admin/users'),
    ]);
    setList(groups);
    setUsers(people);
    setLoaded(true);
  };
  useEffect(() => {
    void run(load);
  }, []);
  const reset = () => {
    setGroup(undefined);
    setPage(undefined);
    setError('');
    setNotice('');
  };
  const save = async (path: string, method: string, body: unknown, message: string) => {
    await api(path, method, body);
    reset();
    setNotice(message);
    await load();
  };
  const editPage = (d: Department, entry?: DepartmentPage) => {
    if (!entry) {
      reset();
      setGroup(d);
      setPage(blank);
      return;
    }
    void run(async () => {
      const source = await api<typeof blank>('/admin/department-pages/' + entry.id);
      setGroup(d);
      setPage({ ...source, expires: source.expires || '' });
    });
  };
  return (
    <section className="org-panel">
      <span className="settings-eyebrow">Knowledge access</span>
      <div className="org-row">
        <h2>Departments</h2>
        {!group && (
          <button
            type="button"
            disabled={busy || !loaded}
            className="primary"
            onClick={() => {
              reset();
              setGroup({ id: '', version: 0, name: '', members: [], pages: [] });
            }}
          >
            New department
          </button>
        )}
      </div>
      <p className="muted">
        Publish read-only references. Members choose which private projects use them. No
        conversations or private files are shared.
      </p>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p className="error" role="alert">
          {error}{' '}
          <button
            onClick={() => {
              reset();
              void run(load);
            }}
          >
            Reload
          </button>
        </p>
      )}
      {!group && loaded && !list.length && (
        <div className="org-card">
          Create a department, add members, then publish your first policy or procedure.
        </div>
      )}
      {!group &&
        list.map((d) => (
          <div className="org-card" key={d.id}>
            <div className="org-row">
              <div>
                <h3>{d.name}</h3>
                <small>
                  {d.members.length} members · {d.pages.length} pages
                </small>
              </div>
              <button
                disabled={busy}
                onClick={() => {
                  reset();
                  setGroup(d);
                }}
              >
                Edit access
              </button>
              <button disabled={busy} onClick={() => editPage(d)}>
                New page
              </button>
            </div>
            {d.pages.map((p) => (
              <div className="org-row publication" key={p.id}>
                <div>
                  <strong>{p.title}</strong>
                  <small>
                    v{p.version} · {p.publishedAt.slice(0, 10)}{' '}
                    {p.expires &&
                      ' · ' +
                        (p.expires < new Date().toISOString().slice(0, 10)
                          ? 'Expired '
                          : 'Valid through ') +
                        p.expires}
                  </small>
                </div>
                <button disabled={busy} onClick={() => editPage(d, p)}>
                  Review & edit
                </button>
                <button
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        'Remove “' +
                          p.title +
                          '” from all member projects? Existing chat history is retained.',
                      )
                    )
                      void run(() =>
                        save(
                          '/admin/department-pages/' + p.id,
                          'DELETE',
                          { version: p.version },
                          'Page unpublished.',
                        ),
                      );
                  }}
                >
                  Unpublish
                </button>
              </div>
            ))}
          </div>
        ))}
      {group && !page && (
        <form
          className="org-card"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              save(
                '/admin/departments' + (group.id ? '/' + group.id : ''),
                group.id ? 'PUT' : 'POST',
                { name: group.name, version: group.version, members: group.members },
                'Department access saved.',
              ),
            );
          }}
        >
          <label>
            Department name
            <input
              required
              maxLength={120}
              value={group.name}
              onChange={(e) => setGroup({ ...group, name: e.target.value })}
            />
          </label>
          <fieldset>
            <legend>Members</legend>
            {users.map((u) => (
              <label key={u.id}>
                <input
                  type="checkbox"
                  checked={group.members.includes(u.id)}
                  onChange={(e) =>
                    setGroup({
                      ...group,
                      members: e.target.checked
                        ? [...group.members, u.id]
                        : group.members.filter((id) => id !== u.id),
                    })
                  }
                />
                {u.username}
                {u.disabled ? ' (disabled)' : ''}
              </label>
            ))}
          </fieldset>
          <p className="muted">
            Removing a member detaches this department from all their projects. Existing answers and
            downloaded copies remain.
          </p>
          <div className="org-row">
            <button className="primary" disabled={busy || !group.name.trim()}>
              Save access
            </button>
            <button type="button" disabled={busy} onClick={reset}>
              Cancel
            </button>
            {group.id && !group.pages.length && (
              <button
                type="button"
                disabled={busy}
                className="danger"
                onClick={() => {
                  if (confirm('Delete this empty department?'))
                    void run(() =>
                      save(
                        '/admin/departments/' + group.id,
                        'DELETE',
                        { version: group.version },
                        'Department deleted.',
                      ),
                    );
                }}
              >
                Delete department
              </button>
            )}
          </div>
        </form>
      )}
      {group && page && (
        <form
          className="org-card"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              save(
                page.id
                  ? '/admin/department-pages/' + page.id
                  : '/admin/departments/' + group.id + '/pages',
                page.id ? 'PUT' : 'POST',
                { ...page, expires: page.expires || null },
                'Page published to ' + group.name + '.',
              ),
            );
          }}
        >
          <h3>
            {group.name} · {page.id ? 'Update to version ' + (page.version + 1) : 'New publication'}
          </h3>
          <label>
            Page title
            <input
              required
              maxLength={120}
              value={page.title}
              onChange={(e) => setPage({ ...page, title: e.target.value })}
            />
          </label>
          <label>
            Policy or procedure
            <textarea
              required
              rows={12}
              maxLength={120000}
              placeholder="Paste text or Markdown. Use headings to organize long documents."
              value={page.text}
              onChange={(e) => setPage({ ...page, text: e.target.value })}
            />
          </label>
          <label>
            Valid through (optional, UTC)
            <input
              type="date"
              value={page.expires}
              onChange={(e) => setPage({ ...page, expires: e.target.value })}
            />
          </label>
          <p className="muted">
            Publishing replaces the current text. Old citations will show that the source has
            changed.
          </p>
          <div className="org-row">
            <button className="primary" disabled={busy || !page.title.trim() || !page.text.trim()}>
              Publish to {group.name}
            </button>
            <button type="button" disabled={busy} onClick={reset}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function DepartmentAccess({ projectId }: { projectId: string }) {
  const [list, setList] = useState<ProjectDepartment[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const route = '/projects/' + projectId + '/departments';
  const load = () => api<ProjectDepartment[]>(route).then(setList);
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, [route]);
  const toggle = async (d: ProjectDepartment) => {
    setBusy(true);
    setError('');
    try {
      await api(route, 'PUT', { department: d.id, enabled: !d.enabled });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!list.length && !error) return null;
  return (
    <section className="org-panel">
      <h2>Department knowledge</h2>
      <p className="muted">
        These read-only pages can inform chats and scheduled tasks in this project. Check the
        recipients of any automatic reports.
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {list.map((d) => (
        <div className="org-card" key={d.id}>
          <div className="org-row">
            <h3>{d.name}</h3>
            <button
              type="button"
              aria-pressed={d.enabled}
              disabled={busy}
              onClick={() => void toggle(d)}
            >
              {d.enabled ? 'Detach' : 'Use in project'}
            </button>
          </div>
          {d.pages.length === 0 && <small>No current pages</small>}
          {d.pages.map((p) => (
            <div className="publication" key={p.id}>
              {p.url ? (
                <button type="button" className="text-link" onClick={() => openLibraryPage(p.url!)}>
                  {p.title}
                </button>
              ) : (
                p.title
              )}{' '}
              <small>
                v{p.version}
                {p.expires ? ' · Valid through ' + p.expires : ''}
              </small>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
