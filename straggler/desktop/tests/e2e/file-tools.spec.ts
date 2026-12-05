import { expect, test } from '@playwright/test';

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
  const write = menu.getByRole('checkbox', { name: 'Suggest edits', exact: true });
  await expect(write).not.toBeChecked();
  await write.check();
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
  await expect(write).not.toBeChecked();
  await menu.getByRole('button', { name: 'Unlink folder' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'false');
  await expect(webSearch).toBeDisabled();
  const stored = await page.evaluate(() => localStorage.getItem('straggler-fixture-file-tools')!);
  expect(stored).toContain('"localFiles":true');
  expect(stored).not.toContain('grantId');
  expect(stored).not.toContain('sample-files');
  expect(stored).not.toContain('hunks');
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

test('Execute requires permission for the current message and shows the program in chat', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  const execute = menu.getByRole('checkbox', { name: 'Run calculations', exact: true });
  const write = menu.getByRole('checkbox', { name: 'Suggest edits', exact: true });
  const prompt = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });

  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'true');
  await tools.click();
  await expect(execute).not.toBeChecked();
  await execute.check();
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
  await page.keyboard.press('Tab');
  await expect(write).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(execute).toBeFocused();
  await execute.press('Space');
  await expect(execute).toBeChecked();
  await page.keyboard.press('Escape');

  await prompt.fill('Calculate 6 times 7 in the sandbox');
  await send.click();
  await page.getByText('Program completed', { exact: true }).click();
  await expect(page.getByLabel('WebAssembly program')).toContainText('i64.const 42');
  await expect(page.getByRole('button', { name: 'Apply change to example.txt' })).toHaveCount(0);
  await tools.click();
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
  await expect(menu.getByRole('checkbox', { name: 'Suggest edits' })).toBeDisabled();
  await expect(menu.getByRole('checkbox', { name: 'Run calculations' })).toBeDisabled();
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  await expect(read).toBeChecked();
  await read.click();
  await expect(read).not.toBeChecked();
  await expect(read).toBeDisabled();
  await menu.getByRole('button', { name: 'Unlink folder', exact: true }).click();
  await tools.click();
  await expect(connect).toBeDisabled();
  await expect(menu.getByText('sample-files', { exact: true })).toHaveCount(0);
});

test('a linked folder is remembered after restart with all permissions off', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const launch = page.getByRole('button', { name: 'Launch server', exact: true });
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const menu = page.getByRole('dialog', { name: 'Tools', exact: true });
  const read = menu.getByRole('switch', { name: 'Read files', exact: true });
  const write = menu.getByRole('checkbox', { name: 'Suggest edits', exact: true });
  const run = menu.getByRole('checkbox', { name: 'Run calculations', exact: true });
  const savedChat = page
    .locator('.conversation-row')
    .getByRole('button', { name: 'New chat', exact: true });

  await launch.click();
  await tools.click();
  await menu.getByRole('button', { name: 'Link folder…' }).click();
  await expect(savedChat).toBeVisible();
  await tools.click();
  await write.check();
  await run.check();

  await page.reload();
  await savedChat.click();
  await launch.click();
  await tools.click();
  await expect(menu.getByText('sample-files', { exact: true })).toBeVisible();
  await expect(read).not.toBeChecked();
  await expect(write).toBeDisabled();
  await expect(run).toBeDisabled();
  await read.click();
  await expect(read).toBeChecked();
  await expect(write).toBeEnabled();
  await expect(write).not.toBeChecked();
  await expect(run).not.toBeChecked();

  await menu.getByRole('button', { name: 'Unlink folder' }).click();
  await page.reload();
  await savedChat.click();
  await launch.click();
  await tools.click();
  await expect(menu.getByRole('button', { name: 'Link folder…' })).toBeEnabled();
});
