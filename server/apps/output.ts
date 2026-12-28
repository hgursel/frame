import { renderText } from './custom.js';
import { z } from 'zod';
import { display, series, grouped, filtered, scopeSchema, type View } from '../../shared/apps.js';
import { appCommand } from '../python.js';
import { fail } from './data.js';
import type { ReportsPlugin } from '../plugins/reports/service.js';

export const exportSchema = z.object({
  scope: scopeSchema,
  format: z.enum(['csv', 'xlsx', 'pdf']),
  source: z.string().max(120).optional(),
  updated: z.string(),
});
export async function output(
  python: string,
  reports: ReportsPlugin,
  view: View,
  request: z.infer<typeof exportSchema>,
) {
  const { scope, format, source, updated } = request;
  if (updated !== view.updated) throw fail('Data changed. Reopen the app before exporting.', 409);
  const data = filtered(view.data, scope);
  if (format === 'csv' && (!source || !Object.hasOwn(data, source))) throw fail('Select a table.');
  const pages =
    format === 'pdf'
      ? view.layout.program
        ? [
            {
              title: 'Current view',
              widgets: [],
              narrative: await renderText(view.layout, view.data, scope),
            },
          ]
        : view.layout.pages.map((p) => ({
            ...p,
            widgets: p.widgets.map((w) => {
              if (w.kind === 'table') return w;
              const points = series(data[w.source], grouped(w, scope)).map((p) => ({
                ...p,
                display: display(p.value, w),
              }));
              return { ...w, points, metric: points[0]?.display ?? '0' };
            }),
          }))
      : undefined;
  const result = await appCommand(python, {
    op: format,
    data,
    pages,
    source,
    updated,
    name: view.name,
    profile: reports.profile(),
    filters:
      [...Object.entries(scope.filters).map(([k, v]) => k + ' = ' + v), scope.search]
        .filter(Boolean)
        .join(' | ') || 'All records',
  });
  return {
    filename: (view.name.replace(/[^A-Za-z0-9_-]+/g, '-') || 'Dashboard') + '.' + format,
    content: Buffer.from(result, 'base64'),
  };
}
