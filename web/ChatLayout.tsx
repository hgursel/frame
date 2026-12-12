import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import type { Conversation, DisplayMessage } from '../shared/types.js';
import type { DraftImage } from './ChatImages.js';

export function SidebarResize({ storageKey }: { storageKey: string }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(storageKey)) || 260);
  function resize(next: number) {
    setWidth(Math.max(220, Math.min(next, 480)));
  }
  useLayoutEffect(() => {
    const sidebar = document.getElementById('workspace-navigation');
    sidebar?.style.setProperty('--sidebar-width', width + 'px');
  }, [width]);
  useEffect(() => {
    localStorage.setItem(storageKey, String(width));
  }, [storageKey, width]);
  return (
    <div
      className="resize-handle"
      role="separator"
      tabIndex={0}
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuemin={220}
      aria-valuemax={480}
      aria-valuenow={width}
      title="Drag to resize · Double-click to reset"
      onDoubleClick={() => resize(260)}
      onPointerDown={(e) => {
        if (e.button === 0) {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          resize(width + (e.key === 'ArrowLeft' ? -16 : 16));
        }
        if (e.key === 'Home') resize(220);
        if (e.key === 'End') resize(480);
        if (e.key === 'Enter') resize(260);
      }}
    />
  );
}

export function RenameChat({
  chat,
  close,
  save,
}: {
  chat: Conversation;
  close: () => void;
  save: (title: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(chat.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector('input')?.select();
  }, []);
  return (
    <dialog ref={dialog} className="remove-dialog" aria-label="Rename conversation" onClose={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim() || busy) return;
          setBusy(true);
          try {
            await save(title.trim());
            close();
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <h2>Rename conversation</h2>
        <input
          aria-label="Conversation title"
          value={title}
          required
          maxLength={160}
          onChange={(e) => setTitle(e.target.value)}
        />
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !title.trim()}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function useComposerHeight(value: string, visible: boolean) {
  const input = useRef<HTMLTextAreaElement>(null);
  function measure() {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }
  useLayoutEffect(measure, [value, visible]);
  useLayoutEffect(() => {
    if (!visible || !input.current) return;
    let width = 0;
    const observer = new ResizeObserver((entries) => {
      const current = entries[0]!.contentRect.width;
      if (width !== current) {
        width = current;
        measure();
      }
    });
    observer.observe(input.current);
    return () => observer.disconnect();
  }, [visible]);
  return input;
}

export function editPictures(chatId: string, message: DisplayMessage): Promise<DraftImage[]> {
  return Promise.all(
    (message.images || []).map(async ({ id }, i) => {
      const response = await fetch(`/api/conversations/${chatId}/images/${id}`);
      if (!response.ok) throw new Error('An attached image is no longer available.');
      const blob = await response.blob();
      const mimeType = blob.type;
      if (mimeType !== 'image/png' && mimeType !== 'image/jpeg')
        throw new Error('Unsupported image.');
      return new Promise<DraftImage>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve({ name: `Image ${i + 1}`, mimeType, data: String(reader.result).split(',')[1]! });
        reader.onerror = () => reject(new Error('Unable to read attached image.'));
        reader.readAsDataURL(blob);
      });
    }),
  );
}
