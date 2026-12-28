import test from 'node:test';
import assert from 'node:assert/strict';
import { appFixture } from './helpers.js';
import { definition, filtered, series } from '../shared/apps.js';
const spec = definition.parse({
  name: 'Headcount',
  description: 'Members by city',
  sources: [
    { type: 'file', name: 'Members' },
    { type: 'file', name: 'Sites' },
  ],
  pages: [
    {
      title: 'Overview',
      widgets: [
        { title: 'By city', kind: 'bar', group: 'City', source: 'Members' },
        { title: 'Employees', kind: 'table', source: 'Members' },
      ],
    },
  ],
});
const files = {
  Members: [
    { City: 'LA', Name: 'John' },
    { City: 'NY', Name: '=1+1' },
  ],
  Sites: [{ City: 'NY' }],
};
const access = { everyone: false, departments: [], users: [], refresh: false };
const scope = { search: '', filters: { City: 'NY' } };

test('Apps restrict publishing, recheck department and refresh rights and preserve the last complete dataset', async () => {
  const f = await appFixture('apps');
  try {
    await f.signIn();
    const password = 'frame-test-password',
      user = f.store.createUser('member', password, 'user', false);
    const login = await f.call('/auth/login', 'POST', { username: 'member', password });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const viewer = (url: string, method = 'GET', body?: unknown) =>
      f.call(url, method, body, cookie);
    const projectId = (await f.auth('/projects')).json()[0].id;
    const chat = f.store.createConversation(projectId).id;
    const payload = { projectId, spec, files, access, version: 0, chat };
    const publish = '/admin/apps/publish';
    assert.equal((await viewer('/admin/apps/build', 'POST', payload)).statusCode, 403);
    assert.equal((await viewer(publish, 'POST', payload)).statusCode, 403);
    const created = await f.auth(publish, 'POST', payload);
    assert.equal(created.statusCode, 200, created.body);
    const id = created.json().id,
      url = '/apps/' + id;
    assert.equal((await viewer(url)).statusCode, 404);
    const department = (
      await f.auth('/admin/departments', 'POST', { name: 'HR', members: [user.id] })
    ).json().id;
    const perms = { ...access, departments: [department] };
    const share = (refresh: boolean) =>
      f.auth('/admin' + url + '/access', 'PUT', { version: 1, access: { ...perms, refresh } });
    assert.equal((await share(false)).statusCode, 200);
    const visible = (await viewer(url)).json();
    assert.equal(visible.layout.sources, undefined);
    assert.equal(visible.edit, false);
    assert.equal((await viewer('/admin' + url + '/edit', 'POST', {})).statusCode, 403);
    assert.equal((await viewer('/admin/app-design/' + chat)).statusCode, 403);
    assert.deepEqual(visible.thumbnail[0].values, [1, 1]);
    assert.deepEqual(visible.data, files);
    assert.equal((await viewer(url + '/refresh', 'POST', {})).statusCode, 403);
    await share(true);
    const update = await viewer(url + '/refresh', 'POST', { files: { Members: [] } });
    assert.equal(update.statusCode, 403);
    assert.deepEqual((await viewer(url + '/refresh', 'POST', {})).json().data, files);
    const fail = await f.auth(url + '/refresh', 'POST', {
      files: { Members: [{ City: 'Chicago' }], Sites: [{}] },
    });
    assert.equal(fail.statusCode, 422, fail.body);
    assert.deepEqual((await viewer(url)).json().data, files);
    assert.equal(
      (
        await f.auth(publish, 'POST', {
          ...payload,
          id,
          access: perms,
          version: 1,
          spec: { ...spec, name: 'New' },
        })
      ).statusCode,
      200,
    );
    assert.equal((await f.auth(publish, 'POST', { ...payload, id, version: 1 })).statusCode, 409);
    assert.equal(
      (await f.auth('/admin' + url + '/rollback', 'POST', { version: 2, target: 1 })).statusCode,
      200,
    );
    assert.equal((await viewer(url)).json().name, spec.name);
    assert.equal((await viewer(url)).json().version, 3);
    await f.auth('/admin/departments/' + department, 'PUT', {
      name: 'HR',
      members: [],
      version: 1,
    });
    assert.equal((await viewer(url)).statusCode, 404);
    assert.equal((await viewer(url + '/threads')).statusCode, 404);
    assert.deepEqual((await viewer('/apps')).json(), []);
    assert.equal(
      (
        await f.auth('/admin' + url + '/access', 'PUT', {
          version: 3,
          access: { ...access, users: [user.id] },
        })
      ).statusCode,
      200,
    );
    assert.equal((await viewer(url)).statusCode, 200);
    assert.equal((await viewer('/admin' + url)).statusCode, 403);
  } finally {
    await f.cleanup();
  }
});
test('Apps deny write SQL, broken pages, unapproved MCP tools and redirects to arbitrary model URLs', async () => {
  const { FakeSql, config } = await import('./sql-fixture.js');
  const driver = new FakeSql();
  const f = await appFixture('apps-validation', { sqlDriver: driver });
  try {
    await f.signIn();
    const projectId = (await f.auth('/projects')).json()[0].id;
    f.mssql.save(config);
    f.mssql.setProject(projectId, true);
    const preview = (sources: unknown[]) =>
      f.auth('/admin/apps/preview', 'POST', {
        spec: { ...spec, sources },
        files,
        access,
        version: 0,
        projectId,
      });
    for (const sources of [
      [{ type: 'sql', name: 'Members', database: 'Dev', sql: 'DELETE FROM Members' }],
      [{ type: 'mcp', name: 'Members', alias: 'unknown' }],
      [{ type: 'rest', name: 'Members', connection: 'https://example.com' }],
      [{ type: 'file', name: 'Sites' }],
    ]) {
      assert.ok((await preview(sources)).statusCode >= 400);
    }
    assert.equal(driver.calls.length, 0);
    const sql = await f.auth('/admin/apps/preview', 'POST', {
      projectId,
      spec: {
        ...spec,
        sources: [
          { type: 'sql', name: 'Members', database: 'Dev', sql: 'SELECT id, value FROM dbo.t' },
        ],
        pages: [{ title: 'Data', widgets: [{ kind: 'table', source: 'Members', title: 'List' }] }],
      },
      access,
      version: 0,
    });
    assert.equal(sql.statusCode, 200, sql.body);
    assert.equal(sql.json().data.Members[1].value, 'hello');
    const saved = await f.auth('/admin/app-connections', 'POST', {
      name: 'Members',
      auth: 'Bearer',
      secret: 'never-display',
      url: 'https://example.org/people',
    });
    assert.equal(saved.statusCode, 200);
    const previous = globalThis.fetch;
    try {
      globalThis.fetch = async (url, init) => {
        assert.equal(url, 'https://example.org/people');
        assert.equal(init?.redirect, 'error');
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer never-display');
        return Response.json({ results: files.Members });
      };
      const response = await preview([
        { type: 'rest', name: 'Members', connection: saved.json().id, path: 'results' },
      ]);
      assert.equal(response.statusCode, 200, response.body);
      assert.deepEqual(response.json().data.Members, files.Members);
    } finally {
      globalThis.fetch = previous;
    }
    assert.ok(!(await f.auth('/admin/app-connections')).body.includes('never-display'));
    assert.deepEqual((await f.auth('/apps')).json(), []);
    assert.deepEqual(series(filtered(files, scope).Members, spec.pages[0].widgets[0]), [
      { label: 'NY', value: 1 },
    ]);
  } finally {
    await f.cleanup();
  }
});
test(
  'Private app threads, filtered exports and cache analysis',
  { skip: !process.env.FRAME_PYTHON },
  async () => {
    let calls = 0;
    const f = await appFixture('apps-ask', {
      generator: {
        async complete({ prompt }) {
          if (!calls++) return '[{"source":"Members","filtered":true,"operation":"count"}]';
          assert.match(prompt, /\["Total",1\]/);
          return 'One member.';
        },
      },
    });
    try {
      await f.signIn();
      const projectId = (await f.auth('/projects')).json()[0].id;
      const id = (
        await f.auth('/admin/apps/publish', 'POST', {
          spec,
          files,
          access: { ...access, everyone: true },
          version: 0,
          projectId,
        })
      ).json().id;
      const url = '/apps/' + id,
        updated = (await f.auth(url)).json().updated;
      const asked = await f.auth(url + '/ask', 'POST', {
        question: 'Count?',
        page: 0,
        scope,
        updated,
      });
      assert.equal(asked.statusCode, 200, asked.body);
      const thread = url + '/threads/' + asked.json().id;
      assert.equal((await f.auth(thread)).json()[0].answer, 'One member.');
      const password = 'frame-test-password';
      f.store.createUser('reader', password, 'user', false);
      const login = await f.call('/auth/login', 'POST', { username: 'reader', password });
      const cookie = String(login.headers['set-cookie']).split(';')[0]!;
      assert.equal((await f.call(thread, 'GET', undefined, cookie)).statusCode, 404);
      for (const format of ['xlsx', 'pdf', 'csv']) {
        const response = await f.auth(url + '/export', 'POST', {
          format,
          scope,
          updated,
          source: 'Members',
        });
        assert.equal(response.statusCode, 200, response.statusCode !== 200 ? response.body : '');
        if (format === 'pdf') assert.ok(response.body.startsWith('%PDF'));
        if (format === 'xlsx') assert.ok(response.body.startsWith('PK'));
        if (format === 'csv') {
          assert.match(response.body, /'=1\+1/);
          assert.doesNotMatch(response.body, /John/);
        }
      }
    } finally {
      await f.cleanup();
    }
  },
);

test('Apps email binds review to one send and enforces internal domains', async () => {
  const { smtpFixture } = await import('./smtp-fixture.js');
  const f = await appFixture('apps-mail'),
    smtp = await smtpFixture();
  try {
    await f.signIn();
    f.email.save({
      enabled: true,
      host: '127.0.0.1',
      port: smtp.port,
      security: 'none',
      username: '',
      fromName: 'Frame',
      fromEmail: 'no-reply@example.com',
      domains: ['example.com'],
    });
    const projectId = (await f.auth('/projects')).json()[0].id;
    const id = (
      await f.auth('/admin/apps/publish', 'POST', { spec, files, access, version: 0, projectId })
    ).json().id;
    const url = '/apps/' + id + '/email',
      msg = { subject: 'Dashboard review', body: 'Two offices', to: ['internal@example.com'] };
    assert.equal(
      (await f.auth(url, 'POST', { ...msg, to: ['x@invalid.example'] })).statusCode,
      400,
    );
    const draft = await f.auth(url, 'POST', msg);
    assert.equal(draft.statusCode, 200, draft.body);
    assert.equal(smtp.connections, 0);
    const send = (confirm: boolean) =>
      f.auth(url + '/send', 'POST', { token: draft.json().token, confirm });
    assert.equal((await send(false)).statusCode, 400);
    assert.equal((await send(true)).statusCode, 200);
    assert.equal((await send(true)).statusCode, 409);
    assert.equal(smtp.messages.length, 1);
  } finally {
    await f.cleanup();
    await smtp.close();
  }
});
