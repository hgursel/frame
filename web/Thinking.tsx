import React, { useEffect, useRef, useState } from 'react';
import { selectedLevel, type ThinkingSettings, type ThinkingLevel } from '../shared/thinking.js';
import { Icon } from './Icon.js';

const initial: ThinkingSettings = {
  enabled: false,
  parameter: 'reasoning_effort',
  levels: [
    ['Off', 'none'],
    ['Low', 'low'],
    ['Medium', 'medium'],
    ['High', 'high'],
    ['Extra High', 'xhigh'],
    ['Max', 'max'],
  ].map(([label, value]) => ({
    label,
    value,
    enabled: ['none', 'low', 'high', 'xhigh'].includes(value),
    isDefault: value === 'high',
  })),
};

export function ThinkingEditor({
  config = initial,
  change,
}: {
  config?: ThinkingSettings;
  change: (config: ThinkingSettings) => void;
}) {
  const update = (levels: ThinkingLevel[]) => change({ ...config, levels });
  const edit = (index: number, patch: Partial<ThinkingLevel>) =>
    update(config.levels.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <fieldset className="context-settings thinking-editor">
      <legend>Thinking</legend>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={config.enabled}
          onChange={(e) => change({ ...config, enabled: e.target.checked })}
        />
        Enable thinking slider
      </label>
      {config.enabled && (
        <>
          <small>
            Choose the supported levels from lowest to highest. Scheduled tasks and chats without a
            project or chat preference use this default.
          </small>
          <label>
            API parameter
            <input
              required
              maxLength={64}
              value={config.parameter}
              onChange={(e) => change({ ...config, parameter: e.target.value })}
            />
          </label>
          <div className="level-row level-head" aria-hidden="true">
            <span>Use</span>
            <span>Chat label</span>
            <span>API value</span>
            <span>Default</span>
          </div>
          {config.levels.map((row, i) => (
            <div className="level-row" key={i}>
              <input
                type="checkbox"
                aria-label={'Enable ' + row.label}
                checked={row.enabled}
                disabled={row.isDefault}
                onChange={(e) => edit(i, { enabled: e.target.checked })}
              />
              <input
                required
                aria-label={'Level ' + (i + 1) + ' label'}
                maxLength={32}
                value={row.label}
                onChange={(e) => edit(i, { label: e.target.value })}
              />
              <input
                required
                aria-label={'Level ' + (i + 1) + ' API value'}
                maxLength={64}
                value={row.value}
                onChange={(e) => edit(i, { value: e.target.value })}
              />
              <input
                type="radio"
                name="defaultThinking"
                aria-label={'Default to ' + row.label}
                disabled={!row.enabled}
                checked={row.isDefault}
                onChange={() => update(config.levels.map((l, j) => ({ ...l, isDefault: i === j })))}
              />
              <button
                type="button"
                aria-label={'Remove ' + row.label + ' level'}
                disabled={row.isDefault}
                onClick={() => update(config.levels.filter((_, j) => j !== i))}
              >
                <Icon name="trash" size={15} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className="add-level"
            disabled={config.levels.length >= 16}
            onClick={() =>
              update([...config.levels, { label: '', value: '', enabled: true, isDefault: false }])
            }
          >
            <Icon name="plus" size={15} /> Add custom level
          </button>
        </>
      )}
    </fieldset>
  );
}

export function ThinkingSlider({
  config,
  choice,
  projectDefault,
  disabled,
  onSelect,
}: {
  config: ThinkingSettings;
  choice?: string | null;
  projectDefault?: string | null;
  disabled: boolean;
  onSelect: (choice: string | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<number>();
  const dragging = useRef(false);
  const levels = config.levels.filter((l) => l.enabled);
  const selected = selectedLevel(config, choice, projectDefault);
  const current = preview === undefined ? selected : levels[preview];
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  if (!current || levels.length < 2) return null;
  const commit = (index: number) => {
    setPreview(undefined);
    if (!disabled && levels[index] !== selected) onSelect(levels[index].value);
  };
  return (
    <div
      className="thinking-control"
      ref={root}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="thinking-trigger"
        aria-expanded={open}
        disabled={disabled}
        aria-label={'Thinking level, ' + current.label}
        onClick={() => setOpen(!open)}
      >
        <Icon name="clock" size={16} />
        <span>{current.label}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path
            d="m2 4 4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {open && (
        <div className="thinking-popover" role="group" aria-label="Thinking">
          <div>
            Thinking level <strong>{current.label}</strong>
          </div>
          <input
            autoFocus
            type="range"
            aria-label="Thinking level"
            aria-valuetext={current.label}
            min={0}
            max={levels.length - 1}
            step={1}
            value={levels.indexOf(current)}
            onPointerDown={() => {
              dragging.current = true;
            }}
            onPointerUp={(e) => {
              dragging.current = false;
              commit(e.currentTarget.valueAsNumber);
            }}
            onPointerCancel={() => {
              dragging.current = false;
              setPreview(undefined);
            }}
            onChange={(e) =>
              dragging.current ? setPreview(e.target.valueAsNumber) : commit(e.target.valueAsNumber)
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                setOpen(false);
                trigger.current?.focus();
              }
            }}
          />
          <div className="thinking-stops" aria-hidden="true">
            {levels.map((l) => (
              <span key={l.value} title={l.label} />
            ))}
          </div>
          <div className="thinking-ends">
            <span>{levels[0].label}</span>
            <span>{levels.at(-1)!.label}</span>
          </div>
          {choice && (
            <button
              type="button"
              className="reset-thinking"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onSelect(null);
              }}
            >
              Use project setting ({selectedLevel(config, projectDefault)?.label})
            </button>
          )}
        </div>
      )}
    </div>
  );
}
