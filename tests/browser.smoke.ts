import { openAccountPage } from './navigation.js';
import { chromium, expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Exercise the compiled production server and JavaScript worker, not just tsx source.
const { createApp } = await import(new URL('../dist/server/app.js', import.meta.url).href);
let heldConnectionsClosed = 0;
let followupRequests = 0;
const efforts: string[] = [];
const model = createServer(async (request, response) => {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  assert(
    raw.includes('Maintenance starts at 02:00 UTC.'),
    'Selected document must reach the local model',
  );
  const body = JSON.parse(raw);
  efforts.push(body.reasoning_effort);
  const lastUser = [...body.messages].reverse().find((m: any) => m.role === 'user');
  const lastText = JSON.stringify(lastUser?.content);
  const chunk = (delta: object, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: 'followup', object: 'chat.completion.chunk', created: 1, model: 'local-test-model', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
  if (lastText?.includes('Hold until stopped')) {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(chunk({ reasoning_content: 'Waiting for cancellation.' }));
    response.on('close', () => heldConnectionsClosed++);
    return;
  }
  if (lastText?.includes('Follow-up tool check')) {
    followupRequests++;
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (body.messages.at(-1)?.role !== 'tool') {
      response.write(chunk({ reasoning_content: 'I will search the project.' }));
      response.write(chunk({ content: 'I’ll check the project knowledge.' }));
      await new Promise((resolve) => setTimeout(resolve, 400));
      response.write(
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'followup-search',
              type: 'function',
              function: { name: 'search_knowledge', arguments: '' },
            },
          ],
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 1200));
      response.end(
        chunk({ tool_calls: [{ index: 0, function: { arguments: '{"query":"maintenance"}' } }] }) +
          chunk({}, 'tool_calls') +
          'data: [DONE]\n\n',
      );
    } else if (body.messages.filter((m: any) => m.role === 'tool').length === 1) {
      response.write(chunk({ content: 'I found the source. I’ll check related guidance.' }));
      await new Promise((resolve) => setTimeout(resolve, 400));
      response.end(
        chunk({
          tool_calls: [
            {
              index: 0,
              id: 'followup-related',
              type: 'function',
              function: { name: 'search_knowledge', arguments: '{"query":"migration"}' },
            },
          ],
        }) +
          chunk({}, 'tool_calls') +
          'data: [DONE]\n\n',
      );
    } else {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      response.write(chunk({ content: 'Follow-up result arrived.' }));
      await new Promise((resolve) => setTimeout(resolve, 500));
      response.end(chunk({}, 'stop') + 'data: [DONE]\n\n');
    }
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const reason = (text: string) =>
    `data: ${JSON.stringify({ id: 'browser-model', object: 'chat.completion.chunk', created: 1, model: 'local-test-model', choices: [{ index: 0, delta: { reasoning_content: text }, finish_reason: null }] })}\n\n`;
  response.write(reason('Reading the maintenance source. '));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  response.write(reason('Comparing the migration steps.'));
  await new Promise((resolve) => setTimeout(resolve, 1200));
  response.end(
    `data: ${JSON.stringify({ id: 'browser-model', object: 'chat.completion.chunk', created: 1, model: 'local-test-model', choices: [{ index: 0, delta: { role: 'assistant', content: 'Your local workspace is ready.\n\n| Phase | Status |\n| --- | --- |\n| Migration | Ready |\n\n```mermaid\nflowchart TD\nA[Sources] --> B[Review]\nB --> C[Answer]\n```\n\n```mermaid\nnot-a-valid-diagram\n```' }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ id: 'browser-model', object: 'chat.completion.chunk', created: 1, model: 'local-test-model', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
  );
});
await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));

const root = await mkdtemp(path.join(tmpdir(), 'frame-browser-test-'));
const port = 31876;
const lan = process.env.FRAME_TEST_HTTP_LAN === 'true';
const lanHost = Object.values(lan ? networkInterfaces() : {})
  .flat()
  .find(
    (a) =>
      a?.family === 'IPv4' &&
      !a.internal &&
      /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(a.address),
  )?.address;
if (lan && !lanHost)
  throw new Error('LAN browser regression needs a private IPv4 network interface.');
const browserHost = lan ? lanHost! : '127.0.0.1';
const browserOrigin = `http://${browserHost}:${port}`;
const { app, store } = await createApp({
  dataDir: root,
  origin: browserOrigin,
  setupToken: 'browser-test-bootstrap',
  webDir: path.resolve('dist/web'),
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  await app.listen({ host: browserHost, port });
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.FRAME_BROWSER_EXECUTABLE,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors: string[] = [];
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(`${browserOrigin}/`))
      externalRequests.push(request.url());
  });
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error('Browser error:', error.message);
  });
  await page.goto(browserOrigin);
  if (lan) {
    assert.equal(await page.evaluate(() => window.isSecureContext), false);
    assert.equal(await page.evaluate(() => typeof crypto.randomUUID), 'undefined');
  }
  await page.getByLabel('Setup token').fill('browser-test-bootstrap');
  await page.getByLabel('Password').fill('browser-test-password');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await page.getByRole('heading', { name: 'Hi admin', exact: true }).waitFor();
  await expect(page.locator('.workspace-logo')).toHaveCount(0);
  store.setMeta(
    'workspace-logo',
    await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]!),
  );
  await page.getByRole('button', { name: 'Configure the model connection' }).click();
  await page
    .getByLabel('Endpoint URL')
    .fill(`http://127.0.0.1:${(model.address() as { port: number }).port}/v1`);
  await page.getByLabel('Model ID', { exact: true }).fill('local-test-model');
  await page.getByLabel('Enable thinking slider').check();
  await page.getByLabel('Enable Medium', { exact: true }).check();
  await page.getByLabel('Enable Max', { exact: true }).check();
  await page.getByLabel('Default to Medium').check();
  if (process.env.FRAME_SCREENSHOT)
    await page
      .locator('.thinking-editor')
      .screenshot({ path: process.env.FRAME_SCREENSHOT.replace('.png', '-levels.png') });
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Settings saved' }).waitFor();
  assert.equal(
    store.settings().baseUrl,
    `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`,
    'The first chat must use the endpoint entered in model settings',
  );
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  await page.getByLabel('Project name', { exact: true }).fill('Infrastructure');
  const projectLevel = page.getByRole('combobox', { name: 'Default thinking level' });
  await expect(projectLevel).toHaveValue('');
  await projectLevel.selectOption('high');
  await page
    .getByLabel('Project instructions', { exact: true })
    .fill('Help plan reliable infrastructure.');
  await page.getByRole('button', { name: 'Create project', exact: true }).last().click();
  assert.equal(
    await page.locator('.sidebar .edition, .sidebar .mark, .local-badge, .new-chat').count(),
    0,
  );
  await page.getByRole('button', { name: 'Add attachments', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload from computer', exact: false }).click();
  await (
    await chooser
  ).setFiles({
    name: 'maintenance.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Maintenance\n\nMaintenance starts at 02:00 UTC.'),
  });
  await expect(page.locator('.composer-attachments')).toContainText('maintenance.md');
  await page.getByRole('button', { name: 'Outputs and sources', exact: true }).click();
  await page.getByRole('button', { name: 'Add to project knowledge', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Added to knowledge ✓', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close outputs and sources', exact: true }).click();
  await page.getByRole('button', { name: 'Remove attachment maintenance.md', exact: true }).click();

  await page.getByRole('button', { name: 'Add attachments', exact: true }).click();
  await page.getByRole('button', { name: 'Attach from knowledge', exact: false }).click();
  await expect(page.getByRole('dialog', { name: 'Attach from knowledge' })).toBeVisible();
  await page.getByLabel('Search attachment knowledge').fill('maintenance');
  const selectedFile = page
    .getByRole('dialog', { name: 'Attach from knowledge' })
    .getByRole('checkbox');
  await selectedFile.check();
  await selectedFile.uncheck();
  await selectedFile.check();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal(await page.locator('.model-pill, .suggestions, .composer-hint').count(), 0);
  await expect(page.locator('.empty-chat .composer')).toBeVisible();
  await expect(page.locator('.workspace-logo')).toBeVisible();
  await expect(page.locator('.composer-metrics .context-control')).toBeVisible();
  const levelButton = page.getByRole('button', { name: /^Thinking level,/ });
  await expect(levelButton).toHaveText('High');
  await expect(page.locator('.composer')).not.toContainText('local-test-model');
  await page.getByRole('textbox', { name: 'Message Frame' }).fill('Review our migration plan.');
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({ path: process.env.FRAME_SCREENSHOT, fullPage: true });
  await page.route(
    '**/api/conversations/*/messages',
    async (route) => {
      const response = await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 800));
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message Frame' }).fill('Draft for the next turn');
  const thinking = page.locator('.activity-running');
  await thinking.waitFor();
  await expect(page.locator('.workspace-logo, .welcome')).toHaveCount(0);
  await expect(thinking.getByLabel('Model thinking')).toContainText(
    'Reading the maintenance source.',
  );
  assert.equal(await thinking.getAttribute('open'), null, 'Thinking starts collapsed');
  assert.equal(
    await thinking.locator('.activity-orbit').evaluate((el) => getComputedStyle(el).animationName),
    'activity-turn',
  );
  await thinking.locator(':scope > summary').focus();
  await page.keyboard.press('Enter');
  assert.equal(await thinking.getAttribute('open'), '', 'Activity opens with the keyboard');
  await expect(thinking.locator('.activity-body')).toHaveCSS('max-height', '360px');
  await expect(page.getByLabel('Model thinking')).toContainText('Comparing the migration steps.');
  await expect(page.getByLabel('Model thinking')).toBeVisible();
  await page.getByText('Your local workspace is ready.', { exact: true }).waitFor();
  await expect(page.getByLabel('Model thinking')).toBeVisible();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-expanded.png'),
      fullPage: true,
    });
  await expect(page.getByRole('textbox', { name: 'Message Frame' })).toHaveValue(
    'Draft for the next turn',
  );
  await expect(page.locator('.throughput')).toContainText('tok/s');
  await expect(page.getByRole('columnheader', { name: 'Phase', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Migration', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Mermaid diagram', exact: true })).toBeVisible({
    timeout: 20000,
  });
  await expect(
    page.getByText('This Mermaid diagram could not be rendered.', { exact: false }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Expand diagram', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Expanded Mermaid diagram' })).toBeVisible();
  await page.getByRole('button', { name: 'Close diagram', exact: true }).click();
  await page.getByLabel('Context usage', { exact: true }).click();
  await expect(page.getByText('Conversation context', { exact: true })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Context used' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compact now', exact: true })).toBeEnabled();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-context.png'),
      fullPage: true,
    });
  await page.getByLabel('Context usage', { exact: true }).click();
  await openAccountPage(page, 'Settings');
  await page.getByLabel('Color theme').selectOption('dark');
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-dark.png'),
      fullPage: true,
    });
  await openAccountPage(page, 'Settings');
  await page.getByLabel('Color theme').selectOption('light');
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  if (lan) {
    await page.getByRole('button', { name: 'Copy response', exact: true }).first().click();
    await expect(
      page.getByRole('button', { name: 'Copy response', exact: true }).first(),
    ).toHaveText('Copied');
  }
  await page.getByRole('button', { name: 'Useful · Save to knowledge', exact: false }).click();
  await page.getByLabel('Page title', { exact: true }).fill('Migration knowledge');
  await page
    .getByLabel('Knowledge content', { exact: true })
    .fill('# Migration knowledge\n\nSchedule the migration after the maintenance window.');
  await page.getByRole('button', { name: 'Save reviewed draft', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.getByLabel('Project menu: Infrastructure', { exact: true }).click();
  await page.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await page.getByRole('button', { name: 'Migration knowledge.md', exact: false }).click();
  await page.getByRole('heading', { name: 'Migration knowledge.md', exact: true }).waitFor();
  await expect(page.getByText('Unverified', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit page', exact: true }).click();
  await page
    .getByLabel('Markdown content', { exact: true })
    .fill('# Migration knowledge\n\nSchedule after 03:00 UTC, subject to approval.');
  await page.getByRole('button', { name: 'Save knowledge page', exact: true }).click();
  await page.getByText('Schedule after 03:00 UTC, subject to approval.', { exact: true }).waitFor();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-knowledge.png'),
      fullPage: true,
    });
  // A late source response must not replace the knowledge page selected afterward.
  const download = await page
    .getByRole('link', { name: 'Markdown', exact: false })
    .getAttribute('href');
  const projectPath = download!.split('/documents/')[0]!;
  const docsResponse = await page.request.get(new URL(projectPath + '/documents', page.url()).href);
  const sourceDoc = (await docsResponse.json()).find((d: any) => d.name === 'maintenance.md');
  const sourcePattern = '**/documents/' + sourceDoc.id;
  let releaseSource!: () => void;
  let sourceIntercepted = false;
  const sourceGate = new Promise<void>((resolve) => {
    releaseSource = resolve;
  });
  await page.route(sourcePattern, async (route) => {
    const response = await route.fetch();
    sourceIntercepted = true;
    await sourceGate;
    await route.fulfill({ response });
  });
  await page.getByRole('button', { name: 'maintenance.md', exact: false }).click();
  await expect.poll(() => sourceIntercepted).toBe(true);
  await page.getByRole('button', { name: 'Migration knowledge.md', exact: false }).click();
  await expect(
    page.getByRole('heading', { name: 'Migration knowledge.md', exact: true }),
  ).toBeVisible();
  const sourceResponse = page.waitForResponse((response) =>
    response.url().endsWith('/documents/' + sourceDoc.id),
  );
  releaseSource();
  await sourceResponse;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(
    page.getByRole('heading', { name: 'Migration knowledge.md', exact: true }),
  ).toBeVisible();
  await page.unroute(sourcePattern);
  await page.getByRole('button', { name: 'maintenance.md', exact: false }).click();
  await page.getByRole('heading', { name: 'maintenance.md', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Remove file', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Remove file?' })
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'maintenance.md', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove file', exact: true }).click();
  await page.getByRole('button', { name: 'Remove permanently', exact: true }).click();
  await expect(page.locator('.knowledge-list')).not.toContainText('maintenance.md');
  await openAccountPage(page, 'Admin');
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await page.getByLabel('Compact at used percentage').fill('70');
  await page.getByRole('tab', { name: 'Instructions', exact: true }).click();
  await page.getByLabel('Organization instructions').fill('Keep answers accurate and practical.');
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await expect(page.getByLabel('Compact at used percentage')).toHaveValue('70');
  await page.getByRole('tab', { name: 'Model', exact: true }).click();
  await expect(page.getByLabel('Model ID', { exact: true })).toHaveValue('local-test-model');
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Settings saved' }).waitFor();
  await page.getByRole('tab', { name: 'Skills', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Document tools', exact: true })).toBeVisible();
  const setProjectLevel = async (value: string) => {
    await page.getByLabel('Project menu: Infrastructure', { exact: true }).click();
    await page.getByRole('button', { name: 'Project settings', exact: true }).click();
    await projectLevel.selectOption(value);
    await page.getByRole('button', { name: 'Save project', exact: true }).click();
    await expect(page.getByText('Project saved.', { exact: true })).toBeVisible();
  };
  await setProjectLevel('low');
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-project-thinking.png'),
    });
  // Reopen a native session beyond both former display limits, without compaction.
  const longChat = store.createConversation(
    store.projects().find((p: any) => p.name === 'Infrastructure')!.id,
  );
  store.db
    .prepare('UPDATE conversations SET title=? WHERE id=?')
    .run('Long history regression', longChat.id);
  const longMessages = Array.from({ length: 55 }, (_, i) => [
    { role: 'user', content: `History question ${i}` },
    { role: 'assistant', content: `History answer ${i}. ${'Evidence. '.repeat(950)}` },
  ]).flat();
  await writeFile(
    store.sessionFile(longChat.id),
    longMessages
      .map((message, i) =>
        JSON.stringify({
          type: 'message',
          id: `history-${i}`,
          parentId: i ? `history-${i - 1}` : null,
          message,
        }),
      )
      .join('\n') + '\n',
  );
  for (let reopen = 0; reopen < 2; reopen++) {
    await page.reload();
    await page.getByRole('button', { name: 'Long history regression', exact: true }).click();
    await expect(page.getByText('History question 0', { exact: true })).toBeVisible();
    await expect(page.getByText('History question 54', { exact: true })).toBeVisible();
    await expect(page.locator('.response-turn')).toHaveCount(55);
  }
  await page.getByRole('button', { name: 'Review our migration plan.', exact: true }).click();
  await page.getByText('Your local workspace is ready.', { exact: true }).waitFor();
  assert.equal(
    await page.locator('.activity-running').count(),
    0,
    'Completed history must not animate',
  );
  await page.locator('.activity > summary').click();
  await expect(page.getByLabel('Model thinking')).toContainText('Comparing the migration steps.');
  await expect(page.getByLabel('Model thinking')).toBeVisible();
  assert.deepEqual(efforts, ['high']);
  await expect(levelButton).toHaveText('Low');
  await levelButton.click();
  const slider = page.getByRole('slider', { name: 'Thinking level' });
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Max');
  await expect(levelButton).toBeEnabled();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({ path: process.env.FRAME_SCREENSHOT.replace('.png', '-thinking.png') });
  await slider.press('Escape');
  await expect(slider).toHaveCount(0);
  // A resumed conversation must advance through reasoning, tool arguments, and response.
  await page.getByRole('textbox', { name: 'Message Frame' }).fill('Follow-up tool check');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.locator('.activity-running .activity-status')).toHaveText(
    'Preparing tool call',
    { timeout: 15000 },
  );
  await expect(page.locator('.activity-running')).toHaveCount(1);
  const followup = page.locator('.response-turn').last();
  await expect(followup.locator('.activity')).toHaveCount(2);
  await expect(followup.locator('.activity').first().locator('.activity-status')).toHaveText(
    'View activity · 1 step',
  );
  assert.deepEqual(
    await followup.evaluate((el) =>
      Array.from(el.children).map((c) =>
        c.classList.contains('activity-running')
          ? 'live activity'
          : c.classList.contains('activity')
            ? 'activity'
            : c.className,
      ),
    ),
    ['message-author', 'activity', 'response-text', 'live activity'],
  );
  await expect(page.locator('.activity-running .activity-status')).toHaveText('Waiting for model');
  await expect(page.locator('.activity-running .activity-status')).toHaveText('Responding');
  await expect(page.getByText('Follow-up result arrived.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
  await expect(page.getByText('I’ll check the project knowledge.', { exact: true })).toBeVisible();
  await expect(page.locator('.response-turn')).toHaveCount(2);
  await expect(page.locator('.response-turn').last().locator('.activity')).toHaveCount(3);
  await expect(page.locator('.response-turn').last().locator('.message-author')).toHaveCount(1);
  for (const tool of await followup.locator('.tool').all()) await expect(tool).not.toBeVisible();
  assert.deepEqual(
    await followup.evaluate((el) =>
      Array.from(el.children)
        .filter((c) => c.classList.contains('activity') || c.classList.contains('response-text'))
        .map((c) =>
          c.classList.contains('activity') ? 'activity' : c.textContent?.split('Copy')[0],
        ),
    ),
    [
      'activity',
      'I’ll check the project knowledge.',
      'activity',
      'I found the source. I’ll check related guidance.',
      'activity',
      'Follow-up result arrived.',
    ],
  );
  await followup.locator('.activity').nth(1).locator(':scope > summary').click();
  await expect(followup.locator('.activity').nth(1).locator('.tool > summary')).toContainText(
    'Search project knowledge',
  );
  await expect(page.locator('.composer-area .status-row')).toHaveCount(0);
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-activity.png'),
      fullPage: true,
    });
  assert.deepEqual(efforts.slice(1), ['max', 'max', 'max']);
  await setProjectLevel('');
  assert.equal(followupRequests, 3, 'One follow-up plus two continuations after tools');
  // Simulate an unavailable live stream. HTTP reconciliation must still update and stop.
  await page.route('**/api/conversations/*/events', (route) => route.abort());
  await page.reload();
  await page.getByRole('button', { name: 'Review our migration plan.', exact: true }).click();
  await expect(page.getByText('Follow-up result arrived.', { exact: true })).toBeVisible();
  await expect(page.locator('.response-turn').last().locator('.activity')).toHaveCount(3);
  await expect(page.locator('.activity-running')).toHaveCount(0);
  await expect(levelButton).toHaveText('Max');
  await page.getByRole('textbox', { name: 'Message Frame' }).fill('Hold until stopped');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.locator('.activity-running .activity-status')).toContainText('reconnecting');
  const stop = page.getByRole('button', { name: 'Stop generation', exact: true });
  await expect(stop).toBeVisible({ timeout: 15000 });
  await expect.poll(() => page.locator('.activity-running').count(), { timeout: 15000 }).toBe(1);
  await expect(page.locator('.activity-running').getByLabel('Model thinking')).toContainText(
    'Waiting for cancellation.',
    { timeout: 15000 },
  );
  const checkStopGeometry = async () => {
    const box = await stop.boundingBox();
    const icon = await stop.locator('svg').boundingBox();
    assert(box && icon);
    assert(Math.abs(box.width - 36) < 1 && Math.abs(box.height - 36) < 1);
    assert(Math.abs(icon.x + icon.width / 2 - box.x - box.width / 2) < 1);
    assert(Math.abs(icon.y + icon.height / 2 - box.y - box.height / 2) < 1);
  };
  await checkStopGeometry();
  await page.setViewportSize({ width: 390, height: 844 });
  const drawer = page.getByRole('button', { name: 'Close navigation', exact: true });
  if (await drawer.isVisible()) await drawer.click({ position: { x: 370, y: 400 } });
  await checkStopGeometry();
  await stop.click();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible({
    timeout: 15000,
  });
  await expect.poll(() => heldConnectionsClosed).toBe(1);
  await expect(page.locator('.activity-running')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  // Desktop navigation may remain open when the viewport is resized; close its drawer.
  const closeNavigation = page.getByRole('button', { name: 'Close navigation', exact: true });
  if (await closeNavigation.isVisible())
    await closeNavigation.click({ position: { x: 370, y: 400 } });
  assert(await page.getByRole('textbox', { name: 'Message Frame' }).isVisible());
  await levelButton.click();
  const track = await slider.boundingBox();
  assert(track && track.x >= 0 && track.x + track.width <= 390);
  await page.mouse.move(track.x + track.width - 8, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + 8, track.y + track.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(levelButton).toHaveText('Off');
  await expect(levelButton).toBeEnabled();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-thinking-mobile.png'),
    });
  await page.getByRole('button', { name: 'Use project setting (Medium)' }).click();
  await expect(levelButton).toHaveText('Medium');
  await page.getByLabel('Context usage', { exact: true }).click();
  await expect(slider).toHaveCount(0);
  await expect(page.getByText('Conversation context', { exact: true })).toBeVisible();
  if (process.env.FRAME_SCREENSHOT)
    await page.screenshot({
      path: process.env.FRAME_SCREENSHOT.replace('.png', '-mobile.png'),
      fullPage: true,
    });
  await page.getByLabel('Context usage', { exact: true }).click();
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(page.getByLabel('Search conversations', { exact: true })).toBeVisible();
  await page.getByLabel('Search conversations', { exact: true }).fill('no matching chat');
  assert.equal(
    await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button').count(),
    0,
  );
  await page
    .getByRole('button', { name: 'Close navigation', exact: true })
    .click({ position: { x: 370, y: 400 } });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  assert(!overflow, 'Mobile page must not overflow horizontally');
  // Sidebar menus work on touch screens, preserve cancellation, and clear deleted selections.
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await page.getByLabel('Search conversations').fill('');
  const menus = page.getByRole('button', { name: /^Conversation menu:/ });
  const beforeDelete = await menus.count();
  await menus.first().click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete conversation', exact: true }).click();
  // The portal menu closes mobile navigation after selecting an action.
  // Reopen it before counting accessible buttons when other chats remain.
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(menus).toHaveCount(beforeDelete - 1);
  await page.getByLabel('Project menu: Infrastructure').click();
  page.once('dialog', (dialog) => void dialog.dismiss());
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(page.getByLabel('Project menu: Infrastructure')).toBeVisible();
  await page.getByLabel('Project menu: Infrastructure').click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect(page.getByLabel('Project menu: Infrastructure')).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle navigation', exact: true }).click();
  await expect(page.getByLabel('Project menu: Arena', { exact: true })).toBeVisible();
  await page.getByLabel('Project menu: Arena', { exact: true }).click();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Create your first project', exact: false }),
  ).toBeVisible();
  assert.deepEqual(errors, []);
  assert.deepEqual(
    externalRequests,
    [],
    'Markdown and diagrams must not request external resources',
  );
  console.log(
    'Browser smoke passed: setup, tabbed settings with retained drafts, composer uploads and knowledge attachments, GFM tables, local Mermaid rendering/fallback/expansion, knowledge removal, streaming/context/throughput, appearance, reload, and mobile layout.',
  );
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) {
    console.error((await page.locator('body').innerText()).slice(0, 3000));
    if (process.env.FRAME_SCREENSHOT)
      await page.screenshot({
        path: process.env.FRAME_SCREENSHOT.replace('.png', '-failure.png'),
        fullPage: true,
      });
  }
  throw error;
} finally {
  await browser?.close();
  await app.close();
  model.closeAllConnections();
  await new Promise<void>((resolve) => model.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
}
