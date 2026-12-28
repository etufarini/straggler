import { selectValue } from './select';
import { settingsSection } from './settings';
import { expect, test, type Page } from '@playwright/test';
import { contrastRatio } from '../designColors';

test('text, primary actions, links and focus meet AA on the actual theme surfaces @smoke', async ({
  page,
}) => {
  await checkPalette(page, 'dark');
});

test('light theme meets AA across chat, cloud and settings', async ({ page }) => {
  await checkPalette(page, 'light');
});

async function checkPalette(page: Page, theme: 'light' | 'dark') {
  await page.goto('/?scenario=web-normal');
  if (theme === 'light')
    await selectValue(page.getByRole('combobox', { name: 'Appearance' }), 'light');
  const accents = new Set<string>();
  const canvases = new Set<string>();
  for (const area of ['chat', 'cloud', 'settings']) {
    if (area === 'cloud') await page.goto('/?scenario=cloud-ready');
    if (area === 'settings') {
      await page.goto('/?scenario=normal');
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await settingsSection(page, 'Chat');
    }
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
    if (area === 'cloud') await expect(page.locator('body')).toHaveAttribute('data-model', 'cloud');
    const palette = await page.locator('body').evaluate((node) => {
      const style = getComputedStyle(node);
      const value = (name: string) => style.getPropertyValue(name).trim();
      return {
        canvas: value('--ui-background'),
        foreground: value('--ui-on-primary'),
        border: value('--ui-control-border'),
        statuses: ['--ui-text', '--ui-ready', '--ui-warning', '--ui-error'].map(value),
        tertiary: value('--ui-text-3'),
        link: value('--ui-accent-text'),
        focus: value('--ui-focus'),
        primary: value('--ui-primary'),
        primaryHover: value('--ui-primary-hover'),
        surfaces: [
          '--ui-selected',
          '--ui-elev-0',
          '--ui-elev-1',
          '--ui-elev-2',
          '--ui-elev-3',
          '--ui-raised-2',
          '--ui-field',
          '--ui-code',
          '--ui-surface',
        ].map(value),
      };
    });
    accents.add(palette.link);
    canvases.add(palette.canvas);
    for (const background of [palette.primary, palette.primaryHover])
      expect(
        contrastRatio(palette.foreground, background),
        `${area} primary`,
      ).toBeGreaterThanOrEqual(4.5);
    if (area === 'cloud') {
      await page.getByRole('button', { name: /^Reasoning/ }).focus();
      await expect(page.locator(':focus-visible')).toHaveCSS('outline-style', 'solid');
    }
    if (area === 'settings')
      await expect(page.locator('body')).not.toHaveAttribute('data-model', 'cloud');
    for (const background of palette.surfaces) {
      expect(
        contrastRatio(palette.border, background),
        `${area} border on ${background}`,
      ).toBeGreaterThanOrEqual(3);
      for (const color of palette.statuses)
        expect(
          contrastRatio(color, background),
          `${area} ${color} on ${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.tertiary, background),
        `${area} tertiary on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.link, background),
        `${area} link on ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(palette.focus, background),
        `${area} focus on ${background}`,
      ).toBeGreaterThanOrEqual(3);
    }
  }
  expect(accents.size).toBe(3);
  expect(canvases.size).toBe(3);
  await settingsSection(page, 'Model settings');
  const launch = page.getByRole('button', { name: 'Launch server', exact: true });
  for (const hovered of [false, true]) {
    if (hovered) await launch.hover();
    const colors = await launch.evaluate((button) => {
      const style = getComputedStyle(button);
      const context = document.createElement('canvas').getContext('2d')!;
      function hex(color: string) {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return (
          '#' +
          [...context.getImageData(0, 0, 1, 1).data]
            .slice(0, 3)
            .map((channel) => channel.toString(16).padStart(2, '0'))
            .join('')
        );
      }
      return {
        foreground: hex(style.color),
        backgrounds: (
          style.backgroundImage.match(/rgba?\([^)]+\)/g) ?? [style.backgroundColor]
        ).map(hex),
      };
    });
    for (const background of colors.backgrounds)
      expect(contrastRatio(colors.foreground, background)).toBeGreaterThanOrEqual(4.5);
  }
}

test('conversation text and reasoning meet AA over a bright backdrop', async ({ page }) => {
  for (const scenario of ['normal', 'cloud-ready']) {
    await page.goto(`/?scenario=${scenario}`);
    if (scenario === 'normal')
      await page.getByRole('button', { name: 'Launch server', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Explain contrast');
    await page.getByRole('button', { name: 'Send message', exact: true }).click();
    if (scenario === 'cloud-ready')
      await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
    await page.locator('details.reasoning summary').click();

    const colors = await page.locator('.message-column').evaluate((column) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      function composite(...layers: string[]) {
        context.clearRect(0, 0, 1, 1);
        for (const layer of layers) {
          context.fillStyle = layer;
          context.fillRect(0, 0, 1, 1);
        }
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
        return (
          '#' + [red, green, blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')
        );
      }
      const glass = getComputedStyle(column).backgroundColor;
      const reasoning = column.querySelector('details.reasoning')!;
      const conversationBackground = composite('#ffffff', glass);
      const reasoningBackground = composite(
        '#ffffff',
        glass,
        getComputedStyle(reasoning).backgroundColor,
      );
      return [
        ['.user .markdown', conversationBackground],
        ['.assistant .markdown', conversationBackground],
        ['.assistant .message-heading > span', conversationBackground],
        ['details.reasoning summary', reasoningBackground],
        ['details.reasoning p', reasoningBackground],
      ].map(([selector, background]) => ({
        selector,
        background,
        foreground: composite(getComputedStyle(column.querySelector(selector)!).color),
      }));
    });
    for (const { foreground, background, selector } of colors)
      expect(
        contrastRatio(foreground, background),
        `${scenario} ${selector}`,
      ).toBeGreaterThanOrEqual(4.5);
  }
});

test('sampling shares its default hint while retaining each field description', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await page.getByText('Fine-tune reply style', { exact: true }).click();
  const group = page.locator('.sampling-details');
  await expect(group.locator('summary + .field-help')).toHaveText(
    'Leave a field empty to use the model’s default.',
  );
  await expect(
    group.getByText('Leave a field empty to use the model’s default.', { exact: true }),
  ).toHaveCount(1);
  const descriptions = await group.locator('input').evaluateAll((inputs) =>
    inputs.map((input) => {
      const ids = input.getAttribute('aria-describedby')?.split(' ') ?? [];
      return ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ');
    }),
  );
  expect(descriptions).toHaveLength(7);
  for (const description of descriptions) {
    expect(description.length).toBeGreaterThan(0);
    expect(description).not.toContain('model’s default');
  }
});

test('destructive confirmation retains AA text contrast while hovered', async ({ page }) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('button', { name: 'Stop server', exact: true }).click();
  const action = page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Stop server', exact: true });
  for (const hover of [false, true]) {
    if (hover) await action.hover();
    const colors = await action.evaluate((element) => {
      const style = getComputedStyle(element);
      const hex = (value: string) =>
        '#' +
        value
          .match(/\d+/g)!
          .slice(0, 3)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('');
      return { text: hex(style.color), surface: hex(style.backgroundColor) };
    });
    expect(contrastRatio(colors.text, colors.surface)).toBeGreaterThanOrEqual(4.5);
  }
});

test('Overview, unified settings and configuration management retain named targets and keyboard focus @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(1);
  for (const section of ['Overview', 'Model settings']) {
    await settingsSection(page, section);
    const ids = await page
      .locator('.settings-page [id]')
      .evaluateAll((elements) => elements.map((element) => element.id));
    expect(new Set(ids).size).toBe(ids.length);
    const shortTargets = await page
      .locator('.settings-page button, .settings-page a')
      .evaluateAll((controls) =>
        controls
          .filter((control) => {
            const rect = control.getBoundingClientRect();
            return rect.width && rect.height && rect.height < 24;
          })
          .map((control) => control.textContent),
      );
    expect(shortTargets).toEqual([]);
  }
  const manage = page.getByRole('combobox', { name: 'Configuration', exact: true });
  await manage.focus();
  await manage.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Save as new configuration' });
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  const input = dialog.getByRole('textbox');
  await expect(input).toBeFocused();
  await input.fill('Keyboard');
  await dialog.getByRole('button', { name: 'Save as new configuration' }).focus();
  await page.keyboard.press('Tab');
  await expect(input).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(manage).toBeFocused();
});
