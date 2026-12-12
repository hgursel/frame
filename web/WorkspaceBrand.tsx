import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './Icon.js';

const greetings = ['Welcome back', 'Hi', 'Ready to get started'];
const greetingKey = 'frame-next-greeting';

export function Welcome({ firstName }: { firstName: string }) {
  const [index] = useState(() => {
    try {
      const n = Number(sessionStorage.getItem(greetingKey));
      return Number.isInteger(n) && n >= 0 && n < greetings.length ? n : 0;
    } catch {
      return 0;
    }
  });
  const [logo, setLogo] = useState('');
  useEffect(() => {
    try {
      sessionStorage.setItem(greetingKey, String((index + 1) % greetings.length));
    } catch {
      // A blocked storage preference should never prevent starting a conversation.
    }
    let active = true;
    void api<{ logo: string }>('/workspace-logo')
      .then((data) => {
        if (active) setLogo(data.logo);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [index]);
  return (
    <>
      {logo && (
        <img className="workspace-logo" src={'data:image/png;base64,' + logo} alt="Company logo" />
      )}
      <h1>
        {greetings[index]}
        {firstName ? ', ' + firstName : ''}
        {index === 2 ? '?' : ''}
      </h1>
    </>
  );
}

export function LogoPicker({
  value,
  change,
  loading,
}: {
  value: string | undefined;
  change: (data: string) => void;
  loading: (busy: boolean) => void;
}) {
  const [current, setCurrent] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void api<{ logo: string }>('/workspace-logo')
      .then((data) => {
        if (active) setCurrent(data.logo);
      })
      .catch(() => {
        if (active) setError('Could not load the saved logo.');
      });
    return () => {
      active = false;
    };
  }, []);
  const logo = value ?? current;
  const choose = async (file: File) => {
    loading(true);
    setError('');
    try {
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        file.size > 5 * 1024 * 1024
      )
        throw new Error('Choose a PNG, JPEG or WebP image up to 5 MiB.');
      const pic = await createImageBitmap(file);
      try {
        const ratio = Math.min(1, 720 / pic.width, 288 / pic.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(pic.width * ratio));
        canvas.height = Math.max(1, Math.round(pic.height * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Unable to resize this image.');
        ctx.drawImage(pic, 0, 0, canvas.width, canvas.height);
        change(canvas.toDataURL('image/png').split(',')[1]!);
      } finally {
        pic.close();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      loading(false);
    }
  };
  return (
    <div className="workspace-brand">
      <div className="brand-preview">
        {logo ? (
          <img src={'data:image/png;base64,' + logo} alt="Company logo preview" />
        ) : (
          <Icon name="image" size={26} />
        )}
      </div>
      <div>
        <strong>Company logo</strong>
        <p className="muted">
          Centered above the greeting in new chats. PNG, JPEG or WebP up to 5 MiB.
        </p>
        <div className="brand-actions">
          <label className="brand-file">
            <Icon name="upload" />
            {logo ? 'Replace logo' : 'Upload logo'}
            <input
              aria-label="Upload company logo"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void choose(f);
              }}
            />
          </label>
          {logo && (
            <button
              type="button"
              onClick={() => {
                change('');
                setError('');
              }}
            >
              Remove logo
            </button>
          )}
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
