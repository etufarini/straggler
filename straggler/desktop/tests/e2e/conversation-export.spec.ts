import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';

async function openExportMenu(trigger: Locator) {
  await trigger.click();
  await trigger.page().getByRole('menuitem', { name: 'Export', exact: true }).click();
}

test('both JSON exports open save directly, cancellation is silent and write errors use storage feedback', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: /^Choose model · / }).click();
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A chat to export');
  await page.getByRole('button', { name: 'Send message' }).click();
  const menu = page.getByRole('button', { name: 'Options for A chat to export' });
  await expect(menu).toBeEnabled();
  await openExportMenu(menu);
  await page.getByRole('menuitem', { name: 'JSON…', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Chat exported.' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-save-name'))).toBe(
    'A chat to export.json',
  );
  let data = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-export')!),
  );
  expect(data.includesReasoning).toBe(false);
  expect(data.conversation.messages[1].reasoning_content).toBeUndefined();
  await openExportMenu(menu);
  await page.getByRole('menuitem', { name: 'JSON with reasoning…' }).click();
  data = await page.evaluate(() => JSON.parse(localStorage.getItem('straggler-fixture-export')!));
  expect(data.conversation.messages[1].reasoning_content).toBe('Example reasoning text.');
  await page.evaluate(() => {
    localStorage.setItem('straggler-fixture-save-path', 'cancel');
    localStorage.removeItem('straggler-fixture-export');
  });
  await openExportMenu(menu);
  await page.getByRole('menuitem', { name: 'JSON…', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-export'))).toBeNull();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-save-path');
    localStorage.setItem('straggler-fixture-write-error', 'true');
  });
  await openExportMenu(menu);
  await page.getByRole('menuitem', { name: 'JSON…', exact: true }).click();
  await expect(page.locator('.composer-wrap').getByRole('alert')).toContainText(
    'Couldn’t export the chat',
  );
});

test('Markdown export works when reasoning export is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const id = crypto.randomUUID();
    localStorage.setItem(
      'straggler-fixture-normal',
      JSON.stringify([
        {
          id,
          title: 'Without reasoning',
          createdAt: 1,
          updatedAt: 1,
          model: null,
          messages: [
            {
              id: crypto.randomUUID(),
              role: 'user',
              content: 'Question',
              reasoning: '',
              status: 'complete',
            },
          ],
        },
      ]),
    );
  });
  await page.goto('/?scenario=normal');
  const menu = page.getByRole('button', { name: 'Options for Without reasoning' });
  await openExportMenu(menu);
  const item = page.getByRole('menuitem', { name: 'JSON with reasoning…' });
  await expect(item).toBeDisabled();
  await expect(item).toHaveAccessibleDescription('This chat contains no reasoning.');
  await expect(page.getByText('This chat contains no reasoning.', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(item).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-save-name'))).toBeNull();

  const markdown = page.getByRole('menuitem', { name: 'Markdown transcript…', exact: true });
  await page.evaluate(() => localStorage.setItem('straggler-fixture-save-path', 'cancel'));
  await markdown.click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('straggler-fixture-save-name')))
    .toBe('Without reasoning.md');
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-export'))).toBeNull();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.evaluate(() => localStorage.removeItem('straggler-fixture-save-path'));
  await openExportMenu(menu);
  await markdown.click();
  await expect(page.getByRole('status').filter({ hasText: 'Chat exported.' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-export'))).toBe(
    '# Without reasoning\n\n## User\n\nQuestion\n',
  );

  await page.evaluate(() => localStorage.setItem('straggler-fixture-write-error', 'true'));
  await openExportMenu(menu);
  await markdown.click();
  await expect(page.locator('.composer-wrap').getByRole('alert')).toContainText(
    'Couldn’t export the chat',
  );
});
