import { test, expect } from '@playwright/test';
import { selectValue } from './select';

test('Bot authoring, local context gate, source navigation and full rebuild', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await expect(page.locator('.bot-grid button')).toHaveCount(6);
  await page.locator('.bot-card').filter({ hasText: 'Second Brain' }).click();
  const title = page.getByRole('textbox', { name: 'Bot name' });
  await expect(title).toHaveValue('Second Brain');
  await title.fill('Library');
  await button('Choose folder').click();
  await button('Launch model').click();
  await page.getByRole('tab', { name: 'Overview' }).press('End');
  await expect(page.getByRole('tab', { name: 'Advanced' })).toBeFocused();
  await button('Reasoning').click();
  await page.locator('.reasoning-menu .segmented label').filter({ hasText: 'High' }).click();
  await button('Close reasoning').click();
  await expect(button('Reasoning')).toContainText('High');
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(title).toHaveValue('Library');
  const sample = page.getByRole('combobox', { name: 'Sample file', exact: true });
  await expect(sample).toHaveText('Board.md');
  await selectValue(sample, 'Driver');
  await button('Try on one file').click();
  await expect(page.getByText('Fixture result for Driver')).toBeVisible();
  await selectValue(sample, 'Board');
  await button('Try on one file').click();
  await expect(page.getByText('Fixture result for Board')).toBeVisible();
  await button('Save bot').click();
  await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible();
  await button('Run').click();
  await expect(button('Overview')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.report-summary h3')).toHaveText([
    'Summary',
    'Key findings (2)',
    'Possible conflicts (1)',
  ]);
  await expect(page.locator('.report-coverage')).toContainText('2 cited files');
  await page.locator('.report-summary summary').first().click();
  await page.locator('.report-summary').getByRole('button', { name: 'Board.md' }).click();
  await expect(page.locator('.bot-detail')).toContainText('Fixture result for Board');
  await button('Overview').click();
  await button('Run again on all files').click();
  await button('Run again').click();
  await expect(page.locator('.bot-progress')).toContainText('Analyzing Board.md · Part 1 of 2');
  await expect(page.getByText('Rebuilding results. Waiting for the first file…')).toBeVisible();
  await expect(page.locator('.topic-browser')).toHaveCount(0);
  await expect(page.locator('.bot-progress')).toContainText('Reprocessing all files · 1 / 3');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('.bot-filters strong')).toHaveText('2 files');
  await expect(page.locator('.topic-choice')).toHaveCount(2);
  await expect(page.getByText('3 files reprocessed', { exact: false }).first()).toBeVisible();

  await button('Explore').click();
  await expect(page.locator('.topic-choice')).toHaveCount(2);
  await expect(button('Hardware · 2 files')).toBeVisible();
  await expect(button('Software · 2 files')).toBeVisible();
});

test('Second Brain keeps linked results in sync across topic filters and tag merges', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await page.locator('.bot-card').filter({ hasText: 'Second Brain' }).click();
  await button('Choose folder').click();
  await button('Launch model').click();
  await button('Save bot').click();
  await button('Run').click();
  const nav = page.locator('.bot-switch');
  const initial = await nav.boundingBox();
  await button('Explore').click();
  await expect(button('List')).toHaveCount(0);
  await button('Hardware · 2 files').press('Enter');
  await button('Software · 1 file').click();
  await expect(page.locator('.bot-detail')).toHaveCount(0);

  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText('Driver.md');
  await button('Overview').click();
  await expect(page.locator('.bot-counts')).toHaveCount(0);
  expect(await nav.boundingBox()).toEqual(initial);
  await button('Explore').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  expect(await nav.boundingBox()).toEqual(initial);

  await page.keyboard.press('Escape');
  await expect(button('Software · 1 file')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(button('Hardware · 2 files')).toBeVisible();

  const workspace = page.locator('.bot-explore');
  const before = await workspace.boundingBox();
  await button('Topics').click();
  await expect(page.locator('.bot-list')).toBeVisible();
  const result = page.locator('.bot-text').first();
  await expect(result).toHaveCSS('font-weight', '400');
  await expect(result).toHaveCSS('line-height', '22px');
  expect(await workspace.boundingBox()).toEqual(before);
  await button('Topics').click();
  await expect(page.locator('tbody tr')).toHaveCount(3);

  expect(await workspace.boundingBox()).toEqual(before);
  const search = page.getByRole('searchbox', { name: 'Search files and results' });
  await search.fill('Board.md');
  await expect(button('Hardware · 1 file')).toBeInViewport();
  await expect(page.locator('.topic-choice')).toHaveCount(1);
  await search.clear();
  await button('Hardware · 2 files').click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await button('Board.md').press('Enter');
  await expect(page.locator('.bot-detail h3').first()).toHaveText('Board.md');
  await button('Close file detail').click();
  await expect(page.locator('.bot-detail')).toHaveCount(0);
  await button('Board.md').press('Enter');

  await expect(page.locator('.bot-detail')).toContainText('Both in Hardware');
  await page.getByRole('button', { name: 'Driver.md · Both in Hardware' }).click();
  await page.getByRole('button', { name: 'Design.md · Both in Software' }).click();
  await expect(page.locator('.bot-detail h3').first()).toHaveText('Design.md');

  await expect(page.locator('tr[aria-selected=true]')).toContainText('Design.md');
  await page.getByRole('button', { name: 'Driver.md · Both in Software' }).click();
  await page.getByRole('button', { name: 'Board.md · Both in Hardware' }).click();
  await expect(page.locator('tr[aria-selected=true]')).toContainText('Board.md');
  await button('Hide connection to Driver.md').click();
  await expect(page.locator('.bot-detail')).toContainText('No connections');
  await page.keyboard.press('Escape');
  await expect(page.locator('.bot-detail')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await page.setViewportSize({ width: 1644, height: 835 });
  const headers = page.locator('thead th');
  await expect(headers).toHaveText(['Files', 'Status', 'Tags', 'Results']);
  const widths = await headers.evaluateAll((cells) =>
    cells.map((cell) => cell.getBoundingClientRect().width),
  );
  expect(widths[3]).toBeGreaterThan(widths[1] * 2);
  await page.locator('tbody').getByRole('button', { name: 'Hardware' }).first().click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  const merge = page.getByRole('combobox', { name: 'Merge selected tag into', exact: true });
  await expect(merge).toHaveCount(0);
  await button('Manage Hardware').click();
  await selectValue(merge, 'Software');
  await button('Cancel').click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await selectValue(merge, 'Software');
  await button('Merge tags').click();
  await expect(page.getByText(/Tags saved/)).toBeVisible();
  await expect(button('Software · 3 files')).toHaveAttribute('aria-pressed', 'true');

  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.locator('tbody').getByRole('button', { name: 'Software' })).toHaveCount(3);
  await button('Remove topic Software').click();
  await button('Board.md').click();
  await expect(page.locator('.bot-detail')).toContainText('Only here');
  await expect(button('Software · 3 files')).toBeVisible();
  await button('Overview').click();
  await expect(page.locator('.bot-detail, tbody')).toHaveCount(0);
  await button('Explore').click();

  await expect(page.locator('tr[aria-selected=true]')).toContainText('Board.md');
  await page.keyboard.press('Escape');
  await button('Skipped 0').click();
  await expect(page.getByText('No matching files')).toBeVisible();
  await expect(button('Copy')).toBeDisabled();
  await expect(button('Export Markdown')).toBeDisabled();
  await button('All files 3').click();
  await page.setViewportSize({ width: 540, height: 750 });
  await expect
    .poll(() => page.locator('.bot-data').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
  await expect
    .poll(() => page.locator('.bots').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
});
test('Bot can be saved below 64K without restarting automatically', async ({ page }) => {
  await page.goto('/?scenario=normal');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await button('Import bot').click();
  const preview = page.getByRole('alertdialog');
  await expect(preview).toContainText('Every 6 hours');
  await expect(preview).toContainText('sample.gguf');
  await preview.getByRole('button', { name: 'Import bot' }).click();
  await expect(
    page.getByText('Choose files before running.', { exact: false }).first(),
  ).toBeVisible();
  await page.locator('.bots').getByRole('button', { name: 'Straggler Bot' }).click();
  await expect(page.locator('.bots article')).toContainText('Only when I choose');
  const saved = page.locator('.saved-bot');
  await expect(saved.locator('.saved-bot-status')).toHaveText('Not run yet');
  for (const name of ['Run', 'Edit', 'Export', 'Delete'])
    await expect(saved.getByRole('button', { name, exact: true })).toBeVisible();
  await saved.getByRole('button', { name: 'Imported sample' }).click();
  await expect(page.getByRole('heading', { name: 'Imported sample' })).toBeVisible();
  await page.locator('.bots').getByRole('button', { name: 'Straggler Bot' }).click();
  await button('New bot').click();
  await page.locator('#bot-task').fill('Read each file');
  await page.locator('#bot-name').fill('Example');
  await button('Launch model').click();
  await expect(page.getByText(/Straggler Bot needs a 64K/)).toBeVisible();
  await button('Increase context and restart').click();
  await button('Cancel').click();
  await button('Save bot').click();
  await expect(page.getByRole('heading', { name: 'Example' })).toBeVisible();
});

test('Isolated files and technical failures remain accessible in Explore', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await page.locator('.bot-card').filter({ hasText: 'Security Review' }).click();
  await button('Choose folder').click();
  await button('Launch model').click();
  await button('Save bot').click();
  await button('Run').click();
  await button('Explore').click();
  const coverage = page.locator('.topic-coverage');
  await coverage.locator('summary').click();
  await expect(coverage).toContainText('5 analyzed');
  await expect(page.locator('tbody tr')).toHaveCount(7);
  await coverage.getByRole('button', { name: /Analyzed/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await page.keyboard.press('Escape');

  for (const [name, file] of [
    ['Unconnected', 'Unique.md'],
    ['Untagged', 'Empty.md'],
  ]) {
    await coverage.getByRole('button', { name: new RegExp(name) }).press('Enter');

    await expect(page.locator('tbody tr')).toHaveCount(1);
    await expect(button(file)).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await button('Review 1 suggestion').click();
  await page.getByText('Writing · 1 file', { exact: true }).click();
  await expect(page.locator('.pair-sources')).toContainText('Unique.md');
  await selectValue(page.getByRole('combobox', { name: 'Keep name', exact: true }), 'Writing');
  await button('Keep separate').click();
  await expect(button('Review 1 suggestion')).toHaveCount(0);
  await page.getByText('Kept separate · 1').click();
  await button('Restore suggestion').click();
  await selectValue(page.getByRole('combobox', { name: 'Keep name', exact: true }), 'Writing');
  await button('Review merge').click();
  await expect(page.getByText(/Replace “Software” with “Writing”/)).toBeVisible();
  await button('Cancel').click();
  await expect(button('Failed 1')).toBeVisible();
  await expect(button('Needs review 0')).toBeVisible();
  await button('Retry 1 file').click();
  await button('Explore').click();
  await expect(coverage).toContainText('6 analyzed');
  await expect(button('Retry 1 file')).toHaveCount(0);
  await button('Skipped 1').click();
  await expect(button('Skipped.bin')).toBeVisible();
});

test('Dense topics retain selection and export the filtered list', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await page.locator('.bot-card').filter({ hasText: 'Paper Digest' }).click();
  await button('Choose folder').click();
  await button('Launch model').click();
  await button('Save bot').click();
  await button('Run').click();
  await button('Explore').click();
  const inventory = button('Inventory Management · 6 files');
  await expect(inventory).toBeVisible();
  expect((await inventory.boundingBox())!.width).toBeGreaterThan(120);
  await page.setViewportSize({ width: 540, height: 750 });
  await expect(page.locator('.topic-browser')).toHaveCount(0);
  await button('Topics').click();
  await expect
    .poll(() => page.locator('.topic-browser').evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
  await page.setViewportSize({ width: 1200, height: 820 });
  await button('Research · 48 files').click();
  const related = button('Inventory Management · 6 files');
  await expect(related).toBeVisible();
  const topicSearch = page.getByRole('searchbox', { name: 'Find a topic' });
  await topicSearch.fill('Inventory');
  await topicSearch.press('Escape');
  await expect(topicSearch).toHaveValue('');
  await expect(button('Remove topic Research')).toBeVisible();
  await related.click();
  const fileSearch = page.getByRole('searchbox', { name: 'Search files and results' });
  await fileSearch.fill('no matching paper');
  await fileSearch.press('Escape');
  await expect(fileSearch).toHaveValue('');

  await expect(page.locator('tbody tr')).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(page.locator('tbody tr')).toHaveCount(48);
  await page
    .getByRole('button', { name: /research-paper-40\.md/ })
    .first()
    .click();

  await expect(page.locator('.bot-detail h3').first()).toHaveText('research-paper-40.md');
  await expect(page.locator('.bot-folder')).toContainText('papers/volume-0');
  await button('Show all 47 connections').click();
  await expect(page.locator('.bot-connection')).toHaveCount(47);
  const workspace = page.locator('.bots');
  await workspace.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const top = await workspace.evaluate((el) => el.scrollTop);

  const list = page.locator('.bot-list');
  const selected = page.locator('tr[aria-selected=true]');
  await expect(selected).toBeInViewport({ ratio: 0.9 });
  expect(await workspace.evaluate((el) => el.scrollTop)).toBe(top);
  const listTop = await list.evaluate((el) => el.scrollTop);
  expect(listTop).toBeGreaterThan(0);
  await button('Overview').click();
  await expect(page.locator('.bot-detail')).toHaveCount(0);
  await button('Explore').click();
  await expect(page.locator('tbody tr')).toHaveCount(48);

  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(listTop);
  await page.setViewportSize({ width: 540, height: 750 });
  await expect(selected).toBeInViewport({ ratio: 0.9 });
  await page.setViewportSize({ width: 1200, height: 820 });
  await expect(selected).toBeInViewport({ ratio: 0.9 });
  await button('Close file detail').click();
  await page.getByRole('searchbox', { name: 'Search files and results' }).fill('paper-40.md');
  const saved = page.evaluate(
    () =>
      new Promise<{ contents: string; markdown: boolean }>((resolve) => {
        window.addEventListener('fixture-bot-save', (e) => resolve((e as CustomEvent).detail), {
          once: true,
        });
      }),
  );
  await button('Export Markdown').click();
  const report = await saved;
  expect(report.markdown).toBe(true);
  expect(report.contents).toContain('research-paper-40.md');
  expect(report.contents).not.toContain('research-paper-41.md');
});

test('Hidden links can be recovered from either file even when all links are hidden', async ({
  page,
}) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await page.locator('.bot-card').filter({ hasText: 'Second Brain' }).click();
  await button('Choose folder').click();
  await button('Launch model').click();
  await button('Save bot').click();
  await button('Run').click();
  await button('Explore').click();
  await button('Driver.md').click();
  await button('Hide connection to Board.md').click();
  await expect(button('Undo')).toBeFocused();
  await expect(button('Undo')).toBeInViewport();
  const panel = await page.locator('.bot-detail').boundingBox();
  expect((await button('Undo').boundingBox())!.y).toBeGreaterThan(panel!.y + panel!.height);
  await button('Undo').press('Enter');
  await expect(button('Hide connection to Board.md')).toBeVisible();
  await expect(button('Restore all connections')).toHaveCount(0);
  await button('Hide connection to Board.md').click();
  await button('Hide connection to Design.md').click();
  await button('Topics').click();
  await page.locator('.topic-coverage summary').click();
  await expect(
    page.locator('.topic-coverage').getByRole('button', { name: /Unconnected 3/ }),
  ).toBeVisible();
  await button('Topics').click();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.locator('.bot-hidden summary')).toHaveText('Hidden connections · 2');
  await button('Close file detail').click();
  await button('Board.md').click();
  await expect(button('Undo')).toHaveCount(0);
  await page.locator('.bot-hidden summary').click();
  await button('Restore connection to Driver.md').click();
  await expect(button('Explore')).toBeEnabled();
  await expect(button('Hide connection to Driver.md')).toBeVisible();
  await button('Driver.md').click();
  await expect(page.locator('.bot-hidden summary')).toHaveText('Hidden connections · 1');
  await button('Restore all connections').click();
  await button('Cancel').click();
  await expect(page.locator('.bot-hidden summary')).toBeVisible();
  await button('Restore all connections').click();
  await button('Restore all').click();
  await expect(page.locator('.bot-hidden')).toHaveCount(0);
  await expect(page.locator('.bot-connection')).toHaveCount(2);
  await expect(button('Restore all connections')).toHaveCount(0);
});

test('Bot actions group overdue runs, show the next run and open only results needing review', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-bot-actions', 'true'));
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const nav = page.locator('[data-control-id="button-bots"]');
  await expect(nav).toContainText('2 actions available');
  await expect(nav).toHaveAccessibleDescription(
    /Daily digest, Project overview · Local model required/,
  );
  await button('Collapse sidebar').click();
  await expect(nav.locator('.bot-attention')).toHaveText('2');
  await button('Expand sidebar').click();
  await nav.click();
  await expect(page.locator('.bot-waiting')).toContainText('2 bots need a local model');
  await expect(button('Launch model')).toHaveCount(1);
  const upcoming = page.locator('article').filter({ hasText: 'Upcoming run' });
  await expect(upcoming).toContainText('Next run');
  await expect(upcoming).not.toContainText('Waiting for model');
  await page.getByRole('button', { name: /^Scheduled ·/ }).click();
  await expect(upcoming).toBeVisible();
  await expect(button('Review results')).toHaveCount(0);
  await page.getByRole('button', { name: /^All bots ·/ }).click();
  await button('Review results').click();
  await expect(button('Needs review 1')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await button('Driver.md').click();
  await expect(nav.locator('.bot-caption')).toHaveText('Local model required');
  await expect(page.locator('tbody tr')).toContainText('Viewed');
  await expect(button('Needs review 1')).toHaveAttribute('aria-pressed', 'true');
  await nav.click();
  await expect(button('Review results')).toHaveCount(0);
  await button('Launch model').click();
  await expect(page.locator('.bot-waiting')).toHaveCount(0);
  await expect(nav.locator('.bot-caption')).toHaveCount(0);
});

test('Retry from a bot card targets only failed files', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const nav = page.locator('[data-control-id="button-bots"]');
  await nav.click();
  await page.locator('.bot-card').filter({ hasText: 'Security Review' }).click();
  await button('Choose folder').click();
  await button('Launch model').click();
  await button('Save bot').click();
  await button('Run').click();
  await expect(nav).toContainText('Retry 1 file');
  await nav.click();
  await expect(page.locator('.saved-bot-summary')).toHaveText(
    '7 files · 5 done · 1 incomplete · 1 skipped',
  );
  await button('Retry 1 file').click();
  await button('Explore').click();
  await expect(button('Skipped 1')).toBeVisible();
  await expect(button('Needs review 0')).toBeVisible();
  await expect(nav.locator('.bot-caption')).toHaveCount(0);
});

test('Knowledge stays separate from analysis inputs and can be removed', async ({ page }) => {
  await page.goto('/?scenario=web-normal');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await button('New bot').click();
  await button('Choose bot icon').click();
  await button('Book').click();
  await page.locator('#bot-name').fill('Editorial review');
  await page.locator('#bot-task').fill('Compare terminology');
  await button('Choose folder').click();
  await page.getByRole('tab', { name: 'Knowledge' }).click();
  const knowledge = page.getByRole('region', { name: 'Knowledge' });
  await expect(knowledge.getByRole('checkbox', { name: 'Web search' })).not.toBeChecked();
  await knowledge.getByRole('checkbox', { name: 'Web search' }).check();
  await expect(knowledge.getByText(/Only these topics go to Mock search/)).toBeVisible();
  const topics = knowledge.getByLabel(/Public search topics/);
  await topics.fill('Plain language guidelines');
  await button('Add files').click();
  await expect(knowledge.getByText('Test documents')).toBeVisible();
  await button('Add URL').click();
  await page.getByLabel('Reference URL 1').fill('https://example.org/guide');
  await knowledge.getByText('Update options').click();
  await selectValue(
    knowledge.getByRole('combobox', { name: 'Searches per update', exact: true }),
    '2',
  );
  await knowledge.getByLabel(/Allowed search results/).fill('docs.example.org');
  await expect(knowledge.getByLabel('Allow online updates on scheduled runs')).not.toBeChecked();
  await button('Save bot').click();
  await expect(button('Refresh knowledge')).toBeVisible();
  await button('Edit').click();
  await button('Choose bot icon').click();
  await expect(button('Book')).toHaveAttribute('aria-pressed', 'true');
  await button('Choose bot icon').click();
  await page.getByRole('tab', { name: 'Knowledge' }).click();
  await expect(page.getByLabel('Reference URL 1')).toHaveValue('https://example.org/guide');
  await expect(topics).toHaveValue('Plain language guidelines');
  await knowledge.getByText('Update options').click();
  await expect(
    knowledge.getByRole('combobox', { name: 'Searches per update', exact: true }),
  ).toHaveText('2');
  await expect(knowledge.getByLabel(/Allowed search results/)).toHaveValue('docs.example.org');
  await knowledge.getByRole('checkbox', { name: 'Web search' }).uncheck();
  await button('Remove URL 1').click();
  await button('Remove Test documents').click();
  await page.getByRole('tab', { name: 'Schedule' }).click();
  await expect(page.getByLabel('Run frequency')).toBeVisible();
  await button('Save bot').click();
  await expect(page.getByRole('heading', { name: 'Editorial review' })).toBeVisible();
  await expect(button('Refresh knowledge')).toHaveCount(0);
});

test('Marking selected results as read preserves review status and evidence', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-bot-actions', 'true'));
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.locator('[data-control-id="button-bots"]').click();
  await button('Review results').click();
  await page.getByRole('checkbox', { name: 'Select all unread results in this list' }).check();
  await expect(page.getByRole('checkbox', { name: 'Select Driver.md' })).toBeChecked();
  await page.setViewportSize({ width: 540, height: 750 });
  await button('Mark 1 as read').click();
  await expect(page.locator('tbody tr')).toContainText('Viewed');
  await expect(page.locator('tbody tr')).toContainText('Check the amount.');
  await expect(button('Needs review 1')).toBeVisible();
  await expect(button('Mark 1 as read')).toHaveCount(0);
});

test('Review edits results, fields and tags while preserving evidence and the original', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-bot-actions', 'true'));
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.locator('[data-control-id="button-bots"]').click();
  await button('Review results').click();
  await button('Driver.md').click();
  await button('Edit result').click();
  await page.getByRole('textbox', { name: 'Result', exact: true }).fill('Checked amount.');
  await button('Remove tag Software').click();
  await page.getByLabel('Add tag', { exact: true }).fill('Accounting');
  await page.getByLabel('Total', { exact: true }).fill('EUR 19.20');
  await button('Save changes').click();
  await expect(button('Reviewed 1')).toBeVisible();
  await button('Reviewed 1').click();
  const table = page.locator('tbody');
  await expect(table).toContainText('Checked amount.');
  await expect(table).toContainText('EUR 19.20');
  await expect(table).toContainText('Accounting');
  await expect(table).not.toContainText('Software');
  await button('Driver.md').click();
  await expect(page.locator('.bot-detail blockquote')).toHaveText('Hardware');
  await page.getByText('Original model result', { exact: true }).click();
  await expect(page.locator('.review-snapshot')).toContainText('Fixture result for Driver');
  await button('Restore original').click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore original' }).click();
  await expect(button('Needs review 1')).toBeVisible();
  await button('Needs review 1').click();
  await expect(table).toContainText('Fixture result for Driver');
  await button('Edit result for Driver.md').click();
  await page.getByLabel('Rename tag 1').fill('Components');
  await button('Save changes').click();
  await button('Reviewed 1').click();
  await expect(table).toContainText('Components');
  await expect(table).toContainText('Software');
});

test('Batch review applies tags and excludes or reopens only selected results', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-bot-actions', 'true'));
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.locator('[data-control-id="button-bots"]').click();
  await button('Review results').click();
  await button('All files 2').click();
  const all = page.getByLabel('Select all editable results in this list');
  await page.locator('tbody').getByRole('checkbox').first().check();
  await expect(all).toBeChecked({ indeterminate: true });
  const actions = page.getByRole('group', { name: 'Selected results' });
  const tags = actions.getByRole('combobox', { name: 'Tags' });
  await expect(actions).toContainText('1 selected');
  async function selectAll() {
    await all.check();
    await expect(all).toBeChecked();
    await expect(actions).toContainText('2 selected');
  }
  await selectAll();
  await selectValue(tags, 'add');
  await page.getByLabel('Tag to add').fill('Test tag');
  await button('Apply').click();
  await expect(page.locator('tbody').getByText('Test tag')).toHaveCount(2);
  await button('Hardware · 2 files').click();
  await button('Test tag · 2 files').click();
  await button('Software · 1 file').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(button('Driver.md')).toBeVisible();
  await button('Remove topic Test tag').click();
  await expect(button('Remove topic Hardware')).toBeVisible();
  await expect(button('Remove topic Software')).toBeVisible();
  await button('Clear topics').click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await selectAll();
  await selectValue(tags, 'rename');
  await selectValue(page.getByRole('combobox', { name: 'Tag to rename', exact: true }), 'Software');
  await page.getByLabel('New tag name').fill('Tools');
  await button('Apply').click();
  await expect(page.locator('tbody').getByText('Tools')).toHaveCount(1);
  await expect(page.locator('tbody').getByText('Software')).toHaveCount(0);
  await expect(page.locator('tbody').getByText('Test tag')).toHaveCount(2);
  await selectAll();
  await button('Exclude').click();
  await expect(button('Excluded 2')).toBeVisible();
  await button('Excluded 2').click();
  const topic = page.locator('tbody').getByRole('button', { name: 'Tools', exact: true });
  await expect(topic).toBeDisabled();
  await button('All files 2').click();
  await expect(topic).toBeDisabled();
  await selectAll();
  await button('More selection actions').click();
  await page.getByRole('menuitem', { name: 'Move to review' }).click();
  await expect(button('Needs review 2')).toBeVisible();
  await expect(topic).toBeEnabled();
  await selectAll();
  await button('Reviewed').click();
  await expect(button('Reviewed 2')).toBeVisible();
});

test('Assistant profile previews, cancels and resets independently of bots', async ({ page }) => {
  await page.goto('/?scenario=file-tools');
  const sidebar = page.locator('[data-control-id="button-bots"]');
  await sidebar.click();
  const edit = page.getByRole('button', { name: 'Edit assistant profile' });
  const dialog = page.getByRole('dialog', { name: 'Assistant profile' });
  await edit.click();
  await dialog.getByLabel('Assistant name').fill('Luna');
  await expect(dialog.locator('.avatar-options button')).toHaveCount(30);
  await expect(dialog.locator('.color-options button')).toHaveCount(16);
  await expect(dialog.locator('.avatar-options button > svg[stroke="currentColor"]')).toHaveCount(
    30,
  );
  await dialog.getByRole('button', { name: 'Dog', exact: true }).click();
  await expect(dialog.locator('.profile-preview .lucide-dog')).toBeVisible();
  await dialog.getByLabel('Orbit').click();
  await dialog.getByLabel('Mint').click();
  await expect(dialog.locator('strong')).toHaveText('Luna');
  await expect(sidebar).toHaveAccessibleName('Straggler Bot');
  const pause = 'straggler-fixture-pause-next-preferences-save';
  await page.evaluate((key) => localStorage.setItem(key, 'true'), pause);
  await dialog.getByText('Save profile').click();
  await page.waitForFunction((key) => !localStorage.getItem(key), pause);
  for (const label of ['Assistant name', 'Orbit', 'Mint']) {
    await expect(dialog.getByLabel(label)).toBeDisabled();
  }
  await page.evaluate(() =>
    window.dispatchEvent(new Event('straggler-fixture-resume-preferences-save')),
  );
  await expect(sidebar).toHaveAccessibleName('Luna');
  await expect(sidebar.locator('.assistant-avatar')).toHaveCSS(
    'background-color',
    'rgb(128, 231, 196)',
  );
  await page.reload();
  await expect(sidebar).toHaveAccessibleName('Luna');
  await sidebar.click();
  await expect(page.getByRole('heading', { name: 'Luna' })).toBeVisible();
  await edit.click();
  await expect(dialog.getByLabel('Orbit')).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByText('Reset to default').click();
  await dialog.getByText('Cancel').click();
  await expect(sidebar).toHaveAccessibleName('Luna');
  await edit.click();
  await dialog.getByText('Reset to default').click();
  await dialog.getByText('Save profile').click();
  await expect(sidebar).toHaveAccessibleName('Straggler Bot');
});

test('Rename group counts hidden files and keeps the renamed filter selected', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-bot-actions', 'true'));
  await page.goto('/?scenario=file-tools');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Straggler Bot').click();
  await button('Review results').click();
  await page.locator('tbody').getByRole('button', { name: 'Hardware' }).click();
  await expect(button('Rename group')).toHaveCount(0);
  await button('Manage Hardware').click();
  await button('Rename group').click();
  const dialog = page.getByRole('dialog', { name: 'Rename group' });
  await expect(dialog).toContainText('2 files');
  const input = dialog.getByLabel('New group name');
  await input.fill('Software');
  const submit = dialog.getByRole('button', { name: 'Rename group' });
  await expect(submit).toBeDisabled();
  await input.press('Escape');
  await expect(dialog).not.toBeVisible();
  await button('Rename group').click();
  await expect(input).toHaveValue('Hardware');
  await input.fill('Devices');
  await submit.click();
  await expect(button('Devices · 1 file')).toHaveAttribute('aria-pressed', 'true');

  await button('All files 2').click();
  await expect(page.locator('tbody').getByText('Devices')).toHaveCount(2);
  await expect(page.locator('tbody').getByText('Hardware')).toHaveCount(0);
});

test('Saved emoji profiles keep their icon selection and color during a name edit', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const key = 'straggler-fixture-ui-preferences';
    if (!localStorage.getItem(key))
      localStorage.setItem(
        key,
        JSON.stringify({
          sidebarCollapsed: false,
          presenceExpanded: null,
          botProfile: { name: 'Stray', avatar: 'Fox', color: 'Mint' },
        }),
      );
  });
  await page.goto('/?scenario=file-tools');
  const sidebar = page.locator('[data-control-id="button-bots"]');
  await expect(sidebar).toHaveAccessibleName('Stray');
  await expect(sidebar.locator('.lucide-dog')).toBeVisible();
  await sidebar.click();
  await page.getByRole('button', { name: 'Edit assistant profile' }).click();
  const dialog = page.getByRole('dialog', { name: 'Assistant profile' });
  for (const name of ['Dog', 'Mint']) {
    await expect(dialog.getByRole('button', { name, exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  }
  await dialog.getByLabel('Assistant name').fill('Scout');
  await dialog.getByRole('button', { name: 'Save profile' }).click();
  await expect(sidebar).toHaveAccessibleName('Scout');
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-ui-preferences')!).botProfile,
    ),
  ).toEqual({ name: 'Scout', avatar: 'Fox', color: 'Mint' });
});

test('Bots follow cloud selection and distinguish manual and automatic permission', async ({
  page,
}) => {
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto('/?scenario=cloud-ready');
  await button('Straggler Bot').click();
  await expect(page.locator('body')).toHaveAttribute('data-model', 'cloud');
  await button('New bot').click();
  await button('Choose folder').click();
  await expect(page.locator('.bot-warning')).toContainText('verified context of at least 64K');
  await expect(button('Launch model')).toHaveCount(0);
  await page.goto('/?scenario=cloud-deepseek-tools');
  await button('Straggler Bot').click();
  await button('New bot').click();
  await button('Choose folder').click();
  await button('Allow manual runs').click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('https://api.deepseek.com');
  await expect(dialog).toContainText('API charges');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(button('Try on one file')).toHaveCount(0);
  await button('Allow manual runs').click();
  await dialog.getByRole('button', { name: 'Allow manual runs' }).click();
  await expect(button('Try on one file')).toBeVisible();
  await button('Allow automatic runs').click();
  await expect(dialog).toContainText('newly added files');
  await dialog.getByRole('button', { name: 'Allow automatic runs' }).click();
  await expect(button('Allow automatic runs')).toHaveCount(0);
  await page.locator('.bot-back').click();
  await button('Revoke bot access').click();
  await dialog.getByRole('button', { name: 'Revoke access' }).click();
  await expect(button('Revoke bot access')).toHaveCount(0);
  await button('New bot').click();
  await button('Choose folder').click();
  await expect(button('Allow manual runs')).toBeVisible();
});
