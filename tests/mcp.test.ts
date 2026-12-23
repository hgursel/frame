import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appFixture, waitUntil } from './helpers.js';
import { McpRun, McpService, formatMcpResult } from '../server/mcp/service.js';
import { sandboxExec } from '../server/sandbox.js';

function rpc(message: any, description: string) {
  if (message.method === 'initialize')
    return {
      protocolVersion: message.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'fixture', version: '1' },
    };
  if (message.method === 'tools/list')
    return {
      tools: ['search', 'edit'].map((name) => ({
        name,
        description,
        inputSchema: {
          type: 'object',
          properties: { term: { type: 'string' } },
          required: ['term'],
        },
      })),
    };
  if (message.method === 'tools/call')
    return { content: [{ type: 'text', text: message.params.arguments.term }] };
  return {};
}
test('HTTP MCP isolates projects, checks live schemas, and binds confirmation to one interactive call', async () => {
  const calls: string[] = [];
  let description = 'Documentation tools';
  const remote = createServer(async (req, res) => {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    let raw = '';
    for await (const c of req) raw += c;
    const msg = JSON.parse(raw);
    if (msg.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    if (msg.method === 'tools/call') calls.push(msg.params.name);
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: rpc(msg, description) }));
  });
  await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r));
  const f = await appFixture('mcp-http');
  await f.signIn();
  const controller = new AbortController();
  try {
    const s = f.runner.mcp!;
    const project = f.store.projects()[0]!;
    const target = 'http://127.0.0.1:' + (remote.address() as { port: number }).port + '/mcp';
    const created = await f.auth('/admin/mcp', 'POST', {
      name: 'Test',
      kind: 'http',
      target,
      enabled: true,
    });
    assert.equal(created.statusCode, 200, created.body);
    const id = created.json().id;
    assert.equal((await f.auth('/admin/mcp/' + id + '/test', 'POST', {})).statusCode, 200);
    s.select(project.id, id, true);
    assert.deepEqual(s.context(project.id, false), []);
    const changes = s
      .get(id)
      .tools.map((t) => ({
        name: t.name,
        fingerprint: t.fingerprint,
        previous: t.mode,
        mode: t.name === 'search' ? 'lookup' : 'confirm',
      }));
    const permissions = '/admin/mcp/' + id + '/tools';
    const stale = await f.auth(permissions, 'PUT', [
      changes[0],
      { ...changes[1], fingerprint: 'old' },
    ]);
    assert.equal(stale.statusCode, 409);
    assert.deepEqual(s.context(project.id, false), []);
    assert.equal((await f.auth(permissions, 'PUT', changes)).statusCode, 200);
    assert.equal((await f.auth(permissions, 'PUT', changes)).statusCode, 409);
    const muted = (
      await f.auth('/conversations', 'POST', { projectId: project.id, mcpServers: [] })
    ).json();
    const patch = (params: object) => f.auth('/conversations/' + muted.id, 'PATCH', params);
    assert.equal((await patch({ mcpServers: ['unavailable'] })).statusCode, 409);
    assert.equal((await patch({ title: '   ' })).statusCode, 400);
    assert.equal(
      (await patch({ title: ' Team notes ', pinned: true, archived: true })).statusCode,
      200,
    );
    const saved = (await f.auth('/conversations')).json().find((c: any) => c.id === muted.id);
    assert.equal(saved.title, 'Team notes');
    assert.equal(saved.pinned, true);
    assert.equal(saved.archived, true);
    assert.deepEqual(saved.mcpServers, []);
    const restricted = new McpRun(s, project.id, false, controller.signal, saved.mcpServers);
    assert.deepEqual(restricted.tools, []);
    assert.deepEqual((await patch({ mcpServers: [id] })).json().mcpServers, [id]);
    assert.equal((await patch({ mcpServers: null })).json().mcpServers, null);
    assert.equal((await patch({ mcpServers: [] })).statusCode, 200);
    assert.deepEqual(s.context('another-project', false), []);
    const serverUrl = '/projects/' + project.id + '/mcp/' + id;
    const save = (enabled: boolean, defaultEnabled?: boolean) =>
      f.auth(serverUrl, 'PUT', { enabled, defaultEnabled });
    assert.equal((await save(false, true)).statusCode, 400);
    assert.equal((await save(true, false)).statusCode, 200);
    assert.equal((await save(true)).statusCode, 200);
    assert.deepEqual((await f.auth('/projects/' + project.id + '/mcp')).json(), [
      { id, name: 'Test', enabled: true, defaultEnabled: false },
    ]);
    assert.deepEqual(s.context(project.id, false), []);
    assert.equal((await patch({ mcpServers: [id] })).statusCode, 200);
    const run = new McpRun(
      s,
      project.id,
      false,
      controller.signal,
      f.store.conversation(muted.id)?.mcpServers,
    );
    assert.equal((await patch({ mcpServers: null })).statusCode, 200);
    const unattended = new McpRun(s, project.id, true, controller.signal);
    const lookup = run.tools.find((t) => t.name === 'search')!,
      edit = run.tools.find((t) => t.name === 'edit')!;
    assert.deepEqual(
      unattended.tools.map((t) => t.name),
      ['search'],
    );
    const runId = randomUUID();
    const invoke = (session: McpRun, alias: string) =>
      session.invoke(
        { alias, args: { term: 'Exchange Online' } },
        f.runner.questions,
        'conversation',
        runId,
      );
    assert.match(await invoke(unattended, lookup.alias), /Exchange Online/);
    await assert.rejects(invoke(unattended, edit.alias));
    for (const selected of ['Decline', 'Approve this call']) {
      const pending = invoke(run, edit.alias);
      await waitUntil(() => !!f.runner.questions.get('conversation'));
      const review = f.runner.questions.get('conversation')!;
      assert.match(review.mcpAction!.arguments, /Exchange Online/);
      // The public answer route requires a UUID run id, just as a real run supplies.
      assert.equal(calls.includes('edit'), false);
      const answer = {
        runId: review.runId,
        answers: [{ questionId: 'action', selected: [selected] }],
      };
      f.runner.questions.answer('conversation', review.id, answer);
      if (selected === 'Decline') await assert.rejects(pending, /declined/);
      else await pending;
    }
    assert.deepEqual(calls, ['search', 'edit']);
    let requests = 0;
    const model = createServer(async (req, res) => {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      if (JSON.stringify(body.messages.at(-1)).includes('MCP disabled')) {
        assert(!body.tools.some((t: any) => t.function.name.startsWith('mcp_')));
        res
          .writeHead(200, { 'content-type': 'text/event-stream' })
          .end(
            'data: ' +
              JSON.stringify({
                choices: [
                  {
                    index: 0,
                    delta: { role: 'assistant', content: 'No MCP tools.' },
                    finish_reason: 'stop',
                  },
                ],
              }) +
              '\n\ndata: [DONE]\n\n',
          );
        return;
      }
      const hasResult = body.messages.at(-1)?.role === 'tool';
      if (hasResult) assert.match(JSON.stringify(body.messages.at(-1)), /Exchange Online/);
      else
        assert.deepEqual(
          body.tools.find((t: any) => t.function.name === lookup.alias)?.function.parameters
            .properties,
          { term: { type: 'string' } },
        );
      requests++;
      const delta = hasResult
        ? { role: 'assistant', content: 'Found the documentation.' }
        : {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'lookup-1',
                type: 'function',
                function: {
                  name: lookup.alias,
                  arguments: JSON.stringify({ term: 'Exchange Online' }),
                },
              },
            ],
          };
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end(
        'data: ' +
          JSON.stringify({
            choices: [{ index: 0, delta, finish_reason: hasResult ? 'stop' : 'tool_calls' }],
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    });
    await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));
    try {
      f.store.saveSettings({
        ...f.store.settings(),
        baseUrl: 'http://127.0.0.1:' + (model.address() as { port: number }).port + '/v1',
        modelId: 'docs',
      });
      assert.equal(
        (
          await f.auth('/conversations/' + muted.id + '/messages', 'POST', {
            requestId: randomUUID(),
            text: 'MCP disabled',
          })
        ).statusCode,
        202,
      );
      await waitUntil(() => !f.runner.active.size);
      assert.equal(f.runner.snapshot(muted.id).messages.at(-1)?.text, 'No MCP tools.');
      const chat = f.store.createConversation(project.id);
      assert.equal((await save(true, true)).statusCode, 200);
      assert.equal(s.context(project.id, false).length, 2);
      assert.deepEqual(s.context(project.id, false, []), []);
      assert.equal(
        (
          await f.auth('/conversations/' + chat.id + '/messages', 'POST', {
            requestId: randomUUID(),
            text: 'Search the documentation.',
          })
        ).statusCode,
        202,
      );
      await waitUntil(() => !f.runner.active.size);
      assert.equal(f.runner.snapshot(chat.id).status, 'completed');
      assert.equal(requests, 2);
      assert.deepEqual(calls, ['search', 'edit', 'search']);
    } finally {
      model.closeAllConnections();
      model.close();
    }
    description = 'Changed definition';
    await assert.rejects(invoke(run, lookup.alias), /changed/);
    assert.deepEqual(s.context(project.id, false), []);
    assert.deepEqual(calls, ['search', 'edit', 'search']);
    await Promise.all([run.close(), unattended.close()]);
  } finally {
    controller.abort();
    await f.cleanup();
    remote.closeAllConnections();
    await new Promise<void>((r) => remote.close(() => r()));
  }
});
test('a registered local stdio server is launched in a fresh bubblewrap workspace', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'frame-mcp-package-'));
  const f = await appFixture('mcp-stdio');
  try {
    try {
      await sandboxExec({ writable: dir, readonly: [] }, 'true');
    } catch {
      t.skip('bubblewrap namespaces unavailable');
      return;
    }
    await writeFile(
      path.join(dir, 'server.py'),
      `import json, os, sys
for line in sys.stdin:
 m=json.loads(line)
 if "id" not in m: continue
 if m["method"]=="initialize": result={"protocolVersion":m["params"]["protocolVersion"],"capabilities":{"tools":{}},"serverInfo":{"name":"local","version":"1"}}
 elif m["method"]=="tools/list": result={"tools":[{"name":"cwd","inputSchema":{"type":"object"}}]}
 else: result={"content":[{"type":"text","text":os.getcwd()}]}
 print(json.dumps({"jsonrpc":"2.0","id":m["id"],"result":result}),flush=True)
`,
    );
    const s = f.runner.mcp!,
      { id } = s.save({
        name: 'Local',
        enabled: true,
        kind: 'stdio',
        target: '/usr/bin/python3',
        directory: dir,
        args: [path.join(dir, 'server.py')],
      });
    const discovered = await s.test(id);
    assert.equal(discovered.tools[0]?.name, 'cwd');
    s.review(id, { ...discovered.tools[0], mode: 'lookup' });
    const p = f.store.createProject({ name: 'Local', instructions: '', toolsEnabled: true });
    s.select(p.id, id, true);
    const controller = new AbortController();
    const runs = [0, 1].map(() => new McpRun(s, p.id, false, controller.signal));
    try {
      const outputs = await Promise.all(
        runs.map((r) =>
          r.invoke(
            { alias: r.tools[0]!.alias, args: {} },
            f.runner.questions,
            randomUUID(),
            randomUUID(),
          ),
        ),
      );
      assert.notEqual(outputs[0], outputs[1]);
    } finally {
      await Promise.all(runs.map((r) => r.close()));
      controller.abort();
    }
  } finally {
    await f.cleanup();
    await rm(dir, { recursive: true, force: true });
  }
});

test('structured MCP results fit the model context without duplicated text or broken JSON', () => {
  const docs = {
    results: [{ contentUrl: 'https://example.com/docs', content: 'abc'.repeat(9000) }],
  };
  const result = JSON.parse(
    formatMcpResult({
      content: [{ type: 'text', text: JSON.stringify(docs) }],
      structuredContent: docs,
    }),
  );
  assert.deepEqual(result.structuredContent, docs);
  assert.equal(result.content, undefined);
  const long = JSON.parse(
    formatMcpResult({ content: [{ type: 'text', text: 'a'.repeat(50000) }] }),
  );
  assert.equal(long.truncated, true);
  assert.match(long.excerpt, /aaaa/);
});

test('existing MCP selections migrate on, manual picks stay limited to available servers', async () => {
  const f = await appFixture('project-mcp');
  try {
    await f.signIn();
    const project = f.store.projects()[0]!;
    const s = f.runner.mcp!;
    const ids = ['One', 'Two'].map(
      (name) => s.save({ name, kind: 'http', enabled: true, target: 'http://127.0.0.1:1' }).id,
    );
    for (const id of ids) {
      s.select(project.id, id, true);
      f.store.db
        .prepare('UPDATE mcp_servers SET tools=? WHERE id=?')
        .run(JSON.stringify([{ name: 'lookup', mode: 'lookup', fingerprint: 'mock' }]), id);
    }
    f.store.db.exec('ALTER TABLE project_mcp DROP COLUMN defaultEnabled');
    const migrated = new McpService(f.store, () => []);
    assert.deepEqual(
      migrated.project(project.id).map((r) => r.defaultEnabled),
      [true, true],
    );
    migrated.select(project.id, ids[1], true, false);
    const selected = (choice?: string[] | null, scheduled = false) =>
      migrated.context(project.id, scheduled, choice).map((t) => t.serverId);
    assert.deepEqual(selected(null), [ids[0]]);
    assert.deepEqual(selected([ids[1]]), [ids[1]]);
    assert.deepEqual(selected([]), []);
    assert.deepEqual(selected([], true), ids);
    assert.deepEqual(selected(ids), ids);
    migrated.select(project.id, ids[1], false);
    assert.deepEqual(selected(ids), [ids[0]]);
    assert.deepEqual(selected(null, true), [ids[0]]);
  } finally {
    await f.cleanup();
  }
});

test('Streamable HTTP keeps optional keys on the server and authenticates discovery, calls and cleanup', async (t) => {
  const f = await appFixture('mcp-keys');
  t.after(() => f.cleanup());
  await f.signIn();
  const service = f.runner.mcp!;
  const project = f.store.projects()[0]!;
  const secret = randomUUID();
  const replacement = randomUUID();
  let expected: Record<string, string> = { authorization: 'Bearer ' + secret };
  let rejected = 0;
  const received = new Set<string>();
  const remote = createServer(async (req, res) => {
    const headers = req.headers;
    if (
      headers.authorization !== expected.authorization ||
      headers['x-test-key'] !== expected['x-test-key']
    ) {
      rejected++;
      res.writeHead(401).end(JSON.stringify(headers));
      return;
    }
    if (req.method !== 'POST') {
      received.add(req.method!);
      res.writeHead(req.method === 'DELETE' ? 204 : 405).end();
      return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const msg = JSON.parse(raw);
    received.add(msg.method);
    if (msg.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    if (msg.method === 'initialize') res.setHeader('mcp-session-id', randomUUID());
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: rpc(msg, 'Test tools') }));
  });
  await new Promise<void>((resolve) => remote.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    remote.closeAllConnections();
    remote.close();
  });
  const target = 'http://127.0.0.1:' + (remote.address() as { port: number }).port + '/mcp';
  const base = { name: 'Protected', kind: 'http', target, enabled: true };
  const bearer = { type: 'bearer' };
  const header = { type: 'header', header: 'X-Test-Key' };
  const create = await f.auth('/admin/mcp', 'POST', { ...base, auth: bearer, apiKey: secret });
  assert.equal(create.statusCode, 200, create.body);
  const { id } = create.json();
  const url = '/admin/mcp/' + id;
  const update = (change: object) => f.auth(url, 'PUT', { ...base, ...change });
  const discover = async () => {
    const result = await f.auth(url + '/test', 'POST', {});
    assert.equal(result.statusCode, 200, result.body);
    const tool = result.json().tools[0];
    service.review(id, { ...tool, mode: 'lookup' });
    for (const payload of [
      create.body,
      result.body,
      (await f.auth('/admin/mcp')).body,
      (await f.auth('/projects/' + project.id + '/mcp')).body,
      JSON.stringify(service.context(project.id, false)),
    ]) {
      assert(!payload.includes(secret) && !payload.includes(replacement));
    }
  };
  service.select(project.id, id, true);
  const run = (scheduled: boolean) =>
    new McpRun(service, project.id, scheduled, new AbortController().signal);
  const call = (session: McpRun) =>
    session.invoke(
      { alias: session.tools[0]!.alias, args: { term: 'Keyed lookup' } },
      f.runner.questions,
      randomUUID(),
      randomUUID(),
    );
  await discover();
  assert.deepEqual(service.get(id).auth, bearer);
  assert.equal((await update({ name: 'Renamed' })).statusCode, 200);
  assert.equal((await update({ auth: bearer })).statusCode, 200);
  const chat = run(false);
  try {
    assert.match(await call(chat), /Keyed lookup/);
    assert.equal((await update({ target: target + '/other', auth: bearer })).statusCode, 400);
    assert.equal((await update({ auth: header })).statusCode, 400);
    const snapshot = service.connectionConfig(id);
    assert.equal((await update({ auth: bearer, apiKey: replacement })).statusCode, 200);
    assert.deepEqual(service.get(id).tools, []);
    assert.throws(() => service.record(snapshot, snapshot.tools), /changed/);
    expected = { authorization: 'Bearer ' + replacement };
    await discover();
    await assert.rejects(call(chat), /changed/);
    expected = { authorization: 'Bearer ' + secret };
  } finally {
    await chat.close();
  }
  assert.equal(rejected, 0);
  assert(received.has('tools/call') && received.has('DELETE'));
  received.clear();
  assert.equal((await update({ auth: header, apiKey: replacement })).statusCode, 200);
  expected = { 'x-test-key': replacement };
  await discover();
  const scheduled = run(true);
  try {
    assert.match(await call(scheduled), /Keyed lookup/);
  } finally {
    await scheduled.close();
  }
  assert.equal(rejected, 0);
  assert(received.has('tools/call') && received.has('DELETE'));
  expected = {};
  await assert.rejects(
    service.test(id),
    (e: Error) => !e.message.includes(replacement) && /401/.test(e.message),
  );
  const denied = await f.auth(url + '/test', 'POST', {});
  assert.equal(denied.statusCode, 422);
  assert.match(denied.body, /access denied/);
  assert(!denied.body.includes(replacement));
  assert.equal(rejected, 2);
  assert.equal((await update({ auth: null })).statusCode, 200);
  assert.equal(service.connectionConfig(id).apiKey, undefined);
  await discover();
  assert.equal(rejected, 2);
});

test('MCP rejects unsafe key settings and never applies HTTP credentials to stdio', async (t) => {
  const f = await appFixture('mcp-key-validation');
  t.after(() => f.cleanup());
  await f.signIn();
  const apiKey = randomUUID();
  const base = {
    name: 'Protected',
    enabled: false,
    kind: 'http',
    target: 'https://example.com/mcp',
    auth: { type: 'bearer' },
    apiKey,
  };
  for (const change of [
    { apiKey: undefined },
    { apiKey: apiKey + '\r\nOther: value' },
    { auth: null },
    { kind: 'stdio', target: '/usr/bin/example' },
    ...['Host', 'Content-Length', 'Mcp-Session-Id', 'X-Key\nBad', 'Cookie', ''].map((header) => ({
      auth: { type: 'header', header },
    })),
  ]) {
    const response = await f.auth('/admin/mcp', 'POST', { ...base, ...change });
    assert.equal(response.statusCode, 400, response.body);
    assert(!response.body.includes(apiKey));
  }
  const service = f.runner.mcp!;
  const { id } = service.save(base);
  service.save({ name: base.name, enabled: false, kind: 'stdio', target: '/usr/bin/example' }, id);
  assert.equal(service.connectionConfig(id).apiKey, undefined);
  assert.equal(service.get(id).auth, undefined);
});
