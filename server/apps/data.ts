import type { draftRepair } from './builder.js';
import { LookupError, readMcp, type Inspection } from './mcp.js';
import { z } from 'zod';
import { rowsSchema, type Definition, type Tables, type Row } from '../../shared/apps.js';
import { classify, commandSchema } from '../plugins/mssql/policy.js';
import type { MssqlPlugin } from '../plugins/mssql/service.js';
import type { Runner } from '../runner.js';
import type { Store } from '../store.js';
export const fail = (message: string, statusCode = 400) =>
  Object.assign(new Error(message), { statusCode });
export const endpoint = z.object({
  name: z.string().trim().min(1).max(100),
  url: z.url().refine((v) => {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && !u.hash;
  }, 'Use an HTTPS URL without embedded credentials'),
  auth: z.enum(['none', 'Bearer', 'X-API-Key']),
  secret: z
    .string()
    .trim()
    .max(4096)
    .regex(/^[\x20-\x7e]*$/)
    .default(''),
});
async function rest(store: Store, id: string, signal: AbortSignal) {
  const c = endpoint.parse(store.db.prepare('SELECT * FROM app_connections WHERE id=?').get(id));
  const headers = new Headers({ Accept: 'application/json' });
  if (c.auth === 'Bearer') headers.set('Authorization', 'Bearer ' + c.secret);
  if (c.auth === 'X-API-Key') headers.set('X-API-Key', c.secret);
  const res = await fetch(c.url, { redirect: 'error', headers, signal });
  if (!res.ok || !res.body) throw fail('REST request failed');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of res.body) {
    if ((size += part.length) > 8000000) throw fail('Response too large');
    parts.push(Buffer.from(part));
  }
  return JSON.parse(Buffer.concat(parts).toString());
}
function extract(data: unknown, path: string) {
  for (const k of path ? path.split('.') : []) {
    if (!data || typeof data !== 'object' || !Object.hasOwn(data, k))
      throw fail('Missing data path');
    data = (data as Record<string, unknown>)[k];
  }
  return Array.isArray(data) ? data : [data];
}
export async function resolveData(
  store: Store,
  runner: Runner,
  sql: MssqlPlugin,
  project: string,
  spec: Definition,
  files: Tables,
  previous: Tables = {},
  repair?: ReturnType<typeof draftRepair>,
) {
  const data: Tables = Object.create(null);
  const signal = AbortSignal.timeout(repair ? 140000 : 45000);
  let size = 0;
  for (const s of spec.sources) {
    if (data[s.name]) throw fail('Each data source must have a unique name.');
    let output: unknown;
    try {
      switch (s.type) {
        case 'file':
          output = files[s.name] ?? previous[s.name];
          break;
        case 'sql': {
          const settings = sql.requireProject(project),
            command = commandSchema.parse(s);
          if (classify(command, settings) !== 'read') throw fail('Read-only SQL required.');
          const result = await sql.driver.execute(settings, 'read', command, signal);
          if (result.truncated || new Set(result.columns).size !== result.columns.length)
            throw fail('Truncated or ambiguous dataset.');
          output = result.rows.map((row) =>
            Object.fromEntries(
              result.columns.map((name, i) => [
                name,
                row[i] instanceof Date ? row[i].toISOString() : row[i],
              ]),
            ),
          );
          break;
        }
        case 'rest':
          output = extract(await rest(store, s.connection, signal), s.path);
          break;
        case 'mcp': {
          for (;;) {
            const shape: Inspection = {};
            try {
              const rows = await readMcp(
                runner.mcp!,
                project,
                s,
                signal,
                data,
                spec.sources,
                repair ? shape : undefined,
              );
              if (repair && rows.length) {
                const keys = new Set(rows.flatMap(Object.keys));
                for (const page of spec.pages)
                  for (const w of page.widgets) {
                    if (w.source !== s.name) continue;
                    for (const field of [w.group, w.drill, w.value, ...(w.columns ?? [])]) {
                      if (field && !keys.has(field))
                        throw new LookupError('Unknown column “' + field + '” in ' + w.title);
                    }
                  }
              }
              output = rows;
              break;
            } catch (e) {
              if (!repair || !(e instanceof LookupError) || signal.aborted) throw e;
              const next = await repair(s, e.message, shape);
              if (!next) throw e;
              // The parsed draft belongs to this request and is returned for publisher review.
              Object.assign(s, next);
            }
          }
          break;
        }
        case 'join': {
          const lookup = new Map<unknown, Row>();
          for (const row of data[s.right]) {
            if (row[s.foreign] == null || lookup.has(row[s.foreign]))
              throw fail('Invalid join key');
            lookup.set(row[s.foreign], row);
          }
          let bytes = 0;
          output = data[s.left].map((row) => {
            if (!Object.hasOwn(row, s.on)) throw fail('Invalid join key');
            const combined = { ...lookup.get(row[s.on]), ...row };
            if ((bytes += JSON.stringify(combined).length) > 8000000) throw fail('Join too large');
            return combined;
          });
          break;
        }
      }
      signal.throwIfAborted();
      const rows = rowsSchema.parse(output);
      if (rows.some((r) => !Object.keys(r).length || Object.keys(r).length > 150))
        throw fail('Invalid row.');
      data[s.name] = rows;
    } catch (error) {
      if (s.type === 'mcp') {
        const reason =
          error instanceof LookupError
            ? error.message
            : 'Expected JSON records with up to 150 columns and 16,000 characters per cell. Check the result path.';
        throw fail('Could not load “' + s.name + '”. ' + reason + ' No shared data changed.', 422);
      }
      throw fail(
        'Could not load “' +
          s.name +
          '”. Check the connection, read permissions, file and result shape. No shared data changed.',
        422,
      );
    }
    if ((size += Buffer.byteLength(JSON.stringify(data[s.name]))) > 8000000)
      throw fail('App data exceeds 8 MB. Narrow the sources.');
  }
  validate(spec, data);
  return data;
}
function validate(spec: Definition, data: Tables) {
  const fields = new Map(
    Object.entries(data).map(([name, rows]) => [name, new Set(rows.flatMap(Object.keys))]),
  );
  for (const keys of fields.values())
    if (keys.size > 150) throw fail('Limit each source to 150 columns.');
  for (const p of spec.pages)
    for (const w of p.widgets) {
      const keys = fields.get(w.source);
      if (!keys) throw fail('Missing source for ' + w.title);
      if (['bar', 'line'].includes(w.kind) && !w.group)
        throw fail('Choose a grouping column for ' + w.title);
      if (w.operation !== 'count' && !w.value) throw fail('Choose a value column for ' + w.title);
      for (const k of [w.value, w.group, w.drill, ...(w.columns ?? [])]) {
        if (k && keys.size && !keys.has(k)) throw fail('Unknown column “' + k + '” in ' + w.title);
      }
    }
  for (const f of spec.filters)
    if ([...fields.values()].every((keys) => keys.size && !keys.has(f.field)))
      throw fail('Unknown filter ' + f.field);
}
