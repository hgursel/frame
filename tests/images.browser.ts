import { openAccountPage } from './navigation.js';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
const { createApp } = await import(new URL('../dist/server/app.js', import.meta.url).href);
const requests: any[] = [];
const model = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  requests.push(JSON.parse(raw));
  const chunk = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: 'vision', object: 'chat.completion.chunk', model: 'vision', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end(
    chunk({ role: 'assistant', content: `Image response ${requests.length}.` }) +
      chunk({}, 'stop') +
      'data: [DONE]\n\n',
  );
});
await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
const root = await mkdtemp(path.join(tmpdir(), 'frame-images-ui-'));
const port = 31883;
const ctx = await createApp({
  dataDir: root,
  origin: `http://127.0.0.1:${port}`,
  setupToken: 'test',
  webDir: path.resolve('dist/web'),
});
ctx.store.saveSettings({
  ...ctx.store.settings(),
  baseUrl: `http://127.0.0.1:${(model.address() as any).port}/v1`,
  modelId: 'vision',
});
const project = ctx.store.createProject({ name: 'Images', instructions: '', toolsEnabled: false });
const mcp = ctx.runner.mcp!;
const tools = ['docs_search', 'docs_read', 'submit'].map((name) => ({
  name,
  mode: 'off',
  description: name,
  inputSchema: { type: 'object' },
  fingerprint: 'test-' + name,
}));
ctx.store.db.prepare('UPDATE mcp_servers SET config=?,tools=? WHERE id=?').run(
  JSON.stringify({
    name: 'Microsoft Learn',
    kind: 'http',
    target: 'http://127.0.0.1:1',
    enabled: true,
    args: [],
  }),
  JSON.stringify(tools),
  'microsoft-learn',
);
mcp.select(project.id, 'microsoft-learn', true);
let browser;
try {
  await ctx.app.listen({ host: '127.0.0.1', port });
  browser = await chromium.launch({
    executablePath: process.env.FRAME_BROWSER_EXECUTABLE,
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${port}`);
  await page.getByLabel('Setup token').fill('test');
  await page.getByLabel('Password').fill('test-password-12345');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByRole('button', { name: 'Images', exact: true }).click();
  await expect(page.getByLabel('Message Frame')).toBeVisible();
  const sidebar = page.locator('.sidebar');
  const resize = page.getByRole('separator', { name: 'Resize sidebar' });
  await resize.hover();
  await page.mouse.down();
  await page.mouse.move(345, 250, { steps: 4 });
  await page.mouse.up();
  await expect(sidebar).toHaveCSS('width', '345px');
  await page.getByRole('button', { name: 'Wide reading mode' }).click();
  const box = page.getByLabel('Message Frame');
  const height = (await box.boundingBox())!.height;
  await box.fill('one\ntwo\nthree\nfour');
  await expect.poll(async () => (await box.boundingBox())!.height).toBeGreaterThan(height);
  await box.fill('');
  await expect.poll(async () => (await box.boundingBox())!.height).toEqual(height);
  const add = page.getByRole('button', { name: 'Add attachments' });
  const master = page.getByRole('switch', { name: 'MCP for this chat' });
  await add.click();
  await expect(master).toBeChecked();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-mcp.png'),
    });
  await master.click();
  await expect(master).not.toBeChecked();
  await add.click();
  await page.getByLabel('Project menu: Images', { exact: true }).click();
  await page.getByRole('button', { name: 'Project settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
  const available = page.getByRole('checkbox', { name: 'Microsoft Learn available' });
  const byDefault = page.getByRole('checkbox', { name: 'Microsoft Learn on by default' });
  await expect(available).toBeChecked();
  await expect(byDefault).toBeChecked();
  await available.uncheck();
  await expect(available).toBeEnabled();
  await expect(byDefault).toBeDisabled();
  await available.check();
  await expect(byDefault).toBeEnabled();
  await expect(byDefault).not.toBeChecked();
  await byDefault.check();
  await expect(byDefault).toBeEnabled();
  await byDefault.uncheck();
  await expect(byDefault).toBeEnabled();
  if (process.env.FRAME_SCREENSHOT)
    await page
      .locator('.project-mcp')
      .screenshot({ path: process.env.FRAME_SCREENSHOT.replace('.png', '-project-mcp.png') });
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await expect(page.locator('.mcp-count')).toContainText('Off');
  await add.click();
  await expect(master).not.toBeChecked();
  await master.click();
  await expect(master).toBeChecked();
  await page.getByText('Servers for this chat').click();
  await page.getByRole('button', { name: 'Use project defaults' }).click();
  await expect(master).not.toBeChecked();
  await page.getByText('Servers for this chat').click();
  await add.click();
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 1000;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#14738a';
    context.fillRect(0, 0, 3000, 1000);
    return canvas.toDataURL().split(',')[1]!;
  });
  await page.getByLabel('Upload chat images').setInputFiles({
    name: 'chart.png',
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  });
  await expect(page.getByAltText('chart.png')).toBeVisible();
  await page.getByRole('button', { name: 'Remove image 1' }).click();
  await expect(page.getByAltText('chart.png')).toHaveCount(0);
  // Paste uses the same path as file upload and resizes a large screenshot.
  await page.getByLabel('Message Frame').evaluate((el, base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);
  await expect(page.getByAltText('pasted.png')).toBeVisible();
  const jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 20;
    canvas.height = 20;
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  await page.getByLabel('Upload chat images').setInputFiles({
    name: 'photo.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(jpeg, 'base64'),
  });
  await expect(page.getByAltText('photo.jpg')).toBeVisible();

  await page.getByAltText('pasted.png').click();
  const viewer = page.getByRole('dialog', { name: 'Image preview' });
  await expect(viewer).toBeVisible();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-preview.png'),
    });
  await viewer.getByRole('button', { name: 'Next image' }).click();
  await expect(viewer.getByAltText('photo.jpg')).toBeVisible();
  await viewer.getByRole('button', { name: 'Zoom image' }).click();
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(sidebar).toBeVisible();
  let rejected = false;
  await page.route('**/api/conversations/*/messages', async (route) => {
    if (!rejected) {
      rejected = true;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"Temporary test failure"}',
      });
    } else await route.continue();
  });
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('alert')).toContainText('Temporary test failure');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Image response 1.', { exact: true })).toBeVisible();
  const image = page.getByAltText('Attached image 1');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(2048);
  await image.click();
  await expect(viewer).toBeVisible();
  await viewer.getByRole('button', { name: 'Close image preview' }).click();
  await expect(viewer).toHaveCount(0);
  assert.equal(page.context().pages().length, 1);
  assert.equal(requests.length, 1);
  assert(JSON.stringify(requests[0]).includes('data:image/png;base64,'));
  assert(JSON.stringify(requests[0]).includes('data:image/jpeg;base64,'));
  await page.reload();
  await page
    .getByRole('button', { name: 'Please describe the attached image(s).', exact: true })
    .click();
  await expect(page.getByAltText('Attached image 1')).toBeVisible();
  await expect(sidebar).toHaveCSS('width', '345px');
  await resize.dblclick();
  await expect(sidebar).toHaveCSS('width', '260px');
  await expect(page.getByRole('button', { name: 'Wide reading mode' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await add.click();
  await expect(master).not.toBeChecked();
  await page.getByText('Servers for this chat').click();
  await page.getByRole('checkbox', { name: 'Microsoft Learn' }).click();
  await expect(master).toBeChecked();
  await expect(page.getByRole('button', { name: 'Use project defaults' })).toBeVisible();
  await add.click();
  await page.getByLabel('Message Frame').fill('Follow up on the picture');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Image response 2.', { exact: true })).toBeVisible();
  assert(JSON.stringify(requests[1]).includes('data:image/png;base64,'));
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-images.png'),
    });
  await page.getByRole('button', { name: 'Edit and resend' }).first().click();
  await expect(box).toHaveValue('Please describe the attached image(s).');
  await expect(page.locator('.draft-images img')).toHaveCount(2);
  assert.equal(requests.length, 2);
  await box.fill('A revised question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByText('Image response 3.', { exact: true })).toBeVisible();
  await expect(page.locator('.message.user')).toHaveCount(3);
  await expect(page.locator('.message.user').last().locator('img')).toHaveCount(2);
  await page.setViewportSize({ width: 1280, height: 520 });
  const area = page.locator('.conversation');
  await area.evaluate((el) => {
    el.scrollTop = 0;
  });
  const dismiss = page.getByRole('button', { name: 'Dismiss latest message' });
  await dismiss.click();
  await area.evaluate((el) => {
    el.scrollTop = 15;
  });
  await expect(dismiss).toHaveCount(0);
  await area.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForFunction(() => document.querySelector('.conversation')!.scrollTop > 15);
  await page.setViewportSize({ width: 1280, height: 900 });
  const menu = page.getByRole('button', { name: /^Conversation menu:/ });
  await menu.click();
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await page.getByLabel('Conversation title').fill('Screenshot review');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Screenshot review', exact: true })).toBeVisible();
  await menu.click();
  await page.getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(page.locator('.chat-list .selected svg')).toHaveCount(1);
  await menu.click();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Show conversations', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await page.getByRole('button', { name: 'Show archived conversations' }).click();
  await menu.click();
  await page.getByRole('button', { name: 'Unarchive', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Show archived conversations' })).toBeVisible();
  await openAccountPage(page, 'Admin');
  await page.getByRole('tab', { name: 'MCP', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search MCP tools' }).fill('docs_');
  await page.getByRole('button', { name: 'Select all matches' }).click();
  await page.getByLabel('Permission for selected tools').selectOption('lookup');
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-permissions.png'),
    });
  await page.getByRole('button', { name: 'Review changes (2)' }).click();
  await page.getByRole('button', { name: 'Apply changes' }).click();
  await expect(page.getByText('Updated 2 tool permissions.')).toBeVisible();
  assert.deepEqual(
    mcp.get('microsoft-learn').tools.map((t: any) => t.mode),
    ['lookup', 'lookup', 'off'],
  );
  const settings = page.locator('.mcp-settings');
  await settings.getByRole('combobox', { name: 'Server', exact: true }).selectOption('new');
  const method = settings.getByLabel('Authentication');
  const key = settings.getByLabel('API key', { exact: true });
  await expect(method).toHaveValue('none');
  await expect(key).toHaveCount(0);
  await settings.getByLabel('Name', { exact: true }).fill('Protected');
  await settings.getByLabel('Endpoint URL').fill('https://example.com/mcp');
  await method.selectOption('header');
  await expect(settings.getByLabel('Header name')).toHaveValue('X-API-Key');
  await expect(key).toHaveAttribute('type', 'password');
  await key.fill('fixture-token');
  await settings.getByRole('button', { name: 'Save server' }).click();
  await expect(settings.getByText('Server saved.')).toBeVisible();
  await expect(key).toHaveValue('');
  await expect(key).toHaveAttribute('placeholder', /keep the saved key/);
  await method.selectOption('bearer');
  await expect(key).toHaveAttribute('required', '');
  await expect(settings.getByLabel('Header name')).toHaveCount(0);
  await method.selectOption('none');
  await expect(settings.getByText('Saving will remove the stored API key.')).toBeVisible();
  await settings.getByRole('button', { name: 'Save server' }).click();
  await expect(settings.getByText('Saving will remove the stored API key.')).toHaveCount(0);
  await expect(key).toHaveCount(0);
  await settings.getByLabel('Transport').selectOption('stdio');
  await expect(method).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log(
    'Chat UI passed with image previews, edit and resend, sidebar and reading controls, chat organization, per-chat MCP and bulk review.',
  );
} finally {
  await browser?.close();
  await ctx.app.close();
  model.closeAllConnections();
  await new Promise<void>((resolve) => model.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
}
