import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { RichMarkdown } from '../RichMarkdown.js';
import {
  type Scope,
  type View,
  type Turn,
  type Thread,
  filtered,
  series,
  display,
} from '../../shared/apps.js';

export function Ask({
  view,
  scope,
  page,
  email,
  close,
}: {
  view: View;
  scope: Scope;
  page: number;
  email: (body: string) => void;
  close: () => void;
}) {
  const base = '/apps/' + view.id;
  const [threads, list] = useState<Thread[]>([]),
    [thread, select] = useState(''),
    [turns, show] = useState<Turn[]>([]),
    [question, ask] = useState(''),
    [error, warn] = useState(''),
    [busy, set] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  async function load(id: string) {
    set(true);
    warn('');
    try {
      show(id ? await api<Turn[]>(base + '/threads/' + id) : []);
      select(id);
      ask('');
    } catch (e) {
      warn((e as Error).message);
    } finally {
      set(false);
    }
  }
  useEffect(() => {
    void api<Thread[]>(base + '/threads')
      .then((t) => {
        list(t);
        if (t.length) void load(t[0].id);
      })
      .catch((e) => warn(e.message));
  }, [base]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns]);
  return (
    <div className="app-ask">
      <div className="app-row">
        <strong>Ask Frame</strong>
        <span className="app-spacer" />
        <button disabled={busy} onClick={() => load('')}>
          New chat
        </button>
        <button onClick={close}>Close</button>
      </div>
      {!!threads.length && (
        <select
          disabled={busy}
          value={thread}
          aria-label="Private chats"
          onChange={(e) => load(e.target.value)}
        >
          <option value="">New chat</option>
          {threads.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      )}
      <div className="app-turns">
        {!turns.length && (
          <p>
            Ask about any table in this app. Frame can see your active filters. This conversation is
            private.
          </p>
        )}
        {turns.map((t, i) => (
          <div key={i}>
            <blockquote>{t.question}</blockquote>
            <RichMarkdown text={t.answer} />
            <button onClick={() => email(t.answer)}>Email analysis</button>
            {t.updated !== (turns[i + 1]?.updated ?? view.updated) && (
              <p>Data updated since this answer.</p>
            )}
          </div>
        ))}
        <div ref={end} />
      </div>
      {error && <p role="alert">{error}</p>}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || !question.trim()) return;
          set(true);
          warn('');
          try {
            const result = await api<{ id: string; turns: Turn[] }>(base + '/ask', 'POST', {
              question,
              scope,
              page,
              thread: thread || undefined,
              updated: view.updated,
            });
            select(result.id);
            show(result.turns);
            ask('');
            list(await api(base + '/threads'));
          } catch (e) {
            warn((e as Error).message);
          } finally {
            set(false);
          }
        }}
      >
        <textarea
          placeholder="Ask about this app"
          disabled={busy}
          value={question}
          onChange={(e) => ask(e.target.value)}
          maxLength={2000}
        />
        <button className="primary" disabled={!question.trim() || busy}>
          {busy ? 'Analyzing…' : 'Ask'}
        </button>
      </form>
    </div>
  );
}
export function summary(view: View, scope: Scope) {
  const data = filtered(view.data, scope);
  return [
    view.name,
    'Updated ' + new Date(view.updated).toLocaleString(),
    ...Object.entries(scope.filters).map(([k, v]) => k + ': ' + v),
    scope.search ? 'Search: ' + scope.search : '',
    ...Object.entries(data).map(([k, v]) => k + ': ' + v.length + ' records'),
    ...view.layout.pages.flatMap((p) =>
      p.widgets
        .filter((w) => w.kind === 'metric')
        .map((w) => w.title + ': ' + display(series(data[w.source], w)[0]?.value ?? 0, w)),
    ),
  ]
    .filter(Boolean)
    .join('\n\n');
}
type Review = {
  token: string;
  message: { to: string[]; from: { address: string }; subject: string; body: string };
  attachment?: { format: string; source?: string };
};
export function Delivery({
  view,
  scope,
  body,
  close,
}: {
  view: View;
  scope: Scope;
  body?: string;
  close: () => void;
}) {
  const base = '/apps/' + view.id,
    isMail = body !== undefined;
  const [format, choose] = useState(isMail ? '' : 'pdf'),
    [source, select] = useState(Object.keys(view.data)[0]),
    [error, warn] = useState(''),
    [busy, set] = useState(false),
    [review, check] = useState<Review>(),
    [done, finish] = useState('');
  const attachment = format
    ? { format, scope, updated: view.updated, source: format === 'csv' ? source : undefined }
    : undefined;
  return (
    <form
      className="app-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        set(true);
        warn('');
        try {
          if (!isMail) {
            const r = await fetch('/api' + base + '/export', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(attachment),
            });
            if (!r.ok) throw Error((await r.json()).error);
            const a = document.createElement('a');
            a.href = URL.createObjectURL(await r.blob());
            a.download = view.name + '.' + format;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
            close();
          } else if (!review)
            check(
              await api(base + '/email', 'POST', {
                ...Object.fromEntries(values),
                to: String(values.get('to'))
                  .split(/[,;]+/)
                  .map((v) => v.trim()),
                attachment,
              }),
            );
          else {
            const result = await api<{ accepted: string[]; rejected: string[] }>(
              base + '/email/send',
              'POST',
              { token: review.token, confirm: true },
            );
            finish(
              'SMTP accepted ' +
                result.accepted.join(', ') +
                (result.rejected.length ? '. Rejected ' + result.rejected.join(', ') : ''),
            );
          }
        } catch (e) {
          warn((e as Error).message);
          check(undefined);
        } finally {
          set(false);
        }
      }}
    >
      <h2>{isMail ? (review ? 'Review email' : 'Email') : 'Export'}</h2>
      {done ? (
        <p>{done}</p>
      ) : (
        <>
          <div hidden={!!review} className="app-form">
            {isMail && (
              <>
                <label>
                  To
                  <input
                    required
                    name="to"
                    placeholder="Internal email addresses, separated by commas"
                  />
                </label>
                <label>
                  Subject
                  <input required name="subject" defaultValue={view.name} />
                </label>
                <label>
                  Message
                  <textarea required rows={7} name="body" defaultValue={body} />
                </label>
              </>
            )}
            <label>
              {isMail ? 'Attachment' : 'Format'}
              <select value={format} onChange={(e) => choose(e.target.value)}>
                {isMail && <option value="">No attachment</option>}
                <option value="pdf">
                  {view.layout.program ? 'Current view · text PDF' : 'Dashboard · PDF'}
                </option>
                {Object.keys(view.data).length > 0 && (
                  <>
                    <option value="xlsx">Filtered data · Excel</option>
                    <option value="csv">Filtered table · CSV</option>
                  </>
                )}
              </select>
            </label>
            {format === 'csv' && (
              <select aria-label="Table" value={source} onChange={(e) => select(e.target.value)}>
                {Object.keys(view.data).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            )}
          </div>
          {review && (
            <>
              <p>
                From {review.message.from.address}
                <br />
                To {review.message.to.join(', ')}
              </p>
              <strong>{review.message.subject}</strong>
              <pre>{review.message.body}</pre>
              <p>
                Attachment · {review.attachment?.format.toUpperCase() || 'None'}{' '}
                {review.attachment?.source}
              </p>
              <button type="button" onClick={() => check(undefined)}>
                Edit
              </button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="primary">
            {busy
              ? 'Working…'
              : !isMail
                ? 'Download'
                : review
                  ? 'Confirm and send'
                  : 'Review email'}
          </button>
        </>
      )}
    </form>
  );
}
