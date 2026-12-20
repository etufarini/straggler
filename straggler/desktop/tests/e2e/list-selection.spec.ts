import { expect, test, type Page } from '@playwright/test';
import { chooseConfiguration, settingsSection } from './settings';

async function seed(page: Page) {
  await page.addInitScript(() => {
    const names = ['Work A', 'Work B', 'Personal'];
    localStorage.setItem(
      'straggler-fixture-configurations-normal',
      JSON.stringify(
        Object.fromEntries(names.map((name) => [name, { model: '/fixture/model.gguf' }])),
      ),
    );
    localStorage.setItem(
      'straggler-fixture-presets',
      JSON.stringify(
        names.map((name) => ({
          name,
          id: crypto.randomUUID(),
          description: '',
          prompt: 'Write a summary for ' + name,
          createdAt: 1,
          updatedAt: 1,
        })),
      ),
    );
  });
  await page.goto('/?scenario=normal');
}
function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}
test('configuration selection scopes delete to search and supports cancel and undo', async ({
  page,
}) => {
  await seed(page);
  await chooseConfiguration(page, ':manage');
  await page.getByRole('searchbox', { name: 'Search configurations' }).fill('Work');
  await button(page, 'Select configurations').click();
  await page.getByLabel('Select all 2 configurations').check();
  await button(page, 'Delete').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Work B');
  await expect(dialog).not.toContainText('Personal');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Select Work B').press('Delete');
  await button(page, 'Delete selected').click();
  await expect(page.getByText('No matching configurations.')).toBeVisible();
  await button(page, 'Undo').click();
  await dialog.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('article', { name: 'Work B' })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search configurations' }).fill('');
  await expect(page.getByRole('article', { name: 'Personal' })).toBeVisible();
});
test('preset range selection duplicates only selected presets and keeps a failed save recoverable', async ({
  page,
}) => {
  await seed(page);
  await button(page, 'Settings').click();
  await settingsSection(page, 'System prompts');
  await button(page, 'Select presets').click();
  await page.getByLabel('Select Work A').check();
  await page.getByLabel('Select Work B').click({ modifiers: ['Shift'] });
  await expect(page.getByText('2 of 3 selected')).toBeVisible();
  await button(page, 'Duplicate').click();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-presets-write-error', '1'));
  await button(page, 'Duplicate selected').click();
  await expect(page.getByRole('alertdialog')).toContainText('Couldn’t complete');
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-presets-write-error'));
  await button(page, 'Duplicate selected').click();
  await expect(page.getByRole('heading', { name: 'Work B (2)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Personal (2)' })).toHaveCount(0);
});
test('remove only selected attachments', async ({ page }) => {
  await page.goto('/?scenario=normal');
  await button(page, 'Expand assistant panel').click();
  await page.evaluate(() =>
    localStorage.setItem(
      'straggler-fixture-attachment-paths',
      JSON.stringify(['/fixture/a.txt', '/fixture/b.txt', '/fixture/c.txt']),
    ),
  );
  await button(page, 'Choose files').click();
  await expect(page.locator('.file-row.is-ready')).toHaveCount(3);
  await button(page, 'Select attachments').click();
  await page.getByLabel('Select a.txt').check();
  await page.getByLabel('Select b.txt').check();
  await button(page, 'Remove').click();
  await button(page, 'Remove selected').click();
  await expect(page.locator('.file-name')).toHaveText(['c.txt']);
});
