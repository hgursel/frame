import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appFixture } from './helpers.js';
import { config, FakeSql, FakeGenerator } from './sql-fixture.js';
import { joins } from '../server/plugins/mssql/intelligence.js';
import { dashboard } from '../server/dashboard.js';
async function fixture() {
  const driver = new FakeSql(),
    generator = new FakeGenerator();
  const f = await appFixture('sql-admin', { sqlDriver: driver, generator });
  await f.signIn();
  driver.count = 5;
  f.store.saveSettings({ ...f.store.settings(), modelId: 'demo-model' });
  const sql = f.mssql;
  const p = f.store.projects()[0]!.id;
  sql.save(config);
  sql.setProject(p, true);
  const refresh = async (incremental = false) => {
    sql.schema.start(p, config, incremental);
    await sql.schema.jobs.get(p)!.done;
    return sql.schema.status(p);
  };
  await refresh();
  const root = '/projects/' + p + '/mssql/';
  const post = (route: string, data: unknown = {}) => f.auth(root + route, 'POST', data);
  const publication = '/plugins/mssql/publication';
  const first = (n: number) => sql.schema.search(p, ['Dev'], 'Table' + n).objects[0]!;
  const publish = async (version: string | null = null) => {
    const result = await f.auth(publication, 'POST', { projectId: p, version });
    assert.equal(result.statusCode, 200, result.body);
    return result.json().publication.version;
  };
  return { ...f, driver, generator, sql, p, first, refresh, post, root, publication, publish };
}
test('Incremental scans transfer only changed detail rows, reuse FTS, preserve failed refreshes and handle additions and removals', async () => {
  const f = await fixture();
  try {
    const { sql, p, driver, first, refresh } = f;
    const read = (id: string) => sql.schema.read(p, ['Dev'], id);
    const old = first(2),
      removed = first(5);
    driver.revision.set(3, 'Replacement fact');
    driver.count = 4;
    const start = driver.calls.length;
    assert.equal((await refresh(true)).count, 4);
    const calls = driver.calls.slice(start);
    assert.equal(calls.length, 2);
    assert.deepEqual(
      calls[1]!.command.parameters?.map((k) => k.value),
      [0, 3],
    );
    assert.equal(read(old.id).at, old.at);
    assert(read(removed.id).obsolete);
    assert.equal(sql.schema.search(p, ['Dev'], 'Replacement').total, 1);
    const before = driver.calls.length;
    const unchangedGeneration = sql.schema.generation(p);
    await refresh(true);
    assert.equal(sql.schema.generation(p), unchangedGeneration);
    assert.equal(driver.calls.length, before + 1);
    driver.count = 6;
    await refresh(true);
    assert.equal(first(6).name, 'Table6');
    assert.equal(read(removed.id).obsolete, false);
    driver.count = 303;
    assert.equal((await refresh(true)).count, 303);
    const mark = driver.calls.length;
    for (const n of [2, 101, 303]) driver.revision.set(n, 'Sparse change ' + n);
    assert.equal((await refresh(true)).state, 'ready');
    const sparse = driver.calls.slice(mark);
    assert.equal(sparse.length, 5);
    assert.deepEqual(
      sparse.at(-1)!.command.parameters?.map((k) => k.value),
      [0, 2, 101, 303],
    );
    assert.equal(sql.schema.search(p, ['Dev'], 'Sparse').total, 3);
    const updated = read(old.id).at;
    driver.failMetadata = true;
    assert.equal((await refresh(true)).state, 'error');
    assert.equal(read(old.id).at, updated);
  } finally {
    await f.cleanup();
  }
});
test('JOIN discovery preserves composite FK pairs, traverses reversed edges and rejects disconnected targets', () => {
  const fk = (name: string, a: string, to: string, b: string) => ({
    name,
    columnName: a,
    referencedSchema: 'dbo',
    referencedTable: to,
    referencedColumn: b,
  });
  const rows = ['Customer', 'Order', 'Items', 'Other'].map((name, i) => ({
    name,
    schemaName: 'dbo',
    id: String(i),
    foreignKeys: JSON.stringify(
      i === 1
        ? [fk('Buyer', 'Org', 'Customer', 'OrgId'), fk('Buyer', 'BuyerID', 'Customer', 'ID')]
        : i === 2
          ? [fk('Order', 'OrderId', 'Order', 'ID')]
          : [],
    ),
  }));
  const path = joins(rows, '0', '2').paths[0]!;
  assert.match(path, /t0\.\[OrgId\] = t1\.\[Org\] AND t0\.\[ID\] = t1\.\[BuyerID\]/);
  assert.match(path, /t1\.\[ID\] = t2\.\[OrderId\]/);
  assert.deepEqual(joins(rows, '0', '3').paths, []);
  assert.throws(() => joins(rows, '0', 'absent'));
});
test('Published business definitions, check notifications, preview conflicts, history and rollback preserve project privacy', async () => {
  const f = await fixture();
  try {
    const { sql, p, driver, first, refresh, root, publication, publish } = f;
    const edit = (objectId: string, name: string, description: string) =>
      f.auth(root + 'business', 'PUT', {
        objectId,
        name,
        description,
        generation: sql.schema.generation(p),
      });
    const preview = async () =>
      (await f.auth(publication + '/preview', 'POST', { projectId: p })).json();
    assert.equal((await edit('', 'AR', 'Accounts receivable')).statusCode, 200);
    const source = first(2);
    assert.equal((await edit(source.id, 'parentId', 'Owning account')).statusCode, 200);
    assert.equal((await edit(source.id, 'bogus', 'Not valid')).statusCode, 400);
    const chat = f.store.createConversation(p);
    const join: any = await sql.invoke(chat.id, randomUUID(), 'schema_read', {
      id: source.id,
      joinTo: first(3).id,
    });
    assert.equal(join.paths.length, 1);
    assert.equal((await preview()).added.count, 7);
    const v1 = await publish();
    assert.equal((await preview()).added.count, 0);
    await f.auth(root + 'catalog', 'PUT', { shared: true });
    assert.equal((await edit('', 'AR', 'Wrong')).statusCode, 409);
    assert.match(sql.knowledgeMap(p), /Accounts receivable/);
    const doc: any = await sql.invoke(chat.id, randomUUID(), 'schema_read', { id: source.id });
    assert.match(doc.text, /Owning account/);
    await f.auth(root + 'catalog', 'PUT', { shared: false });
    await f.auth(publication + '/schedule', 'PUT', { hours: 24 });
    const before = driver.calls.length;
    await sql.publication.tick(config);
    assert.equal(driver.calls.length, before);
    driver.revision.set(2, 'New fact');
    f.store.setMeta('sql-monitor', JSON.stringify({ hours: 24, next: 1 }));
    await sql.publication.tick(config);
    assert.equal(sql.publication.monitor().notice.changed.count, 1);
    assert.equal(sql.publication.current(config)?.version, v1);
    assert.equal(sql.publication.monitor().notice.status, 'changed');
    const snapshot = dashboard(sql, f.runner);
    assert.equal(snapshot.notice.status, 'changed');
    assert.equal(snapshot.coverage?.covered, 0);
    driver.failMetadata = true;
    await sql.publication.tick(config, true);
    assert.equal(sql.publication.monitor().notice.status, 'failed');
    assert.equal(sql.publication.current(config)?.version, v1);
    driver.failMetadata = false;
    await refresh(true);
    const diff = await preview();
    assert.equal(diff.changed.count, 1);
    await edit('', 'AR', 'Updated');
    assert.equal(
      (await f.auth(publication, 'POST', { projectId: p, version: v1, revision: diff.revision }))
        .statusCode,
      409,
    );
    const v2 = await publish(v1);
    assert.equal(sql.publication.history(config).length, 1);
    const restored = await f.auth(publication + '/restore', 'POST', { version: v2, restore: v1 });
    assert.equal(restored.statusCode, 200, restored.body);
    assert.equal(sql.publication.current(config)?.version, v1);
    await f.auth(root + 'catalog', 'PUT', { shared: true });
    assert.match(sql.knowledgeMap(p), /Accounts receivable/);
    assert.equal(sql.schema.search(sql.catalogId(p), ['Dev'], 'New fact').total, 0);
    assert.equal(
      (await f.auth(publication + '/restore', 'POST', { version: v2, restore: v2 })).statusCode,
      409,
    );
    await f.auth(root + 'catalog', 'PUT', { shared: false });
    let version = v1;
    for (let n = 0; n < 4; n++) version = await publish(version);
    assert.equal(sql.publication.history(config).length, 3);
    sql.save({ ...config, server: 'other' });
    assert.equal(sql.publication.history(config).length, 0);
    assert.equal(sql.publication.monitor().hours, 0);
    sql.schema.start(p, sql.settings());
    await sql.schema.jobs.get(p)!.done;
    assert.deepEqual(sql.intelligence.definitions(p, ''), []);
    sql.save(config);
    await refresh();
    assert.equal(sql.intelligence.definitions(p, '')[0]?.description, 'Updated');
  } finally {
    await f.cleanup();
  }
});
test('Private SQL benchmarks use the selected model without executing SQL or supplying the reference', async () => {
  const f = await fixture();
  try {
    const { driver, generator, post, root } = f;
    const before = driver.calls.length;
    const reference = 'SELECT id FROM dbo.Table2 WHERE id = 82719';
    const question = 'Find the identifier in Table2';
    const create = (reference: string) =>
      post('benchmarks', { question, database: 'Dev', reference });
    assert.equal((await create('DELETE FROM dbo.Table2')).statusCode, 403);
    const saved = await create(reference);
    assert.equal(saved.statusCode, 200, saved.body);
    const id = saved.json()[0].id;
    for (const [sql, outcome] of [
      [reference, 'Match'],
      ['SELECT * FROM dbo.Table1', 'Different SQL'],
      ['DELETE FROM dbo.Table2', 'Rejected by SQL policy'],
    ]) {
      generator.complete = async (req) => {
        assert(!req.prompt.includes('82719'));
        return JSON.stringify({ sql });
      };
      const run = await post('benchmarks/run', { id });
      assert.equal(run.statusCode, 200, run.body);
      assert.equal(run.json()[0].result.outcome, outcome);
    }
    assert.equal(driver.calls.length, before);
    assert.equal((await f.auth(root + 'benchmarks', 'DELETE', { id })).json().length, 0);
  } finally {
    await f.cleanup();
  }
});
test('Workspace activity aggregates saved runs, excludes incognito and gates dashboard and publishing controls', async () => {
  const f = await fixture();
  try {
    const now = Date.now();
    for (const incognito of [true, false]) {
      const chat = f.store.createConversation(f.p, incognito);
      f.store.db
        .prepare('INSERT INTO runs VALUES(?,?,?,NULL,?)')
        .run(randomUUID(), chat.id, 'completed', now);
    }
    const stats = dashboard(f.sql, f.runner, now);
    assert.equal(stats.usage[6]?.total, 1);
    assert.equal(stats.active, 1);
    assert.equal((await f.auth('/admin/dashboard')).statusCode, 200);
    const password = 'long-test-password';
    f.store.createUser('reader', password, 'user', false);
    const login = await f.call('/auth/login', 'POST', { username: 'reader', password });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    for (const route of [
      '/admin/dashboard',
      f.publication + '/preview',
      f.publication + '/restore',
      f.publication + '/check',
      f.publication + '/schedule',
    ]) {
      const method = route.includes('dashboard')
        ? 'GET'
        : route.endsWith('schedule')
          ? 'PUT'
          : 'POST';
      assert.equal(
        (await f.call(route, method, method === 'GET' ? undefined : {}, cookie)).statusCode,
        403,
      );
    }
  } finally {
    await f.cleanup();
  }
});
