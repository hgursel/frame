import React from 'react';

const templates = [
  [
    'Policy research',
    'Find the current policy or procedure for [topic]. Cite each supporting passage. Summarize the steps, exceptions, effective dates and unresolved questions. If our documents do not answer this, say what is missing.',
  ],
  [
    'Compare documents',
    'Compare [document A] and [document B]. Cite both sources, distinguish additions from conflicting requirements, and list the decisions that need human review.',
  ],
  [
    'SQL analysis',
    'Using approved read-only SQL, analyze [metric] by [dimension] for [date range]. Confirm the definitions and filters, check for missing or duplicate records, and summarize the trend with row counts and limitations.',
  ],
  [
    'Scheduled report',
    'Prepare a scheduled task for [schedule and timezone] to report [metric] using the project’s read-only SQL connection. Include the date range, totals and exceptions. Generate a PDF if Reports is enabled. Leave email recipients empty and wait for my activation.',
  ],
  [
    'IT operations',
    'Investigate [IT issue] using our procedures and approved MCP lookup tools. Keep internal details out of external requests. Cite the sources, separate observations from hypotheses, and propose next steps without changing systems.',
  ],
];
export function WorkflowPicker({
  onSelect,
  dialog,
}: {
  onSelect: (text: string) => void;
  dialog: React.RefObject<HTMLDialogElement | null>;
}) {
  return (
    <dialog
      className="library-reader"
      aria-label="Prompt templates"
      ref={dialog}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.stopPropagation();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dialog.current?.close();
      }}
    >
      <div className="library-reader-body">
        <button
          type="button"
          className="library-close"
          aria-label="Close templates"
          onClick={() => dialog.current?.close()}
        >
          ×
        </button>
        <h2>Prompt templates</h2>
        <p className="muted">Choose a draft and fill in the brackets before sending.</p>
        {templates.map(([name, text]) => (
          <button
            key={name}
            className="workflow-choice"
            type="button"
            onClick={() => {
              dialog.current?.close();
              onSelect(text!);
            }}
          >
            <strong>{name}</strong>
            <span>{text}</span>
          </button>
        ))}
      </div>
    </dialog>
  );
}
