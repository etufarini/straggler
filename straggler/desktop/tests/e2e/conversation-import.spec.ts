import { expect, test, type Page } from '@playwright/test';

async function openImport(page: Page) {
  await page.getByRole('button', { name: 'Chat actions' }).click();
  return page.getByRole('menuitem', { name: 'Import JSON', exact: true });
}

test('Import is reachable with empty history, creates a new top conversation and never merges', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  const action = await openImport(page);
  await expect(action).toHaveText('Import JSON', { useInnerText: true });
  await expect(action).toHaveAttribute('title', 'Import a chat from a JSON export');
  await expect(action).toBeEnabled();
  await action.click();
  await expect(page.locator('.message.user')).toContainText('Imported question');
  await expect(page.locator('.message.assistant')).toContainText('Imported answer');
  await expect(page.locator('.conversation-row')).toHaveCount(1);
  await (await openImport(page)).click();
  await expect(page.locator('.conversation-row')).toHaveCount(2);
  const ids = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-normal')!).map(
      (chat: { id: string }) => chat.id,
    ),
  );
  expect(new Set(ids).size).toBe(2);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(await openImport(page)).toBeVisible();
});

test('CHAT-18 shows the failed filename, explanation, details and Choose another file without writes', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.evaluate(() => localStorage.setItem('straggler-fixture-import-error', 'true'));
  await (await openImport(page)).click();
  const feedback = page.locator('.composer-wrap').getByRole('alert');
  await expect(feedback).toContainText('Couldn’t import the chat');
  await expect(feedback).toContainText('import.json');
  await expect(feedback).toContainText('unsupported role');
  await expect(feedback.getByText('Technical details', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-normal'))).toBeNull();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-import-error'));
  await feedback.getByRole('button', { name: 'Choose another file' }).click();
  await expect(page.locator('.message.user')).toContainText('Imported question');
  await expect(page.getByText('Couldn’t import the chat', { exact: true })).toHaveCount(0);
});

test('canceling import leaves history empty, and a failed create does not open a new chat', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.evaluate(() => localStorage.setItem('straggler-fixture-import-path', 'cancel'));
  await (await openImport(page)).click();
  await expect(page.getByText('What’s on your mind?')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-import-path');
    localStorage.setItem('straggler-fixture-fail-next-save', 'true');
  });
  await (await openImport(page)).click();
  await expect(page.getByText('Couldn’t import the chat', { exact: true })).toBeVisible();
  await expect(page.getByText('What’s on your mind?')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-normal'))).toBeNull();
});

test('invalid import preserves generation; a valid import stops and saves its partial response before opening @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=cancel');
  await page.getByRole('button', { name: /^Choose model · / }).click();
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Keep this partial response');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.message.assistant .markdown')).toContainText('A local answer');
  await page.evaluate(() => localStorage.setItem('straggler-fixture-import-error', 'true'));
  await (await openImport(page)).click();
  await expect(page.getByText('Couldn’t import the chat', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-import-error'));
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await expect(page.locator('.message.user')).toContainText('Imported question');
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-cancel')!),
  );
  const original = saved.find(
    (chat: { title: string }) => chat.title === 'Keep this partial response',
  );
  expect(original.messages[1].status).toBe('stopped');
  expect(original.messages[1].content).toContain('A **local** answer');
});

test('a successful import keeps history-loading feedback until history recovers', async ({
  page,
}) => {
  await page.goto('/?scenario=history-error');
  await expect(page.getByText('Chat history unavailable', { exact: true })).toBeVisible();
  await (await openImport(page)).click();
  await expect(page.locator('.message.user')).toContainText('Imported question');
  await expect(page.getByText('Chat history unavailable', { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-history-recovered', 'true'));
  await page.getByRole('button', { name: 'Retry loading', exact: true }).click();
  await expect(page.getByText('Chat history unavailable', { exact: true })).toHaveCount(0);
  await expect(page.locator('.message.user')).toContainText('Imported question');
});
