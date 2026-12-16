import { expect, it } from 'vitest';
import defaults from '../src-tauri/src/configuration/defaults.json';
import {
  capture,
  differs,
  parts,
  preview,
  selectedValues,
  summaries,
} from '../src/features/settings/configurations';
import type { Configuration, Settings } from '../src/domain/types';
const settings = {
  ...defaults,
  model: '/fixture/example.gguf',
  context: '8192',
  chat_system_prompt: 'Private\nsecond line',
} as Settings;
const config = { settings, presets: {} } as Configuration;
it('captures just the selected parts and compares only included values', () => {
  const setup = capture(settings, ['modelSettings']);
  expect(Object.keys(setup)).toEqual(['modelSettings']);
  expect(
    differs(setup, { ...settings, model: '/other.gguf', threads: '1', chat_reasoning: 'on' }),
  ).toBe(false);
  expect(differs(setup, { ...settings, context: '4096' })).toBe(true);
  const all = selectedValues(capture(settings, parts));
  for (const field of ['device', 'threads', 'port', 'split_mode', 'tensor_split', 'fit_target'])
    expect(all).not.toHaveProperty(field);
  expect({ ...settings, ...selectedValues({ model: '/other.gguf' }) }).toEqual({
    ...settings,
    model: '/other.gguf',
  });
});
it('summarizes selected parts and previews the restart without exposing the prompt', () => {
  const setup = capture(
    { ...settings, context: '32768', chat_system_prompt: 'First line\nHidden' },
    parts,
  );
  const summary = summaries(setup, config);
  expect(summary.model).toBe('example.gguf');
  expect(summary.modelSettings).toContain('Context 32K');
  expect(summary.chat).toContain('First line');
  expect(summary.chat).not.toContain('Hidden');
  expect(preview(setup, settings, config, settings)).toEqual([
    'Context 8K → 32K',
    'System prompt changes',
    'Chat settings apply temporarily. Your defaults are kept.',
    'Server restart required',
  ]);
  expect(
    preview({ model: settings.model }, settings, { ...config, defaultChat: setup.chat! }, settings),
  ).toEqual(['System prompt changes', 'Restores chat defaults']);
});
