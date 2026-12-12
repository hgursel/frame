import { openAccountPage } from './navigation.js';
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
const { createApp } = await import(new URL('../dist/server/app.js', import.meta.url).href);
const model = createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  const url = body.match(/\/api\/projects\/[a-f0-9-]+\/passages\/[a-f0-9]+\/\d+\/\d+/)?.[0];
  const content =
    url && body.includes('450 NOK')
      ? 'The limit is 450 NOK. [Travel guidance](' + url + ')'
      : 'Missing passage';
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const events = [
    { delta: { role: 'assistant', content }, finish_reason: null },
    { delta: {}, finish_reason: 'stop' },
  ];
  res.end(
    events
      .map(
        (choice) =>
          'data: ' + JSON.stringify({ id: 'test', choices: [{ index: 0, ...choice }] }) + '\n\n',
      )
      .join('') + 'data: [DONE]\n\n',
  );
});
await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
const root = await mkdtemp(path.join(tmpdir(), 'frame-dept-ui-'));
const origin = 'http://127.0.0.1:3196';
const ctx = await createApp({
  dataDir: root,
  origin,
  setupToken: 'org-setup',
  webDir: path.resolve('dist/web'),
});
ctx.store.saveSettings({
  ...ctx.store.settings(),
  modelId: 'local-test',
  baseUrl: 'http://127.0.0.1:' + (model.address() as any).port + '/v1',
});
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.FRAME_BROWSER_EXECUTABLE,
});
const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(e.message));
const button = (name: string) => page.getByRole('button', { name, exact: true });
const tab = (name: string) => page.getByRole('tab', { name, exact: true });
try {
  await ctx.app.listen({ host: '127.0.0.1', port: 3196 });
  await page.goto(origin);
  await page.getByLabel('Setup token').fill('org-setup');
  await page.getByLabel('Password').fill('department-ui-test');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await openAccountPage(page, 'Admin');
  await tab('Departments').click();
  await button('New department').click();
  await page.getByLabel('Department name').fill('Operations');
  await page.getByRole('checkbox', { name: 'admin', exact: true }).check();
  await button('Save access').click();
  await button('New page').click();
  await page.getByLabel('Page title').fill('Travel policy');
  await page
    .getByLabel('Policy or procedure')
    .fill(
      '# Introduction\n' + 'Preface. '.repeat(650) + '\n# Oslo expenses\nThe limit is 450 NOK.',
    );
  await button('Publish to Operations').click();
  await expect(page.getByText('Travel policy', { exact: true })).toBeVisible();
  await button('Project menu: Arena').click();
  await button('Project settings').click();
  await tab('Knowledge & Library').click();
  await button('Use in project').click();
  await button('Travel policy').click();
  await expect(page.locator('.source-passage')).toContainText('450 NOK');
  await button('Close library reference').click();
  await button('Back to chat').click();
  await button('Add attachments').click();
  await button('Prompt templates').click();
  await page.getByRole('button', { name: /^Policy research/ }).click();
  const input = page.getByLabel('Message Frame');
  await expect(input).toHaveValue(/Find the current policy/);
  await input.fill('What does our travel policy say about Oslo expenses?');
  await button('Send message').click();
  await button('Travel guidance').click({ timeout: 30000 });
  await expect(page.locator('.source-passage')).toContainText('450 NOK');
  await expect(page.locator('.source-passage')).not.toContainText('Preface');
  await button('Close library reference').click();
  await expect(button('Send message')).toBeVisible();
  await openAccountPage(page, 'Admin');
  await tab('Diagnostics').click();
  await expect(page.getByRole('heading', { name: 'local-test' })).toBeVisible();
  await expect(page.locator('.org-metrics dd').first()).not.toHaveText('—');
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-diagnostics.png'),
    });
  await button('Create project').click();
  await page.getByLabel('Project name', { exact: true }).fill('Second project');
  await button('Create project').last().click();
  await expect(page.locator('.project-link.selected')).toContainText('Second project');
  await page.getByLabel('Search conversations').fill('travel');
  await page.getByLabel('Search all my projects').check();
  await page.locator('.chat-list .sidebar-row > button').first().click();
  await expect(page.locator('.project-link.selected')).toContainText('Arena');
  await expect(button('Travel guidance')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('Department publication, opt-in, templates, citation and diagnostics passed.');
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-800));
  throw e;
} finally {
  await browser.close();
  await ctx.app.close();
  model.closeAllConnections();
  model.close();
  await rm(root, { recursive: true, force: true });
}
