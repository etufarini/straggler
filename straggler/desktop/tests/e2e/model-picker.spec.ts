import { settingsSection } from './settings';
import { expect, test } from '@playwright/test';

test('one picker filters local and cloud models without network and restores download focus @platform', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-defer-cloud-status', '1'));
  await page.goto('/?scenario=cloud-ready');
  await page.getByRole('button', { name: /^Choose model ·/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Models', exact: true });
  const search = dialog.getByRole('textbox', { name: 'Search models', exact: true });
  await expect(search).toBeFocused();
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-defer-cloud-status');
    window.dispatchEvent(new Event('straggler-fixture-cloud-status-ready'));
  });
  await expect(dialog.locator('[data-in-use="true"]')).toBeInViewport();
  await expect(dialog.getByRole('group', { name: 'On this computer', exact: true })).toBeVisible();
  await expect(
    dialog.getByRole('group', { name: 'Cloud · OpenRouter', exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Use model', exact: true })).toBeDisabled();
  await expect(dialog.locator('.model-consequence')).toHaveText('Already in use.');
  const source = dialog.getByRole('group', { name: 'Model source' });
  await source.getByRole('button', { name: 'Local' }).click();
  await expect(dialog.locator('.model-group.is-cloud')).toHaveCount(0);
  await source.getByRole('button', { name: 'Cloud' }).click();
  await expect(dialog.getByRole('group', { name: 'On this computer' })).toHaveCount(0);
  await source.getByRole('button', { name: 'All' }).click();
  await search.fill('OPENROUTER');
  await expect(dialog.getByRole('group', { name: 'On this computer', exact: true })).toHaveCount(0);
  await expect(dialog.locator('.model-option')).toHaveCount(1);
  await search.fill('example.gguf');
  await expect(dialog.locator('.model-group.is-cloud')).toHaveCount(0);
  await expect(dialog.locator('.model-option')).toHaveCount(1);
  await search.fill('no such model');
  await expect(dialog.getByRole('status')).toHaveText('No models match ‘no such model’');
  expect(
    await page.evaluate(() => localStorage.getItem('straggler-fixture-cloud-requests')),
  ).toBeNull();
  await search.fill('');
  await dialog.evaluate((element) => {
    const observer = new MutationObserver(() => {
      const heading = element.querySelector('h2');
      if (heading?.textContent === 'Download models') {
        observer.disconnect();
        element.setAttribute(
          'data-download-focus-ready',
          String(document.activeElement === heading),
        );
      }
    });
    observer.observe(element, { childList: true, subtree: true, characterData: true });
  });
  await dialog.getByRole('button', { name: 'Download models…', exact: true }).click();
  await expect(dialog).toHaveAttribute('data-download-focus-ready', 'true');
  await expect(dialog.getByRole('heading', { name: 'Download models', exact: true })).toBeFocused();
  const hubSearch = dialog.getByRole('textbox', { name: 'Search Hugging Face', exact: true });
  await hubSearch.fill('fixture-publisher/example-GGUF');
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  await expect(hubSearch).toBeFocused();
  await expect(hubSearch).toHaveValue('fixture-publisher/example-GGUF');
  await expect(dialog.getByRole('button', { name: 'Search', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Back to models', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Download models…', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Choose model ·/ })).toBeFocused();
});

test('local activation and in-use choices preserve controls, selection notes and destination labels', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  await page.getByRole('button', { name: /^Choose model ·/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Models', exact: true });
  const localModel = dialog
    .getByRole('group', { name: 'On this computer', exact: true })
    .getByRole('button', { name: /example.gguf/ });
  await localModel.click();
  await expect(dialog.locator('.model-consequence')).toHaveCount(0);
  await expect(localModel).toContainText('4.00 GiB');
  await dialog.getByRole('button', { name: 'Use model', exact: true }).click();
  await expect(page.locator('.local-badge')).toContainText('Ready');
  await expect(page.locator('.model-switch small')).toHaveText('On this computer');
  await page.getByRole('button', { name: /^Choose model ·/ }).click();
  await expect(dialog.locator('.model-consequence')).toHaveText('Already in use.');
  await expect(dialog.getByRole('button', { name: 'Stop server', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A local question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(
    page.getByRole('img', { name: 'Generated on this computer', exact: true }),
  ).toBeVisible();
});

test('settings destination groups retain accessible names and the approved order', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  expect(
    await nav
      .getByRole('group')
      .evaluateAll((groups) => groups.map((group) => group.getAttribute('aria-label'))),
  ).toEqual(['Conversations', 'Models', 'Search', 'Connections', 'System']);
  await expect(
    nav.getByRole('group', { name: 'Conversations', exact: true }).getByRole('button'),
  ).toHaveText(['Chat', 'System prompts']);
  await expect(
    nav.getByRole('group', { name: 'Models', exact: true }).getByRole('button'),
  ).toHaveText(['Model library', 'Model settings', 'Configurations', 'Folders & downloads']);
  await expect(
    nav.getByRole('group', { name: 'System', exact: true }).getByRole('button'),
  ).toHaveText(['llama.cpp and hardware', 'Server']);
});
