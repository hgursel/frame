import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appFixture } from './helpers.js';
import { appBlock, definition, parseDesign } from '../shared/apps.js';
import { renderProgram } from '../shared/app-runtime.js';
import { appPrompt } from '../server/apps/prompt.js';
import { randomUUID } from 'node:crypto';

const access = { everyone: false, departments: [], users: [], refresh: false };
const scope = { filters: {}, search: '' };
test('The builder example works without data and external capabilities', async (t) => {
  const f = await appFixture('program-example');
  t.after(() => f.cleanup());
  await f.signIn();
  const program = parseDesign(appBlock(appPrompt(f.store, [], randomUUID()))!).program!;
  const base = { program, tables: {}, scope, event: { type: 'render' as const } };
  assert.match((await renderProgram(base)).text, /160 hours/);
  assert.match(
    (await renderProgram({ ...base, scope: { ...scope, state: '{"people":"8"}' } })).text,
    /320 hours/,
  );
  const isolated = await renderProgram({
    ...base,
    program:
      'return [typeof fetch,typeof document,typeof process,typeof window,typeof require,typeof localStorage].join(",")',
  });
  assert.equal(isolated.text, Array(6).fill('undefined').join(','));
  for (const program of [
    'return "<script>example()</script>"',
    'return "<img src=unused>"',
    'return "<button onclick=run()>Click</button>"',
    'return "<iframe></iframe>"',
    'return null',
    'return " "',
  ]) {
    await assert.rejects(renderProgram({ ...base, program }));
  }
  assert.equal(definition.safeParse({ name: 'Missing' }).success, false);
  assert.equal(
    definition.safeParse({
      name: 'Mixed',
      program,
      pages: [{ title: 'Duplicate', widgets: [{ kind: 'metric', title: 'Count', source: 'X' }] }],
    }).success,
    false,
  );
});
test('A custom app can render filtered records, explain a calculation, refresh atomically and roll back', async (t) => {
  let context = '';
  const f = await appFixture('program', {
    generator: {
      async complete({ prompt }) {
        context = prompt;
        return 'The selected estimate.';
      },
    },
  });
  t.after(() => f.cleanup());
  await f.signIn();
  const projectId = f.store.projects()[0].id;
  const spec = {
    name: 'Forecast',
    sources: [{ type: 'file', name: 'Teams' }],
    program: `
 if(!data.Teams.length) throw Error('no rows');
 return '<article><h1>'+escape(data.Teams[0].name)+'</h1><p>Projected cost is '+(data.Teams.length*Number(state.cost||25))+'.</p></article>';
 `,
  };
  const payload = {
    projectId,
    version: 0,
    spec,
    access,
    files: { Teams: [{ name: 'A & B' }, { name: 'Team 2' }] },
  };
  const post = (suffix: string, body: unknown) => f.auth('/admin/apps/' + suffix, 'POST', body);
  const made = await post('publish', payload);
  assert.equal(made.statusCode, 200, made.body);
  const id = made.json().id,
    url = '/apps/' + id;
  const initial = (await f.auth(url)).json();
  assert.equal(initial.layout.sources, undefined);
  assert.match(initial.thumbnail[0].label, /A & B/);
  assert.match(initial.thumbnail[0].label, /cost is 50/);
  const selection = {
    filters: { name: 'A & B' },
    search: '',
    state: '{"cost":"17","private":"unrendered input"}',
  };
  const asked = await f.auth(url + '/ask', 'POST', {
    question: 'Explain this',
    scope: selection,
    page: 0,
    updated: initial.updated,
  });
  assert.equal(asked.statusCode, 200, asked.body);
  assert.match(context, /cost is 17/);
  assert.ok(!context.includes('unrendered input'));
  if (process.env.FRAME_PYTHON) {
    const pdf = await f.auth(url + '/export', 'POST', {
      format: 'pdf',
      scope: selection,
      updated: initial.updated,
    });
    assert.equal(pdf.statusCode, 200);
    assert.ok(pdf.body.startsWith('%PDF'));
  }
  const failed = await f.auth(url + '/refresh', 'POST', { files: { Teams: [] } });
  assert.equal(failed.statusCode, 422, failed.body);
  assert.deepEqual((await f.auth(url)).json(), initial);
  const change = { ...payload, id, version: 1 };
  for (const program of ['return (', 'while(true) {}']) {
    const invalid = await post('publish', { ...change, spec: { ...spec, program } });
    assert.equal(invalid.statusCode, 422, invalid.body);
  }
  assert.equal((await f.auth(url)).json().version, 1);
  const updated = await post('publish', {
    ...change,
    spec: { ...spec, program: 'return "<p>New view</p>"' },
  });
  assert.equal(updated.statusCode, 200, updated.body);
  assert.equal((await post(id + '/rollback', { version: 2, target: 1 })).statusCode, 200);
  assert.equal((await f.auth(url)).json().layout.program, spec.program.trim());
  const shell = await f.auth('/apps-display');
  assert.match(String(shell.headers['content-security-policy']), /default-src 'none'/);
  assert.doesNotMatch(String(shell.headers['content-security-policy']), /allow-scripts/);
});
test('Only a draft may ask for a code repair and the model only receives column names', async (t) => {
  let calls = 0;
  const f = await appFixture('program-repair', {
    generator: {
      async complete({ prompt }) {
        calls++;
        const input = JSON.parse(prompt);
        assert.deepEqual(input.columns, { People: ['Name'] });
        assert.ok(!prompt.includes('Fixture person'));
        return 'return "<p>People: "+data.People.length+"</p>";';
      },
    },
  });
  t.after(() => f.cleanup());
  await f.signIn();
  const projectId = f.store.projects()[0].id;
  const chat = f.store.createConversation(projectId).id;
  const body = {
    chat,
    projectId,
    version: 0,
    access,
    files: { People: [{ Name: 'Fixture person' }] },
    spec: { name: 'Roster', sources: [{ type: 'file', name: 'People' }], program: 'return (' },
  };
  assert.equal((await f.auth('/admin/apps/publish', 'POST', body)).statusCode, 422);
  assert.equal(calls, 0);
  const draft = await f.auth('/admin/apps/build', 'POST', body);
  assert.equal(draft.statusCode, 200, draft.body);
  assert.equal(draft.json().codeRepaired, true);
  assert.equal(calls, 1);
  assert.deepEqual((await f.auth('/apps')).json(), []);
});
