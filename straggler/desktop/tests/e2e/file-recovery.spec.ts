import { expect, test } from '@playwright/test';

test('Settings exposes recovery only when native support is advertised @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('button', { name: 'File recovery', exact: true })).toHaveCount(0);
});

test('File recovery retains conflicted and cancelled items until completing the native action @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=file-recovery');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'File recovery', exact: true }).click();
  const restore = page.getByRole('button', { name: 'Restore Example folder/notes.txt' });
  const remove = page.getByRole('button', { name: 'Delete Example folder/draft.txt permanently' });
  await restore.click();
  await expect(page.getByRole('alert')).toContainText('The original location is occupied.');
  await expect(restore).toBeEnabled();
  await restore.click();
  await expect(page.getByText('Item restored.')).toBeVisible();
  await expect(restore).toHaveCount(0);
  await remove.click();
  await expect(remove).toBeEnabled();
  await remove.click();
  await expect(page.getByText('Item permanently deleted.')).toBeVisible();
  await expect(page.getByText('No recoverable items.')).toBeVisible();
});
