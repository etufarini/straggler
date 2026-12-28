import { selectValue } from './select';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Project } from '../../src/domain/projects';
import type { Conversation } from '../../src/domain/types';
import { tabToNextControl } from './keyboard';

const ids = {
  research: '10000000-0000-4000-8000-000000000001',
  server: '10000000-0000-4000-8000-000000000002',
  product: '10000000-0000-4000-8000-000000000003',
  archived: '10000000-0000-4000-8000-000000000004',
  ownChat: '20000000-0000-4000-8000-000000000001',
  memberChat: '20000000-0000-4000-8000-000000000002',
  otherChat: '20000000-0000-4000-8000-000000000003',
};

function projects(): Project[] {
  const base = {
    description: '',
    instructions: '',
    starred: false,
    archived: false,
    createdAt: 1,
    updatedAt: 1,
    files: [],
  };
  return [
    {
      ...base,
      id: ids.research,
      name: 'Thesis research',
      description: 'Sources and chapter planning',
      instructions: 'Use the research project instructions.',
      starred: true,
      updatedAt: 40,
      files: [
        {
          id: '30000000-0000-4000-8000-000000000001',
          name: 'notes.md',
          extension: 'md',
          size: 24,
          text: 'Included research notes.',
          included: true,
        },
        {
          id: '30000000-0000-4000-8000-000000000002',
          name: 'excluded.txt',
          extension: 'txt',
          size: 20,
          text: 'Excluded project text.',
          included: false,
        },
      ],
    },
    { ...base, id: ids.server, name: 'Home server setup', starred: true, updatedAt: 20 },
    { ...base, id: ids.product, name: 'Product launch brief', updatedAt: 30 },
    { ...base, id: ids.archived, name: 'Recipe collection', archived: true, updatedAt: 10 },
  ];
}

function chat(id: string, title: string, projectId?: string): Conversation {
  return {
    id,
    title,
    createdAt: 1,
    updatedAt: 10,
    model: '/fixture/models/example.gguf',
    ...(projectId ? { projectId } : {}),
    messages: [
      {
        id: `${id.slice(0, -1)}4`,
        role: 'user',
        content: 'Earlier question',
        reasoning: '',
        status: 'complete',
      },
      {
        id: `${id.slice(0, -1)}5`,
        role: 'assistant',
        content: 'Earlier answer',
        reasoning: 'Earlier reasoning',
        status: 'complete',
      },
    ],
  };
}

function history(): Conversation[] {
  return [
    {
      ...chat(ids.ownChat, 'A chat with its own prompt'),
      options: { systemPrompt: 'Stored own instructions.', reasoning: null, effort: null },
    },
    chat(ids.memberChat, 'Existing research chat', ids.research),
    chat(ids.otherChat, 'Another research chat', ids.research),
  ];
}

function control(page: Page, id: string) {
  return page.locator(`[data-control-id="${id}"]`);
}

async function seed(
  page: Page,
  values: {
    projects?: Project[];
    history?: Conversation[];
    scenario?: 'normal' | 'cancel' | 'web-normal';
    flags?: Record<string, string>;
  } = {},
) {
  const scenario = values.scenario ?? 'normal';
  await page.addInitScript(
    ({ projectValues, chatValues, scenarioName, flags }) => {
      if (localStorage.getItem('straggler-r001-test-seeded')) return;
      localStorage.setItem('straggler-r001-test-seeded', 'true');
      localStorage.setItem(
        `straggler-fixture-projects-${scenarioName}`,
        JSON.stringify(projectValues),
      );
      localStorage.setItem(`straggler-fixture-${scenarioName}`, JSON.stringify(chatValues));
      localStorage.setItem('straggler-fixture-context-size', '16384');
      for (const [name, value] of Object.entries(flags)) localStorage.setItem(name, value);
    },
    {
      projectValues: values.projects ?? projects(),
      chatValues: values.history ?? history(),
      scenarioName: scenario,
      flags: values.flags ?? {},
    },
  );
  await page.goto(`/?scenario=${scenario}`);
  if (page.viewportSize()!.width < 900) await page.locator('#open-navigation').click();
  await expect(control(page, 'button-new-project')).toBeEnabled();
}

async function loadModel(page: Page) {
  await page.getByRole('button', { name: /^Choose model · / }).click();
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Server log · Ready', exact: true })).toBeVisible();
}

async function openResearch(page: Page) {
  await control(page, 'button-project-thesis-research').click();
  await expect(page.getByRole('heading', { name: 'Thesis research', exact: true })).toBeVisible();
}

test('project and chat columns adapt to the available space', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 900 });
  const project = projects()[0];
  project.instructions = 'Use the research project instructions. '.repeat(15);
  await seed(page, { projects: [project] });
  await openResearch(page);

  const bounds = (selector: string) =>
    page.locator(selector).evaluate((element) => {
      const { x, y, width, bottom } = element.getBoundingClientRect();
      return { x, y, width, bottom };
    });
  const title = await bounds('.project-detail-head');
  expect((await bounds('.project-side')).y).toBe(title.y);
  expect((await bounds('.project-start')).width).toBe((await bounds('.project-chat-list')).width);
  const details = page.getByRole('button', { name: /^Project details ·/ });
  const initialWidth = (await bounds('.project-start')).width;
  await details.click();
  await expect(page.locator('.project-side')).toBeHidden();
  expect((await bounds('.project-start')).width).toBeGreaterThan(initialWidth);
  await details.click();
  await expect(page.locator('.project-side')).toBeVisible();
  const preview = page.locator('#project-instructions-text');
  const more = page.getByRole('button', { name: 'Show more', exact: true });
  await expect(more).toBeVisible();
  const collapsed = (await bounds('#project-instructions-text')).bottom;
  await more.click();
  await expect(preview).toHaveText(project.instructions.trim());
  expect((await bounds('#project-instructions-text')).bottom).toBeGreaterThan(collapsed);
  await page.getByRole('button', { name: 'Show less', exact: true }).click();
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await loadModel(page);
  const draft = control(page, 'textarea-start-chat');
  await draft.fill('Keep this draft');
  await page.getByRole('button', { name: 'Stop server', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Stop server', exact: true })
    .click();
  await expect(page.locator('.project-start-note')).toContainText('Load a model');
  await expect(draft).toHaveText('Keep this draft');
  await page.setViewportSize({ width: 760, height: 560 });
  expect((await bounds('.project-side')).y).toBeGreaterThan(
    (await bounds('.project-detail-main')).bottom,
  );
  await control(page, 'button-open-existing-research-chat').click();
  await expect(page.locator('.message-column')).toBeVisible();
  for (const width of [760, 1440, 1920]) {
    await page.setViewportSize({ width, height: 820 });
    if (width === 1440) {
      await page.locator('#open-details').click();
      await expect(page.locator('#chat-details')).toBeVisible();
    }
    const main = await bounds('.chat-main');
    const column = await bounds('.message-column');
    expect(column.width).toBeGreaterThanOrEqual(Math.min(1100, main.width - 64));
    expect(column.width).toBeLessThanOrEqual(1100);
    for (const selector of ['.project-crumb', '.chat-main .composer']) {
      const box = await bounds(selector);
      expect(box.x).toBeCloseTo(column.x, 0);
      expect(box.width).toBeCloseTo(column.width, 0);
    }
  }
});

test('exports a Markdown transcript from a project chat menu at minimum size with enlarged text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await seed(page);
  await openResearch(page);
  await control(page, 'button-options-in-project-existing-research-chat').click();
  await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Chat title' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeHidden();
  await page.addStyleTag({
    content: '.chat-menu { --ui-fs-label: 26px; --ui-fs-badge: 22px; }',
  });
  await control(page, 'button-options-in-project-existing-research-chat').click();
  await control(page, 'menu-export-chat').click();
  const exportMenu = page.getByRole('menu', { name: 'Export', exact: true });
  const chatMenu = page.getByRole('menu', { name: 'Options for Existing research chat' });
  await expect(chatMenu).toBeInViewport({ ratio: 1 });
  await expect(exportMenu).toBeInViewport({ ratio: 1 });
  expect(await exportMenu.evaluate((panel) => panel.scrollWidth)).toBe(
    await exportMenu.evaluate((panel) => panel.clientWidth),
  );
  const exportBounds = await exportMenu.boundingBox();
  const chatBounds = await chatMenu.boundingBox();
  expect(exportBounds!.x + exportBounds!.width).toBeLessThan(chatBounds!.x);
  await exportMenu.getByRole('menuitem', { name: 'Markdown transcript…', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('straggler-fixture-export')))
    .toBe(
      '# Existing research chat\n\n## User\n\nEarlier question\n\n## Assistant\n\nEarlier answer\n',
    );
});

test('single-file projects use singular file and chat counts, including included totals', async ({
  page,
}) => {
  const project = projects()[0];
  project.files = project.files.slice(0, 1);
  await seed(page, {
    projects: [project],
    history: [chat(ids.memberChat, 'One chat', project.id)],
  });
  await control(page, 'button-all-projects').click();
  const metadata = page.locator('.project-card .project-meta');
  await expect(metadata).toContainText('1 chat');
  await expect(metadata).toContainText('1 file');
  await expect(metadata).not.toContainText('1 chats');
  await expect(metadata).not.toContainText('1 files');
  await openResearch(page);
  await expect(page.locator('.project-start-note')).toContainText('1 of 1 file');
  await expect(page.locator('.project-start-note')).not.toContainText('1 of 1 files');
  await expect(page.locator('.project-capacity strong').last()).toHaveText('Estimate.');
});

async function openOwnChat(page: Page) {
  await control(page, 'button-a-chat-with-its-own-prompt').click();
  await expect(page.getByText('Earlier answer', { exact: true })).toBeVisible();
}

async function readProjects(page: Page, scenario = 'normal'): Promise<Project[]> {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '[]'),
    `straggler-fixture-projects-${scenario}`,
  );
}

async function readHistory(page: Page, scenario = 'normal'): Promise<Conversation[]> {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? '[]'),
    `straggler-fixture-${scenario}`,
  );
}

async function lastRequest(page: Page): Promise<{
  conversationId: string;
  messages: { role: string; content: string }[];
}> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('straggler-fixture-request')!));
}

test('CHAT-01 and PROJ-02 create the first project with field validation and focus recovery', async ({
  page,
  browserName,
}) => {
  await seed(page, { projects: [], history: [] });
  await control(page, 'button-all-projects').click();
  await expect(
    page.getByText('Group chats that share instructions and files.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible();
  const create = control(page, 'button-create-first-project');
  await create.click();
  const name = control(page, 'input-project-name');
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await expect(name).toBeFocused();
  await control(page, 'button-create-project').click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  const errorId = await name.getAttribute('aria-describedby');
  expect(errorId).toContain('name-error');
  await expect(dialog.getByRole('alert')).toHaveText('Enter a name for the project.');
  await name.fill('A'.repeat(80));
  await expect(name).toHaveValue('A'.repeat(80));
  const description = control(page, 'textarea-project-description');
  await description.fill('D'.repeat(200));
  await expect(dialog).toContainText('200 / 200');
  await control(page, 'button-create-project').focus();
  await tabToNextControl(page, browserName);
  await expect(name).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(create).toBeFocused();
  await create.click();
  await name.fill('First project');
  await description.fill('Kept on this device');
  await control(page, 'button-create-project').click();
  await expect(page.getByRole('heading', { name: 'First project', exact: true })).toBeVisible();
  await expect
    .poll(async () => (await readProjects(page))[0]?.description)
    .toBe('Kept on this device');
  await expect(page.getByText('No chats yet.', { exact: false })).toBeVisible();
});

test('PROJ-04 rejects case-insensitive duplicate names including archived projects and edits details', async ({
  page,
}) => {
  await seed(page);
  await control(page, 'button-new-project').click();
  await control(page, 'input-project-name').fill('  RECIPE COLLECTION  ');
  await control(page, 'button-create-project').click();
  await expect(page.getByRole('dialog', { name: 'New project' })).toContainText('already exists');
  await expect(control(page, 'input-project-name')).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Escape');
  await openResearch(page);
  await control(page, 'button-options-for-current-project').click();
  await control(page, 'button-edit-project-details').click();
  await control(page, 'input-project-name').fill('THESIS RESEARCH');
  await control(page, 'textarea-project-description').fill('Updated description');
  await control(page, 'button-save-project-details').click();
  await expect(page.getByRole('heading', { name: 'THESIS RESEARCH', exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await readProjects(page)).find((value) => value.id === ids.research)?.description,
    )
    .toBe('Updated description');
});

test('CHAT-02 and PROJ-01 support star, description search, sort and arrow-key tabs', async ({
  page,
}) => {
  await seed(page);
  await control(page, 'button-all-projects').click();
  await expect(page.getByRole('tab', { name: 'Active (3)' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const cards = page.locator('.project-card-open');
  await expect(cards).toHaveText(['Thesis research', 'Product launch brief', 'Home server setup']);
  await selectValue(control(page, 'select-sort-projects'), 'name');
  await expect(cards).toHaveText(['Home server setup', 'Product launch brief', 'Thesis research']);
  await control(page, 'button-star-product-launch-brief').click();
  await expect(control(page, 'button-project-product-launch-brief')).toBeVisible();
  await expect(control(page, 'button-star-product-launch-brief')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await control(page, 'input-search-projects').fill('chapter planning');
  await expect(cards).toHaveText(['Thesis research']);
  await control(page, 'input-search-projects').fill('no matching project');
  await expect(
    page.getByText('No projects match “no matching project”.', { exact: false }),
  ).toBeVisible();
  await control(page, 'button-clear-search').click();
  await expect(control(page, 'input-search-projects')).toBeFocused();
  await control(page, 'tab-active-projects').focus();
  await page.keyboard.press('ArrowRight');
  await expect(control(page, 'tab-archived-projects')).toBeFocused();
  await expect(control(page, 'tab-archived-projects')).toHaveAttribute('aria-selected', 'true');
  await expect(cards).toHaveText(['Recipe collection']);
  await page.keyboard.press('ArrowLeft');
  await expect(cards).toHaveCount(3);
  await page.reload();
  await expect(control(page, 'button-project-product-launch-brief')).toBeVisible();
});

test('PROJ-03 and PROJ-05 switch between full context and project search across file thresholds', async ({
  page,
}) => {
  const values = projects();
  values[0].files.push(
    {
      id: '30000000-0000-4000-8000-000000000003',
      name: 'large.txt',
      extension: 'txt',
      size: 38000,
      text: 'x'.repeat(38000),
      included: false,
    },
    {
      id: '30000000-0000-4000-8000-000000000004',
      name: 'extra.txt',
      extension: 'txt',
      size: 16000,
      text: 'y'.repeat(16000),
      included: false,
    },
  );
  await seed(page, { projects: values });
  await loadModel(page);
  await openResearch(page);
  const draft = control(page, 'textarea-start-chat');
  await draft.fill('Keep this first message through recovery');
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await control(page, 'switch-include-large-txt').click();
  await expect(page.getByText('Close to the limit', { exact: true })).toBeVisible();
  await control(page, 'switch-include-extra-txt').click();
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Search mode' })).toBeVisible();
  await expect(control(page, 'switch-include-extra-txt')).toHaveAccessibleName(
    'Include extra.txt in project search',
  );
  await expect(control(page, 'meter-project-context')).toHaveAttribute(
    'aria-valuetext',
    /over the limit/,
  );
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-request'))).toBeNull();
  await control(page, 'button-review-files').click();
  await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeFocused();
  await control(page, 'button-change-context-size').click();
  await expect(page.getByRole('combobox', { name: 'Context size', exact: true })).toBeFocused();
  await expect(
    page.getByRole('navigation', { name: 'Settings sections', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Model settings', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  await expect(draft).toHaveText('Keep this first message through recovery');
  await control(page, 'switch-include-extra-txt').click();
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await expect(control(page, 'switch-include-extra-txt')).toHaveAttribute('aria-checked', 'false');
  await page.reload();
  await openResearch(page);
  await expect(control(page, 'switch-include-large-txt')).toHaveAttribute('aria-checked', 'true');
  await expect(control(page, 'switch-include-extra-txt')).toHaveAttribute('aria-checked', 'false');
});

test('D011 sends only selected passages, preserves drafts on search failure and opens saved sources @platform', async ({
  page,
}) => {
  const values = projects();
  values[0].files[0].text = 'Included research notes. ' + 'Extra content '.repeat(4000);
  await seed(page, {
    projects: values,
    scenario: 'web-normal',
    flags: { 'straggler-fixture-project-search-error': 'true' },
  });
  await loadModel(page);
  await openResearch(page);
  await control(page, 'textarea-start-chat').fill('Research notes');
  await control(page, 'button-start-chat').click();
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(draft).toHaveText('Research notes');
  await expect(page.getByRole('alert')).toContainText('Couldn’t search project files.');
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-request'))).toBeNull();
  const webSearch = page.getByRole('button', { name: 'Web search', exact: true });
  await webSearch.click();
  await page.getByRole('button', { name: 'Got it', exact: true }).click();
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t search project files.');
  await expect(webSearch).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-project-search-error'));
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.message-sources summary').first()).toContainText('1 document');
  await expect(
    page.locator('.message-sources .source-group').filter({ hasText: 'notes.md' }),
  ).toContainText('1 passage');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  const request = await lastRequest(page);
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).webSearch,
    ),
  ).toBe(true);
  expect(request.messages[0].content).not.toContain('[P1]');
  expect(request.messages.at(-1)?.content).toContain('[P1] notes.md · section 1');
  expect(request.messages[0].content).not.toContain('Excluded project text');
  expect(request.messages[0].content.length).toBeLessThan(400);
  await page.reload();
  await control(page, 'button-chat-research-notes').click();
  await page.getByRole('button', { name: 'Expand assistant panel' }).click();
  await expect(page.getByRole('region', { name: 'Latest response sources' })).toContainText(
    'notes.md · section 1',
  );
  await expect(page.locator('.message.assistant .web-citation')).toHaveText(['1', '2', '3']);
  const source = page.getByRole('button', { name: 'Project source 3: notes.md · section 1' });
  await source.click();
  const viewer = page.getByRole('dialog', { name: 'notes.md · section 1' });
  await expect(viewer.getByLabel('Cited passage')).toContainText('Included research notes.');
  await viewer.getByText('Full file text').click();
  await expect(viewer.locator('details pre')).toContainText('Extra content');
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(source).toBeFocused();
  await page
    .getByRole('region', { name: 'Latest response sources' })
    .locator('summary')
    .first()
    .click();
  const sourceEntry = page
    .getByRole('region', { name: 'Latest response sources' })
    .getByRole('button', { name: 'notes.md · section 1', exact: true });
  await sourceEntry.click();
  await expect(viewer).toBeVisible();
  await viewer.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(viewer).toHaveCount(0);
  await expect(sourceEntry).toBeFocused();
});

test('PROJ-03 starts a member chat with stable project prefix and sidebar New chat stays outside', async ({
  page,
}) => {
  const defaultPrompt = 'Applied default.';
  await seed(page, {
    flags: {
      'straggler-fixture-chat-defaults-normal': JSON.stringify({
        chat_system_prompt: defaultPrompt,
      }),
    },
  });
  await loadModel(page);
  await openResearch(page);
  await control(page, 'textarea-start-chat').fill('First project question');
  await control(page, 'button-start-chat').click();
  await expect(control(page, 'button-crumb-project')).toHaveText('Thesis research');
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  const first = await lastRequest(page);
  expect(first.messages[0]).toEqual({
    role: 'system',
    content: `Use the research project instructions.\n\n${defaultPrompt}\n\n--- BEGIN ATTACHMENT "notes.md" ---\nIncluded research notes.\n--- END ATTACHMENT "notes.md" ---`,
  });
  expect(first.messages[1]).toEqual({ role: 'user', content: 'First project question' });
  expect(JSON.stringify(first)).not.toContain('Excluded project text');
  await expect
    .poll(
      async () =>
        (await readHistory(page)).find((value) => value.id === first.conversationId)?.projectId,
    )
    .toBe(ids.research);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Second project question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  expect((await lastRequest(page)).messages[0]).toEqual(first.messages[0]);
  await control(page, 'button-new-chat').click();
  await expect(control(page, 'button-crumb-project')).toHaveCount(0);
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Outside project question');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  expect((await lastRequest(page)).messages[0]).toEqual({
    role: 'system',
    content: defaultPrompt,
  });
  expect((await lastRequest(page)).messages[1]).toEqual({
    role: 'user',
    content: 'Outside project question',
  });
});

test('CHAT-20 combines prompts on move, preserves exports and supports remove and Undo', async ({
  page,
}) => {
  await seed(page);
  await openOwnChat(page);
  const trigger = control(page, 'button-options-for-a-chat-with-its-own-prompt');
  await trigger.click();
  await control(page, 'button-move-to-project').click();
  const dialog = page.getByRole('dialog', { name: 'Move “A chat with its own prompt”' });
  await expect(control(page, 'input-find-project')).toBeFocused();
  await control(page, 'input-find-project').fill('Thesis');
  const list = page.getByRole('listbox', { name: 'Active projects' });
  await list.focus();
  await page.keyboard.press('ArrowDown');
  await expect(control(page, 'option-project-thesis-research')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(dialog).toContainText('alongside this chat’s custom prompt');
  await expect(control(page, 'button-confirm-move')).toHaveText('Move to Thesis research');
  await control(page, 'button-confirm-move').click();
  await expect(control(page, 'button-crumb-project')).toBeVisible();
  for (const exportControl of ['button-export-chat', 'button-export-with-reasoning']) {
    await trigger.click();
    await control(page, 'menu-export-chat').click();
    await control(page, exportControl).click();
    const exported = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('straggler-fixture-export')!),
    );
    expect(exported.version).toBe(1);
    expect(exported.conversation.messages[0]).toEqual({
      role: 'system',
      content: 'Use the research project instructions.\n\nStored own instructions.',
    });
    expect(JSON.stringify(exported)).not.toContain('Included research notes.');
  }
  await trigger.click();
  await control(page, 'button-move-to-project').click();
  await expect(control(page, 'option-project-thesis-research')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await control(page, 'button-remove-from-project').click();
  await expect(control(page, 'button-crumb-project')).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await readHistory(page)).find((value) => value.id === ids.ownChat)?.ownSystemPrompt,
    )
    .toBe('Stored own instructions.');
  await trigger.click();
  await control(page, 'menu-export-chat').click();
  await control(page, 'button-export-chat').click();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-export')!).conversation.messages[0],
    ),
  ).toEqual({ role: 'system', content: 'Stored own instructions.' });
  await control(page, 'button-undo').click();
  await expect(control(page, 'button-crumb-project')).toBeVisible();
  await page.reload();
  await control(page, 'button-chat-a-chat-with-its-own-prompt').click();
  await expect(control(page, 'button-crumb-project')).toBeVisible();
});

test('CHAT-21 edits both prompts from a project chat and previews, sends and exports the combined text', async ({
  page,
  browserName,
}) => {
  await seed(page);
  await loadModel(page);
  await control(page, 'button-chat-existing-research-chat').click();
  const chip = control(page, 'button-system-prompt');
  await expect(chip).toContainText('Default');
  await chip.click();
  await control(page, 'button-project-instructions-from-prompt').click();
  const editor = page.getByRole('dialog', { name: 'Project instructions', exact: true });
  await expect(editor).toContainText('added before each chat’s system prompt');
  const instructions = control(page, 'textarea-edit-project-instructions');
  await expect(instructions).toBeFocused();
  await instructions.fill('Updated shared instructions.');
  await expect(editor).toContainText('≈');
  await control(page, 'button-save-instructions').focus();
  await tabToNextControl(page, browserName);
  await expect(editor.getByRole('button', { name: 'Close project instructions' })).toBeFocused();
  await control(page, 'button-save-instructions').click();
  await expect(editor).toHaveCount(0);
  await expect(chip).toBeFocused();
  await chip.click();
  const prompt = page.getByRole('dialog', { name: 'System prompt', exact: true });
  await prompt.getByRole('radio', { name: /This chat/ }).check();
  await prompt
    .getByRole('textbox', { name: 'System prompt instructions' })
    .fill('Chat instructions.');
  await prompt.getByText('Effective system prompt', { exact: true }).click();
  const combined = 'Updated shared instructions.\n\nChat instructions.';
  await expect(prompt.getByRole('textbox', { name: 'Effective system prompt' })).toHaveValue(
    combined,
  );
  await prompt.getByRole('button', { name: 'Apply to this chat' }).click();
  await expect(chip).toContainText('This chat');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Use both prompts');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeVisible();
  expect((await lastRequest(page)).messages[0]).toEqual({
    role: 'system',
    content:
      combined +
      '\n\n--- BEGIN ATTACHMENT "notes.md" ---\nIncluded research notes.\n--- END ATTACHMENT "notes.md" ---',
  });
  await control(page, 'button-options-for-existing-research-chat').click();
  await control(page, 'menu-export-chat').click();
  await control(page, 'button-export-chat').click();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-export')!).conversation.messages[0],
    ),
  ).toEqual({ role: 'system', content: combined });
  await page.reload();
  await control(page, 'button-chat-existing-research-chat').click();
  await chip.click();
  await expect(prompt.getByRole('textbox', { name: 'System prompt instructions' })).toHaveValue(
    'Chat instructions.',
  );
  await page.keyboard.press('Escape');
  await control(page, 'button-crumb-project').click();
  await expect(page.getByRole('heading', { name: 'Thesis research', exact: true })).toBeVisible();
  await expect(page.getByText('Updated shared instructions.', { exact: true })).toBeVisible();
});

test('a project chat can clear an oversized inherited prompt and send with the shared instructions', async ({
  page,
}) => {
  await seed(page, {
    flags: {
      'straggler-fixture-chat-defaults-normal': JSON.stringify({
        chat_system_prompt: 'x'.repeat(5000),
      }),
      'straggler-fixture-context-size': '1024',
    },
  });
  await loadModel(page);
  await control(page, 'button-chat-existing-research-chat').click();
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Use just the shared prompt');
  await expect(
    page.getByText('Prompts and files exceed the context budget', { exact: true }),
  ).toBeVisible();
  await expect(send).toBeDisabled();
  await control(page, 'button-system-prompt').click();
  const prompt = page.getByRole('dialog', { name: 'System prompt', exact: true });
  await prompt.getByRole('radio', { name: /This chat/ }).check();
  await prompt.getByRole('textbox', { name: 'System prompt instructions' }).fill('');
  await prompt.getByRole('button', { name: 'Apply to this chat' }).click();
  await send.click();
  await expect(send).toBeVisible();
  expect((await lastRequest(page)).messages[0].content).toContain(
    'Use the research project instructions.\n\n--- BEGIN ATTACHMENT',
  );
});

test('CHAT-20 creates a destination when no projects exist and preserves an explicitly empty own prompt', async ({
  page,
}) => {
  const own = history()[0];
  own.options = { systemPrompt: '', reasoning: null, effort: null };
  await seed(page, { projects: [], history: [own] });
  await openOwnChat(page);
  await control(page, 'button-options-for-a-chat-with-its-own-prompt').click();
  await control(page, 'button-move-to-project').click();
  await expect(page.getByRole('dialog')).toContainText(
    'No active projects yet. Create one to move this chat into it.',
  );
  await control(page, 'button-new-project-for-chat').click();
  await control(page, 'input-project-name').fill('A new destination');
  await control(page, 'button-create-project').click();
  await expect(page.getByRole('heading', { name: 'A new destination', exact: true })).toBeVisible();
  const storedProjects = await readProjects(page);
  await expect.poll(async () => (await readHistory(page))[0].projectId).toBe(storedProjects[0].id);
  expect((await readHistory(page))[0].ownSystemPrompt).toBe('');
  await control(page, 'button-open-a-chat-with-its-own-prompt').click();
  await control(page, 'button-options-for-a-chat-with-its-own-prompt').click();
  await control(page, 'button-remove-from-project').click();
  await control(page, 'button-options-for-a-chat-with-its-own-prompt').click();
  await control(page, 'menu-export-chat').click();
  await control(page, 'button-export-chat').click();
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('straggler-fixture-export')!).conversation.messages[0].role,
    ),
  ).toBe('user');
});

test('DIALOG-08 archives read-only projects, restores them and offers Undo', async ({ page }) => {
  await seed(page);
  await loadModel(page);
  await openResearch(page);
  await control(page, 'button-options-for-current-project').click();
  await control(page, 'button-archive-project-menu').click();
  await expect(page.getByRole('alertdialog')).toContainText('Its chats stay readable');
  await control(page, 'button-archive-project').click();
  await expect(page.getByText('This project is archived', { exact: true })).toBeVisible();
  await expect(control(page, 'button-project-thesis-research')).toHaveCount(0);
  await expect(control(page, 'textarea-start-chat')).toBeDisabled();
  await expect(control(page, 'switch-include-notes-md')).toBeDisabled();
  await expect(control(page, 'button-edit-instructions')).toHaveCount(0);
  await control(page, 'button-open-existing-research-chat').click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  await control(page, 'button-system-prompt').click();
  await expect(page.getByRole('button', { name: 'Apply to this chat' })).toBeDisabled();
  await control(page, 'button-project-instructions-from-prompt').click();
  await expect(control(page, 'textarea-edit-project-instructions')).toHaveAttribute('readonly', '');
  await expect(control(page, 'button-save-instructions')).toBeDisabled();
  await page.keyboard.press('Escape');
  await control(page, 'button-restore-from-chat').click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeEnabled();
  await control(page, 'button-undo').click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  await control(page, 'button-all-projects').click();
  await control(page, 'tab-archived-projects').click();
  await control(page, 'button-options-for-project-thesis-research').click();
  await expect(control(page, 'button-delete-project-menu')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await control(page, 'button-restore-project-menu').click();
  await control(page, 'tab-active-projects').click();
  await expect(control(page, 'button-open-project-thesis-research')).toBeVisible();
});

test('DIALOG-07 keeps chats by default and restores their own prompts without exporting files', async ({
  page,
}) => {
  const chats = history();
  chats[1].ownSystemPrompt = 'Member own prompt';
  await seed(page, { history: chats });
  await openResearch(page);
  await control(page, 'button-options-for-current-project').click();
  await control(page, 'button-delete-project-menu').click();
  await expect(control(page, 'checkbox-also-delete-chats')).not.toBeChecked();
  await expect(control(page, 'button-delete-project')).toHaveText('Delete project');
  await control(page, 'button-delete-project').click();
  await expect
    .poll(async () => (await readProjects(page)).some((value) => value.id === ids.research))
    .toBe(false);
  await expect
    .poll(
      async () => (await readHistory(page)).find((value) => value.id === ids.memberChat)?.projectId,
    )
    .toBeNull();
  await control(page, 'button-existing-research-chat').click();
  await expect(control(page, 'button-crumb-project')).toHaveCount(0);
  await control(page, 'button-options-for-existing-research-chat').click();
  await control(page, 'menu-export-chat').click();
  await control(page, 'button-export-chat').click();
  expect(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem('straggler-fixture-export')!).conversation.messages[0],
    ),
  ).toEqual({ role: 'system', content: 'Member own prompt' });
  await expect(control(page, 'button-undo')).toHaveCount(0);
});

test('DIALOG-07 deletes member chats only after selecting the explicit destructive option @smoke', async ({
  page,
}) => {
  await seed(page);
  await openResearch(page);
  await control(page, 'button-options-for-current-project').click();
  await control(page, 'button-delete-project-menu').click();
  await control(page, 'checkbox-also-delete-chats').check();
  await expect(control(page, 'button-delete-project')).toHaveText('Delete project and 2 chats');
  await control(page, 'button-delete-project').click();
  await expect
    .poll(async () => (await readHistory(page)).map((value) => value.id))
    .toEqual([ids.ownChat]);
  await expect(control(page, 'button-chat-existing-research-chat')).toHaveCount(0);
});

test('PROJ-03 adds supported text, removes files with Undo and keeps errors explicit', async ({
  page,
}) => {
  await seed(page);
  await openResearch(page);
  await page.evaluate(() =>
    localStorage.setItem(
      'straggler-fixture-attachment-paths',
      JSON.stringify(['/fixture/report.pdf']),
    ),
  );
  await page.evaluate(() => localStorage.setItem('straggler-fixture-reading-paused', 'true'));
  await control(page, 'button-add-project-files').click();
  const reading = page
    .getByRole('list', { name: 'Project files' })
    .locator('li')
    .filter({ hasText: 'report.pdf' });
  await expect(reading.getByRole('status')).toHaveText('Reading text…');
  await expect(
    reading.getByRole('button', { name: 'Remove report.pdf from the project' }),
  ).toBeDisabled();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-reading-paused'));
  await expect(reading.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Project files' })).toContainText('report.pdf');
  await control(page, 'button-remove-file-report-pdf').click();
  await expect(page.getByRole('list', { name: 'Project files' })).not.toContainText('report.pdf');
  await control(page, 'button-undo').click();
  await expect(page.getByRole('list', { name: 'Project files' })).toContainText('report.pdf');
  await page.evaluate(() =>
    localStorage.setItem(
      'straggler-fixture-attachment-paths',
      JSON.stringify(['/fixture/image.png']),
    ),
  );
  await control(page, 'button-add-project-files').click();
  const failure = page.getByRole('alert').filter({ hasText: 'Couldn’t load or save project data' });
  await expect(failure).toContainText('This file type is not supported.');
  await expect(page.getByRole('list', { name: 'Project files' })).toContainText('report.pdf');
  const failedRow = page
    .getByRole('list', { name: 'Project files' })
    .locator('li')
    .filter({ hasText: 'image.png' });
  await expect(failedRow.getByRole('alert')).toHaveText('This file type is not supported.');
  await failedRow.getByRole('button', { name: 'Remove image.png from the project' }).click();
  await expect(failedRow).toHaveCount(0);
  expect(
    (await readProjects(page))
      .find((value) => value.id === ids.research)
      ?.files.map((file) => file.name),
  ).not.toContain('image.png');
  await page.getByRole('button', { name: 'Retry loading projects', exact: true }).click();
  await expect(failure).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Project files' })).toContainText('report.pdf');
});

test('PROJ-03 routes native file drops to the visible project without altering the hidden chat', async ({
  page,
}) => {
  await seed(page);
  await openOwnChat(page);
  await openResearch(page);
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('straggler-fixture-drag-drop', {
        detail: {
          type: 'drop',
          paths: ['/fixture/project-only.docx'],
          position: { x: 800, y: 500 },
        },
      }),
    ),
  );
  await expect(page.getByRole('list', { name: 'Project files' })).toContainText(
    'project-only.docx',
  );
  expect(
    (await readHistory(page)).find((value) => value.id === ids.ownChat)?.attachments ?? [],
  ).toEqual([]);
  expect(
    (await readProjects(page)).find((value) => value.id === ids.research)?.files.at(-1)?.text,
  ).toBe('Extracted fixture text from project-only.docx.');
});

test('Q1 permits unknown capacity, restores rejected drafts and retries without duplicating a turn', async ({
  page,
}) => {
  await seed(page, {
    history: [],
    flags: {
      'straggler-fixture-context-unavailable': 'true',
      'straggler-fixture-tokenize-unavailable': 'true',
      'straggler-fixture-context-rejection': 'true',
    },
  });
  await loadModel(page);
  await openResearch(page);
  await expect(page.getByText('Capacity unavailable', { exact: true })).toBeVisible();
  await expect(page.locator('.project-capacity')).toContainText('≈');
  await expect(control(page, 'meter-project-context')).toHaveCount(0);
  await control(page, 'textarea-start-chat').fill('Do not lose my rejected draft');
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await control(page, 'button-start-chat').click();
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(draft).toHaveText('Do not lose my rejected draft');
  await expect(page.getByRole('button', { name: 'Review files', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Change context size in Settings', exact: true }),
  ).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-context-rejection'));
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  const request = await lastRequest(page);
  expect(request.messages.filter((message) => message.role === 'user')).toEqual([
    { role: 'user', content: 'Do not lose my rejected draft' },
  ]);
  expect(request.messages[0].content).toContain('Included research notes.');
});

test('Q1 learns newly available capacity in the same server run and blocks without losing the project draft', async ({
  page,
}) => {
  const values = projects();
  values[0].instructions = 'x'.repeat(5000);
  await seed(page, {
    projects: values,
    flags: {
      'straggler-fixture-context-unavailable': 'true',
      'straggler-fixture-context-size': '1024',
    },
  });
  await loadModel(page);
  await openResearch(page);
  const draft = control(page, 'textarea-start-chat');
  await draft.fill('Keep this draft when the context size becomes available');
  await expect(page.getByText('Capacity unavailable', { exact: true })).toBeVisible();
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await expect(control(page, 'meter-project-context')).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-context-unavailable'));
  await expect(
    page.getByText('This project does not fit in the context window', { exact: true }),
  ).toBeVisible();
  await expect(control(page, 'button-start-chat')).toBeDisabled();
  await expect(control(page, 'meter-project-context')).toHaveAttribute('aria-valuemax', '768');
  await expect(draft).toHaveText('Keep this draft when the context size becomes available');
  await expect(page.getByRole('button', { name: 'Server log · Ready', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-request'))).toBeNull();
});

test('Q2 preserves the sent prefix while shared edits apply next turn and only lifecycle mutations wait', async ({
  page,
}) => {
  await seed(page, { scenario: 'cancel' });
  await loadModel(page);
  await control(page, 'button-chat-existing-research-chat').click();
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Generate with the old shared prefix');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Stop response', exact: true })).toBeVisible();
  const first = await lastRequest(page);
  await control(page, 'button-options-for-existing-research-chat').click();
  await expect(control(page, 'button-move-to-project')).toHaveAttribute('aria-disabled', 'true');
  await expect(control(page, 'button-remove-from-project')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(page.getByRole('menu')).toContainText('Available when the response ends.');
  await page.keyboard.press('Escape');
  await control(page, 'button-options-for-another-research-chat').click();
  await expect(control(page, 'button-move-to-project')).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await control(page, 'button-move-to-project').click();
  await control(page, 'option-project-home-server-setup').click();
  await control(page, 'button-confirm-move').click();
  await expect
    .poll(
      async () =>
        (await readHistory(page, 'cancel')).find((value) => value.id === ids.otherChat)?.projectId,
    )
    .toBe(ids.server);
  await control(page, 'button-system-prompt').click();
  await control(page, 'button-project-instructions-from-prompt').click();
  await expect(
    page.getByRole('dialog', { name: 'Project instructions', exact: true }),
  ).toContainText('Changes apply from the next message.');
  await control(page, 'textarea-edit-project-instructions').fill(
    'New shared instructions for the next request.',
  );
  await control(page, 'button-save-instructions').click();
  expect((await lastRequest(page)).messages).toEqual(first.messages);
  await control(page, 'button-crumb-project').click();
  await control(page, 'button-options-for-current-project').click();
  await expect(control(page, 'button-archive-project-menu')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(control(page, 'button-delete-project-menu')).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(control(page, 'button-edit-project-details')).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(control(page, 'button-star-project-menu')).not.toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(control(page, 'switch-include-notes-md')).toBeEnabled();
  await control(page, 'switch-include-notes-md').click();
  await expect(control(page, 'switch-include-notes-md')).toHaveAttribute('aria-checked', 'false');
  expect((await lastRequest(page)).messages).toEqual(first.messages);
  await control(page, 'button-chat-existing-research-chat').click();
  await page.getByRole('button', { name: 'Stop response', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Use the updated project');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Stop response', exact: true })).toBeVisible();
  expect((await lastRequest(page)).messages[0]).toEqual({
    role: 'system',
    content: 'New shared instructions for the next request.',
  });
  await page.getByRole('button', { name: 'Stop response', exact: true }).click();
});

test('failed project saves preserve the instructions editor for an explicit retry', async ({
  page,
}) => {
  await seed(page);
  await openResearch(page);
  await control(page, 'button-edit-instructions').click();
  await control(page, 'textarea-edit-project-instructions').fill(
    'Keep this unsaved instruction edit',
  );
  await page.evaluate(() => localStorage.setItem('straggler-fixture-project-save-error', 'true'));
  await control(page, 'button-save-instructions').click();
  await expect(
    page.getByRole('dialog', { name: 'Project instructions', exact: true }),
  ).toBeVisible();
  await expect(control(page, 'textarea-edit-project-instructions')).toHaveValue(
    'Keep this unsaved instruction edit',
  );
  await expect(
    page.getByRole('dialog', { name: 'Project instructions', exact: true }).getByRole('alert'),
  ).toContainText('Project storage is not writable.');
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-project-save-error'));
  await control(page, 'button-save-instructions').click();
  await expect(page.getByRole('dialog', { name: 'Project instructions', exact: true })).toHaveCount(
    0,
  );
  await expect
    .poll(
      async () =>
        (await readProjects(page)).find((value) => value.id === ids.research)?.instructions,
    )
    .toBe('Keep this unsaved instruction edit');
});

test('archived member chats cannot change Reasoning or write request options', async ({ page }) => {
  const values = projects();
  values[0].archived = true;
  await seed(page, { projects: values });
  await loadModel(page);
  await control(page, 'button-chat-existing-research-chat').click();
  const before = await readHistory(page);
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeDisabled();
  await reasoning.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Reasoning', exact: true })).toHaveCount(0);
  expect(await readHistory(page)).toEqual(before);
  await expect(page.getByText('Conversation could not be saved', { exact: true })).toHaveCount(0);
});

for (const source of ['All projects', 'Project detail'] as const) {
  test(`import from ${source} preserves canceled/error views and opens a successful outside-project chat`, async ({
    page,
  }) => {
    await seed(page);
    if (source === 'All projects') await control(page, 'button-all-projects').click();
    else await openResearch(page);
    const heading = page.getByRole('heading', {
      name: source === 'All projects' ? 'Projects' : 'Thesis research',
      exact: true,
    });
    const actions = page.getByRole('button', { name: 'Chat actions' });
    await actions.click();
    const importAction = page.getByRole('menuitem', { name: 'Import JSON', exact: true });
    const initialHistory = await readHistory(page);
    await page.evaluate(() => localStorage.setItem('straggler-fixture-import-path', 'cancel'));
    await importAction.click();
    await actions.click();
    await expect(importAction).toBeEnabled();
    await expect(heading).toBeVisible();
    expect(await readHistory(page)).toEqual(initialHistory);
    await page.evaluate(() => {
      localStorage.removeItem('straggler-fixture-import-path');
      localStorage.setItem('straggler-fixture-import-error', 'true');
    });
    await importAction.click();
    const failure = page.getByRole('alert').filter({ hasText: 'Couldn’t import the chat' });
    await expect(failure).toBeVisible();
    await expect(failure).toContainText('import.json');
    await expect(failure).toContainText('unsupported role');
    await expect(
      failure.getByRole('button', { name: 'Choose another file', exact: true }),
    ).toBeVisible();
    await expect(heading).toBeVisible();
    expect(await readHistory(page)).toEqual(initialHistory);
    await page.evaluate(() => localStorage.removeItem('straggler-fixture-import-error'));
    await failure.getByRole('button', { name: 'Choose another file', exact: true }).click();
    await expect(page.locator('.message.user')).toContainText('Imported question');
    await expect(page.locator('.message.assistant')).toContainText('Imported answer');
    await expect(heading).toHaveCount(0);
    await expect(control(page, 'button-crumb-project')).toHaveCount(0);
    await expect(failure).toHaveCount(0);
    const saved = await readHistory(page);
    expect(saved).toHaveLength(initialHistory.length + 1);
    const imported = saved.find(
      (value) => !initialHistory.some((original) => original.id === value.id),
    );
    expect(imported?.messages[0].content).toBe('Imported question');
    expect(imported?.projectId ?? null).toBeNull();
  });
}

async function startBlockedProjectChat(page: Page) {
  await seed(page, { history: [], flags: { 'straggler-fixture-prompt-tokens': '20000' } });
  await loadModel(page);
  await openResearch(page);
  const draftText = 'Preserve this unsaved first project message';
  await control(page, 'textarea-start-chat').fill(draftText);
  await expect(control(page, 'button-start-chat')).toBeEnabled();
  await control(page, 'button-start-chat').click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveText(draftText);
  await expect(page.getByRole('alert')).toContainText('exceed the 16,384-token context');
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-request'))).toBeNull();
  expect(await readHistory(page)).toEqual([]);
  return draftText;
}

test('multi-select keeps an unsaved project chat and its draft after preflight blocks', async ({
  page,
}) => {
  const draftText = await startBlockedProjectChat(page);
  await control(page, 'button-all-projects').click();
  await page.getByRole('button', { name: 'Select projects' }).click();
  await page.getByLabel('Select all 3 projects').check();
  await page.getByRole('button', { name: 'Delete selected' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 3 projects?' });
  await expect(dialog.getByRole('checkbox', { name: /Also delete 1 chat/ })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Delete 3 projects' }).click();
  await expect(dialog).toHaveCount(0);
  const kept = await readHistory(page);
  expect(kept).toHaveLength(1);
  expect(kept[0].projectId).toBeNull();
  await page
    .locator('.conversation-row')
    .getByRole('button', { name: 'New chat', exact: true })
    .click();
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveText(draftText);
});

for (const deleteChats of [false, true]) {
  test(`deleting a project ${deleteChats ? 'deletes' : 'keeps'} its unsaved first chat after full-request preflight blocks`, async ({
    page,
  }) => {
    const draftText = await startBlockedProjectChat(page);
    await control(page, 'button-crumb-project').click();
    await control(page, 'button-options-for-current-project').click();
    await control(page, 'button-delete-project-menu').click();
    await expect(control(page, 'checkbox-also-delete-chats')).not.toBeChecked();
    await expect(page.getByRole('alertdialog')).toContainText('Also delete its 1 chat');
    if (deleteChats) await control(page, 'checkbox-also-delete-chats').check();
    await control(page, 'button-delete-project').click();
    await expect
      .poll(async () => (await readProjects(page)).some((value) => value.id === ids.research))
      .toBe(false);
    if (deleteChats) {
      await expect.poll(() => readHistory(page)).toEqual([]);
      await control(page, 'button-new-chat').click();
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveText('');
      await expect(
        page.locator('.conversation-row').getByRole('button', { name: 'New chat', exact: true }),
      ).toHaveCount(0);
    } else {
      await expect.poll(async () => (await readHistory(page)).length).toBe(1);
      const kept = (await readHistory(page))[0];
      expect(kept.projectId).toBeNull();
      expect(kept.messages).toEqual([]);
      await page
        .locator('.conversation-row')
        .getByRole('button', { name: 'New chat', exact: true })
        .click();
      await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveText(
        draftText,
      );
      await expect(control(page, 'button-crumb-project')).toHaveCount(0);
    }
  });
}

test('project chats filter and sort; replacing a file preserves its exclusion', async ({
  page,
}) => {
  await seed(page);
  await openResearch(page);
  const search = page.getByRole('searchbox', { name: 'Search project chats' });
  await search.fill('existing');
  await expect(page.locator('.project-chat-list li')).toHaveCount(1);
  await search.fill('');
  await selectValue(page.getByRole('combobox', { name: 'Sort chats' }), 'name');
  await expect(page.locator('.project-chat-list li').first()).toContainText(
    'Another research chat',
  );
  await page.evaluate(() =>
    localStorage.setItem(
      'straggler-fixture-attachment-paths',
      JSON.stringify(['/fixture/new-version.md']),
    ),
  );
  await page.getByRole('button', { name: 'Replace excluded.txt…' }).click();
  const files = page.getByRole('list', { name: 'Project files' });
  await expect(files).not.toContainText('excluded.txt');
  const replacement = files.locator('li').filter({ hasText: 'new-version.md' });
  await expect(replacement).toContainText('Excluded');
  await expect(files.locator('li')).toHaveCount(2);
});

test('D009 creates a branch at the selected response and keeps its draft and provenance', async ({
  page,
}) => {
  const values = history();
  const original = values[1];
  original.ownSystemPrompt = 'Preserve the chat prompt for later.';
  original.attachments = [
    {
      id: '30000000-0000-4000-8000-000000000003',
      name: 'local.txt',
      text: 'Retained attached text.',
      extension: 'txt',
      size: 22,
    },
  ];
  original.messages.push({
    id: '20000000-0000-4000-8000-000000000009',
    role: 'user',
    status: 'complete',
    content: 'Later question that belongs to the original',
    reasoning: '',
  });
  await seed(page, {
    history: values,
    flags: { 'straggler-fixture-fail-next-branch': 'true' },
  });
  await loadModel(page);
  await control(page, 'button-chat-existing-research-chat').click();
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await draft.fill('Keep my unsent draft');
  const branchButton = page.getByRole('button', { name: 'Branch in new chat', exact: true });
  await branchButton.click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t create the branch');
  await expect(page.getByText('Later question that belongs to the original')).toBeVisible();
  expect(await readHistory(page)).toHaveLength(values.length);
  await branchButton.click();
  const divider = page.getByRole('complementary', { name: 'Branch origin' });
  await expect(divider).toContainText('Branched from ‘Existing research chat’');
  await expect(divider).toBeFocused();
  await expect(draft).toHaveText('Keep my unsent draft');
  await expect(page.getByText('Later question that belongs to the original')).toHaveCount(0);
  const saved = (await readHistory(page)).find((value) => value.branchedFrom);
  expect(saved).toMatchObject({
    title: 'Existing research chat (branch)',
    projectId: ids.research,
    ownSystemPrompt: original.ownSystemPrompt,
    attachments: original.attachments,
    messages: original.messages.slice(0, 2),
    branchedFrom: { conversationId: original.id, messageId: original.messages[1].id },
  });
  await divider.getByRole('button', { name: 'Open original', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit response', exact: true })).toBeFocused();
  await expect(draft).toHaveText('Keep my unsent draft');
  await expect(page.getByText('Later question that belongs to the original')).toBeVisible();
  await page.evaluate((id) => {
    const key = 'straggler-fixture-normal';
    const chats = JSON.parse(localStorage.getItem(key)!);
    localStorage.setItem(key, JSON.stringify(chats.filter((chat: Conversation) => chat.id !== id)));
  }, original.id);
  await page.reload();
  await control(page, 'button-chat-existing-research-chat-branch').click();
  await expect(divider).toContainText('Original chat deleted');
  await expect(divider.getByRole('button', { name: 'Open original' })).toHaveCount(0);
});

test('D009 explains why branching is unavailable for archived and temporary chats', async ({
  page,
}) => {
  const archived = chat(ids.ownChat, 'Archived project chat', ids.archived);
  await seed(page, { history: [archived] });
  await loadModel(page);
  await control(page, 'button-chat-archived-project-chat').click();
  const branch = page.getByRole('button', { name: 'Branch in new chat', exact: true });
  await expect(branch).toBeDisabled();
  await expect(branch).toHaveAttribute('title', 'Restore this project to branch its chats.');
  await control(page, 'button-new-chat').click();
  await page.getByRole('button', { name: 'Temporary', exact: true }).click();
  await expect(page.locator('.workspace')).toHaveClass(/is-temporary/);
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Temporary response');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(branch).toBeDisabled();
  await expect(branch).toHaveAttribute('title', 'Branching is unavailable in temporary chats.');
  expect(await readHistory(page)).toHaveLength(1);
});

test('multi-select chats by range, filter, move, undo and confirm deletion', async ({ page }) => {
  await seed(page);
  const sidebar = page.locator('#sidebar');
  await control(page, 'button-a-chat-with-its-own-prompt').click({ modifiers: ['Control'] });
  const all = sidebar.getByRole('checkbox', { name: 'Select all 3 chats' });
  await expect(all).toBeChecked({ indeterminate: true });
  await sidebar.getByLabel('Select Another research chat').click({ modifiers: ['Shift'] });
  await expect(all).toBeChecked();
  await sidebar.getByRole('button', { name: 'Search chats' }).click();
  const search = sidebar.getByRole('textbox', { name: 'Search chats' });
  await search.fill('research');
  const filtered = sidebar.getByRole('checkbox', { name: 'Select all 2 chats' });
  await expect(filtered).toBeEnabled();
  await expect(filtered).not.toBeChecked();
  await search.press('Control+a');
  await expect(filtered).not.toBeChecked();
  await filtered.press('Control+a');
  await expect(filtered).toBeChecked();
  await sidebar.getByRole('button', { name: 'Move to project' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move 2 chats' });
  await selectValue(dialog.getByRole('combobox', { name: 'Destination' }), ids.server);
  await dialog.getByRole('button', { name: 'Move 2 chats' }).click();
  await expect(control(page, 'button-undo')).toBeVisible();
  expect((await readHistory(page)).filter((value) => value.projectId === ids.server)).toHaveLength(
    2,
  );
  await control(page, 'button-undo').click();
  await expect(page.getByText('Undone.')).toBeVisible();
  expect(
    (await readHistory(page)).filter((value) => value.projectId === ids.research),
  ).toHaveLength(2);
  await sidebar.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Select chats' }).click();
  await filtered.check();
  await filtered.press('Delete');
  const deletion = page.getByRole('dialog', { name: 'Delete 2 chats?' });
  await expect(deletion.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(deletion).toHaveCount(0);
  await expect(filtered).toBeChecked();
  await sidebar.getByRole('button', { name: 'Delete selected' }).click();
  await deletion.getByRole('button', { name: 'Delete 2 chats' }).click();
  await expect(deletion).toHaveCount(0);
  expect((await readHistory(page)).map((value) => value.id)).toEqual([ids.ownChat]);
});

test('multi-select projects archive, restore and keep chats by default on deletion', async ({
  page,
}) => {
  await seed(page);
  await control(page, 'button-all-projects').click();
  const select = page.getByRole('button', { name: 'Select projects' });
  await select.click();
  const all = page.getByLabel('Select all 3 projects');
  await all.check();
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await page.getByRole('button', { name: 'Archive 3 projects' }).click();
  await expect(page.getByRole('tab', { name: 'Archived (4)' })).toBeVisible();
  await control(page, 'tab-archived-projects').click();
  await select.click();
  await page.getByLabel('Select all 4 projects').check();
  await expect(page.getByRole('button', { name: 'Delete selected' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await control(page, 'tab-active-projects').click();
  await select.click();
  await page.getByLabel('Select Thesis research').check();
  await page.getByLabel('Select Home server setup').check();
  await page.getByRole('button', { name: 'Delete selected' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete 2 projects?' });
  const also = dialog.getByRole('checkbox');
  await expect(also).not.toBeChecked();
  await also.check();
  await expect(dialog.getByRole('button', { name: 'Delete 2 projects and 2 chats' })).toBeEnabled();
  await also.uncheck();
  await dialog.getByRole('button', { name: 'Delete 2 projects', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await control(page, 'button-all-projects').click();
  await expect(page.getByRole('tab', { name: 'Active (2)' })).toBeVisible();
  const chats = await readHistory(page);
  expect(chats).toHaveLength(3);
  expect(chats.every((chat) => !chat.projectId)).toBe(true);
});

test('multi-select in project detail stars chats and keeps selection on failure', async ({
  page,
}) => {
  await seed(page);
  await openResearch(page);
  await control(page, 'button-options-in-project-existing-research-chat').click();
  await control(page, 'button-select-chat').click();
  await page.getByLabel('Select all 2 chats').check();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-project-save-error', 'true'));
  const star = page
    .locator('.selection-actions')
    .getByRole('button', { name: 'Star', exact: true });
  await star.click();
  await expect(page.locator('.selection-actions')).toContainText(
    'Project storage is not writable.',
  );
  await expect(page.getByLabel('Select all 2 chats')).toBeChecked();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-project-save-error'));
  await star.click();
  await expect(control(page, 'button-undo')).toBeVisible();
  expect((await readHistory(page)).filter((chat) => chat.starred)).toHaveLength(2);
});

test('drag selected chats to a project card, confirm and undo', async ({ page }) => {
  await seed(page);
  await control(page, 'button-all-projects').click();
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Select chats' }).click();
  await page.getByLabel('Select all 3 chats').check();
  const row = page.locator('.selection-row').filter({ hasText: 'Existing research chat' });
  const target = control(page, 'button-open-project-home-server-setup');
  await row.dragTo(target);
  const review = page.getByRole('alertdialog');
  await expect(review).toContainText('Move 3 chats to “Home server setup”?');
  expect((await readHistory(page)).some((chat) => chat.projectId === ids.server)).toBe(false);
  await review.getByRole('button', { name: 'Move 3 chats' }).click();
  await control(page, 'button-undo').click();
  await expect(page.getByText('Undone.')).toBeVisible();
  expect((await readHistory(page)).filter((chat) => chat.projectId === ids.research)).toHaveLength(
    2,
  );
});

test('transfer all saved chats in one JSON bundle', async ({ page }) => {
  await seed(page);
  await control(page, 'button-a-chat-with-its-own-prompt').click({ modifiers: ['Control'] });
  await page.getByLabel('Select all 3 chats').check();
  await page.getByLabel('Export selected chats').click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const bundle = await page.evaluate(() => {
    localStorage.setItem('straggler-fixture-import-path', 'bundle');
    return localStorage.getItem('straggler-fixture-export')!;
  });
  expect(JSON.parse(bundle).conversations).toHaveLength(3);
  expect(bundle).not.toContain('Earlier reasoning');
  await page.getByRole('button', { name: 'Chat actions' }).click();
  await page.getByRole('menuitem', { name: 'Import JSON', exact: true }).click();
  await page.getByRole('button', { name: 'Import chats', exact: true }).click();
  await page.getByRole('button', { name: 'Search chats' }).click();
  await expect(page.locator('#sidebar')).toContainText('6 chats');
});

test('duplicate a project with its chats and duplicate one chat inside the copy', async ({
  page,
}) => {
  await seed(page);
  await control(page, 'button-all-projects').click();
  await control(page, 'button-options-for-project-thesis-research').click();
  await control(page, 'button-export-project').click();
  await expect(page.getByRole('alertdialog')).toContainText('unencrypted ZIP');
  await page.getByRole('button', { name: 'Save ZIP' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('straggler-fixture-project-export'))).toBe(
    ids.research,
  );
  await control(page, 'button-options-for-project-thesis-research').click();
  await control(page, 'button-duplicate-project').click();
  await page.getByRole('button', { name: 'Duplicate project', exact: true }).click();
  await control(page, 'button-open-project-thesis-research-copy').click();
  await expect(page.locator('.project-chat-list li')).toHaveCount(2);
  await page
    .locator('.project-chat-list')
    .getByRole('button', { name: 'Options for Existing research chat' })
    .click();
  await page.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(page.locator('.project-chat-list li')).toHaveCount(3);
  await openResearch(page);
  await expect(page.locator('.project-chat-list li')).toHaveCount(2);
});

test('edit and search tags on chats and projects', async ({ page }) => {
  await seed(page);
  async function tag() {
    await page.getByRole('menuitem', { name: 'Tags…' }).click();
    const input = page.getByRole('textbox', { name: 'Tags', exact: true });
    await input.fill('Café, café');
    await expect(page.getByRole('button', { name: 'Save tags' })).toBeDisabled();
    await input.fill('Café, Work');
    await page.getByRole('button', { name: 'Save tags' }).click();
    await expect(input).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Options for A chat with its own prompt' }).click();
  await tag();
  await page.getByRole('button', { name: 'Search chats' }).click();
  await page.getByRole('textbox', { name: 'Search chats' }).fill('#cafe');
  await expect(page.locator('#sidebar')).toContainText('1 chat');
  await expect(page.locator('#sidebar')).toContainText('#Café');
  await control(page, 'button-all-projects').click();
  await control(page, 'button-options-for-project-thesis-research').click();
  await tag();
  await control(page, 'input-search-projects').fill('#work');
  await expect(control(page, 'button-open-project-thesis-research')).toBeVisible();
  await expect(control(page, 'button-open-project-home-server-setup')).toHaveCount(0);
});

test('selected project files change together and restore in order', async ({ page }) => {
  await seed(page);
  await openResearch(page);
  const select = async () => {
    await page.getByRole('button', { name: 'Select project files' }).click();
    await page.getByLabel('Select all 2 project files').check();
  };
  await select();
  await page.getByRole('button', { name: 'Exclude', exact: true }).click();
  await page.getByRole('button', { name: 'Exclude selected' }).click();
  await expect(page.locator('.project-start-note')).toContainText('0 of 2 files');
  await page.getByRole('button', { name: 'Undo file selection' }).click();
  await expect(page.locator('.project-start-note')).toContainText('1 of 2 files');
  await select();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Remove selected' }).click();
  await expect(page.getByText('No files yet.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.file-name')).toHaveText(['notes.md', 'excluded.txt']);
});
