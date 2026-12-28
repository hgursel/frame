import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { appFixture } from './helpers.js';
import { McpRun, McpService } from '../server/mcp/service.js';
import { mcpRows } from '../server/apps/mcp.js';
import { session } from '../server/apps/analysis.js';
import { randomUUID } from 'node:crypto';

test('MCP rows support structured, nested and multi-part JSON and reject ambiguous or invalid results', () => {
  const text = (text: string) => ({ type: 'text', text });
  const row = { host: 'mac', site: { name: 'HQ' }, tags: ['onsite', 'managed'] };
  const flat = { host: 'mac', 'site.name': 'HQ', tags: '["onsite","managed"]' };
  const data = { payload: { items: [row] } };
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(mcpRows({ structuredContent: row }, '')), [flat]);
  assert.deepEqual(plain(mcpRows({ structuredContent: row }, '$')), [flat]);
  assert.deepEqual(plain(mcpRows({ structuredContent: data }, '')), [flat]);
  assert.deepEqual(plain(mcpRows({ structuredContent: data }, '$.payload.items')), [flat]);
  assert.deepEqual(
    plain(mcpRows({ content: [text(JSON.stringify(row)), text(JSON.stringify(row))] }, '')),
    [flat, flat],
  );
  assert.deepEqual(
    plain(mcpRows({ structuredContent: { result: JSON.stringify(data) } }, 'result.payload.items')),
    [flat],
  );
  assert.deepEqual(plain(mcpRows({ content: [text('```json\n[{"host":"mac"}]\n```')] }, '')), [
    { host: 'mac' },
  ]);
  assert.deepEqual(
    plain(mcpRows({ structuredContent: { computers: [], printers: [] } }, 'computers')),
    [],
  );
  assert.throws(
    () => mcpRows({ structuredContent: { computers: [], printers: [] } }, ''),
    /multiple lists/,
  );
  assert.throws(() => mcpRows({ structuredContent: data }, 'missing'), /result path/);
  assert.throws(
    () => mcpRows({ content: [text('confidential error details')] }, ''),
    /non-JSON text/,
  );
  assert.throws(
    () => mcpRows({ isError: true, content: [text('secret')] }, ''),
    /reported an error/,
  );
});

test('Apps load complete MCP results, keep cached data on deletion and rebind explicitly', async (t) => {
  const prompts: string[] = [];
  const f = await appFixture('apps-mcp', {
    generator: {
      async complete(req) {
        prompts.push(req.prompt);
        const { source } = JSON.parse(req.prompt);
        return JSON.stringify({
          alias: source.alias,
          path: 'data.items',
          fields: { Computer: 'Name' },
        });
      },
    },
  });
  t.after(() => f.cleanup());
  await f.signIn();
  const { db } = f.store,
    project = f.store.projects()[0]!,
    service = f.runner.mcp!;
  const secret = randomUUID();
  const records = Array.from({ length: 1250 }, (_, i) => ({
    Name: 'Computer ' + i,
    Site: { Name: 'LA' },
    tags: ['test'],
  }));
  let rejected = false,
    toolCalls = 0;
  const remote = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    if (req.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(401).end();
      return;
    }
    let raw = '';
    for await (const c of req) raw += c;
    const msg = JSON.parse(raw);
    if (msg.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    let result;
    if (msg.method === 'initialize')
      result = {
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'inventory', version: '1' },
      };
    if (msg.method === 'tools/list')
      result = {
        tools: ['list_computers', 'modify'].map((name) => ({
          name,
          inputSchema: { type: 'object' },
        })),
      };
    if (msg.method === 'tools/call') {
      toolCalls++;
      result = rejected
        ? { isError: true, content: [{ type: 'text', text: secret }] }
        : req.url === '/one'
          ? { structuredContent: { data: { items: records } }, content: [] }
          : { content: [{ type: 'text', text: JSON.stringify({ items: records.slice(0, 5) }) }] };
      const { cursor, ids, page, mode } = msg.params.arguments;
      if (mode === 'ids')
        result = {
          content: [],
          structuredContent: { items: cursor ? [3] : [1, 2], next: cursor ? null : 'next' },
        };
      if (mode === 'bad') result = { content: [], structuredContent: { items: [1], next: 'same' } };
      if (mode === 'batch')
        result = { content: [], structuredContent: { items: ids.map((n: number) => records[n]) } };
      if (mode === 'paged')
        result = {
          content: [],
          structuredContent: { items: records.slice(page * 2, Math.min(3, page * 2 + 2)) },
        };
    }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
  });
  await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r));
  t.after(() => {
    remote.closeAllConnections();
    remote.close();
  });
  async function register(name: string) {
    const target = 'http://127.0.0.1:' + (remote.address() as { port: number }).port + '/' + name;
    const { id } = service.save({
      name,
      kind: 'http',
      enabled: true,
      target,
      auth: { type: 'bearer' },
      apiKey: secret,
    });
    const found = await service.test(id);
    service.review(
      id,
      found.tools.map((t) => ({ ...t, mode: t.name === 'modify' ? 'confirm' : 'lookup' })),
    );
    service.select(project.id, id, true, false);
    return id;
  }
  const original = await register('one');
  const getTools = async () => (await f.auth('/admin/app-lookups/' + project.id)).json();
  const choices = await getTools();
  assert.equal(choices.length, 1);
  assert.equal(choices[0].name, 'list_computers');
  const alias = choices[0].alias;
  const chat = f.store.createConversation(project.id);
  f.store.updateConversation(chat.id, { mcpServers: [original] });
  const run = new McpRun(service, project.id, false, new AbortController().signal, [original]);
  try {
    const formatted = await run.invoke(
      { alias, args: {} },
      f.runner.questions,
      chat.id,
      randomUUID(),
    );
    assert.equal(JSON.parse(formatted).truncated, true);
  } finally {
    await run.close();
  }
  const payload = {
    chat: chat.id,
    projectId: project.id,
    version: 0,
    access: { users: [], departments: [], refresh: true, everyone: true },
    spec: {
      name: 'Inventory',
      sources: [{ name: 'Computers', type: 'mcp', alias, args: {}, path: '' }],
      pages: [
        {
          title: 'Computers',
          widgets: [{ kind: 'table', title: 'Inventory', source: 'Computers' }],
        },
      ],
    },
  };
  const build = (sources: unknown[]) =>
    f.auth('/admin/apps/build', 'POST', { ...payload, spec: { ...payload.spec, sources } });
  const source = payload.spec.sources[0];
  const paged = await build([
    {
      ...source,
      args: { mode: 'paged', page: 0 },
      pagination: { argument: 'page', size: 2, step: 1 },
    },
  ]);
  assert.equal(paged.statusCode, 200, paged.body);
  assert.equal(paged.json().data.Computers.length, 3);
  const ids = {
    ...source,
    name: 'IDs',
    args: { mode: 'ids' },
    pagination: { argument: 'cursor', next: 'next' },
  };
  const details = {
    ...source,
    args: { mode: 'batch' },
    batch: { source: 'IDs', argument: 'ids', size: 2, field: 'value' },
    fields: { Host: 'Name' },
  };
  const combined = await build([ids, details]);
  assert.equal(combined.statusCode, 200, combined.body);
  assert.deepEqual(combined.json().data.Computers, [
    { Host: 'Computer 1' },
    { Host: 'Computer 2' },
    { Host: 'Computer 3' },
  ]);
  const loop = await f.auth('/admin/apps/preview', 'POST', {
    ...payload,
    spec: { ...payload.spec, sources: [{ ...ids, name: 'Computers', args: { mode: 'bad' } }] },
  });
  assert.equal(loop.statusCode, 422);
  assert.match(loop.body, /repeated a page/);
  assert.equal(prompts.length, 0);
  const fixed = await build([{ ...source, path: 'missing' }]);
  assert.equal(fixed.statusCode, 200);
  assert.equal(fixed.json().repaired, true);
  assert.deepEqual(fixed.json().data.Computers[0], { Computer: 'Computer 0' });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /data.items/);
  assert.ok(
    !prompts[0].includes(secret) &&
      !prompts[0].includes('Computer 0') &&
      !prompts[0].includes('modify'),
  );
  assert.deepEqual((await f.auth('/admin/app-design/' + chat.id)).json().draft, fixed.json().spec);
  assert.deepEqual((await f.auth('/apps')).json(), []);
  const preview = await f.auth('/admin/apps/preview', 'POST', payload);
  assert.equal(preview.statusCode, 200, preview.statusCode !== 200 ? preview.body : '');
  assert.equal(preview.json().data.Computers.length, 1250);
  assert.equal(preview.json().data.Computers[1249]['Site.Name'], 'LA');
  const id = (await f.auth('/admin/apps/publish', 'POST', payload)).json().id;
  const app = '/apps/' + id,
    server = '/admin/mcp/' + original;
  const refresh = () => f.auth(app + '/refresh', 'POST', {});
  assert.equal((await f.auth('/admin/app-design/' + chat.id)).json().draft, undefined);
  for (let i = 0; i < 2; i++)
    assert.equal((await f.auth('/admin' + app + '/edit', 'POST', {})).json().id, chat.id);
  const cached = await refresh();
  assert.equal(cached.json().data.Computers.length, 1250);
  rejected = true;
  const failed = await refresh();
  assert.equal(failed.statusCode, 422);
  assert.match(failed.body, /tool reported an error/);
  assert.ok(!failed.body.includes(secret));
  rejected = false;
  assert.equal((await f.auth(server + '/usage')).json().apps, 1);
  const password = 'test-reader-password';
  f.store.createUser('viewer', password, 'user', false);
  const login = await f.call('/auth/login', 'POST', { username: 'viewer', password });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const remove = { name: 'one', confirm: true };
  assert.equal((await f.call(server, 'DELETE', remove, cookie)).statusCode, 403);
  assert.equal(
    (await f.call('/admin' + app, 'DELETE', { version: 1, confirm: true }, cookie)).statusCode,
    403,
  );
  assert.equal((await f.auth(server, 'DELETE', { name: 'one', confirm: false })).statusCode, 400);
  assert.equal((await f.auth(server, 'DELETE', remove)).statusCode, 200);
  assert.equal(db.prepare('SELECT * FROM mcp_servers WHERE id=?').get(original), undefined);
  assert.equal(db.prepare('SELECT * FROM project_mcp WHERE serverId=?').get(original), undefined);
  assert.deepEqual(f.store.conversation(chat.id)?.mcpServers, []);
  const before = toolCalls;
  await register('two');
  const unavailable = await refresh();
  assert.equal(unavailable.statusCode, 422);
  assert.match(unavailable.body, /lookup is unavailable/);
  assert.equal(toolCalls, before);
  assert.deepEqual((await f.auth(app)).json(), cached.json());
  assert.equal(prompts.length, 1, 'Published refresh must not call the model');
  const replacement = { ...payload, id, version: 1 };
  replacement.spec.sources[0].alias = (await getTools())[0].alias;
  const check = await f.auth('/admin/apps/preview', 'POST', replacement);
  assert.equal(check.json().data.Computers.length, 5);
  assert.equal((await f.auth(app)).json().version, 1);
  assert.equal((await f.auth('/admin/apps/publish', 'POST', replacement)).json().version, 2);
  assert.equal((await refresh()).json().data.Computers.length, 5);
  const thread = randomUUID();
  const file = join(f.root, 'app-sessions', thread + '.jsonl');
  session(f.root, thread);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(file, 'private app transcript');
  db.prepare('INSERT INTO app_threads VALUES(?,?,?,?,?)').run(
    thread,
    id,
    project.ownerId!,
    'Private',
    new Date().toISOString(),
  );
  assert.equal((await f.auth('/admin' + app, 'DELETE', { version: 2 })).statusCode, 400);
  assert.equal(
    (await f.auth('/admin' + app, 'DELETE', { version: 1, confirm: true })).statusCode,
    409,
  );
  assert.ok(existsSync(file));
  assert.equal(
    (await f.auth('/admin' + app, 'DELETE', { version: 2, confirm: true })).statusCode,
    200,
  );
  assert.equal(existsSync(file), false);
  for (const table of ['app_threads', 'app_designs', 'app_versions'])
    assert.equal(db.prepare('SELECT * FROM ' + table + ' WHERE app=?').get(id), undefined);
  assert.equal((await f.auth(app)).statusCode, 404);
  assert.ok(f.store.conversation(chat.id));
  assert.equal(
    (
      await f.auth('/admin/mcp/microsoft-learn', 'DELETE', {
        confirm: true,
        name: 'Microsoft Learn',
      })
    ).statusCode,
    200,
  );
  assert.ok(!new McpService(f.store, () => []).list().some((s) => s.id === 'microsoft-learn'));
});
