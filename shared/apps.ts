import { z } from 'zod';

const label = z.string().trim().min(1).max(120);
const key = label.refine(
  (s) => !Object.hasOwn(Object.prototype, s) && s !== 'prototype',
  'Reserved field name',
);
const cell = z.union([z.string().max(16000), z.number().finite(), z.boolean(), z.null()]);
export const rowsSchema = z.array(z.record(key, cell)).max(50000);
export type Row = z.infer<typeof rowsSchema>[number];
export type Tables = Record<string, Row[]>;
const argument = key.refine((v) => /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(v));
const feed = z.discriminatedUnion('type', [
  z.object({ type: z.literal('file'), name: key }),
  z.object({
    type: z.literal('sql'),
    name: key,
    database: label,
    sql: z.string().min(1).max(32000),
  }),
  z.object({
    type: z.literal('rest'),
    name: key,
    connection: z.uuid(),
    path: z.string().max(300).default(''),
  }),
  z.object({
    type: z.literal('mcp'),
    name: key,
    // A draft may need its lookup selected in preview. Publication still requires a live approved alias.
    alias: z.string().trim().max(120).default(''),
    args: z.record(z.string(), z.unknown()).default({}),
    pagination: z
      .union([
        z.object({ argument, next: z.string().min(1).max(300) }).strict(),
        z
          .object({
            argument,
            size: z.number().int().min(1).max(50000),
            step: z.number().int().positive(),
          })
          .strict(),
      ])
      .optional(),
    batch: z
      .object({ source: key, field: key, argument, size: z.number().int().min(1).max(1000) })
      .optional(),
    fields: z.record(key, key).optional(),
    path: z.string().max(300).default(''),
  }),
  z.object({ type: z.literal('join'), name: key, left: key, right: key, on: key, foreign: key }),
]);
const widget = z.object({
  kind: z.enum(['metric', 'bar', 'line', 'table']),
  title: label,
  source: key,
  width: z.enum(['quarter', 'third', 'half', 'full']).optional(),
  group: key.optional(),
  value: key.optional(),
  operation: z.enum(['count', 'sum', 'average', 'min', 'max']).default('count'),
  columns: z.array(key).min(1).max(60).optional(),
  drill: key.optional(),
  format: z.enum(['number', 'usd', 'percent']).default('number'),
});
export const definition = z
  .object({
    name: label,
    description: z.string().max(400).default(''),
    sources: z.array(feed).max(12).default([]),
    program: z.string().trim().min(1).max(80000).optional(),
    pages: z
      .array(z.object({ title: label, widgets: z.array(widget).min(1).max(24) }))
      .max(8)
      .default([]),
    filters: z
      .array(z.object({ field: key, initial: z.string().max(300).default('') }))
      .max(12)
      .default([]),
  })
  .refine(
    (s) => (s.program ? !s.pages.length : !!s.pages.length && !!s.sources.length),
    'Supply either a custom program or dashboard pages with sources.',
  );

// Separate the manifest from unescaped program text so the model can write normal JS.
export function parseDesign(raw: string) {
  const boundary = /^---[ \t]*\r?$/m.exec(raw);
  if (!boundary) return definition.parse(JSON.parse(raw));
  const manifest = JSON.parse(raw.slice(0, boundary.index));
  return definition.parse({ ...manifest, program: raw.slice(boundary.index + boundary[0].length) });
}
export type Definition = z.infer<typeof definition>;
export type Layout = Omit<Definition, 'sources'>;
export type Widget = z.infer<typeof widget>;
export const scopeSchema = z.object({
  filters: z.record(key, z.string().max(16000)),
  search: z.string().max(300),
  // Transient app state is used to reproduce a requested report. Never store it in the shared dataset.
  state: z.string().max(32000).optional(),
});
export type Scope = z.infer<typeof scopeSchema>;
export const audience = z.object({
  everyone: z.boolean(),
  users: z.array(z.uuid()),
  departments: z.array(z.uuid()),
  refresh: z.boolean(),
});
export type Audience = z.infer<typeof audience>;
export type Card = {
  id: string;
  name: string;
  description: string;
  version: number;
  updated: string;
  edit: boolean;
  refresh: boolean;
  thumbnail: { title: string; kind: Widget['kind'] | 'custom'; values: number[]; label: string }[];
};
export type View = Card & { layout: Layout; data: Tables };
export type Design = {
  id: string;
  projectId: string;
  version: number;
  spec: Definition;
  access: Audience;
  versions: { version: number; name: string; updated: string }[];
};
export type Thread = { id: string; title: string; updated: string };
export type Turn = { question: string; answer: string; updated: string };
export function defaults(layout: Layout): Scope {
  return {
    filters: Object.fromEntries(
      layout.filters.filter((f) => f.initial).map((f) => [f.field, f.initial]),
    ),
    search: '',
  };
}
export function filtered(data: Tables, scope: Scope): Tables {
  const q = scope.search.toLowerCase().trim(),
    filters = Object.entries(scope.filters);
  return Object.fromEntries(
    Object.entries(data).map(([name, rows]) => [
      name,
      rows.filter(
        (r) =>
          filters.every(([k, v]) => !Object.hasOwn(r, k) || String(r[k] ?? '') === v) &&
          (!q ||
            Object.values(r).some((v) =>
              String(v ?? '')
                .toLowerCase()
                .includes(q),
            )),
      ),
    ]),
  );
}
export function grouped(w: Widget, scope: Scope) {
  return w.drill && w.group && Object.hasOwn(scope.filters, w.group) ? { ...w, group: w.drill } : w;
}
export function series(rows: Row[], w: Widget) {
  const groups = new Map<string, { total: number; count: number; min: number; max: number }>();
  for (const r of rows) {
    const k = w.kind !== 'metric' && w.group ? String(r[w.group] ?? '') : 'Total';
    const item = groups.get(k) ?? { total: 0, count: 0, min: Infinity, max: -Infinity };
    groups.set(k, item);
    const raw = w.value ? r[w.value] : 1;
    if (w.operation !== 'count' && (raw === null || raw === '' || !Number.isFinite(Number(raw))))
      continue;
    const n = w.operation === 'count' ? 1 : Number(raw);
    item.count++;
    item.total += n;
    item.min = Math.min(item.min, n);
    item.max = Math.max(item.max, n);
  }
  return [...groups].map(([label, g]) => ({
    label,
    value: !g.count
      ? 0
      : w.operation === 'min'
        ? g.min
        : w.operation === 'max'
          ? g.max
          : w.operation === 'average'
            ? g.total / g.count
            : g.total,
  }));
}
export function display(n: number, w: Widget) {
  return n.toLocaleString('en-US', {
    maximumFractionDigits: 2,
    ...(w.format === 'usd'
      ? { style: 'currency', currency: 'USD' }
      : w.format === 'percent'
        ? { style: 'percent' }
        : {}),
  });
}
export function thumbnail(layout: Layout, tables: Tables, preview?: string): Card['thumbnail'] {
  if (layout.program)
    return [
      {
        kind: 'custom',
        title: layout.name,
        label: preview?.slice(0, 180) || layout.description,
        values: [],
      },
    ];
  const scope = defaults(layout),
    data = filtered(tables, scope);
  return layout.pages[0].widgets.slice(0, 6).map((w) => {
    const rows = data[w.source];
    const values =
      w.kind === 'table'
        ? []
        : series(rows, grouped(w, scope))
            .slice(0, 8)
            .map((v) => v.value);
    return {
      kind: w.kind,
      title: w.title,
      values,
      label:
        w.kind === 'metric'
          ? display(values[0] ?? 0, w)
          : w.kind === 'table'
            ? rows.length + ' rows'
            : '',
    };
  });
}
export function appBlock(text: string) {
  return /\x60{3}frame-app\s*([\s\S]*?)\x60{3}/i.exec(text)?.[1]?.trim();
}
