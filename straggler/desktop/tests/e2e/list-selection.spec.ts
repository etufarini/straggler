import { selectValue } from './select';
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

test('batch edit reviews defaults before adding missing sections and preserves other entries', async ({
  page,
}) => {
  await seed(page);
  await chooseConfiguration(page, ':manage');
  await button(page, 'Select configurations').click();
  await page.getByLabel('Select Work A').check();
  await page.getByLabel('Select Work B').check();
  await button(page, 'Edit…').click();
  await page.getByRole('checkbox', { name: 'Context size' }).check();
  await page.getByRole('textbox', { name: 'Context size' }).fill('32768');
  await page.getByRole('checkbox', { name: 'Temperature' }).check();
  await page.getByRole('textbox', { name: 'Temperature' }).fill('0.45');
  await expect(button(page, 'Review changes')).toBeDisabled();
  await selectValue(page.getByRole('combobox', { name: 'Missing Model settings' }), 'add');
  await selectValue(page.getByRole('combobox', { name: 'Missing Chat' }), 'add');
  await button(page, 'Review changes').click();
  await expect(page.getByRole('alertdialog')).toContainText('Add Chat using defaults');
  await button(page, 'Save changes').click();
  await expect(page.getByRole('article', { name: 'Work B' })).toBeVisible();
  const entries = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-configurations-normal')!),
  );
  for (const name of ['Work A', 'Work B']) {
    expect(entries[name].modelSettings.context).toBe('32768');
    expect(entries[name].chat.temperature).toBe('0.45');
    expect(entries[name].model).toBe('/fixture/model.gguf');
  }
  expect(entries.Personal).toEqual({ model: '/fixture/model.gguf' });
});

test('prompt batch replacement is literal and previews exact changes', async ({ page }) => {
  await seed(page);
  await button(page, 'Settings').click();
  await settingsSection(page, 'System prompts');
  await button(page, 'Select presets').click();
  await page.getByLabel('Select all 3 presets').check();
  await button(page, 'Replace text…').click();
  await page.getByLabel('Find', { exact: true }).fill('Work');
  await page.getByLabel('Replace with').fill('$&');
  await expect(page.getByText('2 of 3 presets will change')).toBeVisible();
  await page.locator('.batch-editor summary').first().click();
  await expect(page.locator('.batch-editor pre').nth(1)).toHaveText('Write a summary for $& A');
  await button(page, 'Review changes').click();
  await button(page, 'Replace text').click();
  await expect(page.getByText('Write a summary for $& B')).toBeVisible();
  await expect(page.getByText('Write a summary for Personal')).toBeVisible();
});

test('recovery selection keeps the group on conflict or native cancellation', async ({ page }) => {
  await page.goto('/?scenario=file-recovery');
  await button(page, 'Settings').click();
  await button(page, 'File recovery').click();
  await button(page, 'Select recoverable items').click();
  const all = page.getByLabel('Select all 2 recoverable items');
  await all.check();
  await button(page, 'Restore…').click();
  await expect(page.getByRole('alert')).toContainText('occupied');
  await expect(all).toBeChecked();
  await button(page, 'Delete permanently…').click();
  await expect(all).toBeEnabled();
  await expect(all).toBeChecked();
  await button(page, 'Restore…').click();
  await expect(page.getByText('2 items restored.')).toBeVisible();
  await expect(page.getByText('No recoverable items.')).toBeVisible();
});

test('undo warns before deleting an activated copy and selected export omits the rest', async ({
  page,
}) => {
  await seed(page);
  await chooseConfiguration(page, ':manage');
  await page.getByRole('searchbox', { name: 'Search configurations' }).fill('Work');
  const select = async () => {
    await button(page, 'Select configurations').click();
    await page.getByLabel('Select all 2 configurations').check();
  };
  await select();
  await button(page, 'Export…').click();
  await button(page, 'Export selected').click();
  await expect(button(page, 'Select configurations')).toBeVisible();
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('straggler-fixture-configuration-exports')!),
    ),
  ).toEqual(['Work A', 'Work B']);
  await select();
  await button(page, 'Duplicate').click();
  await button(page, 'Duplicate selected').click();
  await expect(page.getByRole('article', { name: 'Work B copy' })).toBeVisible();
  await chooseConfiguration(page, 'Work B copy');
  await button(page, 'Load configuration').click();
  await button(page, 'Undo').click();
  const review = page.getByRole('alertdialog');
  await expect(review).toContainText('“Work B copy” is active');
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('article', { name: 'Work B copy' })).toBeVisible();
});
