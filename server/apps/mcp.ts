import { StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Definition, Row, Tables } from '../../shared/apps.js';
import { McpRun, type McpService } from '../mcp/service.js';

type Source = Extract<Definition['sources'][number], { type: 'mcp' }>;
type RecordValue = Record<string, unknown>;
const record = (v: unknown): v is RecordValue =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
export class LookupError extends Error {}

function decode(text: string): unknown {
  const trimmed = text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1');
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new LookupError(
      'The lookup returned non-JSON text. Choose a lookup that returns JSON records.',
    );
  }
}

function payload(result: RecordValue): unknown {
  if (result.isError)
    throw new LookupError(
      'The MCP tool reported an error. Check its arguments and server permissions.',
    );
  const structured = result.structuredContent ?? result.toolResult;
  if (structured !== undefined) return structured;
  const blocks = Array.isArray(result.content)
    ? result.content
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
    : [];
  if (!blocks.length)
    throw new LookupError('The MCP tool returned no structured data or JSON text.');
  if (blocks.length === 1) return decode(blocks[0]);
  // Several MCP servers return a separate text content block for each record.
  return blocks.flatMap((b) => {
    const part = decode(b);
    return Array.isArray(part) ? part : [part];
  });
}

function rowsAt(value: unknown, path: string): unknown[] {
  const parts = path
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .replace(/^\./, '')
    .split('.')
    .filter(Boolean);
  if (
    parts[0] === 'structuredContent' &&
    !(record(value) && Object.hasOwn(value, 'structuredContent'))
  )
    parts.shift();
  for (const k of parts) {
    if (typeof value === 'string') value = decode(value);
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, k))
      throw new LookupError(
        'The selected result path was not found. Check the dotted path or leave it empty for automatic detection.',
      );
    value = (value as RecordValue)[k];
  }
  if (typeof value === 'string') value = decode(value);
  if (Array.isArray(value)) return value;
  if (!parts.length && record(value) && path.trim() !== '$') {
    // Infer a row list only when there is a single unambiguous array in the envelope.
    const lists: unknown[][] = [];
    function visit(v: unknown, depth: number) {
      if (Array.isArray(v)) {
        lists.push(v);
        return;
      }
      if (!record(v) || depth > 5 || lists.length > 1) return;
      for (const item of Object.values(v)) visit(item, depth + 1);
    }
    visit(value, 0);
    if (lists.length > 1)
      throw new LookupError(
        'The lookup returned multiple lists. Set the result path to the list of rows, for example data.items.',
      );
    if (lists.length) {
      // A single record can itself have a field like tags: ["managed"].
      const list = lists[0];
      const root = value;
      const envelope = ['items', 'ids', 'results', 'resources', 'data', 'result', 'value'].some(
        (k) => root[k] === list,
      );
      if (!envelope && list.length && !list.some(record) && Object.keys(value).length > 1)
        return [value];
      return list;
    }
    for (const key of ['result', 'data', 'results', 'items']) {
      const nested = value[key];
      if (typeof nested === 'string' && /^\s*[\[{]/.test(nested)) return rowsAt(decode(nested), '');
    }
  }
  if (record(value)) return [value];
  throw new LookupError(
    'The lookup did not return a table. Check the result path and tool arguments.',
  );
}

// Keep nested records usable as columns without executing or exposing server-supplied markup.
function flatten(value: unknown): Row {
  const row: Row = Object.create(null);
  function add(key: string, v: unknown, depth: number) {
    if (depth > 8)
      throw new LookupError('The result is deeply nested. Set a more specific result path.');
    if (record(v) && Object.keys(v).length) {
      for (const [k, field] of Object.entries(v)) add(key ? key + '.' + k : k, field, depth + 1);
      return;
    }
    if (Object.hasOwn(row, key))
      throw new LookupError(
        'The result has duplicate column names after flattening nested fields.',
      );
    row[key] =
      typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null
        ? v
        : JSON.stringify(v);
  }
  if (record(value)) for (const [k, v] of Object.entries(value)) add(k, v, 0);
  else add('value', value, 0);
  return row;
}
export function mcpRows(result: RecordValue, path: string) {
  const rows = rowsAt(payload(result), path);
  if (rows.length > 50000)
    throw new LookupError('The lookup returned more than 50,000 rows. Narrow the query.');
  return rows.map(flatten);
}
function nextCursor(value: unknown, path: string) {
  for (const k of path.split('.')) {
    if (!record(value) || !Object.hasOwn(value, k)) return undefined;
    value = value[k];
  }
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' && typeof value !== 'number')
    throw new LookupError('Expected a text or numeric page cursor.');
  return value;
}

export type Inspection = { columns?: string[]; lists?: string[] };
function inspectLists(value: unknown, depth = 0, prefix = '', lists: string[] = []): string[] {
  if (depth > 5 || lists.length >= 15) return lists;
  if (Array.isArray(value)) lists.push(prefix || '$');
  else if (record(value))
    for (const [k, v] of Object.entries(value)) {
      inspectLists(v, depth + 1, prefix ? prefix + '.' + k : k, lists);
      if (lists.length >= 15) break;
    }
  return lists;
}
export async function readMcp(
  service: McpService,
  project: string,
  s: Source,
  signal: AbortSignal,
  tables: Tables = {},
  sources: Definition['sources'] = [],
  inspect?: Inspection,
) {
  const run = new McpRun(service, project, true, signal);
  try {
    if (!run.tools.some((t) => t.alias === s.alias))
      throw new LookupError(
        'The saved lookup is unavailable. Check project availability and the Lookup permission in Admin → MCP, or select a replacement lookup.',
      );
    const { batch, pagination, fields } = s;
    let batches: unknown[][] = [[]];
    if (batch) {
      const upstream = sources.find((t) => t.name === batch.source);
      const server = (alias: string) => run.tools.find((t) => t.alias === alias)?.serverId;
      if (
        !Object.hasOwn(tables, batch.source) ||
        upstream?.type !== 'mcp' ||
        server(upstream.alias) !== server(s.alias)
      )
        throw new LookupError('Batch IDs must come from an earlier lookup on the same server.');
      const ids = [...new Set(tables[batch.source].map((r) => r[batch.field]))];
      if (
        ids.some((v) => typeof v !== 'string' && typeof v !== 'number') ||
        batch.argument === pagination?.argument
      )
        throw new LookupError('Check the batch ID field and argument.');
      batches = [];
      for (let i = 0; i < ids.length; i += batch.size) batches.push(ids.slice(i, i + batch.size));
    }
    const output: Row[] = [];
    let calls = 0,
      bytes = 0;
    for (const ids of batches) {
      const args = { ...s.args };
      if (batch) args[batch.argument] = ids;
      const seen = new Set<unknown>();
      let previousPage: string | undefined;
      while (true) {
        if (++calls > 50)
          throw new LookupError('More than 50 calls needed for this source. Narrow the lookup.');
        if (pagination) {
          const current = args[pagination.argument];
          if (seen.has(current)) throw new LookupError('The server repeated a page cursor.');
          seen.add(current);
        }
        const raw = payload(await run.lookup(s.alias, args));
        if (inspect) inspect.lists = inspectLists(raw);
        const items = rowsAt(raw, s.path);
        if (output.length + items.length > 50000)
          throw new LookupError('The lookup returned more than 50,000 rows. Narrow the query.');
        if (pagination && items.length) {
          const page = JSON.stringify(items);
          if (page === previousPage)
            throw new LookupError('The server repeated a page. Check the pagination argument.');
          previousPage = page;
        }
        const rows = items.map(flatten);
        const columns = new Set(rows.flatMap(Object.keys));
        if (inspect && rows.length) inspect.columns = [...columns].slice(0, 150);
        if (fields && rows.length && Object.values(fields).some((k) => !columns.has(k)))
          throw new LookupError('A mapped column was not found. Check the lookup fields.');
        for (const row of rows) {
          const selected = fields
            ? Object.fromEntries(
                Object.entries(fields).map(([name, key]) => [name, row[key] ?? null]),
              )
            : row;
          if ((bytes += Buffer.byteLength(JSON.stringify(selected))) > 8000000)
            throw new LookupError('Lookup exceeds 8 MB. Select fewer columns or narrow the query.');
          output.push(selected);
        }
        if (!pagination) break;
        if ('next' in pagination) {
          const cursor = nextCursor(raw, pagination.next);
          if (cursor === undefined) break;
          args[pagination.argument] = cursor;
        } else {
          if (rows.length < pagination.size) break;
          const current = args[pagination.argument];
          if (typeof current !== 'number' || !Number.isSafeInteger(current))
            throw new LookupError('Supply a numeric starting page or offset.');
          args[pagination.argument] = current + pagination.step;
        }
      }
    }
    return output;
  } catch (error) {
    if (error instanceof LookupError) throw error;
    if (signal.aborted)
      throw new LookupError('The MCP lookup timed out. Narrow the query or retry.');
    if (error instanceof StreamableHTTPError && (error.code === 401 || error.code === 403))
      throw new LookupError('MCP access denied. Check the saved credentials and permissions.');
    if (error instanceof Error && 'statusCode' in error && error.statusCode === 409)
      throw new LookupError(
        'The lookup changed or was disabled. Test the connection and review its tool permissions in Admin → MCP.',
      );
    if (error instanceof Error && error.message.includes('MCP response exceeded'))
      throw new LookupError('The MCP response exceeded the transport limit. Narrow the query.');
    throw new LookupError(
      'The MCP request failed. Test the saved connection in Admin → MCP and check the tool arguments and response size.',
    );
  } finally {
    await run.close();
  }
}
