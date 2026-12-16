import { fileName, type Configuration } from '../../domain/types';
import { registry, scopeKeys } from '../../domain/settingsRegistry';

export function overviewSummary(config: Configuration, scope: 'chat' | 'model') {
  const { settings } = config;
  let value = '';
  const details: string[] = scope === 'model' ? [config.currentProfile || 'Custom settings'] : [];
  for (const key of scopeKeys[scope]) {
    switch (registry[key].overview) {
      case 'prompt':
        value = settings.chat_system_prompt
          ? 'Default system prompt set'
          : 'No default system prompt';
        break;
      case 'reasoning':
        details.push(
          `Reasoning: ${settings.chat_reasoning}`,
          `Replies: ${config.generationPreset}`,
        );
        break;
      case 'file':
        value = settings.model ? fileName(settings.model) : 'No model selected';
        break;
      case 'context':
        details.push(`Context: ${settings.context}`);
        break;
      case 'gpu':
        details.push(
          `GPU layers: ${settings.device === 'none' ? 'CPU only' : settings.gpu_layers}`,
        );
        break;
    }
  }
  return { value, detail: details.join(' · ') };
}
