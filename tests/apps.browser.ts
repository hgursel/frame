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
  const content =
    '\x60\x60\x60frame-app\n' +
    JSON.stringify({
      name: 'Office mix',
      description: 'Headcount by city',
      sources: [{ type: 'file', name: 'Members' }],
      filters: [{ field: 'City' }],
      pages: [
        {
          title: 'Summary',
          widgets: [
            { kind: 'metric', title: 'Employees', source: 'Members' },
            { kind: 'bar', title: 'Locations', source: 'Members', group: 'City' },
            { kind: 'table', title: 'Directory', source: 'Members' },
          ],
        },
      ],
    }) +
    '\n\x60\x60\x60';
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
const root = await mkdtemp(path.join(tmpdir(), 'frame-app-ui-'));
const origin = 'http://127.0.0.1:3197';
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
try {
  await ctx.app.listen({ host: '127.0.0.1', port: 3197 });
  await page.goto(origin);
  await page.getByLabel('Setup token').fill('org-setup');
  await page.getByLabel('Password').fill('department-ui-test');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await button('Apps').click();
  await button('Create app').click();
  await page.getByRole('dialog').getByText('Arena', { exact: true }).click();
  const input = page.getByLabel('Message Frame');
  await expect(input).toHaveValue(/Create a Frame app/);
  await input.fill('Create a Frame app to display city headcounts from a Members file.');
  await button('Send message').click();
  await page.locator('.app-preview input[type=file]').setInputFiles(
    {
      name: 'members.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('City,Employee\nNY,Anne\nLA,Paul\nLA,Alex\n'),
    },
    { timeout: 30000 },
  );
  await expect(page.getByText('3 rows ready')).toBeVisible();
  await button('Test sources and preview').click();
  await expect(page.locator('.app-tile strong')).toHaveText('3');
  await button('Publish app').click();
  await expect(button('Refresh data')).toBeVisible();
  const url = page.url();
  assert.ok(url.includes('?app='));
  await page.getByRole('button', { name: 'City LA 2' }).click();
  await expect(page.locator('.app-tile strong')).toHaveText('2');
  await button('Ask Frame').click();
  await expect(button('New chat')).toBeVisible();
  await button('Close').click();
  await button('Manage').click();
  await expect(button('Edit app in chat')).toBeVisible();
  await button('Close dialog').click();
  await page.reload();
  await expect(page.locator('.app-tile strong')).toHaveText('3');
  await button('Back to Apps').click();
  await expect(page.getByRole('link', { name: /Office mix/ })).toBeVisible();
  await expect(page.locator('.app-thumb .bar i')).toHaveCount(2);
  await expect(page.locator('.app-thumb .metric strong')).toHaveText('3');
  assert.deepEqual(errors, []);
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(-1300), errors);
  throw e;
} finally {
  await browser.close();
  await ctx.app.close();
  model.closeAllConnections();
  model.close();
  await rm(root, { recursive: true, force: true });
}
