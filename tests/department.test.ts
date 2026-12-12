import test from 'node:test';
import assert from 'node:assert/strict';
import { appFixture } from './helpers.js';
import { knowledgeContext, readKnowledge, searchKnowledge } from '../server/knowledge-discovery.js';
import { Diagnostics, type RunSample } from '../server/diagnostics.js';
import { randomUUID } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import type { LibraryPack } from '../shared/library.js';

test('handbook heading retrieval keeps the matching section and its subsections together', () => {
  let checked = 0;
  for (const file of globSync('knowledge-packs/*/*.json')) {
    const pack: LibraryPack = JSON.parse(readFileSync(file, 'utf8'));
    const sections = pack.pages.map((p) => '# ' + p.title + '\n' + p.text);
    const book = {
      id: pack.id,
      revision: pack.version,
      name: pack.title,
      text: sections.join('\n\n'),
    };
    for (const [i, p] of pack.pages.entries()) {
      const result = knowledgeContext([book], book.name + ' ' + p.title, 32768);
      assert.ok(result[0]?.text.includes(sections[i]!), p.title);
      checked++;
    }
  }
  assert.ok(checked >= 98);
});

test('late matches in plain text have a precise readable offset and citation', () => {
  const page = {
    id: randomUUID(),
    revision: '1',
    name: 'Travel policy',
    projectId: randomUUID(),
    text: 'General terms. '.repeat(650) + 'Oslo receipt threshold is 450 NOK.',
  };
  const q = 'Travel receipt threshold in Oslo';
  const [match] = knowledgeContext([page], q, 32768);
  assert.ok(match?.text.includes('450 NOK'));
  assert.ok(match.offset! > 0);
  assert.equal(searchKnowledge([page], { query: q }).pages[0]?.offset, match.offset);
  const read = readKnowledge(
    [page],
    { id: page.id, offset: match.offset, length: match.text.length },
    32768,
  );
  assert.equal(read.text, match.text);
  assert.ok(read.citationUrl);
  assert.equal(read.citationUrl, match.citationUrl);
  assert.equal(knowledgeContext([page], 'encryption certificates', 32768).length, 0);
});

test('department access, project opt-in, revision invalidation, expiry and revocation', async () => {
  const f = await appFixture('department');
  try {
    await f.signIn();
    const password = 'department-test-password';
    const user = f.store.createUser('reader', password, 'user', false);
    const login = await f.call('/auth/login', 'POST', { username: 'reader', password });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    const reader = (path: string, method = 'GET', data?: unknown) =>
      f.call(path, method, data, cookie);
    const project = (await reader('/projects')).json()[0].id;
    const route = '/projects/' + project + '/departments';
    const adminProject = (await f.auth('/projects')).json()[0].id;
    const list = '/admin/departments';
    assert.equal((await reader(list)).statusCode, 403);
    assert.equal((await reader('/admin/diagnostics')).statusCode, 403);
    const created = await f.auth(list, 'POST', { name: 'Operations', members: [] });
    assert.equal(created.statusCode, 200, created.body);
    const department = created.json().id;
    const group = list + '/' + department;
    const article = {
      title: 'Travel policy',
      text: '# Rules\n' + 'Travel. '.repeat(800) + '\n# Oslo expenses\nThe limit is 450 NOK.',
      expires: null,
    };
    const page = (await f.auth(group + '/pages', 'POST', article)).json().id;
    const endpoint = '/admin/department-pages/' + page;
    assert.equal((await reader(endpoint)).statusCode, 403);
    assert.equal((await reader(group + '/pages', 'POST', article)).statusCode, 403);
    const toggle = (enabled: boolean) => reader(route, 'PUT', { department, enabled });
    const membership = (version: number, members: string[]) =>
      f.auth(group, 'PUT', { version, name: 'Operations', members });
    const catalog = () => f.runner.departmentPages!(project);
    assert.deepEqual((await reader(route)).json(), []);
    assert.equal((await toggle(true)).statusCode, 404);
    assert.equal((await membership(1, [user.id])).statusCode, 200);
    assert.equal((await membership(1, [])).statusCode, 409);
    assert.deepEqual(catalog(), []);
    assert.equal((await toggle(true)).statusCode, 200);
    assert.equal(catalog().length, 1);
    const [hit] = knowledgeContext(catalog(), 'Travel Oslo expenses', 32768);
    assert.ok(hit?.citationUrl);
    const url = hit.citationUrl.slice(4);
    assert.equal((await reader(url)).json().text, hit.text);
    assert.equal((await f.auth(url)).statusCode, 404);
    assert.equal((await f.auth(url.replace(project, adminProject))).statusCode, 404);
    assert.equal((await reader(endpoint, 'PUT', { ...article, version: 1 })).statusCode, 403);
    assert.equal(
      (await f.auth(endpoint, 'PUT', { ...article, text: 'New policy', version: 1 })).statusCode,
      200,
    );
    assert.equal((await reader(url)).statusCode, 404);
    assert.equal((await f.auth(endpoint, 'PUT', { ...article, version: 1 })).statusCode, 409);
    const newUrl = (await reader(route)).json()[0].pages[0].url.slice(4);
    assert.equal((await reader(newUrl)).json().text, 'New policy');
    await toggle(false);
    assert.equal((await reader(newUrl)).statusCode, 404);
    await toggle(true);
    await membership(2, []);
    assert.equal((await reader(newUrl)).statusCode, 404);
    await membership(3, [user.id]);
    assert.deepEqual(catalog(), [], 'rejoining never restores prior project selections');
    await toggle(true);
    assert.equal(
      (await f.auth(endpoint, 'PUT', { ...article, version: 2, expires: '2001-01-01' })).statusCode,
      200,
    );
    assert.deepEqual(catalog(), []);
    assert.deepEqual((await reader(route)).json()[0].pages, []);
    assert.equal((await f.auth(endpoint, 'DELETE', { version: 3 })).statusCode, 200);
    assert.equal((await f.auth(group, 'DELETE', { version: 4 })).statusCode, 200);
  } finally {
    await f.cleanup();
  }
});

test('diagnostics cap history and group numeric measurements without inputs', () => {
  const metrics = new Diagnostics();
  const sample: RunSample = {
    profile: 'Local',
    model: 'test',
    scheduled: false,
    status: 'completed',
    duration: 200,
    queue: 10,
    sql: 1,
    mcp: 0,
    reports: 0,
    toolErrors: 0,
    requests: 2,
  };
  metrics.record({ ...sample, profile: 'Dropped' });
  for (let i = 1; i <= 500; i++)
    metrics.record({
      ...sample,
      firstText: i,
      scheduled: i === 1,
      status: i === 1 ? 'failed' : 'completed',
    });
  const { profiles } = metrics.summary();
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0]?.runs, 500);
  assert.equal(profiles[0]?.firstText, 475);
  assert.equal(profiles[0]?.speed, null);
  assert.equal(profiles[0]?.scheduled, 1);
  assert.equal(profiles[0]?.failed, 1);
  assert.equal(profiles[0]?.sql, 500);
});
