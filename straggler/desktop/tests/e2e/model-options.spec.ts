import { chooseConfiguration, openSave, settingsSection } from './settings';
import { expect, test } from '@playwright/test';
import { selectValue } from './select';

test('template suggestion needs activation and picker cancellation preserves selections', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'straggler-fixture-template-candidate',
      '/fixture/models/chat_template.jinja',
    );
    localStorage.setItem('straggler-fixture-template-choice', 'cancel');
  });
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await expect(page.locator('.model-panel[open]')).toHaveCount(1);
  await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
  const template = page.getByRole('combobox', { name: 'Chat template', exact: true });
  await expect(template).toHaveText('Default');
  await selectValue(template, 'custom');
  await expect(template).toHaveText('Default');
  await page.getByRole('button', { name: 'Use this file', exact: true }).click();
  await expect(template).toHaveText('Custom file…');
  await expect(page.locator('summary').filter({ hasText: 'chat_template.jinja' })).toBeVisible();
  await page.getByRole('button', { name: 'Change template…' }).click();
  await expect(page.locator('summary').filter({ hasText: 'chat_template.jinja' })).toBeVisible();
  await page.evaluate(() =>
    localStorage.setItem('straggler-fixture-template-choice', '/fixture/elsewhere/patched.j2'),
  );
  await page.getByRole('button', { name: 'Change template…' }).click();
  await page.getByText('patched.j2', { exact: true }).click();
  await expect(
    page.locator('code').filter({ hasText: '/fixture/elsewhere/patched.j2' }),
  ).toBeVisible();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-template-choice', 'error'));
  await page.getByRole('button', { name: 'Change template…' }).click();
  await expect(page.getByRole('alert')).toContainText('Cannot read the selected model file.');
  await expect(page.getByText('patched.j2', { exact: true })).toBeVisible();
  await selectValue(template, 'default');
  await expect(template).toHaveText('Default');
  await expect(page.getByText('patched.j2', { exact: true })).toHaveCount(0);
});

for (const { mode, kind, label } of [
  { mode: 'file', kind: 'mtp', label: 'Use external MTP file…' },
  { mode: 'dspark', kind: 'dspark', label: 'DSpark draft file…' },
]) {
  test(`template and ${kind} are restored by profiles and require restart when changed`, async ({
    page,
  }) => {
    await page.goto('/?scenario=normal');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await settingsSection(page, 'Model settings');
    await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
    await page
      .locator('.model-panel > summary')
      .filter({ hasText: 'Speculative decoding' })
      .click();
    await selectValue(page.getByRole('combobox', { name: 'Chat template', exact: true }), 'custom');
    const speculation = page.getByRole('combobox', { name: 'Speculative decoding', exact: true });
    await page.evaluate(
      (kind) => localStorage.setItem(`straggler-fixture-${kind}-choice`, 'cancel'),
      kind,
    );
    await selectValue(speculation, mode);
    await expect(speculation).toHaveText('Off');
    await selectValue(speculation, 'model');
    await expect(speculation).toHaveText("Use model's MTP");
    await selectValue(speculation, mode);
    await expect(speculation).toHaveText("Use model's MTP");
    await page.evaluate(
      (kind) => localStorage.removeItem(`straggler-fixture-${kind}-choice`),
      kind,
    );
    await selectValue(speculation, mode);
    await expect(page.getByText(`${kind}.gguf`, { exact: true })).toBeVisible();
    const offload = page.getByRole('switch', { name: 'SSD offload' });
    await expect(offload).not.toBeChecked();
    await offload.click();
    await expect(offload).toBeChecked();
    await openSave(page);
    await page
      .getByRole('textbox', { name: 'New configuration name', exact: true })
      .fill('Draft setup');
    await page.getByRole('button', { name: 'Save as new configuration', exact: true }).click();
    await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
    await offload.click();
    await expect(offload).not.toBeChecked();
    await selectValue(speculation, 'off');
    await expect(page.getByText('Modified', { exact: true })).toBeVisible();
    await chooseConfiguration(page, 'Draft setup');
    await expect(page.getByRole('alertdialog')).toContainText('Speculative decoding off →');
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Load configuration', exact: true })
      .click();
    await expect(page.locator('.local-badge')).toHaveText('Stopped');
    await expect(offload).toBeChecked();
    await expect(speculation).toHaveText(label);
    await expect(page.getByText(`${kind}.gguf`, { exact: true })).toBeVisible();
    await expect(page.getByText('custom.jinja', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Back to chat', exact: true }).click();
    await page.getByRole('button', { name: /^Choose model · / }).click();
    await page.getByRole('button', { name: 'Use model', exact: true }).click();
    await expect(page.locator('.local-badge')).toHaveText('Ready');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page
      .locator('.model-panel > summary')
      .filter({ hasText: 'Speculative decoding' })
      .click();
    await selectValue(speculation, 'off');
    await expect(page.getByRole('button', { name: 'Settings changed · Restart' })).toBeVisible();
  });
}

test('Engram recovery opens Model features and profiles restore Engram and MTP together', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-missing-shard', 'true'));
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Speculative decoding' }).click();
  const model = page.getByRole('region', { name: 'Model', exact: true });
  const speed = page.getByRole('region', { name: 'Model features', exact: true });
  const engram = speed.getByRole('combobox', { name: 'Engram table', exact: true });
  const speculation = speed.getByRole('combobox', { name: 'Speculative decoding', exact: true });
  await expect(model.getByRole('combobox', { name: 'Model', exact: true })).toContainText(
    'missing GGUF part',
  );
  await expect(model.getByRole('combobox', { name: 'Engram table', exact: true })).toHaveCount(0);
  await model.getByRole('button', { name: 'Review Engram table', exact: true }).press('Enter');
  await expect(engram).toBeFocused();
  const loading = speed.getByRole('combobox', { name: 'Engram loading', exact: true });
  await expect(loading).toHaveText('Auto (recommended)');
  await selectValue(loading, 'on');
  await expect(engram).toHaveText('Use model’s table');
  await page.evaluate(() =>
    localStorage.setItem('straggler-fixture-engram-choice', '/fixture/engram/alternate.gguf_file'),
  );
  await selectValue(engram, 'alternate');
  await expect(engram).toHaveText('Use alternative file…');
  const file = page.getByText('alternate.gguf_file', { exact: true });
  await file.click();
  await expect(
    page.getByText('/fixture/engram/alternate.gguf_file', { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-engram-choice', 'cancel'));
  await page.getByRole('button', { name: 'Change Engram file…', exact: true }).click();
  await expect(file).toBeVisible();
  await page.evaluate(() => localStorage.setItem('straggler-fixture-engram-choice', 'error'));
  await page.getByRole('button', { name: 'Change Engram file…', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Cannot read the selected model file.');
  await expect(file).toBeVisible();
  await selectValue(speculation, 'model');
  await expect(speculation).toHaveText("Use model's MTP");
  await expect(file).toBeVisible();
  await openSave(page);
  await page.getByRole('textbox', { name: 'New configuration name', exact: true }).fill('Engram');
  await page.getByRole('button', { name: 'Save as new configuration', exact: true }).click();
  await expect(page.getByText('Configuration saved.', { exact: true })).toBeVisible();
  await settingsSection(page, 'Model settings');
  await selectValue(speculation, 'off');
  await expect(file).toBeVisible();
  await selectValue(engram, 'default');
  await selectValue(loading, 'off');
  await expect(loading).toHaveText('Keep in memory');
  await expect(file).toHaveCount(0);
  await chooseConfiguration(page, 'Engram');
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Load configuration', exact: true })
    .click();
  await expect(engram).toHaveText('Use alternative file…');
  await expect(loading).toHaveText('On demand (SSD)');
  await expect(file).toBeVisible();
  await expect(speculation).toHaveText("Use model's MTP");
});

test('changing the model clears its sidecar files and speculative decoding choices', async ({
  page,
}) => {
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Engram' }).click();
  await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
  const engram = page.getByRole('combobox', { name: 'Engram table', exact: true });
  await selectValue(engram, 'alternate');
  const loading = page.getByRole('combobox', { name: 'Engram loading', exact: true });
  await selectValue(loading, 'on');
  await expect(page.getByText('engram.gguf', { exact: true })).toBeVisible();
  await selectValue(page.getByRole('combobox', { name: 'Chat template', exact: true }), 'custom');
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Speculative decoding' }).click();
  await selectValue(
    page.getByRole('combobox', { name: 'Speculative decoding', exact: true }),
    'dspark',
  );
  await settingsSection(page, 'Model settings');
  await selectValue(page.getByRole('combobox', { name: 'Model', exact: true }), '');
  await expect(page.getByRole('combobox', { name: 'Chat template', exact: true })).toHaveText(
    'Default',
  );
  await expect(engram).toBeDisabled();
  await expect(loading).toBeDisabled();
  await expect(page.getByText('engram.gguf', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Model settings reset to inherited values.')).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: 'Speculative decoding', exact: true }),
  ).toBeDisabled();
  await expect(page.getByText('dspark.gguf', { exact: true })).toHaveCount(0);
});

test('unsupported options and native overrides explain why activation is unavailable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('straggler-fixture-lazy-mode-override'))
      localStorage.setItem('straggler-fixture-unsupported-model-options', 'true');
  });
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Engram' }).click();
  await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
  const loading = page.getByRole('combobox', { name: 'Engram loading', exact: true });
  await expect(page.getByRole('switch', { name: 'SSD offload' })).toBeDisabled();
  await expect(loading).toBeDisabled();
  await expect(page.getByRole('combobox', { name: 'Engram table', exact: true })).toBeDisabled();
  await expect(
    page.getByText('This backend does not advertise custom chat template support.'),
  ).toBeVisible();
  await page.getByRole('combobox', { name: 'Chat template', exact: true }).click();
  await expect(page.getByRole('option', { name: 'Custom file…' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Speculative decoding' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Speculative decoding', exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole('region', { name: 'Model features' })).toBeVisible();
  await page.evaluate(() => {
    localStorage.removeItem('straggler-fixture-unsupported-model-options');
    localStorage.setItem('straggler-fixture-lazy-mode-override', 'true');
    localStorage.setItem('straggler-fixture-moe-fit-override', 'true');
    localStorage.setItem('straggler-fixture-engram-override', 'true');
    localStorage.setItem('straggler-fixture-template-override', 'LLAMA_ARG_CHAT_TEMPLATE');
    localStorage.setItem('straggler-fixture-mtp-override', 'LLAMA_ARG_SPEC_TYPE');
  });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Engram' }).click();
  await page.locator('.model-panel > summary').filter({ hasText: 'Chat template' }).click();
  await expect(loading).toBeDisabled();
  await expect(page.getByText(/LLAMA_ARG_LAZY_MODE/)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'SSD offload' })).toBeDisabled();
  await expect(page.getByText(/LLAMA_ARG_MOE_CACHE_FIT/)).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Engram table', exact: true })).toBeDisabled();
  await expect(
    page.getByText('Native environment overrides this setting: LLAMA_ARG_SHARD.'),
  ).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Chat template', exact: true })).toBeDisabled();
  await expect(
    page.getByText('Native environment overrides this setting: LLAMA_ARG_CHAT_TEMPLATE.'),
  ).toBeVisible();
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Speculative decoding' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Speculative decoding', exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText('Native environment overrides this setting: LLAMA_ARG_SPEC_TYPE.'),
  ).toBeVisible();
});

test('saved context, KV formats and GPU layers follow each GGUF across switches and reload', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-second-model', 'true'));
  await page.goto('/?scenario=normal');
  async function openSettings() {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await settingsSection(page, 'Model settings');
    await page.locator('.model-panel > summary').filter({ hasText: 'Memory & KV cache' }).click();
  }
  await openSettings();
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  const gpu = page.getByRole('textbox', { name: 'Model on the GPU', exact: true });
  const threads = page.getByRole('textbox', { name: 'CPU threads', exact: true });

  await selectValue(select('Context size'), '8192');
  await selectValue(select('Keys format'), 'f16');
  await gpu.fill('7');
  await settingsSection(page, 'llama.cpp and hardware');
  await threads.fill('3');
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Memory & KV cache' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-settings-v2-normal') ?? '{}').models?.[
            '/fixture/models/example.gguf'
          ]?.gpu_layers,
      ),
    )
    .toBe('7');
  await selectValue(select('Model'), '/fixture/models/second.gguf');
  await expect(select('Context size')).toHaveText('Auto');
  await expect(select('Keys format')).toHaveText('Q4_0');
  await expect(gpu).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Memory estimate' })).toHaveText(
    'Model file 2.00 GiB',
  );
  await expect(page.getByRole('region', { name: 'Model features' })).toBeVisible();
  await settingsSection(page, 'llama.cpp and hardware');
  await expect(threads).toHaveValue('3');
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Memory & KV cache' }).click();
  await selectValue(select('Context size'), '32768');
  await selectValue(select('Values format'), 'f16');
  await gpu.fill('all');
  await gpu.blur();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-settings-v2-normal') ?? '{}').models?.[
            '/fixture/models/second.gguf'
          ]?.gpu_layers,
      ),
    )
    .toBe('all');
  await page.reload();
  await openSettings();
  await expect(select('Model')).toHaveText('second.gguf');
  await selectValue(select('Model'), '/fixture/models/example.gguf');
  await expect(select('Context size')).toHaveText('8K');
  await expect(select('Keys format')).toHaveText('F16');
  await expect(select('Values format')).toHaveText('Q4_0');
  await expect(gpu).toHaveValue('7');
  await expect(page.getByText('Vision projector · mmproj.gguf')).toBeVisible();
  await page.getByRole('button', { name: 'Reset to inherited · Model on the GPU' }).click();
  await expect(gpu).toHaveValue('');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('straggler-fixture-settings-v2-normal') ?? '{}').models?.[
            '/fixture/models/example.gguf'
          ]?.gpu_layers,
      ),
    )
    .toBe(undefined);
  await expect(page.locator('.model-field').filter({ has: gpu })).toContainText('Inherited');
  await settingsSection(page, 'llama.cpp and hardware');
  await expect(threads).toHaveValue('3');
  await settingsSection(page, 'Model settings');
  await page.locator('.model-panel > summary').filter({ hasText: 'Memory & KV cache' }).click();
  await selectValue(select('Model'), '/fixture/models/second.gguf');
  await expect(select('Context size')).toHaveText('32K');
  await expect(select('Keys format')).toHaveText('Q4_0');
  await expect(select('Values format')).toHaveText('F16');
  await expect(gpu).toHaveValue('all');
  await expect(page.getByText('Unapplied changes', { exact: true })).toHaveCount(0);
});

test('library search and manual files work without metadata matches', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('straggler-fixture-second-model', 'true'));
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model library');
  const search = page.getByRole('searchbox', { name: 'Search local models' });
  await search.fill('missing');
  await expect(page.getByText('No models match your search.')).toBeVisible();
  await search.fill('GGUF second');
  await expect(page.locator('.overview-card')).toHaveCount(1);
  await page.locator('.overview-card').press('Enter');
  const select = (name: string) => page.getByRole('combobox', { name, exact: true });
  await expect(select('Model')).toHaveText('second.gguf');
  await page.locator('.model-panel > summary').filter({ hasText: 'Engram' }).click();
  await expect(page.getByText(/Engram was not detected/)).toBeVisible();
  await selectValue(select('Engram table'), 'alternate');
  await selectValue(select('Engram loading'), 'on');
  await page.locator('.model-panel > summary').filter({ hasText: 'Speculative decoding' }).click();
  await expect(page.getByText(/No matching DSpark/)).toBeVisible();
  await selectValue(select('Speculative decoding'), 'file');
  await expect(page.getByText('mtp.gguf', { exact: true })).toBeVisible();
  await selectValue(select('Speculative decoding'), 'dspark');
  await expect(page.getByText('dspark.gguf', { exact: true })).toBeVisible();

  await expect(select('Engram loading')).toHaveText('On demand (SSD)');
  await expect(page.getByText('engram.gguf', { exact: true })).toBeVisible();
  await selectValue(select('Speculative decoding'), 'model');
  await expect(select('Speculative decoding')).toHaveText("Use model's MTP");
  await expect(page.getByText(/Embedded MTP was not detected/)).toBeVisible();
});

test('model cards share row height and title alignment across different metadata lengths', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1550, height: 820 });
  await page.addInitScript(() => {
    localStorage.setItem('straggler-fixture-second-model', 'true');
    localStorage.setItem(
      'straggler-fixture-model',
      '/fixture/models/' + 'long-name-'.repeat(10) + 'model.gguf',
    );
  });
  await page.goto('/?scenario=normal');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await settingsSection(page, 'Model library');
  const cards = page.locator('.overview-card');
  await expect(cards).toHaveCount(2);
  const [first, second] = await cards.evaluateAll((nodes) =>
    nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      const title = node.querySelector('strong')!.getBoundingClientRect();
      return {
        top: rect.top,
        left: rect.left,
        height: rect.height,
        title: title.top,
        lines: title.height,
      };
    }),
  );
  expect(first.left).toBeLessThan(second.left);
  expect(first.lines).toBeGreaterThan(second.lines);
  expect(first.top).toBe(second.top);
  expect(first.height).toBe(second.height);
  expect(first.title).toBe(second.title);
});
