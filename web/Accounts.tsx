import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.js';
import { api } from './api.js';
type User = {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: 'admin' | 'user';
  disabled: number;
  mustChangePassword: number;
  modelProfileId?: string | null;
};
const UserContext = createContext<User | undefined>(undefined);
export const useUser = () => useContext(UserContext);
export function AccountGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User>();
  const [error, setError] = useState('');
  const refresh = () =>
    api<User>('/auth/me')
      .then(setUser)
      .catch((e) => setError(e.message));
  useEffect(() => {
    void refresh();
    const changed = () => {
      void refresh();
    };
    window.addEventListener('frame-profile-updated', changed);
    return () => window.removeEventListener('frame-profile-updated', changed);
  }, []);
  if (!user) return <main className="auth">{error || 'Opening your account…'}</main>;
  return (
    <UserContext.Provider value={user}>
      {user.mustChangePassword ? (
        <main className="auth">
          <h1>Choose your password</h1>
          <p>Replace the temporary password supplied by your administrator.</p>
          <PasswordForm onSaved={refresh} />
        </main>
      ) : (
        children
      )}
    </UserContext.Provider>
  );
}
function PasswordForm({ onSaved }: { onSaved?: () => void }) {
  const [currentPassword, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api('/auth/password', 'POST', { currentPassword, password });
          setCurrent('');
          setPassword('');
          setNotice('Password changed.');
          onSaved?.();
        } catch (e) {
          setNotice((e as Error).message);
        }
      }}
    >
      <label>
        Current password
        <input
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </label>
      <label>
        New password
        <input
          type="password"
          autoComplete="new-password"
          minLength={12}
          maxLength={256}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <button className="primary">Change password</button>
      <p role="status">{notice}</p>
    </form>
  );
}
export function AccountSettings() {
  const user = useUser();
  return (
    <section className="settings-panel">
      <h2>Your account</h2>
      <p>
        Signed in as <strong>{user?.username}</strong> ·{' '}
        {user?.role === 'admin' ? 'Administrator' : 'User'}
      </p>
      <p>
        Display name: {user?.displayName || user?.username}
        <br />
        Email: {user?.email || 'Not set'}
      </p>
      <p className="muted">Your administrator manages these profile details.</p>
      <PasswordForm />
    </section>
  );
}
export function UsersSettings() {
  const self = useUser();
  const [users, setUsers] = useState<User[]>([]);
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const [notice, setNotice] = useState('');
  const refresh = () => api<User[]>('/admin/users').then(setUsers);
  useEffect(() => {
    const load = () => {
      void api<{ id: string; name: string }[]>('/admin/model-profiles')
        .then(setProfiles)
        .catch((e) => setNotice(e.message));
    };
    load();
    window.addEventListener('frame-model-profiles', load);
    void refresh().catch((e) => setNotice(e.message));
    return () => window.removeEventListener('frame-model-profiles', load);
  }, []);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<User>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const edit = (user?: User) => {
    setSelected(user);
    setOpen(true);
    setError('');
    setNotice('');
  };
  const save = async (body: object) => {
    setBusy(true);
    setError('');
    try {
      await api(
        selected ? '/admin/users/' + selected.id : '/admin/users',
        selected ? 'PATCH' : 'POST',
        body,
      );
      dialog.current?.close();
      setOpen(false);
      if (!selected) {
        setQuery('');
        setFilter('');
      }
      setNotice(
        selected
          ? 'Account updated.'
          : 'Account created. Share the username and temporary password with the user.',
      );
      window.dispatchEvent(new Event('frame-profile-updated'));
      await refresh().catch(() => setNotice('Saved. Reopen Users to reload the list.'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const shown = users.filter(
    (u) =>
      (!filter ||
        (filter === 'disabled'
          ? u.disabled
          : filter === 'active'
            ? !u.disabled
            : u.role === filter)) &&
      [u.username, u.email, u.displayName].some((s) =>
        s.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  return (
    <section className="user-directory">
      <div className="directory-head">
        <h2>
          Users <small>{users.length}</small>
        </h2>
        <button className="primary" onClick={() => edit()}>
          <Icon name="plus" /> Add user
        </button>
      </div>
      <div className="directory-tools">
        <div>
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search users"
            placeholder="Search name, username or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          aria-label="Filter users"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">All users</option>
          <option value="admin">Administrators</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>
      {notice && <p role="status">{notice}</p>}
      <div className="directory-list">
        <div className="directory-row directory-label">
          <span>Account</span>
          <span>Role</span>
          <span>Model server</span>
          <span>Status</span>
          <span />
        </div>
        {shown.map((u) => (
          <div className="directory-row" key={u.id}>
            <div className="directory-person">
              <span aria-hidden="true" className="directory-avatar">
                {(u.displayName || u.username)
                  .trim()
                  .split(/\s+/)
                  .filter((_, i, parts) => i === 0 || i === parts.length - 1)
                  .map((s) => Array.from(s)[0])
                  .join('')
                  .toUpperCase()}
              </span>
              <div>
                <strong>
                  {u.displayName || u.username}
                  {self?.id === u.id && ' (you)'}
                </strong>
                <small className="directory-info">
                  {u.displayName ? '@' + u.username : ''}
                  {u.email ? (u.displayName ? ' · ' : '') + u.email : ''}
                </small>
              </div>
            </div>
            <span>{u.role === 'admin' ? 'Admin' : 'User'}</span>
            <span>
              {profiles.find((p) => p.id === u.modelProfileId)?.name || 'Workspace default'}
            </span>
            <span>
              <span
                className={
                  'account-state ' +
                  (u.disabled ? 'disabled' : u.mustChangePassword ? 'pending' : '')
                }
              >
                {u.disabled ? 'Disabled' : u.mustChangePassword ? 'Setup pending' : 'Active'}
              </span>
            </span>
            <button aria-label={'Edit ' + u.username} onClick={() => edit(u)}>
              <Icon name="edit" size={15} /> Edit
            </button>
          </div>
        ))}
        {!shown.length && <p className="muted">No matching accounts.</p>}
      </div>
      {open && (
        <dialog
          className="user-editor"
          aria-label={selected ? 'Edit user' : 'Add user'}
          ref={dialog}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => setOpen(false)}
        >
          <div className="directory-head">
            <h2>{selected ? 'Edit ' + selected.username : 'Add user'}</h2>
            <button
              aria-label="Close user editor"
              disabled={busy}
              onClick={() => dialog.current?.close()}
            >
              <Icon name="close" />
            </button>
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              void save({
                displayName: data.get('displayName'),
                email: data.get('email'),
                ...(selected
                  ? { modelProfileId: data.get('modelProfileId') || null }
                  : {
                      username: data.get('username'),
                      role: data.get('role'),
                      password: data.get('password'),
                    }),
              });
            }}
          >
            {!selected && (
              <label>
                Username
                <input
                  name="username"
                  required
                  maxLength={64}
                  pattern="[a-zA-Z0-9_.\-]+"
                  autoComplete="off"
                />
              </label>
            )}
            <label>
              Display name
              <input name="displayName" maxLength={120} defaultValue={selected?.displayName} />
            </label>
            <label>
              Email
              <input name="email" type="email" maxLength={254} defaultValue={selected?.email} />
            </label>
            {selected ? (
              <label>
                LLM server
                <select name="modelProfileId" defaultValue={selected.modelProfileId || ''}>
                  <option value="">Workspace default</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <label>
                  Role
                  <select name="role">
                    <option value="user">User</option>
                    <option value="admin">Administrator</option>
                  </select>
                </label>
                <label>
                  Temporary password
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={256}
                    autoComplete="new-password"
                  />
                </label>
                <small className="muted">
                  Use at least 12 characters. The user must change this password at first sign-in.
                </small>
              </>
            )}
            <div className="editor-actions">
              <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button className="primary" disabled={busy}>
                {selected ? 'Save profile' : 'Create account'}
              </button>
            </div>
          </form>
          {selected && selected.id !== self?.id && (
            <details>
              <summary>Account access</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save({ password: new FormData(e.currentTarget).get('password') });
                }}
              >
                <label>
                  Reset password
                  <input
                    type="password"
                    name="password"
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={256}
                    required
                  />
                </label>
                <button disabled={busy}>Set temporary password</button>
              </form>
              <button
                className={selected.disabled ? '' : 'danger'}
                disabled={busy}
                onClick={() => {
                  if (
                    selected.disabled ||
                    confirm('Disable ' + selected.username + ' and sign them out?')
                  )
                    void save({ disabled: !selected.disabled });
                }}
              >
                {selected.disabled ? 'Enable' : 'Disable'} account
              </button>
            </details>
          )}
        </dialog>
      )}
    </section>
  );
}
