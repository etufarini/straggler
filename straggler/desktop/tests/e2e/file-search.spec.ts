import { expect, test } from '@playwright/test';
import { settingsSection } from './settings';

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
  await page.getByRole('radio', { name: /Enhanced/ }).check();
  await expect(page.getByText('In use · Standard')).toBeVisible();
  await button('Download models…').click();
  await expect(choice('Hugging Face model type')).toContainText('Embedding');
  await expect(page.getByRole('textbox', { name: 'Search Hugging Face' })).toHaveValue('embedding');
  await button('Back to File search').click();
  await choice('Embedding model').click();
  await expect(page.getByRole('option', { name: /second.gguf/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await button('Show other models').click();
  await choice('Embedding model').click();
  await page.getByPlaceholder('Search embedding models').fill('second');
  await page.getByRole('option', { name: /second.gguf/ }).click();
  await button('Hide other models').click();
  await expect(choice('Embedding model')).toContainText('second.gguf');
  await page.getByText(/Advanced settings ·/).click();
  await page.getByLabel('Start embedding model with chat server').check();
  await button('Save file search').click();
  await button('Start embedding model').click();
  await expect(page.getByText('In use · Enhanced')).toBeVisible();
  await button('Stop embedding model').click();
  await expect(page.getByText('In use · Standard · Embedding stopped')).toBeVisible();
  await button('Back to chat').click();
  await expect(button('File search · Standard')).toHaveAttribute(
    'title',
    /Embedding model · Stopped/,
  );
  await expect(button('File search · Standard')).toBeVisible();
  await button('Launch server').click();
  const badge = button('File search · Enhanced');
  await expect(badge).toBeVisible();
  await expect(badge).toHaveAttribute('title', /Embedding model · Ready/);
  const sizes = await page
    .locator('.header-controls button.local-badge')
    .evaluateAll((nodes) =>
      nodes.map((node) => [node.clientWidth, node.getBoundingClientRect().height]),
    );
  expect(sizes).toEqual([[expect.any(Number), 34], sizes[0]]);
  const dots = await page
    .locator('.header-controls button.local-badge .status-dot')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return [
          rect.width,
          rect.height,
          rect.left - node.parentElement!.getBoundingClientRect().left,
        ];
      }),
    );
  expect(dots).toEqual([[7, 7, expect.any(Number)], dots[0]]);
  await badge.click();
  const panel = page.locator('#embedding-control');
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((node) => node.clientHeight)).toBeLessThan(320);
  await button('Stop model').click();
  await expect(button('File search · Standard')).toHaveAttribute(
    'title',
    /Embedding model · Stopped/,
  );
  await expect(button('File search · Standard')).toBeVisible();
  await expect(button('Stop server')).toBeVisible();
  await panel.getByRole('button', { name: 'Settings' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole('radio', { name: /Enhanced/ })).toBeChecked();
  await button('File search · Standard').click();
  await expect(panel).toBeVisible();
  // The badge transitions between palettes when Settings opens. Compare both
  // surfaces in the same frame instead of freezing an intermediate colour.
  await expect
    .poll(() =>
      panel.evaluate((node) => {
        const badge = document.querySelector('.header-controls button.chat-model-badge')!;
        return getComputedStyle(node).backgroundColor === getComputedStyle(badge).backgroundColor;
      }),
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await button('Back to chat').click();
  await page.setViewportSize({ width: 760, height: 560 });
  await button('Temporary').click();
  const model = page.locator('.model-switch');
  await expect(model.locator('.model-name')).toBeVisible();
  await expect
    .poll(() =>
      model.evaluate((node) => {
        const rect = node.getBoundingClientRect();
        const actions = document.querySelector('.header-controls')!.getBoundingClientRect();
        return (
          node.scrollWidth <= node.clientWidth &&
          (rect.right <= actions.left || rect.bottom <= actions.top)
        );
      }),
    )
    .toBe(true);
});
