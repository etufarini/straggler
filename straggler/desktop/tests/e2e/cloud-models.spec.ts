import { settingsSection } from './settings';
import { expect, test } from '@playwright/test';

async function requests(page: import('@playwright/test').Page) {
  return page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-cloud-requests') || '[]'),
  );
}

test('setup verifies explicitly, rejected replacement preserves the key and only visible models can be selected', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  expect(await requests(page)).toEqual([]);
  await page.getByRole('button', { name: 'Launch server', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Cloud providers');
  const provider = page
    .locator('.cloud-provider')
    .filter({ has: page.getByText('OpenRouter', { exact: true }) });
  await provider.locator('summary').click();
  await provider.getByLabel('OpenRouter API key').fill('fixture-key');
  expect(await requests(page)).toEqual([]);
  await provider.getByRole('button', { name: 'Save and verify' }).click();
  await expect(provider.getByText('Key verified and saved in the system keychain.')).toBeVisible();
  await provider.getByLabel('OpenRouter API key').fill('rejected-fixture');
  await provider.getByRole('button', { name: 'Save and verify' }).click();
  await expect(page.getByRole('alert')).toContainText('previous key was kept');
  await provider.getByRole('checkbox', { name: /Example cloud model/ }).check();
  await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
  await page.getByRole('button', { name: /^Choose model ·/ }).click();
  await expect(page.getByRole('group', { name: 'Cloud · OpenRouter', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Example cloud model/ }).click();
  await expect(page.locator('.model-consequence')).toHaveText(
    'Stops the local server and frees its memory.',
  );
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await expect(page.getByText('Cloud · OpenRouter', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop server', exact: true })).toHaveCount(0);
  expect((await requests(page)).every((call: { method: string }) => call.method === 'GET')).toBe(
    true,
  );
});

test('first send requires Continue, Cancel keeps the draft, cloud works without a local server and consent persists @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  await expect(page.getByText('Choose a model', { exact: true })).toHaveCount(0);
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  await composer.fill('Keep this draft');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  const notice = page.getByRole('dialog', { name: 'Send this chat to OpenRouter?' });
  await expect(notice).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await notice.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(composer).toHaveText('Keep this draft');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await notice.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('An answer from the selected cloud fixture.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  expect(await requests(page)).toHaveLength(1);
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem('straggler-fixture-cloud-ready')!)[0],
  );
  expect(saved.messages[1].cloud).toEqual({ providerId: 'openrouter', name: 'OpenRouter' });
  await page.reload();
  await composer.fill('A second question');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copy response' }).last()).toBeVisible();
  expect(await requests(page)).toHaveLength(2);
});

test('unknown capabilities show Default and cancellation preserves cloud partial text', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-unknown');
  await expect(page.getByRole('button', { name: /Reasoning/ })).toHaveAccessibleDescription(
    'Default · Status unknown',
  );
  await expect(page.getByRole('button', { name: /Reasoning/ })).toBeDisabled();
  const toolButton = page.getByRole('button', { name: 'Tools', exact: true });
  await expect(toolButton).toContainText('Needs 64K');
  await toolButton.click();
  const tools = page.getByRole('dialog', { name: 'Tools', exact: true });
  await expect(tools.getByText(/current: unknown/)).toBeVisible();
  await tools.getByRole('button', { name: 'Cloud providers', exact: true }).click();
  await expect(page.locator('.cloud-provider').filter({ hasText: 'DeepSeek' })).toBeVisible();
  await page.goto('/?scenario=cloud-cancel');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A question');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('An answer from the selected cloud fixture.')).toBeVisible();
  await page.getByRole('button', { name: 'Stop response', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem('straggler-fixture-cloud-cancel')!)[0],
  );
  expect(saved.messages[1].status).toBe('stopped');
  expect(saved.messages[1].content).toContain('cloud fixture');
});

test('mandatory cloud reasoning shows effort choices without an Off switch', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-chat-defaults-cloud-always-on',
      JSON.stringify({ chat_reasoning: 'off' }),
    );
  });
  await page.goto('/?scenario=cloud-always-on');
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toHaveAccessibleDescription('Always on');
  await reasoning.click();
  await expect(page.getByRole('radio', { name: 'Off', exact: true })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Low', exact: true }).check();
  await expect(reasoning).toHaveAccessibleDescription('Always on · Low');
});

test('Mistral shows saved Off when the catalog offers only that mode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-chat-defaults-cloud-mistral-off-only',
      JSON.stringify({ chat_reasoning: 'off' }),
    );
  });
  await page.goto('/?scenario=cloud-mistral-off-only');
  const reasoning = page.getByRole('button', { name: 'Reasoning', exact: true });
  await expect(reasoning).toHaveAccessibleDescription('Off');
  await reasoning.click();
  const menu = page.getByRole('dialog', { name: 'Reasoning', exact: true });
  await expect(menu.getByText('This model uses minimal reasoning in Off mode.')).toBeVisible();
  await expect(menu.getByRole('radio')).toHaveCount(0);
});

test('DeepSeek file tools request linked-file consent and replay assistant reasoning @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-deepseek-tools');
  const toolButton = page.getByRole('button', { name: 'Tools', exact: true });
  await toolButton.click();
  const tools = page.getByRole('dialog', { name: 'Tools', exact: true });
  await tools.getByRole('button', { name: 'Link folder…' }).click();
  await expect(toolButton).toHaveAttribute('aria-pressed', 'true');
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await composer.fill('Read the linked file');
  await send.click();
  const notice = page.getByRole('dialog', { name: 'Send linked file contents to DeepSeek?' });
  await expect(notice).toBeVisible();
  expect(await requests(page)).toEqual([]);
  await notice.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toHaveCount(1);
  await composer.fill('Continue reading');
  await send.click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toHaveCount(2);
  const request = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('straggler-fixture-request')!),
  );
  expect(request.fileTools.grantId).toBeTruthy();
  expect(request.messages).toContainEqual(
    expect.objectContaining({ role: 'assistant', reasoning_content: 'Example reasoning text.' }),
  );
});

test('temporary cloud chat declares its destination and keeps messages out of saved history', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  await expect(page.locator('body')).toHaveAttribute('data-model', 'cloud');
  const workspace = page.locator('.workspace');
  const accent = await workspace.evaluate((node) =>
    getComputedStyle(node).getPropertyValue('--ui-accent'),
  );
  await page.getByRole('button', { name: 'Temporary', exact: true }).click();
  await expect(workspace.locator('.temporary-emblem')).toBeVisible();
  const status = workspace.getByRole('button', { name: 'Temporary', exact: true });
  await expect(status).toHaveAttribute('aria-pressed', 'true');
  await expect(status.locator('.lucide-venetian-mask')).toBeVisible();
  const highlight = await status.evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(highlight).not.toBe('rgba(0, 0, 0, 0)');
  await expect(workspace.locator('.composer')).toHaveCSS('border-top-color', highlight);
  await expect(workspace).toHaveCSS('--ui-accent', accent);
  await expect(
    page.getByText('Not saved on this computer. Messages are still sent to OpenRouter.'),
  ).toBeVisible();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Only in memory');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();
  await expect(page.locator('.conversation-row')).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem('straggler-fixture-cloud-ready')),
  ).toBeNull();
  await expect(page.locator('.composer-note')).toContainText(
    'Sent to OpenRouter · Not saved on this computer',
  );
});

test('cloud failures keep partial text and report credit exhaustion', async ({ page }) => {
  await page.goto('/?scenario=cloud-error');
  await page.getByRole('button', { name: 'Expand assistant panel' }).click();
  const status = page.locator('.assistant-presence');
  await expect(status).toHaveAttribute('data-state', 'ready');
  await expect(page.locator('body')).toHaveAttribute('data-model', 'cloud');
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('A question');
  await page.getByRole('button', { name: 'Send message', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('no credit left');
  await expect(page.getByText('An answer from the selected cloud fixture.')).toBeVisible();
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('Needs attention');
});

test('general cloud consent does not approve sending linked-file contents @smoke', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  const composer = page.getByRole('textbox', { name: 'Message', exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  await composer.fill('A saved chat');
  await send.click();
  await page
    .getByRole('dialog', { name: 'Send this chat to OpenRouter?' })
    .getByRole('button', { name: 'Continue', exact: true })
    .click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toBeVisible();

  await page.evaluate(() => {
    const key = 'straggler-fixture-cloud-ready';
    const chats = JSON.parse(localStorage.getItem(key)!);
    chats[0].localFiles = true;
    localStorage.setItem(key, JSON.stringify(chats));
  });
  await page.reload();
  await page
    .locator('.conversation-row')
    .getByRole('button', { name: 'A saved chat', exact: true })
    .click();
  await composer.fill('Use the linked-file excerpts');
  await send.click();
  const notice = page.getByRole('dialog', { name: 'Send linked file contents to OpenRouter?' });
  await expect(notice).toContainText('including excerpts in earlier messages');
  expect(await requests(page)).toHaveLength(1);
  await notice.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response' })).toHaveCount(2);
  expect(await requests(page)).toHaveLength(2);
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem('straggler-fixture-cloud-ready')!)[0],
  );
  expect(saved.localFileProviders).toEqual(['openrouter']);
});

test('stopping a cloud model keeps the selected destination without sending requests', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  const badge = page.getByRole('button', { name: 'Cloud · OpenRouter', exact: true });
  const popup = page.locator('#chat-model-control');
  await badge.click();
  await expect(popup.getByRole('status')).toHaveText('Running');
  await popup.getByRole('button', { name: 'Stop model' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stop model' }).click();
  const welcome = page.locator('.welcome');
  await expect(welcome.locator('.launch-card')).toContainText('OpenRouter');
  await expect(welcome.locator('.suggestions')).toHaveCount(0);
  await badge.click();
  await expect(popup.getByRole('status')).toHaveText('Stopped');
  await expect(popup).toContainText('Example cloud model');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveAttribute(
    'contenteditable',
    'false',
  );
  await popup.getByRole('button', { name: 'Start model' }).click();
  await expect(popup.getByRole('status')).toHaveText('Running');
  await expect(page.getByRole('textbox', { name: 'Message', exact: true })).toHaveAttribute(
    'contenteditable',
    'true',
  );
  expect(await requests(page)).toEqual([]);
});

test('cloud welcome starts the selected model and suggestions only prepare a draft', async ({
  page,
}) => {
  await page.goto('/?scenario=cloud-ready');
  await page.locator('.chat-model-badge').click();
  await page.locator('#chat-model-control').getByRole('button', { name: 'Stop model' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Stop model' }).click();
  const welcome = page.locator('.welcome');
  await welcome.getByRole('button', { name: 'Start model' }).click();
  await expect(welcome).toContainText('Messages are sent to OpenRouter.');
  await welcome.getByRole('button', { name: 'Explore an idea' }).click();
  const draft = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(draft).toBeFocused();
  await expect(draft).toContainText('Help me explore an idea');
  expect(await requests(page)).toEqual([]);
});
