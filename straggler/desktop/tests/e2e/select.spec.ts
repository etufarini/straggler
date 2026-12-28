import { settingsSection } from './settings';
import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/?scenario=normal');
  if (page.viewportSize()!.width < 900) await page.locator('#open-navigation').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
});

test(
  'keyboard navigation keeps focus, cancels with Escape and commits with Enter or Tab',
  { tag: '@platform' },
  async ({ page }) => {
    const context = page.getByRole('combobox', { name: 'Context size', exact: true });
    const original = await context.textContent();
    await context.focus();
    await context.press('End');
    await expect(page.getByRole('listbox')).toBeVisible();
    await expect(context).toBeFocused();
    let activeId = await context.getAttribute('aria-activedescendant');
    await expect(page.locator(`[id=${JSON.stringify(activeId)}]`)).toHaveText('Custom');
    await context.press('Escape');
    await expect(context).toHaveText(original!);
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await context.press('Home');
    await context.press('ArrowDown');
    await context.press('Enter');
    await expect(context).toHaveText('Model maximum');
    await expect(
      page.getByRole('textbox', { name: 'Custom size (tokens)', exact: true }),
    ).toHaveValue('0');
    await context.press('Home');
    await context.press('PageDown');
    activeId = await context.getAttribute('aria-activedescendant');
    await expect(page.locator(`[id=${JSON.stringify(activeId)}]`)).toHaveText('256K');
    await context.press('PageUp');
    await context.press('ArrowDown');
    await context.press('ArrowDown');
    await context.press('Tab');
    await expect(context).toHaveText('4K');
    await expect(context).not.toBeFocused();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  },
);

test('typeahead cycles repeated initials and selects a full prefix', async ({ page }) => {
  await settingsSection(page, 'Chat');
  const style = page.getByRole('combobox', { name: 'Reply style', exact: true });
  await style.focus();
  await style.press('m');
  await style.press('i');
  await style.press('n');
  await style.press('Enter');
  await expect(style).toHaveText('Min-P');
  await style.press('Escape');
  await style.press('f');
  await style.press('Enter');
  await expect(style).toHaveText('Focused');
  await settingsSection(page, 'Model settings');
  const context = page.getByRole('combobox', { name: 'Context size', exact: true });
  await context.press('Home');
  const firstPreset = page.getByRole('option', { name: '4K', exact: true });
  await firstPreset.hover();
  await expect(context).toHaveAttribute(
    'aria-activedescendant',
    (await firstPreset.getAttribute('id'))!,
  );
  await context.press('Home');
  await context.press('2');
  await context.press('2');
  const lastPreset = page.getByRole('option', { name: '256K', exact: true });
  await expect(lastPreset).toBeInViewport();
  await expect(context).toHaveAttribute(
    'aria-activedescendant',
    (await lastPreset.getAttribute('id'))!,
  );
  await context.press('Enter');
  await expect(context).toHaveText('256K');
});

test('clicking outside or resizing dismisses without applying a pending value', async ({
  page,
}) => {
  const context = page.getByRole('combobox', { name: 'Context size', exact: true });
  const original = await context.textContent();
  await context.press('End');
  await page.getByRole('heading', { name: 'Model settings', exact: true }).click();
  await expect(context).toHaveAttribute('aria-expanded', 'false');
  await expect(context).toHaveText(original!);
  await context.click();
  await page.setViewportSize({ width: 960, height: 720 });
  await expect(context).toHaveAttribute('aria-expanded', 'false');
});

test(
  'popup fits above a low control in a compact window and keeps the label actionable',
  { tag: '@platform' },
  async ({ page }) => {
    await page.setViewportSize({ width: 760, height: 560 });
    const context = page.getByRole('combobox', { name: 'Context size', exact: true });
    await context.scrollIntoViewIfNeeded();
    await page.getByText('Context size', { exact: true }).click();
    await expect(context).toBeFocused();
    if ((await context.getAttribute('aria-expanded')) === 'true') await context.press('Escape');
    await context.press('End');
    const popup = page.getByRole('listbox');
    await expect(popup).toBeVisible();
    const popupBox = await popup.boundingBox();
    const controlBox = await context.boundingBox();
    expect(popupBox!.y).toBeGreaterThanOrEqual(0);
    expect(popupBox!.y + popupBox!.height).toBeLessThanOrEqual(560);
    expect(popupBox!.y + popupBox!.height).toBeLessThan(controlBox!.y);

    // Reproduce WebKit's scrolled-label boundary without relying on its font rounding.
    await context.press('Escape');
    await context.evaluate((button) => {
      const offset = window.innerHeight + 8 - button.getBoundingClientRect().top;
      button.style.transform = `translateY(${offset}px)`;
      button.focus({ preventScroll: true });
    });
    await page.keyboard.press('End');
    await expect(popup).toBeVisible();
    const edgePopup = (await popup.boundingBox())!;
    const edgeControl = (await context.boundingBox())!;
    expect(edgePopup.y).toBeGreaterThanOrEqual(0);
    expect(edgePopup.y + edgePopup.height).toBeLessThanOrEqual(560);
    expect(edgePopup.y + edgePopup.height).toBeLessThan(edgeControl.y);
  },
);

test('disabled controls stay unavailable and no native select remains', async ({ page }) => {
  await expect(page.locator('select')).toHaveCount(0);
  const effort = page.getByRole('combobox', { name: 'Default effort for this model', exact: true });
  await expect(effort).toHaveCount(0);
  await page.addInitScript(() =>
    localStorage.setItem('straggler-fixture-template-override', 'LLAMA_ARG_CHAT_TEMPLATE'),
  );
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
  const template = page.getByRole('combobox', { name: 'Chat template', exact: true });
  await expect(template).toBeDisabled();
  await template.dispatchEvent('click');
  await expect(page.getByRole('listbox')).toHaveCount(0);
});

test.describe('Compact model search', () => {
  // A resize event dismisses open lists, so set the viewport before navigation.
  test.use({ viewport: { width: 760, height: 560 } });

  test(
    'model search filters locally without changing the selection until confirmed',
    { tag: '@platform' },
    async ({ page }) => {
      const model = page.getByRole('combobox', { name: 'Model', exact: true });
      const search = page.getByPlaceholder('Search models…');
      await model.press('g');
      await expect(search).toBeFocused();
      await expect(search).toHaveValue('g');
      await search.pressSequentially('guf EXAM');
      await expect(search).toHaveValue('gguf EXAM');
      await expect(page.getByRole('option')).toHaveText(['example.gguf4.00 GiB']);
      await search.fill('[no match]*');
      await expect(page.getByText('No matches found')).toBeVisible();
      await expect(search).not.toHaveAttribute('aria-activedescendant', /.+/);
      await page.getByRole('button', { name: 'Clear filter' }).click();
      await expect(search).toBeFocused();
      await expect(page.getByRole('option')).toHaveCount(2);
      await search.press('ArrowUp');
      await search.press('Escape');
      await expect(model).toBeFocused();
      await expect(model).toHaveText('example.gguf');
      await model.click();
      await expect(search).toHaveValue('');
      await search.press('ArrowUp');
      await search.press('Tab');
      await expect(search).toHaveCount(0);
      await expect(model).toHaveText('example.gguf');
      await model.click();
      await search.press('ArrowUp');
      await search.press('Enter');
      await expect(model).toHaveText('Choose a model');
      await model.click();
      await search.fill('EXAM');
      await search.press('Enter');
      await expect(model).toHaveText('example.gguf');
    },
  );
});
