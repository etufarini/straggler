import { expect, test } from '@playwright/test';

test('file activity is visible before the answer and survives review and Stop', async ({
  page,
}) => {
  const pauseKey = 'straggler-fixture-file-operation-paused';
  await page.addInitScript((key) => localStorage.setItem(key, '1'), pauseKey);
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await tools.click();
  await menu.getByRole('switch', { name: 'Edit files', exact: true }).click();
  await page.keyboard.press('Escape');

  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  const activity = page.locator('.file-activity');
  const summary = activity.locator('summary');
  const proposal = page.getByRole('region', { name: 'Proposed change to example.txt' });
  await prompt.fill('Replace pippo with pluto');
  await send.click();
  await expect(summary).toContainText('Reading file · example.txt');
  await expect(page.locator('.message.assistant .markdown')).toBeEmpty();
  await expect(proposal).toHaveCount(0);
  await summary.press('Enter');
  await expect(activity.getByText('In progress', { exact: true })).toBeVisible();
  await page.evaluate((key) => localStorage.removeItem(key), pauseKey);
  await expect(summary).toContainText('2 operations · 1 to review');
  await expect(activity.getByText('Awaiting approval', { exact: true })).toBeVisible();
  await expect(activity.getByText('Lines 1–1')).toBeVisible();
  await activity.getByRole('button', { name: 'Review change to example.txt' }).click();
  await expect(proposal).toBeFocused();
  await proposal.getByRole('button', { name: 'Apply change to example.txt' }).click();
  await expect(activity.getByText('Applied', { exact: true })).toBeVisible();
  await expect(proposal).toHaveCount(0);

  await page.evaluate((key) => localStorage.setItem(key, '1'), pauseKey);
  await prompt.fill('Read the file again');
  await send.click();
  await expect(summary).toContainText('Reading file · example.txt');
  await page.getByRole('button', { name: 'Stop response', exact: true }).click();
  await expect(summary).toContainText('1 operation · 1 needs attention');
  await summary.press('Enter');
  await expect(activity.getByText('Interrupted', { exact: true })).toBeVisible();
  await expect(activity.getByText('In progress', { exact: true })).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem('straggler-fixture-file-tools')!);
  expect(stored).not.toContain('fileOperations');
});

test('a linked chat can read and review a write without persisting the folder grant', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const webSearch = page.getByRole('button', { name: 'Web search', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  const apply = page.getByRole('button', { name: 'Apply change to example.txt', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'true');
  await expect(webSearch).toBeDisabled();
  await prompt.fill('Find pippo in the file');
  await send.click();
  await expect(page.getByText('Read 1 file', { exact: true })).toBeVisible();
  await expect(apply).toHaveCount(0);
  await tools.click();
  const write = menu.getByRole('switch', { name: 'Edit files', exact: true });
  await expect(write).not.toBeChecked();
  await write.click();
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  await prompt.fill('Replace pippo with pluto');
  await send.click();
  const review = page.getByRole('region', { name: 'Proposed change to example.txt' });
  await expect(review.locator('pre[aria-label="Before"]')).toHaveText('pippo');
  await expect(review.locator('pre[aria-label="After"]')).toHaveText('pluto');
  expect(
    await page.evaluate(() => localStorage.getItem('straggler-fixture-file-result')),
  ).toBeNull();
  await apply.click();
  await expect(page.getByText('File saved.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-file-result'))).toBe(
    'pluto',
  );
  await expect(
    page.getByRole('button', { name: 'Restore files to before this message' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Undo change to example.txt' }).click();
  await expect(page.getByText('File changes undone.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-file-result'))).toBe(
    'pippo',
  );
  await tools.click();
  await expect(write).toBeChecked();
  await menu.getByRole('button', { name: 'Unlink folder' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'false');
  await expect(webSearch).toBeDisabled();
  const stored = await page.evaluate(() => localStorage.getItem('straggler-fixture-file-tools')!);
  expect(stored).toContain('"localFiles":true');
  expect(stored).not.toContain('grantId');
  expect(stored).not.toContain('sample-files');
  expect(stored).not.toContain('hunks');
});

test('Apply all moves the reviewed proposals into file history in order', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await tools.click();
  await menu.getByRole('switch', { name: 'Edit files', exact: true }).click();
  await page.keyboard.press('Escape');
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Replace pippo with pluto in both files');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();

  const proposals = page.getByRole('region', { name: /^Proposed change to / });
  const applied = page.getByRole('region', { name: 'Applied file changes' });
  await expect(proposals).toHaveCount(2);
  await expect(applied).toHaveCount(0);
  await page.getByRole('button', { name: 'Apply all', exact: true }).click();
  await expect(page.getByText('File changes applied.', { exact: true })).toBeVisible();
  await expect(proposals).toHaveCount(0);
  await expect(applied.locator('code')).toHaveText(['example.txt', 'second.txt']);
});

test('individual review keeps a proposal after an early error and retires it after a conflict', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await tools.click();
  await menu.getByRole('switch', { name: 'Edit files', exact: true }).click();
  await page.keyboard.press('Escape');
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Replace pippo with pluto in both files');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();

  const errorKey = 'straggler-fixture-file-review-error';
  const applyFirst = page.getByRole('button', { name: 'Apply change to example.txt', exact: true });
  const applySecond = page.getByRole('button', { name: 'Apply change to second.txt', exact: true });
  const applied = page.getByRole('region', { name: 'Applied file changes' });
  await page.evaluate((key) => localStorage.setItem(key, 'busy'), errorKey);
  await applyFirst.click();
  await expect(
    page.getByText('Wait for the current response to finish or stop it first.'),
  ).toBeVisible();
  await expect(applyFirst).toBeEnabled();
  await expect(applied).toHaveCount(0);

  await page.evaluate((key) => localStorage.removeItem(key), errorKey);
  await applyFirst.click();
  await expect(applyFirst).toHaveCount(0);
  await expect(applied.locator('code')).toHaveText(['example.txt']);

  await page.evaluate((key) => localStorage.setItem(key, 'conflict'), errorKey);
  await applySecond.click();
  await expect(page.getByText('The file changed after the proposal was prepared.')).toBeVisible();
  await expect(applySecond).toHaveCount(0);
  await expect(applied.locator('code')).toHaveText(['example.txt']);
});

test('a verified recovery report replaces the streamed claim and keeps the file proposal', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await tools.click();
  await menu.getByRole('switch', { name: 'Edit files', exact: true }).click();
  await page.keyboard.press('Escape');
  const prompt = 'Update example.txt and create missing.txt';
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(prompt);
  await page.evaluate(() => localStorage.setItem('straggler-fixture-response-paused', '1'));
  await page.getByRole('button', { name: 'Send message', exact: true }).click();

  const answer = page.locator('.message.assistant .markdown');
  await expect(answer).toContainText('File changes incomplete.');
  await expect(answer).toContainText('missing.txt');
  await expect(answer).not.toContainText('Both files were saved.');
  await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-response-paused'));
  await expect(page.getByRole('region', { name: 'Proposed change to example.txt' })).toBeVisible();
  const activity = page.locator('.file-activity');
  await expect(activity.locator('summary')).toContainText('Limit reached');
  await activity.locator('summary').click();
  await expect(activity.getByText('The model reached its response token limit.')).toBeVisible();
  await expect(activity.getByText('The tool call was incomplete.')).toBeVisible();
  await expect(activity.getByText('Awaiting approval', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: prompt, exact: true }).click();
  await expect(answer).toContainText('File changes incomplete.');
  await expect(answer).not.toContainText('Both files were saved.');
});

test('reports file coverage when the tool budget runs out @smoke', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('button', { name: 'Tools', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Tools', exact: true })
    .getByRole('button', { name: 'Link folder…' })
    .click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Read the partial file');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Read 160 of 300 lines' })).toBeVisible();
});

test('Run code persists across messages and can be turned off', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  const execute = menu.getByRole('switch', { name: 'Run code', exact: true });
  const write = menu.getByRole('switch', { name: 'Edit files', exact: true });
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });

  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'true');
  await tools.click();
  await expect(execute).not.toBeChecked();
  await execute.click();
  await expect(write).not.toBeChecked();
  await expect(read).toBeChecked();
  await read.press('Space');
  await expect(read).not.toBeChecked();
  await expect(menu.getByText('Turn on Read files to use these options.')).toBeVisible();
  await expect(execute).toBeDisabled();
  await expect(execute).not.toBeChecked();
  await expect(write).toBeDisabled();
  await read.press('Space');
  await expect(read).toBeChecked();
  await read.focus();
  await page.keyboard.press('Tab');
  await expect(write).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(execute).toBeFocused();
  await expect(execute).toBeChecked();
  await page.keyboard.press('Escape');

  await prompt.fill('Calculate 6 times 7 in the sandbox');
  await send.click();
  await page.getByText('Program completed', { exact: true }).click();
  await expect(page.getByLabel('WebAssembly program')).toContainText('i64.const 42');
  await expect(page.getByRole('button', { name: 'Apply change to example.txt' })).toHaveCount(0);
  await tools.click();
  await expect(execute).toBeChecked();
  await execute.click();
  await expect(execute).not.toBeChecked();
  await page.keyboard.press('Escape');
  await prompt.fill('Calculate 7 times 8');
  await send.click();
  await expect(page.getByText('Read 1 file', { exact: true })).toBeVisible();
  await expect(page.getByText('Program completed', { exact: true })).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem('straggler-fixture-file-tools')!);
  expect(stored).not.toContain('i64.const');
  expect(stored).not.toContain('"execute":');
});

test('an unavailable model leaves a linked folder identifiable and revocable', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const connect = menu.getByRole('button', { name: 'Link folder…', exact: true });
  const unavailable = menu.getByText('File tools unavailable', { exact: true });

  await tools.click();
  await expect(unavailable).toBeVisible();
  await expect(connect).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await tools.click();
  await connect.click();
  await expect(tools).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Stop server', exact: true }).click();
  await page
    .getByRole('alertdialog', { name: 'Stop server?' })
    .getByRole('button', { name: 'Stop server', exact: true })
    .click();
  await tools.click();
  await expect(menu.getByText('sample-files', { exact: true })).toBeVisible();
  await expect(unavailable).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Change folder…' })).toBeDisabled();
  await expect(menu.getByRole('switch', { name: 'Edit files' })).toBeDisabled();
  await expect(menu.getByRole('switch', { name: 'Run code' })).toBeDisabled();
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  await expect(read).not.toBeChecked();
  await expect(read).toBeDisabled();
  await menu.getByRole('button', { name: 'Unlink folder', exact: true }).click();
  await tools.click();
  await expect(connect).toBeDisabled();
  await expect(menu.getByText('sample-files', { exact: true })).toHaveCount(0);
});

test('linked folder permissions and the one-time Automatic warning survive restart', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  const launch = page.getByRole('button', { name: 'Launch server', exact: true });
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  const write = menu.getByRole('switch', { name: 'Edit files', exact: true });
  const run = menu.getByRole('switch', { name: 'Run code', exact: true });
  const askFirst = menu.getByRole('button', { name: 'Ask first', exact: true });
  const automatic = menu.getByRole('button', { name: 'Automatic', exact: true });
  const custom = menu.getByRole('status').filter({ hasText: /^Custom$/ });
  const savedChat = page
    .locator('.conversation-row')
    .getByRole('button', { name: 'New chat', exact: true });

  await launch.click();
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(savedChat).toBeVisible();
  await tools.click();
  await write.click();
  await expect(askFirst).toHaveAttribute('aria-pressed', 'true');
  await expect(custom).toHaveCount(0);
  await automatic.click();
  await expect(automatic).toHaveAttribute('aria-pressed', 'true');
  await expect(custom).toHaveCount(0);
  await expect(
    menu.getByText(
      'Changes apply right away, only inside sample-files. You can undo them from the chat.',
    ),
  ).toBeVisible();
  await expect(menu.getByRole('combobox', { name: 'Delete', exact: true })).toContainText('Ask');
  await menu.getByRole('combobox', { name: 'Move and rename', exact: true }).click();
  await menu.getByRole('option', { name: 'Off', exact: true }).click();
  await expect(custom).toBeVisible();
  await expect(askFirst).toHaveAttribute('aria-pressed', 'false');
  await expect(automatic).toHaveAttribute('aria-pressed', 'false');
  await run.click();

  await page.reload();
  await savedChat.click();
  await launch.click();
  await tools.click();
  await expect(menu.getByText('sample-files', { exact: true })).toBeVisible();
  await expect(read).toBeChecked();
  await expect(write).toBeChecked();
  await expect(run).toBeChecked();
  await expect(custom).toBeVisible();
  await expect(menu.getByRole('combobox', { name: 'Move and rename', exact: true })).toContainText(
    'Off',
  );
  await expect(
    menu.getByText(
      'Changes apply right away, only inside sample-files. You can undo them from the chat.',
    ),
  ).toHaveCount(0);

  await menu.getByRole('button', { name: 'Unlink folder' }).click();
  await page.reload();
  await savedChat.click();
  await launch.click();
  await tools.click();
  await expect(menu.getByRole('button', { name: 'Link folder…' })).toBeEnabled();
});

test('32K leaves permissions visible and sends an ordinary model request @smoke', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-context-size', '32768'));
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await expect(tools).toContainText('Needs 64K');
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(tools).toContainText('Needs 64K');
  await tools.click();
  for (const name of ['Read files', 'Edit files', 'Run code']) {
    await expect(menu.getByRole('switch', { name, exact: true })).toBeDisabled();
    await expect(menu.getByRole('switch', { name, exact: true })).not.toBeChecked();
  }
  await expect(menu).toContainText('File tools need at least 64K context (current: 32K).');
  await expect(menu.getByRole('button', { name: 'Model settings' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Answer without files');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByText('A local answer.')).toBeVisible();
  const request = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-request')!),
  );
  expect(request.fileTools).toBeUndefined();
});

test('the Tools menu uses the minimum context sent by the desktop service @smoke', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('straggler-fixture-file-tool-minimum-context', '98304'),
  );
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  await expect(tools).toContainText('Needs 96K');
  await tools.click();
  await expect(page.getByRole('dialog', { name: 'Tools', exact: true })).toContainText(
    'File tools need at least 96K context (current: 64K).',
  );
});

test('project instructions require a preview and renewed confirmation when the file changes', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('straggler-fixture-agents', 'Synthetic instructions'),
  );
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await tools.click();
  const agents = menu.getByRole('switch', { name: 'Use AGENTS.md', exact: true });
  await expect(agents).not.toBeChecked();
  await agents.click();
  await expect(menu.getByRole('region', { name: 'Review AGENTS.md' })).toContainText(
    'Synthetic instructions',
  );
  await menu.getByRole('button', { name: 'Use these instructions', exact: true }).click();
  await expect(agents).toBeChecked();
  await page.keyboard.press('Escape');
  await page.evaluate(() =>
    localStorage.setItem('straggler-fixture-agents', 'Changed instructions'),
  );
  await tools.click();
  await expect(agents).not.toBeChecked();
  await expect(menu.getByText('AGENTS.md changed. Review it again to enable it.')).toBeVisible();
  await agents.click();
  await expect(menu.getByRole('region', { name: 'Review AGENTS.md' })).toContainText(
    'Changed instructions',
  );
});
