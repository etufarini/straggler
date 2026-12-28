import { chooseConfiguration, openSave, settingsSection } from './settings';
import { selectValue } from './select';
import { expect, test } from '@playwright/test';

test('sidebar preference persists and server log restores keyboard focus', async ({ page }) => {
  await page.goto('/?scenario=normal');
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  await collapse.click();
  await expect(page.locator('.sidebar')).toHaveCSS('width', '68px');
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await page.reload();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await expect(page.locator('.sidebar .server-card, .sidebar nav')).toHaveCount(0);
  const badge = page.getByRole('button', { name: /Server log/ });
  await badge.focus();
  await badge.press('Enter');
  await expect(badge).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('dialog', { name: 'Server log' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(badge).toBeFocused();
  await expect(badge).toHaveAttribute('aria-expanded', 'false');
});

test('restart indication remains accessible after returning to chat', async ({ page }) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await expect(page.locator('.local-badge')).toContainText('Ready');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.getByRole('textbox', { name: 'Custom size (tokens)', exact: true }).fill('8192');
  await page.getByRole('button', { name: 'Back to chat' }).click();
  const restart = page.getByRole('button', { name: 'Settings changed · Restart' });
  await expect(restart).toBeInViewport();
  await restart.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restart server' }).click();
  await expect(restart).toHaveCount(0);
  await expect(page.locator('.local-badge')).toContainText('Ready');
  await expect(page.locator('.configuration-strip, .settings-launch')).toHaveCount(0);
});

test('settings keep the server launch action visible and per-item pages have their own actions', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.settings-section').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect
    .poll(() => page.locator('.settings-section').evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Launch server', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Model settings', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await settingsSection(page, 'Folders & downloads');
  await expect(
    page.getByText(
      'Model files on this computer. Folders are saved after you accept and validate them.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply changes', exact: true })).toHaveCount(0);
  await settingsSection(page, 'llama.cpp and hardware');
  await expect(page.getByRole('button', { name: 'Apply changes', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Use bundled version', exact: true }).click();
  await expect(
    page.getByRole('alertdialog').getByRole('button', { name: 'Use bundled version', exact: true }),
  ).toBeVisible();
});

test('chat defaults save with profiles and only server fields require restart', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  const prompt = page.getByRole('textbox', { name: 'Default system prompt', exact: true });
  await prompt.fill('Default instructions\nLiteral $(touch unsafe)');
  await prompt.blur();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-chat-defaults-normal') || '{}')
            .chat_system_prompt,
      ),
    )
    .toBe('Default instructions\nLiteral $(touch unsafe)');
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await openSave(page);
  await page
    .getByRole('textbox', { name: 'New configuration name', exact: true })
    .fill('Chat defaults');
  await page.getByRole('button', { name: 'Save as new configuration' }).click();
  await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
  await settingsSection(page, 'Chat');
  const temporary = page.getByRole('textbox', { name: 'Configuration system prompt', exact: true });
  await temporary.fill('Changed');
  await temporary.blur();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-chat-defaults-normal') || '{}')
            .chat_system_prompt,
      ),
    )
    .toBe('Default instructions\nLiteral $(touch unsafe)');
  await settingsSection(page, 'Model settings');
  await expect(page.getByText('Modified', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await chooseConfiguration(page, 'Chat defaults');
  await expect(page.getByRole('alertdialog')).toContainText('System prompt changes');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Load configuration', exact: true })
    .click();
  await settingsSection(page, 'Chat');
  await expect(temporary).toHaveValue('Default instructions\nLiteral $(touch unsafe)');
});

test('system prompt popover restores focus, dismisses outside, and persists a chat override', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const prompt = page.getByRole('button', { name: 'System prompt', exact: true });
  await prompt.click();
  await expect(prompt).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(prompt).toBeFocused();
  await expect(prompt).toHaveAttribute('aria-expanded', 'false');
  await prompt.click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).click();
  await expect(prompt).toHaveAttribute('aria-expanded', 'false');
  await prompt.click();
  await page.getByRole('radio', { name: 'This chat Custom text' }).check();
  await page
    .getByRole('textbox', { name: 'System prompt instructions' })
    .fill('Literal instructions\nUnicode: caffè ☕');
  await page.getByRole('button', { name: 'Apply to this chat' }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).messages[0],
    ),
  ).toEqual({ role: 'system', content: 'Literal instructions\nUnicode: caffè ☕' });
  await page.reload();
  await page.getByRole('button', { name: 'A question', exact: true }).click();
  await prompt.click();
  await expect(page.getByRole('textbox', { name: 'System prompt instructions' })).toHaveValue(
    'Literal instructions\nUnicode: caffè ☕',
  );
});

test('context uses the draft before sending and updates without response metrics', async ({
  page,
}) => {
  await page.goto('/?scenario=no-metrics');
  const counter = page.getByRole('button', { name: 'Context', exact: true });
  const contextMenu = page.locator('.context-menu');
  await expect(contextMenu).toHaveClass('composer-menu context-menu ctx-neutral');
  await expect(counter).toHaveText('Context—');
  await counter.click();
  const popover = page.getByRole('dialog', { name: 'Context' });
  await expect(popover).toContainText('Start the local server or choose a cloud model.');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('a'.repeat(13000));
  await expect(counter).toHaveAccessibleDescription(/^Getting full · 79%/);
  await expect(counter.getByText('Getting full', { exact: true })).toBeVisible();
  await expect(contextMenu).toHaveClass('composer-menu context-menu ctx-warning');
  await composer.fill('a'.repeat(15200));
  await expect(counter).toHaveAccessibleDescription(/^Little room for the reply · 93%/);
  await expect(counter.getByText('Little room for the reply', { exact: true })).toBeVisible();
  await expect(contextMenu).toHaveClass('composer-menu context-menu ctx-warning');
  await expect(page.locator('.context-recovery')).toHaveCount(0);
  await counter.click();
  await expect(popover).toContainText('Free 216 tokens for a 512-token reply.');
  await expect(popover.getByRole('button', { name: 'Shorten draft', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await composer.fill('a'.repeat(16500));
  await expect(counter).toHaveAccessibleDescription(/^Free up space/);
  await expect(counter.getByText('Free up space', { exact: true })).toBeVisible();
  await expect(contextMenu).toHaveClass('composer-menu context-menu ctx-error');
  await counter.click();
  await expect(popover.getByRole('button', { name: 'Summarize and send' })).toHaveCount(0);
  await popover.getByRole('button', { name: 'Shorten draft', exact: true }).click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveText('a'.repeat(16500));
  await composer.fill('Measure this prompt');
  await expect(contextMenu).toHaveClass('composer-menu context-menu ctx-neutral');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await counter.click();
  const meter = popover.getByRole('meter', { name: 'Context for next message' });
  await expect(meter).toHaveAttribute('max', '4096');
  await expect.poll(async () => Number(await meter.getAttribute('value'))).toBeGreaterThan(5);
  await expect(popover).toContainText('tokens available for the reply');
});

test('context tones color the ring and the recovery line matches the composer width', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const counter = page.getByRole('button', { name: 'Context', exact: true });
  const ring = counter.locator('.context-ring circle').last();
  const neutralText = await counter.evaluate((button) => getComputedStyle(button).color);
  const neutralStroke = await ring.evaluate((circle) => getComputedStyle(circle).stroke);
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  await message.fill('a'.repeat(13000));
  await expect(ring).not.toHaveCSS('stroke', neutralStroke);
  await expect(counter).toHaveCSS('color', neutralText);
  const amberStroke = await ring.evaluate((circle) => getComputedStyle(circle).stroke);

  await message.fill('a'.repeat(16500));
  await expect(ring).not.toHaveCSS('stroke', amberStroke);
  await expect(ring).not.toHaveCSS('stroke', neutralStroke);
  await expect(counter).toHaveCSS('color', neutralText);
  const recovery = page.locator('.context-recovery');
  await expect(recovery).toHaveCSS('color', neutralText);
  const composer = page.locator('.composer');
  for (const width of [1440, 760]) {
    await page.setViewportSize({ width, height: 820 });
    await expect
      .poll(async () => {
        const line = await recovery.boundingBox();
        const box = await composer.boundingBox();
        return line && box && [Math.abs(line.x - box.x), Math.abs(line.width - box.width)];
      })
      .toEqual([0, 0]);
  }
});

test('context shows an approximate token count when capacity and tokenization are unavailable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('straggler-fixture-context-unavailable', 'true');
    localStorage.setItem('straggler-fixture-tokenize-unavailable', 'true');
  });
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('abc def ghi!');
  const counter = page.getByRole('button', { name: 'Context', exact: true });
  await expect(counter).toHaveText('Context—');
  await counter.click();
  const popover = page.getByRole('dialog', { name: 'Context' });
  await expect(popover).toContainText('≈3 tokens');
  await expect(popover).toContainText('The local context capacity is unavailable.');
  await expect(popover.getByRole('meter')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send message' })).toBeEnabled();
});

test('reasoning uses advertised efforts and request-time overrides without a restart', async ({
  page,
}) => {
  await page.goto('/?scenario=effort-levels');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toBeEnabled();
  await expect(reasoning).toHaveAccessibleDescription('Off · Default');
  await reasoning.click();
  await expect(page.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  const effort = page.getByRole('group', { name: 'Effort', exact: true });
  await expect(effort.getByRole('radio')).toHaveCount(3);
  const auto = effort.getByRole('radio', { name: 'Auto' });
  await expect(auto).toBeChecked();
  await expect(effort.getByRole('radio', { name: 'Minimal', exact: true })).toBeVisible();
  await expect(effort.getByRole('radio', { name: 'Xhigh', exact: true })).toBeVisible();
  await effort.getByRole('radio', { name: 'Xhigh', exact: true }).check();
  await expect(page.getByRole('radio', { name: 'On', exact: true })).toBeChecked();
  await expect(reasoning).toHaveAccessibleDescription('On · Xhigh');
  await expect(page.getByRole('combobox', { name: 'Token budget' })).toHaveCount(0);
  await auto.check();
  await expect(reasoning).toHaveAccessibleDescription('On');
  await effort.getByRole('radio', { name: 'Xhigh' }).check();
  await page.keyboard.press('Escape');
  await expect(reasoning).toBeFocused();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Use reasoning');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).options,
    ),
  ).toEqual({ reasoning: 'on', effort: 'xhigh' });
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await reasoning.click();
  await page.getByRole('radio', { name: 'Off', exact: true }).check();
  await expect(reasoning).toHaveAccessibleDescription('Off');
  await expect(effort.getByRole('radio').first()).toBeDisabled();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(reasoning).toBeFocused();
  await reasoning.click();
  await expect(auto).toBeChecked();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await page.getByRole('radio', { name: 'On', exact: true }).check();
  await expect(page.getByRole('combobox', { name: 'Default effort for this model' })).toBeVisible();
  await settingsSection(page, 'Model settings');
  await selectValue(
    page.getByRole('combobox', { name: 'Default effort for this model' }),
    'minimal',
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-settings-v2-effort-levels') ?? '{}')
            .models?.['/fixture/models/example.gguf']?.chat_reasoning_effort,
      ),
    )
    .toBe('minimal');
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await page.getByRole('heading', { name: 'Reasoning budget', exact: true }).click();
  const budget = page.getByRole('textbox', { name: 'Reasoning budget (tokens)' });
  await expect(budget).toHaveAttribute('placeholder', 'Auto');
  await expect(budget).toHaveValue('');
  const savedBudget = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('straggler-fixture-settings-v2-effort-levels') ?? '{}')
          .models?.['/fixture/models/example.gguf']?.reasoning_budget,
    );
  await budget.fill('357');
  await budget.press('Tab');
  await expect.poll(savedBudget).toBe('357');
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toBeVisible();
  await budget.clear();
  await budget.press('Tab');
  await expect.poll(savedBudget).toBeUndefined();
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await page.goto('/?scenario=no-reasoning');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await expect(reasoning).toBeDisabled();
  await expect(reasoning).toContainText('Unavailable');
});

test('reasoning shows the detected On default immediately and inherits it on send', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toHaveAccessibleDescription('On · Default');
  await expect(reasoning).toHaveAttribute('aria-pressed', 'true');
  await reasoning.click();
  await expect(page.getByRole('radio', { name: 'On', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Use the model default');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  const options = await page.evaluate(
    () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).options,
  );
  expect(options).toEqual({ reasoning: 'auto', effort: 'auto' });
});

test('a saved effort shows On even when the server defaults to Off', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-chat-defaults-effort-levels',
      JSON.stringify({ chat_reasoning_effort: 'minimal' }),
    );
  });
  await page.goto('/?scenario=effort-levels');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toHaveAccessibleDescription('On · Minimal');
  await reasoning.click();
  await expect(page.getByRole('radio', { name: 'On', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Minimal', exact: true })).toBeChecked();
});

test('details overlay leaves chat full width and preserves the desktop preference', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  const details = page.locator('#chat-details');
  const trigger = page.locator('#open-details');
  await expect(details).toBeHidden();
  await trigger.click();
  await page.reload();
  await expect(details).toBeVisible();
  const panelTop = () => details.evaluate((node) => node.getBoundingClientRect().top);
  const initialTop = await panelTop();
  await openSave(page);
  await page.getByRole('textbox', { name: 'New configuration name' }).fill('Panel layout');
  await page.getByRole('button', { name: 'Save as new configuration' }).click();
  const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
  await expect(dismiss).toBeVisible();
  expect(await panelTop()).toBe(initialTop);
  await dismiss.click();
  await expect(dismiss).toBeHidden();
  expect(await panelTop()).toBe(initialTop);
  await page.setViewportSize({ width: 960, height: 720 });
  await expect(details).toBeHidden();
  const composer = page.locator('.composer');
  const width = await composer.evaluate((node) => node.clientWidth);
  await trigger.click();
  await expect(details).toHaveCSS('position', 'fixed');
  await expect(details).toContainText('Waiting for a model');
  expect(await composer.evaluate((node) => node.clientWidth)).toBe(width);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await page.setViewportSize({ width: 1200, height: 820 });
  await expect(details).toBeVisible();
});

test('phone navigation and details leave the full width for chat', async ({ page }) => {
  await page.goto('/?scenario=normal');
  for (const width of [320, 390, 760]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(page.locator('#sidebar')).toBeHidden();
    await expect(page.locator('.chat-main')).toHaveCSS('width', width + 'px');
    await page.locator('#open-navigation').click();
    await expect(page.locator('.sidebar-toggle')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#open-navigation')).toBeFocused();
    await page.locator('#open-details').click();
    await expect(page.getByRole('button', { name: 'Choose files' })).toBeVisible();
    if (width < 600) await expect(page.locator('#chat-details')).toHaveCSS('width', width + 'px');
    await page.locator('.details-close').click();
    await expect(page.locator('#open-details')).toBeFocused();
  }
});

test('loading status survives closing and reopening details @smoke', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-model-loading', 'true'));
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const toggle = page.locator('#open-details');
  await toggle.click();
  await expect(page.locator('.presence-caption')).toContainText('Getting ready');
  await toggle.click();
  await expect(page.locator('#chat-details')).toBeHidden();
  await toggle.click();
  await expect(page.locator('.presence-caption')).toContainText('Getting ready');
});

test('details show generation and cancellation and disappear in Settings', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?scenario=cancel');
  await page.locator('#open-details').click();
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep generating');
  await page.getByRole('button', { name: 'Send message' }).click();
  const status = page.locator('.assistant-presence');
  await expect(status).toHaveAttribute('data-state', 'generating');
  await expect(page.getByRole('region', { name: 'Response statistics' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop response' }).click();
  await expect(status).toHaveAttribute('data-state', 'stopped');
  await expect(status).toContainText('Stopped');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await expect(status).toHaveCount(0);
});

test('presence follows reasoning deltas through completion', async ({ page }) => {
  await page.goto('/?scenario=reasoning-stream');
  await page.locator('#open-details').click();
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Think, then answer');
  await page.getByRole('button', { name: 'Send message' }).click();
  const status = page.locator('.assistant-presence');
  await expect(status).toHaveAttribute('data-state', 'reasoning');
  await expect(page.locator('.presence-caption')).toContainText('Thinking…');
  await expect(page.locator('.typing-indicator')).toHaveText('Thinking');
  const firstToken = status.getByText('First token', { exact: true }).locator('..');
  await expect(firstToken).toContainText(/ms$/);
  const latency = await firstToken.innerText();
  await expect(status).toHaveAttribute('data-state', 'generating');
  await expect(page.locator('.typing-indicator')).toHaveText('Generating');
  await expect(status).toHaveAttribute('data-state', 'ready');
  expect(await firstToken.innerText()).toBe(latency);
  await expect(status).toContainText('Prefill1,000 t/s');
  await expect(status).toContainText('Processed31');
  await expect(status).toContainText('Cached146');
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('appearance persists, follows system changes only on request and keeps the temporary palette', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?scenario=normal');
  const root = page.locator('html');
  const appearance = page.getByRole('combobox', { name: 'Appearance' });
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await selectValue(appearance, 'system');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await selectValue(appearance, 'light');
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.reload();
  await expect(appearance).toHaveAttribute('title', 'Appearance · Light');
  const workspace = page.locator('.workspace');
  const normal = await workspace.evaluate((node) => getComputedStyle(node).backgroundImage);
  await page.getByRole('button', { name: 'Temporary', exact: true }).click();
  await expect(workspace).not.toHaveCSS('background-image', normal);
  await expect(root).toHaveCSS('color-scheme', 'light');
  await selectValue(appearance, 'dark');
  await expect(root).toHaveCSS('color-scheme', 'dark');
});
