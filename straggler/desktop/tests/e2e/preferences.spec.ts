import { expect, test } from '@playwright/test';

const key = 'straggler-fixture-ui-preferences';

test('dismissing a load failure keeps layout changes local and consent off', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, '{broken'), key);
  await page.goto('/?scenario=web-normal');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Couldn’t load preferences');
  await alert.getByText('Technical details').click();
  await expect(alert.locator('pre')).toBeVisible();
  await alert.getByRole('button', { name: 'Dismiss Couldn’t load preferences' }).press('Enter');
  await expect(alert).toHaveCount(0);
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const search = page.getByRole('button', { name: 'Web search', exact: true });
  await search.click();
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await notice.getByRole('button', { name: 'Got it' }).click();
  await expect(notice.getByRole('status')).toContainText('Restore desktop preferences');
  await expect(search).toHaveAttribute('aria-pressed', 'false');
  await expect(alert).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe('{broken');
});

test('a dismissed save failure returns on a new failure and clears on success', async ({
  page,
}) => {
  await page.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    let failures = 0;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && ++failures <= 2) throw new Error('Cannot save layout.');
      setItem.call(this, name, value);
    };
  }, key);
  await page.goto('/?scenario=web-normal');
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  const alert = page.getByRole('alert');
  await collapse.click();
  await expect(alert).toContainText('Couldn’t save preferences');
  await alert.getByRole('button', { name: 'Dismiss Couldn’t save preferences' }).click();
  await expect(alert).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('straggler-fixture-close')));
  const confirmation = page.getByRole('alertdialog', { name: 'Close Straggler?' });
  await confirmation.getByRole('button', { name: 'Close Straggler' }).click();
  await expect(confirmation).toHaveCount(0);
  await collapse.click();
  await expect(alert).toContainText('Couldn’t save preferences');
  await collapse.click();
  await expect(alert).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
});
