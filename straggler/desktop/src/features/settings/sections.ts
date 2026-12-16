import type { Settings } from '../../domain/types';
import { registry } from '../../domain/settingsRegistry';

export type Section =
  | 'overview'
  | 'model-files'
  | 'file-recovery'
  | 'chat-defaults'
  | 'cloud'
  | 'prompts'
  | 'model'
  | 'performance'
  | 'server'
  | 'profiles'
  | 'folders'
  | 'huggingface'
  | 'websearch'
  | 'llama';

export function fieldSection(field?: keyof Settings): Section {
  return (field && registry[field]?.section) || 'model';
}

// Legacy destinations stay at the UI boundary; persisted Settings are unchanged.
export function settingsDestination(section: Section): { section: Section; target?: string } {
  switch (section) {
    case 'performance':
      return { section: 'model', target: 'model-speed' };
    case 'server':
      return { section: 'model', target: 'model-server' };
    case 'profiles':
      return { section: 'model', target: 'manage-configurations' };
    case 'folders':
    case 'huggingface':
      return {
        section: 'model-files',
        target: section === 'huggingface' ? 'hf-token' : 'models-folder',
      };
    default:
      return { section };
  }
}
