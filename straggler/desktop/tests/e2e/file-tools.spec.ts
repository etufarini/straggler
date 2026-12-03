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
  await menu.getByRole('button', { name: 'Connect folder…' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'true');
  await expect(webSearch).toBeDisabled();
  await prompt.fill('Find pippo in the file');
  await send.click();
  await expect(page.getByText('Read 1 file', { exact: true })).toBeVisible();
  await expect(apply).toHaveCount(0);
  await tools.click();
  await expect(
    menu.getByRole('checkbox', { name: 'Write for the next message' }),
  ).not.toBeChecked();
  await menu.getByRole('checkbox', { name: 'Write for the next message' }).check();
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
  await tools.click();
  await expect(
    menu.getByRole('checkbox', { name: 'Write for the next message' }),
  ).not.toBeChecked();
  await menu.getByRole('button', { name: 'Disconnect' }).click();
  await expect(tools).toHaveAttribute('aria-pressed', 'false');
  await expect(webSearch).toBeDisabled();
  const stored = await page.evaluate(() => localStorage.getItem('straggler-fixture-file-tools')!);
  expect(stored).toContain('"localFiles":true');
  expect(stored).not.toContain('grantId');
  expect(stored).not.toContain('sample-files');
  expect(stored).not.toContain('hunks');
});
