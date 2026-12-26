import { chooseConfiguration, openSave, settingsSection } from './settings';
import { expect, test } from '@playwright/test';
import { selectValue } from './select';
import type { Page } from '@playwright/test';

async function saved(page: Page, scenario = 'normal') {
  return page.evaluate(
    (scenario) =>
      JSON.parse(localStorage.getItem(`straggler-fixture-chat-defaults-${scenario}`) || '{}'),
    scenario,
  );
}

async function defaults(page: Page, scenario = 'normal') {
  await page.goto(`/?scenario=${scenario}`);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Chat');
  await expect(page.getByRole('button', { name: 'Chat', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
}

test('chat defaults auto-save choices, debounce text, reject invalid values and preserve saved launch settings', async ({
  page,
}) => {
  await defaults(page);
  await expect(page.getByRole('button', { name: 'Apply changes', exact: true })).toHaveCount(0);
  await settingsSection(page, 'Model settings');
  await expect(page.getByRole('combobox', { name: 'Reply style' })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Custom size (tokens)', exact: true }).fill('8192');
  await settingsSection(page, 'Chat');
  await selectValue(page.getByRole('combobox', { name: 'Reply style' }), 'focused');
  await expect.poll(async () => (await saved(page)).temperature).toBe('0.6');
  await page.getByText('Fine-tune reply style', { exact: true }).click();
  const temperature = page.getByRole('textbox', { name: 'Temperature', exact: true });
  await temperature.fill('0.8');
  await expect.poll(async () => (await saved(page)).temperature).toBe('0.8');
  await temperature.fill('invalid');
  await temperature.blur();
  await expect(temperature).toHaveAttribute('aria-invalid', 'true');
  await expect(temperature).toHaveValue('invalid');
  expect((await saved(page)).temperature).toBe('0.8');
  await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toHaveCount(0);
  await settingsSection(page, 'Model settings');
  await expect(
    page.getByRole('textbox', { name: 'Custom size (tokens)', exact: true }),
  ).toHaveValue('8192');
  expect(
    await page.evaluate(async () => {
      const modulePath = '/src/services/desktop.ts';
      const service = await import(modulePath);
      return (await service.invoke('configuration')).settings.context;
    }),
  ).toBe('8192');
});

test('scope notes share the native provider contract and errors replace the note after the help', async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'straggler-fixture-cloud-normal',
      JSON.stringify([
        {
          id: 'deepseek',
          name: 'DeepSeek',
          kind: 'deepseek',
          baseUrl: 'https://api.deepseek.com',
          saved: true,
          keyError: null,
          models: [],
          shown: [],
        },
        {
          id: 'openrouter',
          name: 'OpenRouter',
          kind: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          saved: true,
          keyError: null,
          models: [],
          shown: [],
        },
      ]),
    ),
  );
  await defaults(page);
  await page.getByText('Fine-tune reply style', { exact: true }).click();
  const topK = page.getByRole('textbox', { name: 'Top-K', exact: true });
  const field = topK.locator('..');
  await expect(field.locator('.field-scope')).toHaveText('Not sent to DeepSeek');
  expect(
    await topK.evaluate((input) =>
      input
        .getAttribute('aria-describedby')!
        .split(' ')
        .map((id) => document.getElementById(id)!.textContent),
    ),
  ).toEqual(['Keeps only this many of the most likely words.', 'Not sent to DeepSeek']);
  await topK.fill('-2');
  await topK.blur();
  await expect(topK).toHaveAttribute('aria-invalid', 'true');
  await expect(field.locator('.field-scope')).toHaveCount(0);
  const description = await topK.evaluate((input) =>
    input
      .getAttribute('aria-describedby')!
      .split(' ')
      .map((id) => document.getElementById(id)!.textContent),
  );
  expect(description[0]).toBe('Keeps only this many of the most likely words.');
  expect(description[1]).toContain('Invalid STRAGGLER_TOP_K');
  await expect(page.locator('.scope-note')).toContainText(
    'DeepSeek ignores temperature and penalties while thinking.',
  );
});

test('storage failure keeps the edited default and its technical details until an explicit retry', async ({
  page,
}) => {
  await defaults(page);
  await page.evaluate(() =>
    localStorage.setItem('straggler-fixture-chat-defaults-save-error', 'true'),
  );
  const prompt = page.getByRole('textbox', { name: 'Default system prompt', exact: true });
  await prompt.fill('Keep this edited default');
  await prompt.blur();
  const feedback = page.getByRole('alert').filter({ hasText: 'Couldn’t save your chat defaults.' });
  await expect(feedback).toBeVisible();
  await expect(prompt).toHaveValue('Keep this edited default');
  await feedback.getByText('Technical details', { exact: true }).click();
  await expect(feedback.locator('pre')).toContainText('read-only');
  expect((await saved(page)).chat_system_prompt).toBeUndefined();
  await page.evaluate(() => localStorage.removeItem('straggler-fixture-chat-defaults-save-error'));
  await prompt.focus();
  await prompt.blur();
  await expect
    .poll(async () => (await saved(page)).chat_system_prompt)
    .toBe('Keep this edited default');
});

test('cloud reasoning inherits On without inheriting the local default effort', async ({
  page,
}) => {
  await defaults(page, 'cloud-ready');
  await page.getByRole('radio', { name: 'On', exact: true }).check();
  await expect.poll(async () => (await saved(page, 'cloud-ready')).chat_reasoning).toBe('on');
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reasoning', exact: true })).toContainText('On');
  await page
    .getByRole('textbox', { name: 'Message', exact: true })
    .fill('Use the saved reasoning default');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  const options = await page.evaluate(
    () => JSON.parse(localStorage.getItem('straggler-fixture-request')!).options,
  );
  expect(options.reasoning).toBe('on');
  expect(options.effort).toBe('auto');
});

test('composer shows the real attachment count and native drag highlight without moving focus', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.evaluate(() =>
    localStorage.setItem(
      'straggler-fixture-attachment-paths',
      JSON.stringify(['/fixture/notes.txt', '/fixture/brief.md']),
    ),
  );
  await page.getByRole('button', { name: 'Attach files', exact: true }).click();
  const attach = page.getByRole('button', { name: 'Attach files, 2 attached', exact: true });
  await expect(attach).toHaveText('Attach · 2');
  for (const width of [1440, 760]) {
    await page.setViewportSize({ width, height: 820 });
    await expect
      .poll(() =>
        attach.evaluate((button) => {
          const bounds = button.getBoundingClientRect();
          const label = button.querySelector('span')!.getBoundingClientRect();
          return label.left >= bounds.left && label.right <= bounds.right;
        }),
      )
      .toBe(true);
  }
  await page.getByRole('textbox', { name: 'Message', exact: true }).focus();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('straggler-fixture-drag-drop', {
        detail: { type: 'enter', paths: ['/fixture/more.txt'], position: { x: 500, y: 500 } },
      }),
    ),
  );
  await expect(page.locator('.composer')).toHaveClass(/is-dragover/);
  await expect(page.locator('.composer-drop-overlay')).toHaveText('Drop to attach');
  await expect(page.locator('.composer-drop-overlay')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toBeFocused();
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent('straggler-fixture-drag-drop', { detail: { type: 'leave' } }),
    ),
  );
  await expect(page.locator('.composer')).not.toHaveClass(/is-dragover/);
});

test('late default saves preserve newer text and profile replacement compares the accepted defaults', async ({
  page,
}) => {
  await defaults(page);
  const seed = page.getByRole('textbox', { name: 'Seed', exact: true });
  const pause = () =>
    page.evaluate(() =>
      localStorage.setItem('straggler-fixture-chat-defaults-save-paused', 'true'),
    );
  const started = () =>
    page.evaluate(() => localStorage.getItem('straggler-fixture-chat-defaults-save-started'));
  const resume = (last = false) =>
    page.evaluate((last) => {
      if (last) localStorage.removeItem('straggler-fixture-chat-defaults-save-paused');
      window.dispatchEvent(new Event('straggler-fixture-chat-defaults-save-resume'));
    }, last);
  await pause();
  await seed.fill('42');
  await seed.blur();
  await expect.poll(started).toBe('1');
  await seed.fill('43');
  await seed.blur();
  await resume();
  await expect.poll(started).toBe('2');
  await expect(seed).toHaveValue('43');
  expect((await saved(page)).seed).toBe('42');
  await resume(true);
  await expect.poll(async () => (await saved(page)).seed).toBe('43');

  await openSave(page);
  await page
    .getByRole('textbox', { name: 'New configuration name', exact: true })
    .fill('Queued defaults');
  await page.getByRole('button', { name: 'Save as new configuration', exact: true }).click();
  await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
  await chooseConfiguration(page, '');
  await expect(page.getByText('Configuration cleared.')).toBeVisible();
  await pause();
  await seed.fill('44');
  await seed.blur();
  await expect.poll(started).toBe('3');
  await chooseConfiguration(page, 'Queued defaults');
  await expect(page.getByRole('combobox', { name: 'Configuration', exact: true })).toBeDisabled();
  await resume(true);
  await expect(page.getByRole('alertdialog')).toContainText(
    'Reply style or generation settings change',
  );
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  expect((await saved(page)).seed).toBe('44');
});

test('launch waits for an in-flight default save and preserves the reviewed local settings', async ({
  page,
}) => {
  await defaults(page);
  await settingsSection(page, 'Model settings');
  await page.getByRole('textbox', { name: 'Custom size (tokens)', exact: true }).fill('8192');
  await settingsSection(page, 'Chat');
  await page.evaluate(() =>
    localStorage.setItem('straggler-fixture-chat-defaults-save-paused', 'true'),
  );
  const seed = page.getByRole('textbox', { name: 'Seed', exact: true });
  await seed.fill('42');
  await seed.blur();
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('straggler-fixture-chat-defaults-save-started')),
    )
    .toBe('1');
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  expect(
    await page.evaluate(async () => {
      const modulePath = '/src/services/desktop.ts';
      const service = await import(modulePath);
      return (await service.invoke('server_status')).phase;
    }),
  ).toBe('stopped');
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-chat-defaults-save-paused');
    window.dispatchEvent(new Event('straggler-fixture-chat-defaults-save-resume'));
  });
  await expect(page.locator('.local-badge')).toHaveText('Ready');
  const accepted = await page.evaluate(async () => {
    const modulePath = '/src/services/desktop.ts';
    const service = await import(modulePath);
    return (await service.invoke('configuration')).settings;
  });
  expect(accepted.context).toBe('8192');
  expect(accepted.seed).toBe('42');
  expect((await saved(page)).seed).toBe('42');
});

test('save and update Chat from the chat screen, switch configurations and restore defaults', async ({
  page,
}) => {
  await defaults(page);
  const prompt = page.getByRole('textbox', { name: 'Default system prompt', exact: true });
  await prompt.fill('Original');
  await prompt.blur();
  await expect.poll(async () => (await saved(page)).chat_system_prompt).toBe('Original');
  const back = page.getByRole('button', { name: 'Back to chat', exact: true });
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await back.click();
  await openSave(page);
  const editor = page.getByRole('dialog', { name: 'Save as new configuration' });
  await editor.getByRole('textbox').fill('Writing');
  for (const part of ['Model', 'Model settings'])
    await editor.getByRole('checkbox', { name: part, exact: true }).uncheck();
  await editor.getByRole('button', { name: 'Save as new configuration' }).click();
  const picker = page.getByRole('combobox', { name: 'Configuration', exact: true });
  await expect(picker).toHaveText('Writing');
  await settings.click();
  await expect(page.getByText(/Your defaults stay unchanged/)).toBeVisible();
  const temporary = page.getByRole('textbox', { name: 'Configuration system prompt' });
  await temporary.fill('Temporary');
  await temporary.blur();
  const update = page.getByRole('button', { name: 'Update configuration', exact: true });
  await expect(update).toBeVisible();
  await back.click();
  await update.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Update configuration' }).click();
  await expect(page.getByText('Configuration updated.')).toBeVisible();
  await expect(page.getByText('Configuration updated.')).toHaveCount(0, { timeout: 6500 });
  await chooseConfiguration(page, '');
  await settings.click();
  await expect(prompt).toHaveValue('Original');
  await chooseConfiguration(page, 'Writing');
  const review = page.getByRole('alertdialog');
  await expect(review).toContainText('System prompt changes');
  await review.getByRole('button', { name: 'Load configuration' }).click();
  await expect(temporary).toHaveValue('Temporary');
  await page.getByRole('button', { name: 'Writing', exact: true }).click();
  const card = page.getByRole('article', { name: 'Writing', exact: true });
  await expect(card.locator('dt')).toHaveText(['Reasoning', 'Reply style']);
  await expect(card).toContainText('Temporary');
  await openSave(page);
  await editor.getByRole('textbox').fill('Local');
  await editor.getByRole('checkbox', { name: 'Chat' }).uncheck();
  await editor.getByRole('button', { name: 'Save as new configuration' }).click();
  await expect(picker).toHaveText('Local');
  await settingsSection(page, 'Chat');
  await expect(prompt).toHaveValue('Original');
  expect((await saved(page)).chat_system_prompt).toBe('Original');
});

test('configuration cards duplicate, rename, export and import without replacing an entry', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await chooseConfiguration(page, ':manage');
  const card = (name: string) => page.getByRole('article', { name, exact: true });
  const edit = async (title: string, name: string) => {
    const dialog = page.getByRole('dialog', { name: title });
    await dialog.getByRole('textbox').fill(name);
    await dialog.getByRole('button', { name: title }).click();
    await expect(dialog).toHaveCount(0);
  };
  await page.getByRole('button', { name: 'Save as new…' }).click();
  await edit('Save as new configuration', 'Original');
  await card('Original').getByRole('button', { name: 'Options for Original' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await edit('Rename configuration', 'Renamed');
  await expect(page.getByRole('combobox', { name: 'Configuration', exact: true })).toHaveText(
    'Renamed',
  );
  await card('Renamed').getByRole('button', { name: 'Options for Renamed' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await edit('Duplicate configuration', 'Copy');
  await expect(card('Copy').locator('details')).not.toHaveAttribute('open', '');
  await card('Copy').locator('summary').press('Enter');
  await expect(card('Renamed').locator('details')).not.toHaveAttribute('open', '');
  await card('Copy').getByRole('button', { name: 'Options for Copy' }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Export configuration' }).click();
  await expect(page.getByText('Configuration exported.')).toBeVisible();
  await page.getByRole('button', { name: 'Import…' }).click();
  await expect(
    page.getByRole('dialog').getByRole('button', { name: 'Import configuration' }),
  ).toBeDisabled();
  await edit('Import configuration', 'Imported');
  await expect(card('Imported').locator('dt')).toHaveText([
    'Model',
    'Context',
    'GPU layers',
    'KV cache',
    'Reasoning',
    'Reply style',
  ]);
  await expect(page.getByRole('article')).toHaveCount(3);
  await page.reload();
  await chooseConfiguration(page, ':manage');
  await expect(page.getByRole('article')).toHaveCount(3);
});

test('linked system prompts follow edits, export as text and survive preset deletion', async ({
  page,
}) => {
  const id = '10000000-0000-4000-8000-000000000001';
  await page.addInitScript(
    (id) =>
      localStorage.setItem(
        'straggler-fixture-presets',
        JSON.stringify([
          {
            id,
            name: 'Italiano',
            description: '',
            prompt: 'In Italian.',
            createdAt: 1,
            updatedAt: 1,
          },
        ]),
      ),
    id,
  );
  await page.goto('/?scenario=normal');
  await chooseConfiguration(page, ':manage');
  await page.getByRole('button', { name: 'Save as new…' }).click();
  const editor = page.getByRole('dialog', { name: 'Save as new configuration' });
  await editor.getByRole('textbox').fill('Writing');
  await editor.getByRole('checkbox', { name: 'Chat' }).uncheck();
  await editor.getByRole('button', { name: 'Save as new configuration' }).click();
  const card = page.getByRole('article', { name: 'Writing' });
  const selector = card.getByRole('combobox', { name: 'System prompt' });
  await selectValue(selector, id);
  await expect(page.getByRole('alertdialog')).toContainText('adds Chat');
  await page.getByRole('button', { name: 'Save prompt' }).click();
  await expect(selector).toHaveText('Italiano');
  await card.getByRole('button', { name: 'Edit preset' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit preset' });
  await edit.getByRole('textbox', { name: 'System prompt' }).fill('Italian only.');
  await edit.getByRole('button', { name: 'Save preset' }).click();
  await expect(card).toContainText('Italian only.');
  await card.getByRole('button', { name: 'Options for Writing' }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  await page.getByRole('button', { name: 'Export configuration' }).click();
  await expect(page.getByText('Configuration exported.')).toBeVisible();
  const exported = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-export')!),
  );
  expect(exported.setup.promptId).toBeUndefined();
  expect(exported.setup.chat.chat_system_prompt).toBe('Italian only.');
  await settingsSection(page, 'System prompts');
  await page.getByRole('button', { name: 'Options for Italiano' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete preset' }).click();
  await settingsSection(page, 'Configurations');
  await expect(selector).toHaveText('Custom text');
  await expect(card).toContainText('Italian only.');
});
