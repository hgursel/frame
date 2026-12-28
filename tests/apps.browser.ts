import { openAccountPage } from './navigation.js';
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
const { createApp } = await import(new URL('../dist/server/app.js', import.meta.url).href);
let proposedAlias = 'choose';
let toolsOffered: string[] = [];
let repairs = 0;
let custom = false;
const planner = [
  '```frame-app',
  '{"name":"Team planner","description":"A weekly scenario calculator","sources":[]}',
  '---',
  'if(event.action==="reset") state.people="4";',
  'const people=Number(state.people??4);',
  'return `<style>p{color:#1a5644}</style><article><h1>Capacity</h1>',
  '<p>This team has ${people*40} hours each week.</p>',
  '<label>People<input name="people" type="number" value="${people}"></label>',
  '<button data-action="reset">Reset</button><svg viewBox="0 0 100 10"><rect width="${people}" height="10"/></svg></article>`;',
  '```',
].join('\n');
const model = createServer(async (req, res) => {
  let body = '';
  for await (const part of req) body += part;
  if (req.url?.startsWith('/mcp')) {
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return;
    }
    const m = JSON.parse(body);
    if (m.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    const result =
      m.method === 'initialize'
        ? {
            protocolVersion: m.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: 'Inventory', version: '1' },
          }
        : m.method === 'tools/list'
          ? { tools: [{ name: 'computers', inputSchema: { type: 'object' } }] }
          : {
              content: [],
              structuredContent: { result: [{ Name: req.url === '/mcp1' ? 'Old PC' : 'New PC' }] },
            };
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
    return;
  }
  const request = JSON.parse(body);
  if (!request.stream) {
    const input = JSON.parse(request.messages[1].content);
    const selected = input.options.find((t: any) => t.server === 'Inventory 1');
    repairs++;
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content: JSON.stringify({ alias: selected.alias, args: {}, path: 'result' }),
            },
            finish_reason: 'stop',
          },
        ],
      }),
    );
    return;
  }
  toolsOffered = request.tools?.map((t: any) => t.function.name) ?? [];
  const content = custom
    ? planner
    : '\x60\x60\x60frame-app\n' +
      JSON.stringify({
        name: 'Office mix',
        description: 'Headcount by city',
        sources: [
          { type: 'file', name: 'Members' },
          { type: 'mcp', name: 'Computers', alias: proposedAlias },
        ],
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
  await expect(button('Apps')).toHaveCount(0);
  await openAccountPage(page, 'Apps');
  const mcp = ctx.runner.mcp;
  const project = ctx.store.projects()[0];
  for (const n of [1, 2]) {
    const target = 'http://127.0.0.1:' + (model.address() as any).port + '/mcp' + n;
    const { id } = mcp.save({ name: 'Inventory ' + n, enabled: true, kind: 'http', target });
    const found = await mcp.test(id);
    mcp.review(id, { ...found.tools[0], mode: 'lookup' });
    mcp.select(project.id, id, true, false);
  }
  await button('Create app').click();
  await page.getByRole('dialog').getByText('Arena', { exact: true }).click();
  const input = page.getByLabel('Message Frame');
  await expect(input).toHaveValue(/Create a Frame app/);
  await input.fill('Display city headcounts from a Members file and computers from Inventory 1.');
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
  const tools = mcp.context(project.id, true);
  assert.equal(tools.length, 2);
  assert.ok(tools.every((t: any) => toolsOffered.includes(t.alias)));
  await expect(page.getByLabel('MCP lookup')).toBeHidden();
  await button('Test sources and preview').click();
  await expect(page.locator('.app-tile strong')).toHaveText('3');
  await expect(page.getByText(/Frame repaired the lookup/)).toBeVisible();
  assert.equal(repairs, 1);
  proposedAlias = tools.find((t: any) => t.serverName === 'Inventory 1').alias;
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
  await button('Edit app in chat').click();
  await expect(page.locator('.app-preview')).toContainText('Published data');
  await expect(page.locator('.app-preview')).toContainText('Computers');
  await expect(page.locator('.app-preview .app-tile strong')).toHaveText('3');
  await expect(page.locator('.conversation-inner')).toContainText('city headcounts');
  await input.fill('Keep the layout and verify the inventory again.');
  await button('Send message').click();
  await expect(button('Publish new version')).toBeVisible({ timeout: 30000 });
  await button('Publish new version').click();
  await expect(button('Refresh data')).toBeVisible();
  await button('Manage').click();
  await button('Edit app in chat').click();
  await expect(page.locator('.conversation-inner')).toContainText('verify the inventory again');
  await expect(page.locator('.app-preview')).toContainText('v2');
  await button('View app').click();
  await page.reload();
  await expect(page.locator('.app-tile strong')).toHaveText('3');
  await button('Back to Apps').click();
  await expect(page.getByRole('link', { name: /Office mix/ })).toBeVisible();
  await expect(page.locator('.app-thumb .bar i')).toHaveCount(2);
  await expect(page.locator('.app-thumb .metric strong')).toHaveText('3');
  await openAccountPage(page, 'Admin');
  await page.getByRole('tab', { name: 'MCP', exact: true }).click();
  await page.locator('.mcp-settings select').first().selectOption({ label: 'Inventory 1' });
  let warning = '';
  page.once('dialog', async (d) => {
    warning = d.message();
    await d.accept();
  });
  await button('Delete server').click();
  await expect(page.getByText('Server deleted.')).toBeVisible();
  assert.match(warning, /Published apps using this server: 1/);
  await openAccountPage(page, 'Apps');
  await page.getByRole('link', { name: /Office mix/ }).click();
  await button('Refresh data').click();
  await expect(page.locator('.app-view [role=alert]')).toContainText('lookup is unavailable');
  await expect(page.locator('.app-tile strong')).toHaveText('3');
  await button('Manage').click();
  await page.getByText('MCP connections', { exact: true }).click();
  await page.getByLabel('MCP lookup').selectOption({ label: 'Inventory 2 · computers' });
  await button('Test connections').click();
  await expect(page.getByRole('dialog')).toContainText('New PC');
  await button('Save as new version').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await button('Manage').click();
  await expect(page.getByRole('dialog')).toContainText('v3');
  page.once('dialog', (d) => d.dismiss());
  await button('Delete app').click();
  await expect(button('Delete app')).toBeVisible();
  page.once('dialog', (d) => d.accept());
  await button('Delete app').click();
  await expect(page.getByText('Create your first app')).toBeVisible();
  custom = true;
  await button('Create app').click();
  await page.getByRole('dialog').getByText('Arena', { exact: true }).click();
  await input.fill(
    'Create an interactive staffing calculator that explains weekly capacity in a paragraph.',
  );
  await button('Send message').click();
  const surface = page.frameLocator('iframe[title="Team planner workspace"]');
  const description = surface.locator('p');
  await expect(description).toContainText('160 hours', { timeout: 35000 });
  await expect(description).toHaveCSS('color', 'rgb(26, 86, 68)');
  await surface.getByLabel('People').fill('7');
  await expect(description).toContainText('280 hours');
  await expect(surface.locator('rect')).toHaveAttribute('width', '7');
  await button('Publish app').click();
  await expect(button('Manage')).toBeVisible();
  await expect(description).toContainText('160 hours');
  await surface.getByLabel('People').fill('8');
  await expect(description).toContainText('320 hours');
  await surface.getByRole('button', { name: 'Reset' }).click();
  await expect(description).toContainText('160 hours');
  await surface.getByLabel('People').fill('3');
  await expect(description).toContainText('120 hours');
  await page.reload();
  await expect(description).toContainText('160 hours');
  await button('Manage').click();
  await button('Edit app in chat').click();
  await expect(page.locator('.app-preview')).toContainText('Published data');
  await expect(description).toContainText('160 hours');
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
