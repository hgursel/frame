import test from 'node:test';
import assert from 'node:assert/strict';
import { appFixture } from './helpers.js';
import { selectedLevel } from '../shared/thinking.js';

const levels = [
  { label: 'Fast', value: 'low', enabled: true, isDefault: false },
  { label: 'Balanced', value: 'medium', enabled: true, isDefault: true },
  { label: 'Deep', value: 'max', enabled: false, isDefault: false },
];
const thinking = { enabled: true, parameter: 'reasoning_effort', levels };

test('thinking controls require one enabled default, distinct levels and a dedicated parameter', async () => {
  const f = await appFixture('thinking');
  try {
    await f.signIn();
    const settings = { ...f.store.settings(), modelId: 'local' };
    for (const invalid of [
      { parameter: 'messages' },
      { parameter: '__proto__' },
      { parameter: 'model' },
      { levels: [] },
      { levels: [levels[0]] },
      { levels: [{ ...levels[1], enabled: false }] },
      { levels: [levels[1], { ...levels[0], isDefault: true }] },
      { levels: [levels[1], { ...levels[0], value: 'medium' }] },
      { levels: [levels[1], { ...levels[0], label: 'balanced' }] },
    ]) {
      const res = await f.auth('/settings', 'PUT', {
        ...settings,
        thinking: { ...thinking, ...invalid },
      });
      assert.equal(res.statusCode, 400, res.body);
    }
    const saved = await f.auth('/settings', 'PUT', { ...settings, thinking });
    assert.equal(saved.statusCode, 200, saved.body);
    const projectId = f.store.projects()[0].id;
    const create = (thinkingLevel?: string, incognito = false) =>
      f.auth('/conversations', 'POST', { projectId, thinkingLevel, incognito });
    assert.equal((await create('max')).statusCode, 409);
    assert.equal((await create('made-up')).statusCode, 409);
    const chat = (await create('low')).json();
    const update = (thinkingLevel: string | null) =>
      f.auth('/conversations/' + chat.id, 'PATCH', { thinkingLevel });
    assert.equal((await update('max')).statusCode, 409);
    assert.equal((await f.auth('/conversations')).json()[0].thinkingLevel, 'low');
    assert.equal((await update(null)).statusCode, 200);
    assert.equal(f.store.conversation(chat.id)?.thinkingLevel, null);
    const temporary = (await create('medium', true)).json();
    const url = '/conversations/' + temporary.id;
    assert.equal(
      (await f.auth(url, 'PATCH', { thinkingLevel: 'low', title: 'private' })).statusCode,
      409,
    );
    assert.equal((await f.auth(url, 'PATCH', { thinkingLevel: 'low' })).statusCode, 200);
    assert.equal((await f.auth(url + '/end', 'POST', {})).statusCode, 200);
    assert.equal(f.store.conversation(temporary.id), undefined);
  } finally {
    await f.cleanup();
  }
});
test('current connection resolves missing or disabled choices without translating API values', () => {
  assert.equal(selectedLevel(undefined, 'low'), undefined);
  assert.equal(selectedLevel({ ...thinking, enabled: false }, 'low'), undefined);
  for (const choice of ['max', 'obsolete', null, undefined])
    assert.equal(selectedLevel(thinking, choice)?.value, 'medium');
  assert.equal(selectedLevel(thinking, 'low')?.value, 'low');
});

test('project thinking inherits the assigned profile and can be cleared without editing chat choices', async () => {
  const f = await appFixture('project-thinking');
  try {
    await f.signIn();
    const create = (level: string) =>
      f.auth('/projects', 'POST', { name: 'Analysis', defaultThinkingLevel: level });
    assert.equal((await create('low')).statusCode, 409);
    f.store.saveSettings({ ...f.store.settings(), thinking });
    assert.equal((await create('max')).statusCode, 409);
    const project = (await create('low')).json();
    assert.equal(project.defaultThinkingLevel, 'low');
    const chat = f.store.createConversation(project.id);
    const update = (defaultThinkingLevel?: string | null) =>
      f.auth('/projects/' + project.id, 'PUT', { name: project.name, defaultThinkingLevel });
    assert.equal((await update()).json().defaultThinkingLevel, 'low');
    assert.equal((await update('unknown')).statusCode, 409);
    const resolved = () =>
      selectedLevel(
        thinking,
        f.store.conversation(chat.id)?.thinkingLevel,
        f.store.project(project.id)?.defaultThinkingLevel,
      )?.value;
    assert.equal(resolved(), 'low');
    await update(null);
    assert.equal(resolved(), 'medium');
    f.store.updateConversation(chat.id, { thinkingLevel: 'medium' });
    await update('low');
    assert.equal(resolved(), 'medium');
    assert.equal(selectedLevel(thinking, 'obsolete', 'low')?.value, 'low');
    assert.equal(selectedLevel(thinking, 'obsolete', 'max')?.value, 'medium');
    assert.equal((await update(null)).json().defaultThinkingLevel, null);
  } finally {
    await f.cleanup();
  }
});
