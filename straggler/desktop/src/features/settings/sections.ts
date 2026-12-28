import type { Settings } from '../../domain/types';
import { registry } from '../../domain/settingsRegistry';

export type Section =
  | 'overview'
  | 'model-files'
  | 'file-recovery'
  | 'file-search'
  | 'chat-defaults'
  | 'cloud'
  | 'prompts'
  | 'models'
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
      return { section: 'llama', target: 'model-speed' };
    case 'server':
      return { section: 'server', target: 'model-server' };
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
