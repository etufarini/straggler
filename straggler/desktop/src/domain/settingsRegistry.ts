import definitions from './settingsRegistry.json';
import type { Configuration, Settings } from './types';

const { sampling, generation, ...chat } = definitions.chat;
const groups = {
  chat: { ...chat, ...sampling, ...generation },
  model: definitions.model,
  machine: definitions.machine,
  app: definitions.app,
};
export type Scope = keyof typeof groups;
type Key = keyof Settings;
type Field = {
  scope: Scope;
  section: 'chat-defaults' | 'model' | 'performance' | 'server';
  visibility: 'essential' | 'advanced' | 'feature';
  control:
    | 'number'
    | 'select'
    | 'preset-number'
    | 'file'
    | 'switch'
    | 'radio'
    | 'textarea'
    | 'model'
    | 'engram'
    | 'speculation';
  label: string;
  hint: string;
  term: string;
  flags: string[];
  capabilities?: (keyof Configuration['capabilities'])[];
  metadata?: string;
  overview?: { title: string; empty: string } | { detail: string; cpuOnly?: string };
  options?: { value: string; label: string }[];
  presets?: number[];
  customLabel?: string;
  customHint?: string;
};

function keys<T extends object>(fields: T) {
  return Object.keys(fields) as (keyof T)[];
}
export const samplingKeys = keys(sampling);
export const otherGenerationKeys = keys(generation);
export const generationKeys = [...samplingKeys, ...otherGenerationKeys];
export const chatDefaultKeys = keys(groups.chat);
export const scopeKeys = {
  chat: chatDefaultKeys,
  model: keys(groups.model),
  machine: keys(groups.machine),
  app: keys(groups.app),
};

const sections = { chat: 'chat-defaults', model: 'model', machine: 'performance', app: 'server' };
const fields = {
  ...groups.chat,
  ...groups.model,
  ...groups.machine,
  ...groups.app,
} satisfies Record<
  Key,
  Pick<Field, 'label' | 'hint' | 'term' | 'flags'> & { control: string; visibility: string }
>;
export const registry = Object.fromEntries(
  keys(groups).flatMap((scope) =>
    scopeKeys[scope].map((key) => [key, { scope, section: sections[scope], ...fields[key] }]),
  ),
) as Record<Key, Field>;
