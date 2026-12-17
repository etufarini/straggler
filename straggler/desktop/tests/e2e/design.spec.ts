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
  await settingsSection(page, 'Model files');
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
  const effort = page.getByRole('group', { name: 'Reasoning effort' });
  await expect(effort.getByRole('radio')).toHaveCount(2);
  await expect(effort.getByRole('radio', { name: 'Minimal', exact: true })).toBeVisible();
  await expect(effort.getByRole('radio', { name: 'Xhigh', exact: true })).toBeVisible();
  await effort.getByRole('radio', { name: 'Xhigh', exact: true }).check();
  await expect(page.getByRole('radio', { name: 'On', exact: true })).toBeChecked();
  await expect(reasoning).toHaveAccessibleDescription('On · Xhigh');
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

test('presence rail overlays narrow chat, remembers preference and keeps status text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 720 });
  await page.goto('/?scenario=normal');
  const expand = page.getByRole('button', { name: 'Expand assistant panel' });
  await expect(expand).toBeVisible();
  await expect(page.locator('.presence')).toHaveCSS('width', '60px');
  const orb = page.locator('.presence-stage .flat-orb');
  await expect(orb).toHaveCSS('width', '48px');
  await expect(page.locator('.presence-rail-status')).toHaveText('Offline');
  const composerWidth = await page
    .locator('.composer')
    .evaluate((element) => element.getBoundingClientRect().width);
  await expand.click();
  await expect(page.getByRole('button', { name: 'Collapse assistant panel' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(page.locator('.presence')).toHaveCSS('position', 'absolute');
  await expect(orb).toHaveCSS('width', '224px');
  expect(
    await page.locator('.composer').evaluate((element) => element.getBoundingClientRect().width),
  ).toBe(composerWidth);
  await page.keyboard.press('Escape');
  await expect(expand).toBeFocused();
  await page.reload();
  await expect(expand).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 820 });
  await expect(expand).toBeVisible();
  await expand.click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Collapse assistant panel' })).toBeVisible();
  await expect(page.locator('.presence-stage')).toHaveAttribute('aria-hidden', 'true');
});

test('loading orb stays centered when the assistant panel is collapsed and reopened @smoke', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-model-loading', 'true'));
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const orb = page.locator('.presence-stage .flat-orb');
  await expect(orb).toHaveAttribute('data-state', 'loading');

  await page.getByRole('button', { name: 'Collapse assistant panel' }).click();
  await expect(orb).toHaveCSS('width', '48px');
  await page.getByRole('button', { name: 'Expand assistant panel' }).click();
  await expect(orb).toHaveCSS('width', '224px');

  const ball = orb.locator('.fo-ball');
  await expect(ball).toHaveCSS('animation-name', 'fo-breathe');
  await expect(ball).toHaveCSS('animation-play-state', 'running');
  // Check layout coordinates so centering cannot depend on the animated transform.
  const { horizontalOffset, verticalOffset } = await ball.evaluate((element: HTMLElement) => {
    const layer = element.offsetParent!;
    return {
      horizontalOffset: element.offsetLeft + element.offsetWidth / 2 - layer.clientWidth / 2,
      verticalOffset: element.offsetTop + element.offsetHeight / 2 - layer.clientHeight * 0.44,
    };
  });
  expect(Math.abs(horizontalOffset)).toBeLessThan(1);
  expect(Math.abs(verticalOffset)).toBeLessThan(1);
});

test('reduced-motion presence holds a still and removes the renderer in Settings', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?scenario=cancel');
  const orb = page.locator('.presence-stage .flat-orb');
  const sphere = orb.locator('.fo-spin-front');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep generating');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(orb).toHaveAttribute('data-state', 'generating');
  await expect(sphere).toHaveCSS('animation-name', 'none');
  await expect(orb.locator('.fo-waves')).toBeVisible();
  expect(await orb.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(sphere).toHaveCSS('animation-play-state', 'running');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(sphere).toHaveCSS('animation-play-state', 'paused');
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(sphere).toHaveCSS('animation-play-state', 'running');
  await page.getByRole('button', { name: 'Stop response' }).click();
  await expect(orb).toHaveAttribute('data-state', 'stopped');
  await expect(sphere).toHaveCSS('animation-play-state', 'paused');
  await expect(page.locator('.presence-caption')).toContainText('Stopped');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await expect(orb).toHaveCount(0);
});

test('presence follows reasoning deltas through completion', async ({ page }) => {
  await page.goto('/?scenario=reasoning-stream');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Think, then answer');
  await page.getByRole('button', { name: 'Send message' }).click();
  const orb = page.locator('.presence-stage .flat-orb');
  await expect(orb).toHaveAttribute('data-state', 'reasoning');
  await expect(orb.locator('.fo-scan')).toBeVisible();
  await expect(page.locator('.presence-caption')).toContainText('Thinking…');
  await expect(page.locator('.typing-indicator')).toHaveText('Thinking');
  await expect(orb).toHaveAttribute('data-state', 'generating');
  await expect(page.locator('.typing-indicator')).toHaveText('Generating');
  await expect(orb).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('renderer freezes time and holds state and size during a visibility pause', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const modulePath = '/src/features/presence/renderers/OrbRenderer.ts';
    const { OrbRenderer } = await import(modulePath);
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;width:224px;height:224px;left:0;top:0';
    document.body.append(host);
    const renderer = new OrbRenderer(host);
    const refresh = () => new Promise(requestAnimationFrame);
    try {
      renderer.setState('generating');
      const orb = host.querySelector<HTMLElement>('.flat-orb')!;
      const sphere = orb.querySelector('.fo-spin-front')!;
      const clock = sphere.getAnimations()[0];
      await clock.ready;
      await refresh();
      renderer.setPaused(true);
      await clock.ready;
      const before = clock.currentTime;
      renderer.setPaused(true);
      renderer.setState('reasoning');
      renderer.resize(202);
      await refresh();
      await refresh();
      const paused = {
        time: clock.currentTime,
        state: orb.dataset.state,
        width: orb.clientWidth,
        running: orb
          .getAnimations({ subtree: true })
          .some((animation) => animation.playState === 'running'),
      };
      renderer.setPaused(false);
      const resumed = {
        state: orb.dataset.state,
        width: orb.clientWidth,
        running: sphere.getAnimations()[0].playState === 'running',
      };
      renderer.destroy();
      return { before, paused, resumed, destroyed: !orb.isConnected };
    } finally {
      renderer.destroy();
      host.remove();
    }
  });
  expect(typeof result.before).toBe('number');
  expect(result.paused).toEqual({
    time: result.before,
    state: 'generating',
    width: 224,
    running: false,
  });
  expect(result.resumed).toEqual({ state: 'reasoning', width: 202, running: true });
  expect(result.destroyed).toBe(true);
});

test('ready presence settles and restarts for the next response', async ({ page }) => {
  await page.goto('/?scenario=cancel');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  const orb = page.locator('.presence-stage .flat-orb');
  await expect(orb).toHaveAttribute('data-state', 'ready');
  await orb.locator('.fo-spin-front').evaluate((element) => {
    const [clock] = element.getAnimations();
    if (!clock || clock.effect?.getTiming().duration !== 14000)
      throw new Error('Ready orb must have a 14-second rest clock.');
    clock.finish();
  });
  await expect(orb).toHaveClass(/is-resting/);
  await expect(orb.locator('.fo-arc').first()).toHaveCSS('animation-play-state', 'paused');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Resume the orb');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(orb).toHaveAttribute('data-state', 'generating');
  await expect(orb.locator('.fo-spin-front')).toHaveCSS('animation-play-state', 'running');
});
