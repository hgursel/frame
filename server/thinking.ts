import { z } from 'zod';
import { selectedLevel, type ThinkingSettings } from '../shared/thinking.js';

export const levelValue = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_.-]+$/, 'Use a short API value without spaces.');

export const thinkingSchema = z
  .object({
    enabled: z.boolean(),
    // Allow effort fields only. A profile must never override messages, model, tools, etc.
    parameter: z
      .string()
      .trim()
      .max(64)
      .regex(
        /^(reasoning|thinking)(_[a-z0-9]+)*$/,
        'Use a top-level reasoning or thinking parameter such as reasoning_effort.',
      ),
    levels: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(32),
          value: levelValue,
          enabled: z.boolean(),
          isDefault: z.boolean(),
        }),
      )
      .min(1)
      .max(16),
  })
  .refine(
    ({ levels }) =>
      levels.filter((l) => l.isDefault).length === 1 &&
      levels.some((l) => l.isDefault && l.enabled),
    'Choose one enabled thinking level as the default.',
  )
  .refine(
    ({ levels }) =>
      new Set(levels.map((l) => l.value)).size === levels.length &&
      new Set(levels.map((l) => l.label.toLowerCase())).size === levels.length,
    'Each thinking level needs a unique name and API value.',
  );

export function checkThinking(config: ThinkingSettings | undefined, choice?: string | null) {
  if (choice != null && selectedLevel(config, choice)?.value !== choice)
    throw Object.assign(
      new Error('This thinking level is unavailable. Refresh the page and choose again.'),
      { statusCode: 409 },
    );
}
