import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { selectValue } from './select';

export async function settingsSection(page: Page, label: string) {
  await page
    .getByRole('navigation', { name: 'Settings sections', exact: true })
    .getByRole('button', { name: label, exact: true })
    .click();
}

export async function openSave(page: Page) {
  await chooseConfiguration(page, ':save');
  await expect(page.getByRole('dialog', { name: 'Save as new configuration' })).toBeVisible();
}
export async function chooseConfiguration(page: Page, name: string) {
  await selectValue(page.getByRole('combobox', { name: 'Configuration', exact: true }), name);
}
