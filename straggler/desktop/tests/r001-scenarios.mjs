import { expect } from '@playwright/test';
import { projects, history } from './e2e/projectFixtures.ts';
import { prepareDesignScreen } from './design-scenarios.mjs';

export const projectScreens = [
  'CHAT-01',
  'CHAT-02',
  'CHAT-17',
  'PROJ-01',
  'PROJ-02',
  'PROJ-03',
  'PROJ-04',
  'PROJ-05',
  'CHAT-20',
  'CHAT-21',
  'DIALOG-07',
  'DIALOG-08',
];

export async function prepareR001Screen(page, screen, baseUrl = 'http://127.0.0.1:1420') {
  const empty = ['CHAT-01', 'PROJ-02'].includes(screen);
  const values = empty ? [] : projects();
  const conversations = empty ? [] : history();
  if (screen === 'PROJ-05') {
    const file = values[0].files[0];
    file.text = 'Project notes. '.repeat(5000);
    file.size = file.text.length;
  }
  const scenario = screen === 'CHAT-01' ? 'empty' : 'normal';
  await page.addInitScript(
    ({ values, conversations, scenario }) => {
      localStorage.setItem(`straggler-fixture-${scenario}`, JSON.stringify(conversations));
      localStorage.setItem(`straggler-fixture-projects-${scenario}`, JSON.stringify(values));
      localStorage.setItem('straggler-fixture-context-size', '16384');
      localStorage.setItem(
        'straggler-fixture-ui-preferences',
        JSON.stringify({ sidebarCollapsed: false, presenceExpanded: null }),
      );
    },
    { values, conversations, scenario },
  );
  if (screen.startsWith('CHAT-') && !['CHAT-20', 'CHAT-21'].includes(screen)) {
    await prepareDesignScreen(page, screen, baseUrl);
    await expect(page.locator('[data-control-id="button-new-project"]')).toBeEnabled();
    await page.mouse.move(0, 0);
    return;
  }
  await page.goto(`${baseUrl}/?scenario=normal`);
  const control = (id) => page.locator(`[data-control-id="${id}"]`);
  const button = (name) => page.getByRole('button', { name, exact: true });
  await expect(control('button-new-project')).toBeEnabled();
  await button('Launch server').click();
  await expect(page.locator('.local-badge')).toHaveText('Ready');

  if (page.viewportSize().width < 900) await button('Open navigation').click();
  if (screen === 'CHAT-20' || screen === 'CHAT-21') {
    await control(
      screen === 'CHAT-20'
        ? 'button-a-chat-with-its-own-prompt'
        : 'button-chat-existing-research-chat',
    ).click();
  } else {
    await control('button-all-projects').click();
    if (['PROJ-03', 'PROJ-05', 'DIALOG-07'].includes(screen)) {
      await control('button-open-project-thesis-research').click();
      await expect(control('meter-project-context')).toHaveAttribute('aria-valuemax', '12288');
      await expect(page.locator('.project-capacity')).toContainText(
        'Counted by the running server.',
      );
    }
  }

  if (screen === 'PROJ-04') {
    await control('button-new-project-page').click();
    await expect(control('input-project-name')).toBeFocused();
  }
  if (screen === 'CHAT-20') {
    if (page.viewportSize().width < 900) await button('Open navigation').click();
    await control('button-options-for-a-chat-with-its-own-prompt').click();
    await control('button-move-to-project').click();
    await control('option-project-thesis-research').click();
    await expect(control('button-confirm-move')).toHaveText('Move to Thesis research');
  }
  if (screen === 'CHAT-21') {
    await control('button-system-prompt').click();
    await control('button-project-instructions-from-prompt').click();
    await expect(control('textarea-edit-project-instructions')).toBeVisible();
  }
  if (screen === 'DIALOG-07') {
    await control('button-options-for-current-project').click();
    await control('button-delete-project-menu').click();
    await expect(control('checkbox-also-delete-chats')).not.toBeChecked();
  }
  if (screen === 'DIALOG-08') {
    await control('button-options-for-project-home-server-setup').click();
    await control('button-archive-project-menu').click();
    await expect(control('button-archive-project')).toBeVisible();
  }
  await page.locator('.app-shell').waitFor();
  await page.mouse.move(0, 0);
}

export async function inspectProjectLayout(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  const problems = [];
  const modal = page.locator('[role="dialog"], [role="alertdialog"]').last();
  const scope = (await modal.isVisible()) ? modal : page;
  const controls = scope.locator('[data-control-id]').filter({ visible: true });
  for (const control of await controls.all()) {
    if (!(await control.isEnabled())) continue;
    const tag = await control.evaluate((element) => element.tagName);
    if (!['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) continue;
    await control.scrollIntoViewIfNeeded();
    const reachable = await control.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return (
        rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom > 0 && rect.top < innerHeight
      );
    });
    if (!reachable) problems.push(await control.getAttribute('data-control-id'));
  }
  return { overflow, unreachableControls: problems };
}
