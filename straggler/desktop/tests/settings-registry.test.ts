import { overviewSummary } from '../src/features/settings/overviewSummary';
import type { Settings } from '../src/domain/types';
import { expect, it } from 'vitest';
import defaults from '../src-tauri/src/configuration/defaults.json';
import { registry, scopeKeys, samplingKeys } from '../src/domain/settingsRegistry';
import { fieldSection } from '../src/features/settings/sections';

it('assigns every native setting to one scope and preserves validation destinations', () => {
  expect(Object.values(scopeKeys).flat().sort()).toEqual(Object.keys(defaults).sort());
  expect(scopeKeys.machine).toEqual([
    'device',
    'threads',
    'split_mode',
    'tensor_split',
    'fit_target',
  ]);
  expect(scopeKeys.app).toEqual(['port']);
  expect(scopeKeys.model).toContain('chat_reasoning_effort');
  expect(scopeKeys.model).toContain('engram_loading');
  for (const key of scopeKeys.chat) expect(fieldSection(key)).toBe('chat-defaults');
  expect(fieldSection('engram_file')).toBe('model');
  expect(fieldSection('engram_loading')).toBe('performance');
  for (const field of Object.values(registry)) {
    expect(field.label).toBeTruthy();
    expect(['essential', 'advanced', 'feature']).toContain(field.visibility);
    expect([
      'model',
      'engram',
      'speculation',
      'switch',
      'radio',
      'textarea',
      'number',
      'select',
      'file',
      'preset-number',
    ]).toContain(field.control);
  }
});

it('preserves positional sampling preset interpretation', () => {
  expect(samplingKeys).toEqual([
    'temperature',
    'top_p',
    'top_k',
    'min_p',
    'repeat_penalty',
    'presence_penalty',
    'frequency_penalty',
  ]);
});

it('summarizes the applied settings without exposing prompt text or full paths', () => {
  const config = {
    settings: {
      ...defaults,
      model: 'models/test.gguf',
      chat_system_prompt: 'Sample prompt',
      device: 'none',
    } as Settings,
    generationPreset: 'focused',
    currentProfile: null,
  };
  expect(overviewSummary(config, 'model')).toEqual({
    value: 'test.gguf',
    detail: 'Custom settings · Context: auto · GPU layers: CPU only',
  });
  expect(overviewSummary(config, 'chat')).toEqual({
    value: 'Default system prompt set',
    detail: 'Reasoning: auto · Replies: focused',
  });
});
