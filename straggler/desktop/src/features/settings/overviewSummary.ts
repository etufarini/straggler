import { fileName, type Configuration } from '../../domain/types';
import { registry, scopeKeys } from '../../domain/settingsRegistry';

export function overviewSummary(
  config: Pick<Configuration, 'settings' | 'generationPreset' | 'currentProfile'>,
  scope: 'chat' | 'model',
) {
  const { settings } = config;
  let value = '';
  const details: string[] =
    scope === 'model' && config.currentProfile ? [config.currentProfile] : [];
  for (const key of scopeKeys[scope]) {
    const { overview } = registry[key];
    if (!overview) continue;
    const current = settings[key];
    if ('title' in overview) {
      value = !current
        ? overview.empty
        : overview.title === 'filename'
          ? fileName(current)
          : overview.title;
    } else {
      const display = settings.device === 'none' && overview.cpuOnly ? overview.cpuOnly : current;
      details.push(`${overview.detail}: ${display}`);
    }
  }
  if (scope === 'chat') details.push(`Replies: ${config.generationPreset}`);
  return { value, detail: details.join(' · ') };
}
