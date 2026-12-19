import { expect, test } from 'vitest';
import {
  contextWindowUsage,
  replyTargetTokens,
  requestReasoning,
  resolveChatOptions,
} from '../src/domain/chat';
import { chatDefaults } from '../src/domain/chatDefaults';
import { sameServerConfiguration, generationKeys } from '../src/domain/types';
import { defaultSettings } from '../src/services/fixtures';

test('request defaults and overrides are independent of server restart comparisons', () => {
  const settings = {
    ...defaultSettings,
    chat_system_prompt: 'Default instructions',
    chat_reasoning: 'on' as const,
    chat_reasoning_effort: 'xhigh',
    chat_auto_compact: 'on' as const,
  };
  expect(resolveChatOptions(undefined, settings)).toEqual({
    systemPrompt: 'Default instructions',
    reasoning: 'on',
    effort: 'xhigh',
  });
  expect(
    resolveChatOptions({ systemPrompt: '', reasoning: 'off', effort: null }, settings),
  ).toEqual({ systemPrompt: '', reasoning: 'off', effort: 'xhigh' });
  expect(resolveChatOptions(undefined, settings, true)).toEqual({
    systemPrompt: 'Default instructions',
    reasoning: 'on',
    effort: 'auto',
  });
  expect(settings).not.toEqual(defaultSettings);
  expect(sameServerConfiguration(defaultSettings, settings)).toBe(true);
  expect(chatDefaults(settings)).toHaveProperty('chat_auto_compact', 'on');
  expect(chatDefaults(settings)).not.toHaveProperty('chat_reasoning_effort');
  for (const key of generationKeys) {
    const changed = { ...settings, [key]: '1' };
    expect(sameServerConfiguration(settings, changed)).toBe(true);
    expect(changed[key]).not.toBe(settings[key]);
  }
  expect(sameServerConfiguration(defaultSettings, { ...settings, context: '8192' })).toBe(false);
});

test('local requests adapt saved efforts to the active template without losing preferences', () => {
  const settings = { ...defaultSettings, chat_reasoning_effort: 'high' };
  const chat = { systemPrompt: null, reasoning: 'on' as const, effort: 'xhigh' };
  const saved = resolveChatOptions(chat, settings);
  const template = { reasoningSupported: true, effortLevels: ['high'] };
  const fallback = { reasoning: 'on', effort: 'auto' };
  expect(requestReasoning(saved, template, false)).toEqual(fallback);
  expect(requestReasoning(saved, { ...template, effortLevels: [] }, false)).toEqual(fallback);
  expect(requestReasoning(saved, { ...template, effortLevels: ['xhigh'] }, false)).toEqual({
    reasoning: 'on',
    effort: 'xhigh',
  });
  expect(requestReasoning({ ...saved, reasoning: 'off' }, template, false)).toEqual({
    reasoning: 'off',
    effort: 'auto',
  });
  expect(requestReasoning(saved, null, false)).toEqual({ reasoning: 'auto', effort: 'auto' });
  expect(requestReasoning(saved, { reasoningSupported: false, effortLevels: [] }, false)).toEqual({
    reasoning: 'auto',
    effort: 'auto',
  });
  expect(requestReasoning(saved, template, true)).toEqual({ reasoning: 'on', effort: 'xhigh' });
  const inherited = resolveChatOptions(undefined, settings);
  expect(requestReasoning(inherited, { ...template, effortLevels: [] }, false).effort).toBe('auto');
  expect(requestReasoning(inherited, template, false).effort).toBe('high');
  expect(chat.effort).toBe('xhigh');
  expect(settings.chat_reasoning_effort).toBe('high');
});

test('only compatible local requests include a saved reasoning budget, including zero', () => {
  const local = { reasoningSupported: true, reasoningBudgetSupported: true, effortLevels: [] };
  const defaults = resolveChatOptions(undefined, undefined);
  const automatic = { reasoning: 'auto', effort: 'auto' };
  expect(requestReasoning(defaults, local, false)).toEqual(automatic);
  for (const reasoningBudget of [0, 64, 357]) {
    const saved = { ...defaults, reasoningBudget };
    expect(requestReasoning(saved, local, false)).toEqual({ ...automatic, reasoningBudget });
    expect(requestReasoning(saved, local, true)).toEqual(automatic);
    expect(requestReasoning(saved, { ...local, reasoningBudgetSupported: false }, false)).toEqual(
      automatic,
    );
    expect(requestReasoning({ ...saved, reasoning: 'off' }, local, false)).toEqual({
      ...automatic,
      reasoning: 'off',
    });
  }
});

test('context thresholds use the unrounded ratio and unknown capacity has no percentage', () => {
  expect(contextWindowUsage(749, 1000)).toMatchObject({
    percent: 75,
    remaining: 251,
    atCompactionThreshold: false,
  });
  expect(contextWindowUsage(750, 1000)?.atCompactionThreshold).toBe(true);
  expect(contextWindowUsage(1200, 1000)).toMatchObject({
    percent: 120,
    remaining: -200,
    atCompactionThreshold: true,
  });
  expect(contextWindowUsage(749, null)).toBeNull();
});

test('reply headroom follows the window and keeps shorter and prompt-only settings usable', () => {
  expect(replyTargetTokens(4096, 'auto')).toBe(512);
  expect(replyTargetTokens(16384, 'auto')).toBe(2048);
  expect(replyTargetTokens(32768, 'auto')).toBe(2048);
  expect(replyTargetTokens(16384, '256')).toBe(256);
  expect(replyTargetTokens(16384, '0')).toBe(0);
  expect(replyTargetTokens(16384, '0', true)).toBe(2048);
});
