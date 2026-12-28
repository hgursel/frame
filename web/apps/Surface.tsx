import React, { useEffect, useRef, useState } from 'react';
import { Board } from '../../shared/AppBoard.js';
import type { AppEvent, ElementTree, RenderResult } from '../../shared/app-runtime.js';
import type { Scope } from '../../shared/apps.js';

type Props = React.ComponentProps<typeof Board> & {
  onText?: (text: string) => void;
  onReady?: (ok: boolean) => void;
};

export function Surface(props: Props) {
  return props.layout.program ? <Custom {...props} /> : <Board {...props} />;
}

function build(doc: Document, item: ElementTree): Node {
  if (typeof item === 'string') return doc.createTextNode(item);
  const el = item.svg
    ? doc.createElementNS('http://www.w3.org/2000/svg', item.tag)
    : doc.createElement(item.tag);
  for (const [key, value] of item.attrs) el.setAttribute(key, value);
  if (item.tag === 'input' || item.tag === 'textarea') el.setAttribute('autocomplete', 'off');
  for (const child of item.children) el.appendChild(build(doc, child));
  return el;
}

type Interaction = AppEvent & { filter?: string; search?: boolean; name?: string };
const valid = (s?: string): s is string =>
  !!s && s.length <= 120 && !Object.hasOwn(Object.prototype, s) && s !== 'prototype';

function Custom({ data, layout, scope, set, onText, onReady }: Props) {
  const [doc, load] = useState<Document | null>(null);
  const [error, warn] = useState('');
  const [revision, retry] = useState(0);
  const [working, work] = useState(true);
  const latest = useRef(scope);
  latest.current = scope;
  useEffect(() => {
    if (!doc || !layout.program) return;
    const worker = new Worker(new URL('./app-runtime.ts', import.meta.url), { type: 'module' });
    let timer: number;
    let current = latest.current;
    let pending: Scope | undefined;
    const queue: Interaction[] = [];
    let stopped = false;
    warn('');
    work(true);
    onReady?.(false);
    const styles = getComputedStyle(document.documentElement);
    const base = doc.createElement('style');
    const vars = ['ink', 'subtle', 'panel', 'canvas', 'accent', 'accent-soft', 'line', 'surface']
      .map((k) => '--' + k + ':' + styles.getPropertyValue('--' + k))
      .join(';');
    base.textContent = `:root{${vars}}*{box-sizing:border-box}body{margin:0;padding:20px;color:var(--ink);font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}button,input,select,textarea{font:inherit;color:inherit;background:var(--canvas);border:1px solid var(--line);border-radius:8px;padding:.45em .75em;max-width:100%}button{cursor:pointer}button:hover{background:var(--accent-soft)}:focus-visible{outline:2px solid var(--accent)}svg{max-width:100%}@media print{body{background:white;color:black;print-color-adjust:exact}button{display:none}table,svg,figure{break-inside:avoid}}table{border-collapse:collapse}td,th{text-align:left;padding:6px;border-bottom:1px solid var(--line)}`;
    doc.head.replaceChildren(base);
    doc.body.replaceChildren();
    function stop(message?: string) {
      stopped = true;
      window.clearTimeout(timer);
      worker.terminate();
      if (message) {
        warn(message);
        work(false);
        onReady?.(false);
      }
    }
    function next() {
      if (stopped || pending || !queue.length) return;
      const event = queue.shift()!;
      const state = JSON.parse(current.state ?? '{}');
      if (valid(event.name)) state[event.name] = event.checked ?? event.value;
      const filters = { ...current.filters };
      if (valid(event.filter)) {
        if (event.value) filters[event.filter] = event.value.slice(0, 16000);
        else delete filters[event.filter];
      }
      pending = {
        filters,
        search: event.search ? (event.value ?? '').slice(0, 300) : current.search,
        state: JSON.stringify(state),
      };
      timer = window.setTimeout(() => stop('This app took too long to respond.'), 8000);
      worker.postMessage({
        event,
        scope: pending,
        ...(event.type === 'render' ? { program: layout.program, tables: data } : {}),
      });
    }
    worker.onerror = () => stop('Could not start the app runtime.');
    worker.onmessage = ({ data: result }: MessageEvent<RenderResult & { error?: string }>) => {
      if (stopped || !pending) return;
      window.clearTimeout(timer);
      if (result.error) return stop(result.error);
      try {
        current = { ...pending, state: result.state };
        pending = undefined;
        // Preserve focus and the caret while a calculation updates the view.
        if (!queue.length) {
          const focus = doc.activeElement as HTMLInputElement | null;
          const name = focus?.getAttribute('name');
          const start = focus?.selectionStart,
            end = focus?.selectionEnd;
          const scroll = doc.documentElement.scrollTop;
          doc.body.replaceChildren(...result.tree.map((n) => build(doc, n)));
          doc.documentElement.scrollTop = scroll;
          if (name) {
            const field = doc.getElementsByName(name)[0] as HTMLInputElement | undefined;
            field?.focus({ preventScroll: true });
            if (start != null && end != null && field?.selectionStart != null)
              field.setSelectionRange(start, end);
          }
          set(current);
          work(false);
          onReady?.(true);
          onText?.(result.text.slice(0, 4500));
        }
        next();
      } catch {
        stop('Frame could not display the app output.');
      }
    };
    const act = (e: Event) => {
      const node = e.target as HTMLElement;
      const click = e.type === 'click';
      const field = (click ? node.closest('[data-action]') : node) as HTMLInputElement | null;
      if (!field || stopped) return;
      const control = /^(INPUT|SELECT|TEXTAREA)$/.test(field.tagName);
      if (click === control) return;
      const check = field.type === 'checkbox' || field.type === 'radio';
      if (!click && e.type !== (field.tagName === 'SELECT' || check ? 'change' : 'input')) return;
      const name = field.getAttribute('name') ?? undefined;
      const event: Interaction = {
        type: e.type as AppEvent['type'],
        name,
        action: field.dataset.action ?? name,
        filter: field.dataset.filter,
        search: field.hasAttribute('data-search'),
        value: click ? (field.dataset.value ?? field.value) : field.value,
        checked: field.type === 'checkbox' ? field.checked : undefined,
      };
      if (event.type === 'input' && queue.at(-1)?.type === 'input' && queue.at(-1)?.name === name)
        queue.pop();
      if (queue.length < 30) queue.push(event);
      next();
    };
    const events = ['click', 'input', 'change'];
    events.forEach((type) => doc.addEventListener(type, act));
    queue.push({ type: 'render' });
    next();
    return () => {
      stop();
      events.forEach((type) => doc.removeEventListener(type, act));
    };
  }, [doc, data, layout.program, revision]);
  return (
    <div className="app-custom">
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            onClick={() => {
              set({ filters: {}, search: '' });
              retry(revision + 1);
            }}
          >
            Restart app
          </button>
        </p>
      )}
      {working && <small role="status">Rendering app…</small>}
      <iframe
        sandbox="allow-same-origin allow-modals"
        title={layout.name + ' workspace'}
        src="/api/apps-display"
        onLoad={(e) => load(e.currentTarget.contentDocument)}
      />
    </div>
  );
}
