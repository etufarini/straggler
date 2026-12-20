import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

type FrameGate = {
  callbacks: Map<number, FrameRequestCallback>;
  step(): void;
  restore(): void;
};
declare global {
  interface Window {
    streamFrameGate: FrameGate;
  }
}

async function prepare(page: Page, scenario: string) {
  await page.goto(`/?scenario=${scenario}`);
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await expect(page.locator('.local-badge')).toHaveText('Ready');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A streamed answer');
  await page.evaluate(() => {
    const originalRequest = window.requestAnimationFrame;
    const originalCancel = window.cancelAnimationFrame;
    const callbacks = new Map<number, FrameRequestCallback>();
    let handle = 1_000_000;
    // Hold paint callbacks, as happens in a hidden WebView. IPC and persistence
    // still run, letting these checks exercise terminal snapshots independently.
    window.requestAnimationFrame = (callback) => {
      callbacks.set(++handle, callback);
      return handle;
    };
    window.cancelAnimationFrame = (id) => {
      if (!callbacks.delete(id)) originalCancel.call(window, id);
    };
    window.streamFrameGate = {
      callbacks,
      step() {
        const pending = [...callbacks.values()];
        callbacks.clear();
        for (const callback of pending) callback(performance.now());
      },
      restore() {
        callbacks.clear();
        window.requestAnimationFrame = originalRequest;
        window.cancelAnimationFrame = originalCancel;
      },
    };
    if (new URLSearchParams(location.search).get('scenario') === 'burst-stream')
      localStorage.setItem('straggler-fixture-response-paused', '1');
    document.querySelector<HTMLFormElement>('.composer')!.requestSubmit();
  });
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('straggler-fixture-request')))
    .not.toBeNull();
}

test('a burst of deltas paints together and the final snapshot cancels queued paints @smoke', async ({
  page,
}) => {
  await prepare(page, 'burst-stream');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('straggler-fixture-burst-emitted')))
    .toBe('1');
  await expect(page.locator('.message.assistant .markdown')).toBeEmpty();
  // Hundreds of deltas must leave only a bounded set of pending frame callbacks.
  expect(await page.evaluate(() => window.streamFrameGate.callbacks.size)).toBeLessThanOrEqual(3);
  await page.evaluate(() => window.streamFrameGate.step());
  await expect(page.locator('.message.assistant .markdown strong')).toHaveCount(80);
  await expect(page.locator('.message.assistant .markdown p').last()).toHaveText(
    'A local answer with caffè ☕.',
  );
  // Keep advancing the held clock while the message layout catches up.
  await expect
    .poll(async () => {
      await page.evaluate(() => window.streamFrameGate.step());
      return page
        .locator('.messages')
        .evaluate((element) =>
          Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop),
        );
    })
    .toBeLessThan(2);
  await page.locator('.messages').press('Home');
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-response-paused');
  });
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await page.evaluate(() => window.streamFrameGate.step());
  await expect(page.locator('.assistant-presence')).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('.message.assistant .markdown strong')).toHaveCount(80);
  expect(await page.locator('.messages').evaluate((element) => element.scrollTop)).toBe(0);
  await page.evaluate(() => window.streamFrameGate.restore());
  await page.reload();
  await page.getByRole('button', { name: 'A streamed answer', exact: true }).click();
  await expect(page.locator('.message.assistant .markdown strong')).toHaveCount(80);
});

async function startReasoningStream(page: Page, initialStep = 0) {
  await page.goto('/?scenario=reasoning-stream');
  const advanceStream = (step: number) =>
    page.evaluate(
      (next) => localStorage.setItem('straggler-fixture-reasoning-step', String(next)),
      step,
    );
  await advanceStream(initialStep);
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Think, then answer');
  await page.getByRole('button', { name: 'Send message' }).click();

  const viewport = page.locator('.messages');
  return {
    viewport,
    answer: viewport.locator('.message.assistant .markdown'),
    advanceStream,
    scrollTop: () => viewport.evaluate((element) => element.scrollTop),
    distanceToBottom: () =>
      viewport.evaluate(
        (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
      ),
    afterPaint: () =>
      page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      ),
  };
}

test('opening live reasoning keeps the reading position until the reader returns to the bottom', async ({
  page,
}) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page);
  const reasoning = viewport.locator('.message.assistant details.reasoning');
  const firstParagraph = reasoning.getByText('Example reasoning text.', { exact: true });
  await reasoning.locator('summary').press('Space');
  await expect(firstParagraph).toBeInViewport();
  const openingPosition = await scrollTop();
  await advanceStream(1);
  await expect(reasoning.getByText('This is the last reasoning paragraph.')).toBeAttached();
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(openingPosition);
  await expect(firstParagraph).toBeInViewport();

  // Reading within the normal follow threshold must stay paused too.
  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight - element.clientHeight - 60;
  });
  await afterPaint();
  const positionNearBottom = await scrollTop();
  await advanceStream(2);
  await expect(answer).toContainText('A local answer.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(positionNearBottom);

  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await afterPaint();
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await advanceStream(4);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('closing live reasoning resumes following the answer', async ({ page }) => {
  const { viewport, answer, advanceStream, distanceToBottom } = await startReasoningStream(page);
  const reasoning = viewport.locator('.message.assistant details.reasoning');
  const summary = reasoning.locator('summary');
  await summary.press('Space');
  await expect(reasoning).toHaveAttribute('open', '');

  await advanceStream(2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeGreaterThan(120);
  await summary.press('Space');
  await expect(reasoning).not.toHaveAttribute('open', '');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await advanceStream(4);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('closing reasoning after scrolling up preserves manual reading', async ({ page }) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page);
  const reasoning = viewport.locator('details.reasoning');
  await reasoning.locator('summary').press('Space');
  await expect(reasoning).toHaveAttribute('open', '');
  await advanceStream(2);
  await expect(answer).toContainText('The opening answer fills the viewport.');

  await viewport.hover();
  const downwardDistance = 100;
  const upwardDistance = 48;
  const lowerPosition = (await scrollTop()) + downwardDistance;
  // Wheel input can resolve before the browser finishes moving the viewport.
  await page.mouse.wheel(0, downwardDistance);
  await expect.poll(scrollTop).toBeCloseTo(lowerPosition, 0);
  await page.mouse.wheel(0, -upwardDistance);
  await expect.poll(scrollTop).toBeCloseTo(lowerPosition - upwardDistance, 0);
  // The wheel leaves keyboard focus on the summary. Close without moving to it.
  await page.keyboard.press('Space');
  await expect(reasoning).not.toHaveAttribute('open', '');
  await afterPaint();
  expect(await distanceToBottom()).toBeGreaterThan(120);
  const readingPosition = await scrollTop();

  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(readingPosition);
});

test('the next streamed block stays at the bottom on its first frame', async ({ page }) => {
  const { viewport, answer, advanceStream, distanceToBottom } = await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);

  const firstFrameGap = await viewport.evaluate((element) => {
    return new Promise<number>((resolve) => {
      // Sample the layout before another animation frame can catch up.
      const observer = new ResizeObserver(() => {
        if (!element.textContent?.includes('The next answer block has arrived.')) return;
        observer.disconnect();
        resolve(element.scrollHeight - element.clientHeight - element.scrollTop);
      });
      observer.observe(element.querySelector('.message-column')!);
      localStorage.setItem('straggler-fixture-reasoning-step', '3');
    });
  });
  expect(firstFrameGap).toBeLessThan(2);

  await advanceStream(4);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
  await expect.poll(distanceToBottom).toBeLessThan(2);
});

test('shrinking the viewport follows the answer before the next block arrives', async ({
  page,
}) => {
  const { answer, distanceToBottom } = await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);

  await page.setViewportSize({ width: 1200, height: 680 });
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect(answer).not.toContainText('The next answer block has arrived.');
});

test('a transient viewport resize keeps following the answer without user scrolling', async ({
  page,
}) => {
  const { viewport, answer, advanceStream, distanceToBottom, scrollTop } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect.poll(scrollTop).toBeGreaterThan(120);

  for (const heightChange of [0, 16]) {
    const resize = await viewport.evaluate((element, heightChange) => {
      const height = element.clientHeight;
      const previousTop = element.scrollTop;
      // The browser can clamp the offset and restore the original size before
      // delivering the scroll event or notifying ResizeObserver.
      element.style.minHeight = `${height + 80}px`;
      const clampedTop = element.scrollTop;
      if (heightChange) element.style.minHeight = `${height + heightChange}px`;
      else element.style.removeProperty('min-height');
      return { previousTop, clampedTop, height, finalHeight: element.clientHeight };
    }, heightChange);
    expect(resize.clampedTop).toBeLessThan(resize.previousTop);
    expect(resize.finalHeight - resize.height).toBe(heightChange);
    await expect.poll(distanceToBottom).toBeLessThan(2);
  }
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await advanceStream(4);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('a completed answer lets the browser reveal earlier controls without a wheel event', async ({
  page,
}) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await advanceStream(4);
  await expect(answer).toContainText('This is the last answer paragraph.');
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect.poll(scrollTop).toBeGreaterThan(120);
  await viewport
    .locator('.message')
    .first()
    .evaluate((message) => message.scrollIntoView());
  await afterPaint();
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
  expect(await distanceToBottom()).toBeGreaterThan(120);
});

test('a small upward scroll pauses following a live answer until returning to the bottom', async ({
  page,
}) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect.poll(scrollTop).toBeGreaterThan(120);

  await viewport.hover();
  await page.mouse.wheel(0, -48);
  await expect.poll(distanceToBottom).toBeGreaterThan(1);
  await afterPaint();
  expect(await distanceToBottom()).toBeLessThan(120);
  const readingPosition = await scrollTop();
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(readingPosition);

  await viewport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await afterPaint();
  await advanceStream(4);
  await expect(answer).toContainText('This is the last answer paragraph.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('an upward wheel gesture pauses following during a layout change', async ({ page }) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect.poll(scrollTop).toBeGreaterThan(120);
  await viewport.evaluate((element) => {
    const height = element.clientHeight;
    element.addEventListener(
      'wheel',
      () => {
        element.style.minHeight = `${height + 16}px`;
      },
      { once: true, passive: true },
    );
  });
  await viewport.hover();
  await page.mouse.wheel(0, -48);
  await expect.poll(distanceToBottom).toBeGreaterThan(1);
  await afterPaint();
  const readingPosition = await scrollTop();
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(readingPosition);
  await advanceStream(4);
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
});

test('scrollbar navigation pauses following during a layout change', async ({ page }) => {
  const { viewport, answer, advanceStream, scrollTop, distanceToBottom, afterPaint } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await page.addStyleTag({ content: '.messages::-webkit-scrollbar { width: 14px; }' });
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await viewport.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const clientEdge = bounds.left + element.clientLeft + element.clientWidth;
    if (bounds.right <= clientEdge) throw new Error('Expected space for the vertical scrollbar.');
    element.addEventListener(
      'pointerdown',
      () => {
        // Model the thumb movement and a resize arriving before the same scroll event.
        element.style.minHeight = `${element.clientHeight + 16}px`;
        element.scrollTop -= 48;
      },
      { once: true },
    );
    element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerType: 'mouse',
        isPrimary: true,
        clientX: (clientEdge + bounds.right) / 2,
      }),
    );
  });
  await afterPaint();
  await expect.poll(distanceToBottom).toBeGreaterThan(1);
  const readingPosition = await scrollTop();
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(readingPosition);
});

test('Jump to latest keeps its background opaque on hover', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { viewport, answer, distanceToBottom, scrollTop } = await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await viewport.press('Home');
  await expect.poll(scrollTop).toBeLessThan(1);

  const jump = page.getByRole('button', { name: 'Jump to latest' });
  const backgroundAlpha = () =>
    jump.evaluate((button) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.fillStyle = getComputedStyle(button).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return context.getImageData(0, 0, 1, 1).data[3];
    });

  await expect(jump).toBeVisible();
  const messages = await viewport.boundingBox();
  expect((await jump.boundingBox())!.y).toBeGreaterThanOrEqual(messages!.y + messages!.height);
  expect(await backgroundAlpha()).toBe(255);
  await jump.hover();
  await expect.poll(backgroundAlpha).toBe(255);
});

test('Jump to latest restores following from the keyboard @platform', async ({ page }) => {
  const { viewport, answer, advanceStream, distanceToBottom, scrollTop, afterPaint } =
    await startReasoningStream(page, 2);
  await expect(answer).toContainText('The opening answer fills the viewport.');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await expect(jump).toBeHidden();

  await viewport.press('Home');
  await expect.poll(scrollTop).toBeLessThan(1);
  await expect(jump).toBeVisible();
  const readingPosition = await scrollTop();
  await advanceStream(3);
  await expect(answer).toContainText('The next answer block has arrived.');
  await afterPaint();
  expect(await scrollTop()).toBeCloseTo(readingPosition);

  await jump.press('Enter');
  await expect.poll(distanceToBottom).toBeLessThan(2);
  await expect(jump).toBeHidden();
  await expect(viewport).toBeFocused();

  await advanceStream(4);
  await expect(answer).toContainText('This is the last answer paragraph.');
  await expect(page.locator('.typing-indicator')).toHaveCount(0);
  await expect.poll(distanceToBottom).toBeLessThan(2);
});

test('stopping before the next paint preserves and saves partial text', async ({ page }) => {
  await prepare(page, 'cancel');
  await expect(page.locator('.message.assistant .markdown')).toBeEmpty();
  await page
    .getByRole('button', { name: 'Stop response' })
    .evaluate((button) => (button as HTMLButtonElement).click());
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await expect(page.locator('.message.assistant .markdown strong')).toHaveText('local');
  await page.evaluate(() => window.streamFrameGate.step());
  await expect(page.locator('.assistant-presence')).toHaveAttribute('data-state', 'stopped');
  await page.evaluate(() => window.streamFrameGate.restore());
  await page.reload();
  await page.getByRole('button', { name: 'A streamed answer', exact: true }).click();
  await expect(page.locator('.message.assistant .markdown strong')).toHaveText('local');
  await expect(page.locator('.message-status')).toHaveText('Response stopped');
});
