import { tabToNextControl } from './keyboard';
import { expect, test } from '@playwright/test';

test('conversation menu supports keyboard navigation, dismissal and Delete parity', async ({
  page,
  browserName,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: /^Choose model · / }).click();
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-response-paused', 'true'));
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A conversation');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
  const trigger = page.getByRole('button', { name: 'Options for A conversation' });
  await expect(trigger).toHaveCSS('opacity', '1');
  await expect(trigger).toBeEnabled();
  await trigger.focus();
  await page.keyboard.press('Space');
  const items = page
    .getByRole('menu', { name: 'Options for A conversation' })
    .getByRole('menuitem');
  const exportItem = page.getByRole('menuitem', { name: 'Export', exact: true });
  const exportMenu = page.getByRole('menu', { name: 'Export', exact: true });
  const formats = exportMenu.getByRole('menuitem');
  const labels = [
    'Star',
    'Rename',
    'Select',
    'Export',
    'Tags…',
    'Duplicate',
    'Move to project…',
    'Summarize earlier messages',
    'Delete',
  ];
  await expect(items).toHaveText(labels);
  await expect(items.nth(0)).toBeFocused();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-response-paused'));
  await expect(page.getByRole('button', { name: 'Stop response' })).toHaveCount(0);
  await expect(items.nth(0)).toBeFocused();
  await expect(exportMenu).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Select', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(exportItem).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(exportItem).toHaveAttribute('aria-expanded', 'true');
  await expect(formats).toHaveText(['JSON…', 'JSON with reasoning…', 'Markdown transcript…']);
  await expect(formats.first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(formats.last()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(exportMenu).toHaveCount(0);
  await expect(exportItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(formats.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(exportItem).toHaveAttribute('aria-expanded', 'false');
  await expect(exportItem).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.nth(0)).toBeFocused();
  for (let index = 1; index < labels.length; index += 1) {
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(index)).toBeFocused();
  }
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await exportItem.click();
  await expect(formats.first()).toBeFocused();
  await tabToNextControl(page, browserName);
  await expect(page.getByRole('button', { name: 'Straggler Bot', exact: true })).toBeFocused();
  await tabToNextControl(page, browserName);
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await trigger.click();
  await exportItem.click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await trigger.focus();
  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog')).toContainText('Delete chat?');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(trigger).toBeVisible();
  await trigger.click();
  await page.getByRole('menuitem', { name: 'Delete A conversation' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Delete chat', exact: true })
    .click();
  await expect(page.getByText('What’s on your mind?')).toBeVisible();
});
