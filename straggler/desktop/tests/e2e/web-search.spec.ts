import { settingsSection } from './settings';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const chip = (page: Page) => page.getByRole('button', { name: 'Web search', exact: true });
async function ready(page: Page, scenario = 'web-normal') {
  await page.goto(`/?scenario=${scenario}`);
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveAttribute(
    'aria-placeholder',
    'Message your local model…',
  );
}
async function enable(page: Page) {
  await chip(page).click();
  const acknowledgement = page.getByRole('button', { name: 'Got it', exact: true });
  if (await acknowledgement.isVisible()) await acknowledgement.click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
}
async function directSettings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Web search');
}
const engine = (page: Page, name: string) =>
  page.getByRole('switch', { name: `Use ${name}`, exact: true });

async function enableKeenable(page: Page) {
  await directSettings(page);
  await engine(page, 'Keenable').click();
  await expect(engine(page, 'Keenable')).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Back to chat' }).click();
}

async function send(page: Page, text: string) {
  const before = await chip(page).getAttribute('aria-pressed');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(text);
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop response', exact: true })).toHaveCount(0);
  await expect(chip(page)).toHaveAttribute('aria-pressed', before!);
}

test('search starts off and stays on across sends and chat switches until disabled @smoke', async ({
  page,
}) => {
  await ready(page, 'web-no-key');
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await chip(page).click();
  await expect(page.getByRole('dialog', { name: 'Web search', exact: true })).toContainText(
    'needs a Mock search API key',
  );
  await page.keyboard.press('Escape');
  await expect(chip(page)).toBeFocused();
  await chip(page).click();
  await page.getByRole('button', { name: 'Add API key', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Mock search API key', exact: true })
    .fill('demo-secret-never-stored');
  await page.getByRole('button', { name: 'Save and verify', exact: true }).click();
  await expect(
    page.getByText('Key verified and saved in the system keychain.', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await send(page, 'First ordinary local question');
  await expect(page.locator('.message.assistant .web-search-activity')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).webSearch,
    ),
  ).toBe(false);
  await enable(page);
  await send(page, 'One web question');
  await expect(page.locator('.web-search-activity')).toHaveCount(1);
  await send(page, 'Second web question');
  await expect(page.locator('.web-search-activity')).toHaveCount(2);
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'First ordinary local question', exact: true }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain('demo-secret-never-stored');
  const preferences = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-ui-preferences')!),
  );
  expect(preferences.webSearchNoticeSeen).toBe(true);
  expect(preferences.webSearchEnabled).toBe(true);
  expect(preferences).not.toHaveProperty('webSearchOn');
  const history = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-web-no-key')!),
  );
  expect(history[0]).not.toHaveProperty('webSearchOn');
  expect(history[0]).not.toHaveProperty('webSearchEnabled');
  expect(history[0].options ?? {}).not.toHaveProperty('webSearch');
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(chip(page)).toBeEnabled();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
});

test('only enabled messages search; citations, external links and normalized sources are preserved', async ({
  page,
}) => {
  await ready(page);
  await page.evaluate(() => {
    const calls: unknown[] = [];
    window.addEventListener('straggler-fixture-web-request', (event) =>
      calls.push((event as CustomEvent).detail),
    );
    Object.assign(window, { webCalls: calls });
  });
  await send(page, 'Local first');
  expect(
    await page.evaluate(() => (window as unknown as { webCalls: unknown[] }).webCalls),
  ).toEqual([]);
  await enable(page);
  await send(page, 'Current example');
  const response = page.locator('.message.assistant').last();
  await expect(response.locator('.web-citation')).toHaveCount(2);
  await expect(response.locator('.markdown')).toContainText('[99]');
  await expect(response.locator('code')).toContainText('[1]');
  await expect(response.getByRole('region', { name: 'Sources', exact: true })).toContainText(
    'Simulated source: overview',
  );
  await page.getByRole('button', { name: 'Expand assistant panel' }).click();
  await expect(page.getByRole('region', { name: 'Latest response sources' })).toContainText(
    'Simulated source: reference',
  );
  await page.evaluate(() =>
    window.addEventListener('straggler-fixture-external-url', (event) =>
      Object.assign(window, { openedSource: (event as CustomEvent).detail }),
    ),
  );
  await response.getByRole('link', { name: /Source 1:/ }).click();
  expect(
    await page.evaluate(() => (window as unknown as { openedSource: string }).openedSource),
  ).toBe('https://example.org/overview');
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await send(page, 'Local again');
  expect(
    await page.evaluate(() => (window as unknown as { webCalls: unknown[] }).webCalls),
  ).toHaveLength(1);
  await expect(page.getByRole('region', { name: 'Latest response sources' })).toContainText(
    'Web search sources appear here.',
  );
  await page.reload();
  await page.getByRole('button', { name: 'Local first', exact: true }).click();
  await expect(page.locator('.message.assistant .web-citation')).toHaveCount(2);
});

for (const [scenario, error] of [
  ['web-offline', 'You’re offline'],
  ['web-invalid', 'Mock search didn’t accept the API key'],
  ['web-exhausted', 'This month’s Mock search credits are used up'],
]) {
  test(`${scenario}: the local response continues without disabling search`, async ({ page }) => {
    await ready(page, scenario);
    await enable(page);
    await send(page, 'Recent information');
    await expect(page.locator('.message.assistant .feedback')).toContainText(error);
    await expect(page.locator('.message.assistant .markdown')).toContainText('local');
    await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  });
}

test('fallback and quota settings remain explicit and persist only preferences', async ({
  page,
}) => {
  await ready(page, 'web-no-tools');
  await enable(page);
  await send(page, 'Fallback query');
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await page.locator('.web-search-activity summary').click();
  await expect(page.locator('.web-search-activity')).toContainText('This model can’t call tools');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await chip(page).click();
  await page.getByRole('radio', { name: '5', exact: true }).check();
  const preferences = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-ui-preferences')!),
  );
  expect(preferences.webSearchMaxSearches).toBe(5);
  await page
    .getByRole('textbox', { name: 'Mock search API key', exact: true })
    .fill('rejected-secret');
  await page.getByRole('button', { name: 'Save and verify', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('didn’t accept');
  await expect(page.getByText('Key saved', { exact: true })).toBeVisible();
});

test('temporary chat permits search without browser conversation persistence', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Temporary', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Temporary chat' })).toBeVisible();
  await enable(page);
  await send(page, 'Private temporary query');
  await expect(page.locator('.message-sources')).toBeVisible();
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  expect(stored).not.toContain('Private temporary query');
});

test('low quota is visible with an accessible usage meter', async ({ page }) => {
  await ready(page, 'web-low');
  await page.evaluate(() => {
    const checks: boolean[] = [];
    window.addEventListener('straggler-fixture-event:web_search:status-checked', (event) => {
      checks.push((event as CustomEvent<boolean>).detail);
    });
    Object.assign(window, { webSearchStatusChecks: checks });
  });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await chip(page).click();
  const checks = () =>
    page.evaluate(
      () => (window as Window & { webSearchStatusChecks?: boolean[] }).webSearchStatusChecks ?? [],
    );
  await expect(page.getByRole('meter', { name: 'Credits used this month' })).toHaveAttribute(
    'value',
    '850',
  );
  await expect(page.getByText('80% of this month’s credits used.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await checks()).length).toBeGreaterThan(0);
  expect(await checks()).not.toContain(true);
  await page.getByRole('button', { name: 'Refresh usage', exact: true }).click();
  await expect.poll(async () => (await checks()).filter(Boolean)).toEqual([true]);
});

test('key verification reuses usage and a limited refresh keeps the displayed total', async ({
  page,
}) => {
  await ready(page, 'web-usage-limited');
  await page.evaluate(() => {
    const state = Object.assign(window, { webSearchRemoteChecks: 0 });
    window.addEventListener('straggler-fixture-event:web_search:status-checked', (event) => {
      if ((event as CustomEvent<boolean>).detail) state.webSearchRemoteChecks++;
    });
  });
  await directSettings(page);
  const input = page.getByRole('textbox', { name: 'Mock search API key', exact: true });
  await input.fill('fixture-api-key');
  await page.getByRole('button', { name: 'Save and verify', exact: true }).click();
  await expect(page.getByText('Key verified and saved in the system keychain.')).toBeVisible();
  const remoteChecks = () =>
    page.evaluate(
      () => (window as Window & { webSearchRemoteChecks?: number }).webSearchRemoteChecks,
    );
  expect(await remoteChecks()).toBe(0);

  await page.getByRole('button', { name: 'Refresh usage', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Showing the last available usage total.' }),
  ).toContainText('The search service has limited requests.');
  await expect(page.getByRole('meter', { name: 'Credits used this month' })).toHaveAttribute(
    'value',
    '120',
  );
  await expect(page.getByText('Key saved', { exact: true })).toBeVisible();
  expect(await remoteChecks()).toBe(1);
});

test('web search and send controls remain inside a small desktop composer', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 620 });
  await ready(page);
  const composer = await page.locator('.composer').boundingBox();
  const web = await chip(page).boundingBox();
  const sendButton = await page
    .getByRole('button', { name: 'Send message', exact: true })
    .boundingBox();
  expect(web!.x).toBeGreaterThanOrEqual(composer!.x);
  expect(web!.x + web!.width).toBeLessThanOrEqual(composer!.x + composer!.width);
  expect(sendButton!.x + sendButton!.width).toBeLessThanOrEqual(composer!.x + composer!.width);
  await enable(page);
  await send(page, 'Small window web query');
  await expect(page.locator('.message-sources')).toBeVisible();
});

test('Direct search works without a key and identifies the engine and pages read', async ({
  page,
}) => {
  await ready(page, 'web-direct');
  await chip(page).click();
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await expect(notice).toContainText('Queries go to Keenable first.');
  await expect(notice).toContainText('If needed, Straggler can query Parallel.');
  await expect(notice).toContainText('stays on across chats and restarts');
  await expect(notice.getByRole('button', { name: 'Use both' })).toBeVisible();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await notice.getByRole('button', { name: 'Choose search engines' }).click();
  await expect(page.getByRole('heading', { name: 'Direct search engines' })).toBeVisible();
  await expect(engine(page, 'Keenable')).toHaveAttribute('aria-checked', 'false');
  await expect(engine(page, 'Parallel')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('switch', { name: 'Use DuckDuckGo' })).toHaveCount(0);
  await engine(page, 'Keenable').click();
  await expect(engine(page, 'Keenable')).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await chip(page).click();
  await expect(notice).toContainText('Queries go to Keenable.');
  await expect(notice).not.toContainText('Parallel');
  await notice.getByRole('button', { name: 'Got it' }).click();
  await send(page, 'Current web question without a key');
  const activity = page.locator('.web-search-activity');
  await expect(activity.locator('summary')).toContainText('Direct search');
  await expect(activity.locator('summary')).not.toContainText('credit');
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await activity.locator('summary').click();
  await expect(activity.locator('.web-search-engines li')).toHaveText(['Keenable2 results']);
  await expect(activity).toContainText('Pages read: Simulated source: overview');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Web search');
  const service = page.getByRole('combobox', { name: 'Search service' });
  const limit = page.getByRole('group', { name: 'Searches per message' });
  await expect(limit.locator('legend small')).toHaveText('Default: 3');
  await expect(limit.getByRole('radio', { name: '3', exact: true })).toBeVisible();
  const directHint =
    'Maximum searches per message. Direct search counts a query and its fallback engines as one search.';
  await expect(limit).toHaveAccessibleDescription(directHint);
  await expect(service).toHaveText('Direct search');
  await service.click();
  await expect(page.getByRole('option', { name: 'Tavily' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Tavily API key' }).fill('sample-fixture-key');
  await page.getByRole('button', { name: 'Save and verify' }).click();
  await expect(page.getByText('Key verified and saved in the system keychain.')).toBeVisible();
  await expect(service).toHaveText('Direct search');
  await expect(limit).toHaveAccessibleDescription(directHint);
  await service.click();
  await page.getByRole('option', { name: 'Tavily' }).click();
  await expect(service).toHaveText('Tavily');
  await expect(limit).toHaveAccessibleDescription(
    'Maximum searches per message. Tavily uses credits for uncached searches.',
  );
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await chip(page).click();
  await expect(notice).toContainText('Search queries go to Tavily');
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
});

test('retrying with Tavily requires confirmation and leaves the default service selected', async ({
  page,
}) => {
  await ready(page, 'web-direct-error');
  await enableKeenable(page);
  await enable(page);
  await send(page, 'Retry the failing web question');
  await expect(page.locator('.web-search-activity summary')).toContainText(
    'Web search unavailable',
  );
  const retry = page.getByRole('button', { name: 'Retry with Tavily', exact: true });
  await retry.click();
  const confirmation = page.getByRole('alertdialog', { name: 'Retry with Tavily?' });
  await expect(confirmation).toContainText('Search queries go to Tavily');
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.web-search-activity summary')).toContainText('with Direct search');
  await retry.click();
  await confirmation.getByRole('button', { name: 'Retry with Tavily', exact: true }).click();
  await expect(page.locator('.web-search-activity summary')).toContainText('with Tavily');
  await expect(chip(page)).toHaveAttribute('title', /Direct search/);
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
});

test('Direct search reports each engine and recovers after explicit Parallel opt-in', async ({
  page,
}) => {
  await ready(page, 'web-direct-blocked');
  await enableKeenable(page);
  await enable(page);
  await send(page, 'meteo Viterbo domani previsioni');
  const response = page.locator('.message.assistant').last();
  const activity = response.locator('.web-search-activity');
  await expect(activity.locator('summary')).toContainText('Web search unavailable');
  await expect(response.getByText('Keenable: Access blocked', { exact: true })).toBeVisible();
  await expect(activity.getByText('Access blocked')).toBeHidden();
  await activity.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(activity.getByText('Access blocked')).toBeVisible();
  await expect(activity.locator('.web-search-engines li')).toHaveText(['KeenableAccess blocked']);
  await expect(response.getByRole('button', { name: 'Try with Parallel' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Web search');
  const parallel = page.getByRole('switch', { name: 'Use Parallel', exact: true });
  await expect(parallel).toHaveAttribute('aria-checked', 'false');
  await parallel.click();
  await expect(parallel).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await enable(page);
  await send(page, 'meteo Viterbo domani previsioni');
  await expect(activity.locator('summary')).toContainText('2 sources');
  await expect(response.locator('.feedback')).toHaveCount(0);
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await activity.locator('summary').click();
  await expect(activity.getByText('Access blocked')).toBeVisible();
  const result = activity.locator('.web-search-engines li').filter({ hasText: 'Parallel' });
  await expect(result).toContainText('2 results');
  await expect(response.getByRole('region', { name: 'Sources', exact: true })).toBeVisible();
});

test('keyless engines use saved order and report a rate-limited fallback', async ({ page }) => {
  await ready(page, 'web-direct-engines');
  await directSettings(page);
  const preferred = page.getByRole('combobox', { name: 'Search first with' });
  await engine(page, 'Parallel').click();
  await expect(engine(page, 'Parallel')).toHaveAttribute('aria-checked', 'true');
  await engine(page, 'Keenable').click();
  await expect(engine(page, 'Keenable')).toHaveAttribute('aria-checked', 'true');
  await preferred.click();
  await page.getByRole('option', { name: 'Keenable', exact: true }).click();
  await expect(preferred).toHaveText('Keenable');
  await expect(page.getByText('Then Parallel if needed.')).toBeVisible();
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await chip(page).click();
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await expect(notice).toContainText('Queries go to Keenable first.');
  await expect(notice).toContainText('If needed, Straggler can query Parallel.');
  await notice.getByRole('button', { name: 'Got it' }).click();
  await send(page, 'Biblioteca consorziale Viterbo orari');
  const activity = page.locator('.message.assistant').last().locator('.web-search-activity');
  await expect(activity.locator('summary')).toContainText('2 sources · 1 read');
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await activity.locator('summary').click();
  const attempts = activity.locator('.web-search-engines li');
  await expect(attempts).toHaveText(['KeenableRate limited', 'Parallel2 results']);
});

test('turning off the last engine clears an armed search and returns to setup', async ({
  page,
}) => {
  await ready(page, 'web-direct');
  await enableKeenable(page);
  await enable(page);
  await directSettings(page);
  await engine(page, 'Keenable').click();
  await expect(engine(page, 'Keenable')).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Back to chat' }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await chip(page).click();
  await expect(page.getByRole('button', { name: 'Choose search engines' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use both' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await send(page, 'Local question with Direct search disabled');
  await expect(page.locator('.web-search-activity')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).webSearch,
    ),
  ).toBe(false);
});

test('legacy settings keep Parallel consent and require the updated disclosure', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-ui-preferences',
      JSON.stringify({
        directSearchNoticeVersion: 2,
        directSearchParallel: true,
        directSearchEngines: ['duck_duck_go', 'parallel', 'exa'],
        sidebarCollapsed: false,
        presenceExpanded: null,
      }),
    );
  });
  await ready(page, 'web-direct');
  await chip(page).click();
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await expect(notice).toContainText('Queries go to Parallel.');
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await notice.getByRole('button', { name: 'Got it' }).click();
  await send(page, 'Question after moving to the updated search engines');
  const activity = page.locator('.web-search-activity');
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await activity.locator('summary').click();
  await expect(activity.locator('.web-search-engines li')).toHaveText(['Parallel2 results']);
});

test('a saved Wikipedia response still identifies its sources as background', async ({ page }) => {
  await ready(page, 'web-direct');
  await enableKeenable(page);
  await enable(page);
  const query = 'What is the history of the Rust programming language?';
  await send(page, query);
  await expect(page.locator('.web-search-activity summary')).toContainText('2 sources');
  await page.evaluate(() => {
    const key = 'straggler-fixture-web-direct';
    const chats = JSON.parse(localStorage.getItem(key)!);
    const summary = chats[0].messages[1].webSearch;
    summary.engines = ['wikipedia'];
    summary.lookups[0].attempts[0].engine = 'wikipedia';
    localStorage.setItem(key, JSON.stringify(chats));
  });
  await page.reload();
  await page.getByRole('button', { name: query, exact: true }).click();
  const activity = page.locator('.web-search-activity');
  await expect(activity.locator('summary')).toContainText('Wikipedia background only');
  await activity.locator('summary').click();
  await expect(activity).toContainText('Current information could not be verified.');
  await expect(activity.locator('.web-search-engines li')).toHaveText(['Wikipedia2 results']);
});

test('a failed consent save keeps search off and requires another acknowledgement', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const setItem = Storage.prototype.setItem;
    let rejectConsent = true;
    Storage.prototype.setItem = function (key, value) {
      if (
        rejectConsent &&
        key === 'straggler-fixture-ui-preferences' &&
        JSON.parse(value).directSearchNoticeVersion
      ) {
        rejectConsent = false;
        throw new Error('Could not save search consent.');
      }
      setItem.call(this, key, value);
    };
  });
  await ready(page, 'web-direct');
  await enableKeenable(page);
  await chip(page).click();
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await notice.getByRole('button', { name: 'Got it' }).click();
  await expect(notice.getByRole('status')).toHaveText('Could not save search consent.');
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await notice.getByRole('button', { name: 'Not now' }).click();

  await page.getByRole('button', { name: 'Expand assistant panel' }).click();
  await page.getByRole('button', { name: 'Collapse assistant panel' }).click();
  const savedPreferences = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem('straggler-fixture-ui-preferences') || '{}'),
    );
  await expect.poll(savedPreferences).toMatchObject({ presenceExpanded: false });
  expect(await savedPreferences()).not.toHaveProperty('directSearchNoticeVersion');

  await chip(page).click();
  await expect(notice).toBeVisible();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await notice.getByRole('button', { name: 'Got it' }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  expect(await savedPreferences()).toHaveProperty('directSearchNoticeVersion', 4);
});

test('Use both saves the disclosed order and restores search after restart', async ({ page }) => {
  await ready(page, 'web-direct-engines');
  const notice = page.getByRole('dialog', { name: 'Web search', exact: true });
  await chip(page).click();
  await notice.getByRole('button', { name: 'Not now' }).click();
  await send(page, 'No consent yet');
  await expect(page.locator('.web-search-activity')).toHaveCount(0);
  await chip(page).click();
  await notice.getByRole('button', { name: 'Use both' }).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await send(page, 'Question after a restart');
  const activity = page.locator('.web-search-activity');
  await page.locator('.message.assistant').last().locator('.source-groups > summary').click();
  await activity.locator('summary').click();
  await expect(activity.locator('.web-search-engines li')).toHaveText([
    'KeenableRate limited',
    'Parallel2 results',
  ]);
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(chip(page)).toBeEnabled();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
});

test('failed switch-off prevents further searches and offers to retry saving', async ({ page }) => {
  await ready(page);
  await enable(page);
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (
        key === 'straggler-fixture-ui-preferences' &&
        JSON.parse(value).webSearchEnabled === false
      ) {
        Storage.prototype.setItem = setItem;
        throw new Error('Cannot save the switch.');
      }
      setItem.call(this, key, value);
    };
  });
  await chip(page).click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('alert')).toContainText('off for this session');
  await send(page, 'Keep this question local');
  await expect(page.locator('.web-search-activity')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry saving' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.reload();
  await expect(chip(page)).toBeEnabled();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
});

test('linked file history suspends search only in the affected chat', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-projects-web-normal',
      JSON.stringify([
        {
          id: '10000000-0000-4000-8000-000000000001',
          name: 'Research',
          description: '',
          instructions: '',
          starred: true,
          archived: false,
          createdAt: 1,
          updatedAt: 1,
          files: [],
        },
      ]),
    );
    localStorage.setItem(
      'straggler-fixture-web-normal',
      JSON.stringify([
        {
          id: '20000000-0000-4000-8000-000000000001',
          title: 'Linked history',
          localFiles: true,
          messages: [],
          createdAt: 1,
          updatedAt: 1,
        },
      ]),
    );
  });
  await ready(page);
  await enable(page);
  await page.getByRole('button', { name: 'Linked history', exact: true }).click();
  await expect(chip(page)).toBeDisabled();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'false');
  await send(page, 'Continue without searching');
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).webSearch,
    ),
  ).toBe(false);
  await page.locator('[data-control-id="button-project-research"]').click();
  await expect(chip(page)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-control-id="textarea-start-chat"]').fill('Search again');
  await page.locator('[data-control-id="button-start-chat"]').click();
  await expect(page.locator('.web-search-activity')).toHaveCount(1);
});
