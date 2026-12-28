import { expect, test } from '@playwright/test';
import { settingsSection } from './settings';
import { selectValue } from './select';

test('File search keeps downloads explicit and embedding controls independent', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-second-model', '1'));
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'File search');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const choice = (name: string) => page.getByRole('combobox', { name, exact: true });
  await expect(page.getByText('In use · Standard')).toBeVisible();
  await selectValue(choice('Search method'), 'Enhanced');
  await button('Download models…').click();
  await expect(choice('Hugging Face model type')).toContainText('Embedding');
  await expect(page.getByRole('textbox', { name: 'Search Hugging Face' })).toHaveValue('embedding');
  await button('Back to File search').click();
  await selectValue(choice('Embedding model'), '/fixture/models/second.gguf');
  await button('Save file search').click();
  await button('Start embedding model').click();
  await expect(page.getByText('In use · Enhanced')).toBeVisible();
  await button('Stop embedding model').click();
  await expect(page.getByText('In use · Standard · Embedding stopped')).toBeVisible();
});
