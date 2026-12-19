import { overviewSummary } from '../src/features/settings/overviewSummary';
import { settingsForModel, type Settings } from '../src/domain/types';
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
  expect(scopeKeys.model).toContain('reasoning_budget');
  expect(scopeKeys.model).toContain('engram_loading');
  for (const key of scopeKeys.chat) expect(fieldSection(key)).toBe('chat-defaults');
  expect(fieldSection('engram_file')).toBe('model');
  expect(fieldSection('engram_loading')).toBe('model');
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

it('summarizes the saved settings without exposing prompt text or full paths', () => {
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
    detail: 'Context: auto · GPU layers: CPU only',
  });
  expect(overviewSummary({ ...config, currentProfile: 'Writing' }, 'model')).toEqual({
    value: 'test.gguf',
    detail: 'Writing · Context: auto · GPU layers: CPU only',
  });
  expect(overviewSummary(config, 'chat')).toEqual({
    value: 'Default system prompt set',
    detail: 'Reasoning: auto · Replies: focused',
  });
});

it('resolves all model fields without changing edited machine, app or chat values', () => {
  const draft = {
    ...defaults,
    model: '/a.gguf',
    chat_system_prompt: 'private',
    threads: '2',
    port: '4040',
    context: '4096',
    gpu_layers: 'all',
    ssd_offload: 'on',
    cache_type_k: 'f16',
    engram_file: '/old.gguf',
    engram_loading: 'on',
    chat_template_file: '/old.jinja',
    mtp: 'file',
    mtp_file: '/draft.gguf',
    chat_reasoning_effort: 'high',
  } as Settings;
  const config = {
    modelDefaults: { ...defaults, context: '8192' } as Settings,
    modelOverrides: { '/b.gguf': { context: '32768', cache_type_v: 'f16' } },
  };
  expect(settingsForModel(draft, draft.model, config)).toBe(draft);
  const changed = settingsForModel(draft, '/b.gguf', config);
  expect(changed).toEqual({
    ...defaults,
    model: '/b.gguf',
    chat_system_prompt: 'private',
    threads: '2',
    port: '4040',
    context: '32768',
    cache_type_v: 'f16',
  });
  expect(settingsForModel(changed, '/c.gguf', config).context).toBe('8192');
  expect(draft.context).toBe('4096');
});
