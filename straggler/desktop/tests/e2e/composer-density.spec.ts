import { expect, test, type Page } from '@playwright/test';

const projectId = '10000000-0000-4000-8000-000000000001';
const chatId = '20000000-0000-4000-8000-000000000001';

async function prepare(page: Page, web: string, reasoning: boolean) {
  const scenario = web === 'missing' ? 'web-no-key' : 'web-normal';
  await page.addInitScript(
    ({ scenario, reasoning, projectId, chatId }) => {
      localStorage.setItem(
        'straggler-fixture-ui-preferences',
        JSON.stringify({
          sidebarCollapsed: false,
          presenceExpanded: false,
          webSearchNoticeSeen: true,
          webSearchEnabled: false,
          webSearchProvider: 'mock',
        }),
      );
      localStorage.setItem(
        `straggler-fixture-projects-${scenario}`,
        JSON.stringify([
          {
            id: projectId,
            name: 'Composer layout project',
            description: '',
            instructions: 'Use project instructions.',
            starred: true,
            archived: false,
            createdAt: 1,
            updatedAt: 1,
            files: [],
          },
        ]),
      );
      localStorage.setItem(
        `straggler-fixture-${scenario}`,
        JSON.stringify([
          {
            id: chatId,
            title: 'Project composer',
            projectId,
            createdAt: 1,
            updatedAt: 1,
            messages: [],
            options: { systemPrompt: null, reasoning: reasoning ? 'on' : 'auto', effort: 'auto' },
          },
        ]),
      );
    },
    { scenario, reasoning, projectId, chatId },
  );
  await page.goto(`/?scenario=${scenario}`);
  if (page.viewportSize()!.width < 900) await page.locator('#open-navigation').click();
  await page
    .getByRole('button', { name: 'Project composer in Composer layout project', exact: true })
    .click();
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await expect(page.locator('.local-badge')).toHaveText('Ready');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Check composer controls');
  if (web === 'on') await page.getByRole('button', { name: 'Web search', exact: true }).click();
}

async function inspectControls(page: Page) {
  for (const selector of ['.attach-chip', '.reasoning-menu .composer-chip', '.message-options'])
    await expect(page.locator('.composer-footer ' + selector)).toHaveCSS('height', '30px');
  const controls = page.locator('.composer-footer .composer-chip, .composer-footer .send-button');
  await expect(controls).toHaveCount(8);
  for (const control of await controls.all()) {
    await expect(control).toHaveAccessibleName(/\S/);
  }
  // Read geometry in one browser snapshot so the resize sweep does not spend
  // its timeout on a separate protocol round trip for every measurement.
  await expect
    .poll(() =>
      page.locator('.composer').evaluate((form) => {
        const bounds = form.getBoundingClientRect();
        const boxes = [
          ...form.querySelectorAll(
            '.composer-footer .composer-chip, .composer-footer .send-button',
          ),
        ].map((node) => node.getBoundingClientRect());
        const group = form.querySelector('.message-options')!;
        const row = group.getBoundingClientRect();
        const outside =
          [...group.querySelectorAll('.composer-chip')].some((chip) => {
            const box = chip.getBoundingClientRect();
            return box.top < row.top + 3 || box.bottom > row.bottom - 3;
          }) ||
          boxes.some(
            (box) =>
              box.left < bounds.left ||
              box.right > bounds.right ||
              box.top < bounds.top ||
              box.bottom > bounds.bottom,
          );
        const overlaps = boxes.some((a, index) =>
          boxes
            .slice(index + 1)
            .some(
              (b) =>
                Math.min(a.right, b.right) > Math.max(a.left, b.left) &&
                Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top),
            ),
        );
        const tooSmall = boxes
          .filter((box) => box.width < 24 || box.height < 24)
          .map((box) => ({ width: box.width, height: box.height }));
        return { count: boxes.length, tooSmall, outside, overlaps };
      }),
    )
    .toEqual({ count: 8, tooSmall: [], outside: false, overlaps: false });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await expect(send).toBeEnabled();
  await expect(send).toBeInViewport();
}

// Cover compact/tall windows, both sides of the overlay boundary and a wide
// desktop. Web-key availability and reasoning vary without multiplying every case.
for (const { width, height, web, reasoning } of [
  { width: 760, height: 560, web: 'off', reasoning: false },
  { width: 820, height: 820, web: 'missing', reasoning: true },
  { width: 1024, height: 560, web: 'on', reasoning: true },
  { width: 1100, height: 820, web: 'off', reasoning: true },
  { width: 1101, height: 820, web: 'missing', reasoning: false },
  { width: 1440, height: 820, web: 'on', reasoning: true },
]) {
  test(`composer ${width}x${height}, web ${web}, reasoning ${reasoning}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await prepare(page, web, reasoning);
    for (const sidebar of width < 900 ? ['drawer'] : ['normal', 'compact']) {
      if (sidebar === 'compact')
        await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
      await inspectControls(page);
      await page.getByRole('button', { name: 'Send message', exact: true }).click({ trial: true });
      await page.getByRole('button', { name: 'Expand assistant panel', exact: true }).click();
      // At <=1100px the panel intentionally overlays chat.
      if (width > 1100) {
        await inspectControls(page);
        await page
          .getByRole('button', { name: 'Send message', exact: true })
          .click({ trial: true });
      }
      await page.getByRole('button', { name: 'Collapse assistant panel', exact: true }).click();
      await page.getByRole('button', { name: 'Send message', exact: true }).click({ trial: true });
    }
    for (const label of [
      'System prompt',
      'Reasoning',
      'Context',
      'Tools',
      ...(web === 'missing' ? ['Web search'] : []),
    ]) {
      await page.getByRole('button', { name: label, exact: true }).click();
      const popover = page.getByRole('dialog', { name: label, exact: true });
      await expect(popover).toBeVisible();
      const form = (await page.locator('.composer').boundingBox())!;
      const box = (await popover.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(form.x);
      expect(box.x + box.width).toBeLessThanOrEqual(form.x + form.width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      await page.keyboard.press('Escape');
    }
  });
}

async function resizeComposer(page: Page, width: number) {
  const composer = page.locator('.composer');
  await composer.evaluate((form, width) => {
    form.style.width = `${width}px`;
  }, width);
  await expect
    .poll(() => composer.evaluate((form) => Math.round(form.getBoundingClientRect().width)))
    .toBe(width);
  await page.evaluate(() => new Promise(requestAnimationFrame));
}

test('all four densities follow measured space with hysteresis and accessible active icons @smoke', async ({
  page,
}) => {
  // Leave room for the forced full-density width alongside the desktop sidebars.
  await page.setViewportSize({ width: 1680, height: 820 });
  await prepare(page, 'on', true);
  const composer = page.locator('.composer');
  const { fullWidth, compactWidth, iconWidth, fullWithHint, narrowLimit } = await composer.evaluate(
    async (form) => {
      await document.fonts.ready;
      const footer = form.querySelector('.composer-footer')!;
      const tools = form.querySelector('.composer-tools')!;
      const send = form.querySelector('.composer-send')!;
      const formWidth = form.getBoundingClientRect().width;
      const style = getComputedStyle(footer);
      const overhead =
        formWidth -
        footer.clientWidth +
        parseFloat(style.paddingLeft) +
        parseFloat(style.paddingRight) +
        parseFloat(style.columnGap);
      const original = form.getAttribute('data-density')!;
      const originalNarrow = form.getAttribute('data-narrow')!;
      function requiredWidth(density: string) {
        form.setAttribute('data-density', density);
        return Math.ceil(
          tools.getBoundingClientRect().width + send.getBoundingClientRect().width + overhead,
        );
      }
      form.setAttribute('data-narrow', 'true');
      const [fullWidth, compactWidth, iconWidth] = ['full', 'compact', 'icon'].map(requiredWidth);
      form.setAttribute('data-narrow', 'false');
      const fullWithHint = requiredWidth('full');
      form.setAttribute('data-density', original);
      form.setAttribute('data-narrow', originalNarrow);
      // The hint hides at a client width of 900px. The test resizes the border box.
      const narrowLimit = 900 + Math.round(formWidth - form.clientWidth);
      return { fullWidth, compactWidth, iconWidth, fullWithHint, narrowLimit };
    },
  );
  // Widening the composer can reveal the keyboard hint and raise its minimum width.
  const widthWithRoomForFull = Math.max(fullWidth, fullWithHint) + 32;
  const hysteresisProbe = 8;
  const narrowTransitionWidth = fullWidth - 2;
  // Measure the full-to-compact threshold with the hint in the same state at both probe widths.
  const transitionWidth =
    narrowTransitionWidth + hysteresisProbe <= narrowLimit
      ? narrowTransitionWidth
      : fullWithHint - 2;
  for (const [width, density] of [
    [widthWithRoomForFull, 'full'],
    [transitionWidth, 'compact'],
    [compactWidth - 2, 'icon'],
    [iconWidth - 2, 'wrap'],
    [160, 'wrap'],
  ] as const) {
    await resizeComposer(page, width);
    await expect(composer).toHaveAttribute('data-density', density);
    await inspectControls(page);
  }
  for (const name of ['Reasoning', 'Web search']) {
    const chip = page.getByRole('button', { name, exact: true });
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(chip).toHaveAttribute('title', /\S/);
  }
  const options = page.getByRole('button', { name: 'More message options' });
  await options.click();
  await expect(page.getByRole('button', { name: 'Tools', exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Web search', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await options.click();
  await expect(page.getByRole('button', { name: 'Tools', exact: true })).toBeVisible();
  const compactReasoning = page
    .getByRole('button', { name: 'Reasoning', exact: true })
    .locator('.reasoning-compact-state');
  await expect(compactReasoning).toBeVisible();
  await expect(compactReasoning).toHaveText('On');
  await resizeComposer(page, transitionWidth);
  await expect(composer).toHaveAttribute('data-density', 'compact');
  await resizeComposer(page, transitionWidth + hysteresisProbe);
  await expect(composer).toHaveAttribute('data-density', 'compact');
  await resizeComposer(page, widthWithRoomForFull);
  await expect(composer).toHaveAttribute('data-density', 'full');
});

test('overlay protects covered controls and restores focus on Escape, button and outside click', async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await prepare(page, 'on', true);
  const message = page.getByRole('textbox', { name: 'Message', exact: true });
  await message.focus();
  for (const close of ['Escape', 'button', 'outside']) {
    await page.getByRole('button', { name: 'Expand assistant panel', exact: true }).click();
    await expect(page.locator('.chat-main')).toHaveJSProperty('inert', true);
    for (let index = 0; index < 12; index++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('.chat-main'))).toBe(
        false,
      );
    }
    if (close === 'Escape') await page.keyboard.press('Escape');
    else if (close === 'button')
      await page.getByRole('button', { name: 'Collapse assistant panel', exact: true }).click();
    else await page.locator('.panel-backdrop').click({ position: { x: 10, y: 30 } });
    await expect(page.locator('.chat-main')).toHaveJSProperty('inert', false);
    await expect(message).toBeFocused();
    await page.getByRole('button', { name: 'Send message', exact: true }).click({ trial: true });
  }
});
