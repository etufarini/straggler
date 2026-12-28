import { generationKeys, chatDefaults, type ChatDefaultValues } from '../../domain/chatDefaults';
import { registry } from '../../domain/settingsRegistry';
import {
  fileName,
  modelValueKeys,
  pickSettings,
  sameServerConfiguration,
  samplingPreset,
  type Configuration,
  type ModelValues,
  type Settings,
} from '../../domain/types';

export type Setup = {
  promptId?: string;
  model?: string;
  modelSettings?: ModelValues;
  chat?: ChatDefaultValues;
};
export type Library = {
  warning?: string;
  entries: Record<string, Setup>;
  configuration: Configuration;
};
export type SetupChange = { name: string; before: Setup | null; after: Setup | null };
export type SetupAction =
  | { kind: 'batch'; changes: SetupChange[]; active: string | null; confirmed: true }
  | { kind: 'prompt'; name: string; expected: Setup; preset: string | null; text: string }
  | { kind: 'list' | 'leave' }
  | { kind: 'save'; name: string; setup: Setup; replace: boolean }
  | { kind: 'activate' | 'import'; name: string; setup: Setup }
  | { kind: 'rename' | 'duplicate'; name: string; target: string }
  | { kind: 'delete'; name: string; confirmed: boolean };

export const parts = ['model', 'modelSettings', 'chat'] as const;
export type Part = (typeof parts)[number];
export const partLabels = { model: 'Model', modelSettings: 'Model settings', chat: 'Chat' };

export function includedParts(setup: Setup) {
  return parts.filter((part) => setup[part] !== undefined);
}

export function capture(settings: Settings, included: readonly Part[]): Setup {
  const setup: Setup = {};
  if (included.includes('model')) setup.model = settings.model;
  if (included.includes('modelSettings'))
    setup.modelSettings = pickSettings(settings, modelValueKeys);
  if (included.includes('chat')) setup.chat = chatDefaults(settings);
  return setup;
}

export function selectedValues(setup: Setup): Partial<Settings> {
  return {
    ...(setup.model !== undefined ? { model: setup.model } : {}),
    ...setup.modelSettings,
    ...setup.chat,
  };
}

export function differs(setup: Setup, settings: Settings) {
  return Object.entries(selectedValues(setup)).some(
    ([key, value]) => settings[key as keyof Settings] !== value,
  );
}

export function context(value: string) {
  return value === '0'
    ? 'model maximum'
    : Number(value) > 0 && Number(value) % 1024 === 0
      ? `${Number(value) / 1024}K`
      : value;
}

const formatCache = (value: string) => value.toUpperCase().replace(/_0$/, '');
export function cacheLabel(model: ModelValues) {
  return [...new Set([model.cache_type_k, model.cache_type_v].map(formatCache))].join('/');
}

function featureLabels(model: ModelValues) {
  return [
    model.ssd_offload === 'on' && 'SSD offload',
    model.engram_file && 'Engram',
    model.mtp !== 'off' && (model.mtp === 'dspark' ? 'DSpark' : 'MTP'),
  ];
}

export function configurationBadges(setup: Setup) {
  const model = setup.modelSettings;
  if (!model) return includedParts(setup).map((part) => partLabels[part]);
  return [context(model.context), cacheLabel(model), ...featureLabels(model)].filter(Boolean);
}

export function summaries(setup: Setup, config: Configuration) {
  const model = setup.modelSettings;
  const chat = setup.chat;
  return {
    model: setup.model ? fileName(setup.model) : 'No GGUF selected',
    modelSettings: model
      ? [
          `Context ${context(model.context)}`,
          `GPU: ${model.gpu_layers === 'all' ? 'all layers' : model.gpu_layers}`,
          `KV ${cacheLabel(model)}`,
          model.chat_template_file && fileName(model.chat_template_file),
          ...featureLabels(model),
        ]
          .filter(Boolean)
          .join(' · ')
      : '',
    chat: chat
      ? [
          chat.chat_system_prompt.split(/\r?\n/, 1)[0].slice(0, 100) || 'No system prompt',
          `Reasoning: ${chat.chat_reasoning}`,
          `Reply style: ${samplingPreset({ ...config.settings, ...chat }, config.presets)}`,
        ].join(' · ')
      : '',
  };
}

export function preview(setup: Setup, config: Configuration, running?: Settings | null) {
  const draft = config.settings;
  const next = { ...draft, ...(config.defaultChat ?? {}), ...selectedValues(setup) };
  const changes: string[] = [];
  if (next.model !== draft.model)
    changes.push(`Model ${fileName(draft.model) || 'none'} → ${fileName(next.model)}`);
  for (const key of modelValueKeys) {
    if (draft[key] === next[key]) continue;
    const display =
      key === 'context' ? context : key.endsWith('_file') ? fileName : (s: string) => s;
    const label = key === 'context' ? 'Context' : registry[key].label;
    changes.push(`${label} ${display(draft[key]) || 'none'} → ${display(next[key]) || 'none'}`);
  }
  if (next.chat_system_prompt !== draft.chat_system_prompt) changes.push('System prompt changes');
  if (next.chat_reasoning !== draft.chat_reasoning)
    changes.push(`Reasoning ${draft.chat_reasoning} → ${next.chat_reasoning}`);
  if (next.chat_history !== draft.chat_history) changes.push('Default chat history changes');
  if (next.chat_auto_compact !== draft.chat_auto_compact)
    changes.push('Automatic compaction changes');
  if (generationKeys.some((key) => draft[key] !== next[key]))
    changes.push('Reply style or generation settings change');
  if (config.defaultChat && !setup.chat) changes.push('Restores chat defaults');
  if (setup.chat) changes.push('Chat settings apply temporarily. Your defaults are kept.');
  if (running && !sameServerConfiguration(next, running)) changes.push('Server restart required');
  return changes;
}
