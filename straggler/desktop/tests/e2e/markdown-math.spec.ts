import { expect, test } from '@playwright/test';
import { selectValue } from './select';

test('math is accessible, left aligned, copyable and safe; long code expands without changing source', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|csp/i.test(message.text())) errors.push(message.text());
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          Object.assign(window, { copiedMarkdown: value });
        },
      },
    });
    const code = Array.from(
      { length: 30 },
      (_, i) => `const value${i} = "line ${i}"; // comment`,
    ).join('\n');
    const now = Date.now();
    localStorage.setItem(
      'straggler-fixture-normal',
      JSON.stringify([
        {
          id: '20000000-0000-4000-8000-000000000001',
          title: 'Math and code',
          model: null,
          createdAt: now,
          updatedAt: now,
          messages: [
            {
              id: crypto.randomUUID(),
              role: 'user',
              content:
                'First\r\n**second\nthird**\r' +
                String.raw`Keep $20 literal; inline \(a_b + 1\) and code ` +
                '`\\(literal\\)`',
              reasoning: '',
              status: 'complete',
            },
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content:
                'First\nInline \\(x^2\\).\n\n$$\n\\frac{a}{b}\n$$\n\n\\[\\notARealCommand{x}\\]\n\n```javascript\n' +
                code +
                '\n```\n\n```math\n\\(literal fenced code\\)\n```',
              reasoning: '',
              status: 'complete',
            },
          ],
        },
      ]),
    );
  });
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Math and code', exact: true }).click();
  await expect(page.locator('.user .katex-mathml math')).toHaveCount(1);
  await expect(page.locator('.user .markdown')).toContainText('$20');
  await expect(page.locator('.user .markdown p > br')).toHaveCount(2);
  await expect(page.locator('.user .markdown strong > br')).toHaveCount(1);
  await expect(page.locator('.assistant .markdown p > br')).toHaveCount(0);
  await expect(page.locator('.user code')).toHaveText(String.raw`\(literal\)`);
  await expect(page.locator('.assistant .katex-mathml math')).toHaveCount(2);
  await expect(page.getByText('Couldn’t render this formula · showing the source')).toBeVisible();
  const block = page.locator('.assistant .math-block').first();
  expect(
    await block
      .locator('.katex-display')
      .evaluate((element) => getComputedStyle(element).textAlign),
  ).toBe('left');
  await block.hover();
  await block.getByRole('button', { name: 'Copy LaTeX' }).click();
  expect(
    await page.evaluate(() => (window as unknown as { copiedMarkdown: string }).copiedMarkdown),
  ).toBe(String.raw`\frac{a}{b}`);
  await expect(block.getByRole('status')).toHaveText('Copied');
  const code = page.locator('.code-block').first();
  await expect(code.locator('.code-header')).toContainText('javascript');
  await expect(code.locator('.hljs-keyword').first()).toHaveText('const');
  await expect(code.getByRole('button', { name: 'Show more' })).toBeVisible();
  await code.getByRole('button', { name: 'Show more' }).click();
  await expect(code.locator('pre')).not.toHaveClass('code-collapsed');
  await code.getByRole('button', { name: 'Copy code' }).click();
  expect(
    await page.evaluate(() => (window as unknown as { copiedMarkdown: string }).copiedMarkdown),
  ).toContain('const value29 = "line 29"; // comment');
  await code.getByRole('button', { name: 'Show less' }).click();
  await expect(page.locator('.code-block').last().locator('code')).toHaveText(
    String.raw`\(literal fenced code\)`,
  );
  expect(errors).toEqual([]);
});

for (const viewport of [
  { width: 760, height: 560 },
  { width: 1200, height: 820 },
  { width: 1440, height: 900 },
]) {
  test(`messages and reasoning align with the composer text at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      const paragraph =
        'An equation states that two expressions have the same value. Subtract the same number from both sides to keep them equal.';
      const cells = `|${' Column |'.repeat(28)}`;
      const table = `${cells}\n|${' --- |'.repeat(28)}\n${cells}`;
      const wideFormula = `${'x + '.repeat(80)}1`;
      const content = [
        paragraph,
        `- ${paragraph}`,
        `1. ${paragraph}`,
        `> ${paragraph}`,
        `${paragraph}\n\\[${wideFormula}\\]`,
        `\`\`\`text\n${'left = right; '.repeat(20)}\n\`\`\``,
        table,
        `$$\n${wideFormula}\n$$`,
      ].join('\n\n');
      localStorage.setItem(
        'straggler-fixture-ui-preferences',
        JSON.stringify({ sidebarCollapsed: false, presenceExpanded: false }),
      );
      localStorage.setItem(
        'straggler-fixture-normal',
        JSON.stringify([
          {
            id: '20000000-0000-4000-8000-000000000001',
            title: 'Response layout',
            model: null,
            createdAt: 1,
            updatedAt: 1,
            messages: [
              {
                id: '20000000-0000-4000-8000-000000000003',
                role: 'user',
                content: paragraph,
                status: 'complete',
              },
              {
                id: '20000000-0000-4000-8000-000000000002',
                role: 'assistant',
                content,
                reasoning: [paragraph, table].join('\n\n'),
                status: 'complete',
              },
            ],
          },
        ]),
      );
    });
    await page.goto('/?scenario=normal');
    await page.getByRole('button', { name: /^Choose model · / }).click();
    await page.getByRole('button', { name: 'Use model', exact: true }).click();
    if (page.viewportSize()!.width < 900) await page.locator('#open-navigation').click();
    await page.getByRole('button', { name: 'Response layout', exact: true }).click();
    const composer = page.getByRole('textbox', { name: 'Message', exact: true });
    const draft = 'Explain how subtracting the same number from both sides changes the equation.';
    await composer.fill(draft);
    await expect(composer.locator('p')).toHaveText(draft);
    const reasoning = page.locator('details.reasoning');

    async function checkLayout() {
      const layout = await page.locator('.chat-main').evaluate((chat) => {
        const editor = chat.querySelector('.composer .rich-composer-field')!;
        const editorBox = editor.getBoundingClientRect();
        const editorStyle = getComputedStyle(editor);
        const start = editorBox.left + parseFloat(editorStyle.paddingLeft);
        const end = editorBox.right - parseFloat(editorStyle.paddingRight);
        const transcript = chat.querySelector('.messages')!;
        const details = chat.querySelector<HTMLDetailsElement>('details.reasoning')!;
        const response = chat.querySelector('.assistant .markdown')!;
        const paragraphs = [...response.querySelectorAll(':scope > p')];
        const listsAndQuotes = [...response.querySelectorAll(':scope > :is(ul, ol, blockquote)')];
        const blocks = [...response.querySelectorAll('.code-block, table, .math-block')];
        const scrollable = [
          ...response.querySelectorAll('pre, table, .math-block > .math-content'),
        ];
        if (details.open) scrollable.push(details.querySelector('table')!);
        const fillsColumn = (element: Element) => {
          const box = element.getBoundingClientRect();
          return Math.abs(box.left - start) < 1 && Math.abs(box.right - end) < 1;
        };
        return {
          draftFillsColumn: fillsColumn(editor.querySelector('p')!),
          userMessageFillsColumn: fillsColumn(chat.querySelector('.user .markdown > p')!),
          reasoningFillsColumn: fillsColumn(details),
          fullWidthParagraphs: paragraphs.filter(fillsColumn).length,
          fullWidthListsAndQuotes: listsAndQuotes.filter(fillsColumn).length,
          fullWidthBlocks: blocks.filter(fillsColumn).length,
          localScrollers: scrollable.filter(
            (block) =>
              getComputedStyle(block).overflowX === 'auto' && block.scrollWidth > block.clientWidth,
          ).length,
          reasoningOpen: details.open,
          transcriptOverflow: transcript.scrollWidth - transcript.clientWidth,
        };
      });
      expect(layout).toMatchObject({
        draftFillsColumn: true,
        userMessageFillsColumn: true,
        reasoningFillsColumn: true,
        fullWidthParagraphs: 2,
        fullWidthListsAndQuotes: 3,
        fullWidthBlocks: 4,
        localScrollers: layout.reasoningOpen ? 5 : 4,
        transcriptOverflow: 0,
      });
    }

    await expect(reasoning).not.toHaveAttribute('open', '');
    await checkLayout();
    await reasoning.locator('summary').click();
    await expect(reasoning).toHaveAttribute('open', '');
    await checkLayout();

    if (viewport.width === 1440) {
      await page.setViewportSize({ width: 1920, height: 900 });
      await page.locator('#open-details').click();
      await expect(page.locator('#chat-details')).toBeVisible();
      await checkLayout();
      await selectValue(page.getByRole('combobox', { name: 'Appearance' }), 'light');
      await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
      await checkLayout();
      await page.locator('#open-details').click();
    }

    if (page.viewportSize()!.width < 900) await page.locator('#open-navigation').click();
    await page.getByRole('button', { name: 'Collapse sidebar', exact: true }).click();
    await checkLayout();
    await page.getByRole('button', { name: 'Expand assistant panel', exact: true }).click();
    await checkLayout();
    await page.getByRole('button', { name: 'Collapse assistant panel', exact: true }).click();
    await reasoning.locator('summary').click();
    await expect(reasoning).not.toHaveAttribute('open', '');
    await checkLayout();

    await page.getByRole('button', { name: 'Edit message', exact: true }).click();
    const edit = page.getByRole('textbox', { name: 'Edit message', exact: true });
    await expect(edit).toBeFocused();
    const unusedWidth = await edit.evaluate((field) => {
      const style = getComputedStyle(field);
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      return field.clientWidth - padding - field.querySelector('p')!.getBoundingClientRect().width;
    });
    expect(Math.abs(unusedWidth)).toBeLessThan(1);
  });
}
