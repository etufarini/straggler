import { searchLabel } from '../../domain/fileSearch';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SettingsController } from './useSettings';
import type { CloudController } from '../cloud/useCloudModels';
import type { WebSearchController } from '../websearch/useWebSearch';
import type { HubTokenStatus } from '../../domain/huggingFace';
import { overviewSummary } from './overviewSummary';
import { statusLabel } from '../../components/statusLabels';
import StatusChip from '../../components/StatusChip';
import { usePromptPresets } from '../prompts/PromptPresets';
import { availableSectionGroups } from './settingsNavigation';

export default function SettingsOverview({
  search,
  controller,
  cloud,
  webSearch,
  configurationCount,
  tokenStatus,
}: {
  search: import('./useFileSearch').SearchController;
  controller: SettingsController;
  cloud: CloudController;
  webSearch: WebSearchController;
  configurationCount: number;
  tokenStatus: HubTokenStatus | null;
}) {
  const { config, server, setSection } = controller;
  const { presets, ready } = usePromptPresets();
  const settings = config.settings;
  const services = cloud.status.providers.filter((provider) => provider.saved);
  const missingModel = !config.models.some((model) => model.path === settings.model);
  const setup = overviewSummary({ ...config, currentProfile: null }, 'model');
  const data: Record<string, { value: string; detail?: string; status?: ReactNode }> = {
    'file-search': { value: search.status ? searchLabel(search.status) : 'Search settings' },
    'chat-defaults': overviewSummary(config, 'chat'),
    profiles: {
      value: config.currentProfile || 'No configuration',
      detail: configurationCount + ' saved',
    },
    prompts: {
      value: !ready
        ? 'Presets unavailable'
        : !presets.length
          ? 'No presets yet'
          : `${presets.length} ${presets.length === 1 ? 'preset' : 'presets'}`,
    },
    models: {
      value: config.models.length === 1 ? '1 local model' : `${config.models.length} local models`,
    },
    model: { value: 'Context, GPU, KV cache, MTP, DSpark and Engram' },
    server: { value: 'Port ' + settings.port, detail: statusLabel[server.phase] },
    llama: {
      value: config.serverAvailable
        ? config.llamaDir
          ? 'External build'
          : 'Bundled backend'
        : 'No backend found',
      detail: [
        config.build?.version || config.build?.tag,
        config.llamaDir || 'Bundled with Straggler',
      ]
        .filter(Boolean)
        .join(' · '),
      status: (
        <StatusChip tone={config.serverAvailable ? 'positive' : 'attention'}>
          {config.serverAvailable ? 'Found' : 'Unavailable'}
        </StatusChip>
      ),
    },
    'model-files': {
      value: config.modelsDir || 'No models folder selected',
      detail: `Hugging Face token: ${tokenStatus === null ? 'status unavailable' : tokenStatus.saved ? 'saved' : tokenStatus.available === false ? 'status unavailable' : 'none (optional)'}`,
    },
    'file-recovery': {
      value: 'Items removed from linked folders',
    },
    cloud: {
      value: `${services.length} of ${cloud.status.providers.length} services set up`,
      detail: services.length
        ? services.map((service) => service.name).join(', ')
        : 'No cloud services set up',
    },
    websearch: {
      value: webSearch.available
        ? `${webSearch.provider?.name || 'Web search'} · ${webSearch.maxSearches} ${webSearch.maxSearches === 1 ? 'search' : 'searches'} per message`
        : webSearch.provider?.id === 'direct'
          ? 'Choose a search engine'
          : 'Off until you add a key',
    },
  };
  return (
    <div className="settings-overview">
      <section className="overview-group" aria-label="Current setup">
        <h3 className="settings-eyebrow">Current setup</h3>
        <button className="overview-card" onClick={() => setSection('model')}>
          <span className="row-description">
            <strong>{config.currentProfile || 'No configuration'}</strong>
            <small>{setup.value}</small>
            <small>{setup.detail}</small>
          </span>
          <StatusChip
            tone={
              server.phase === 'ready'
                ? 'positive'
                : server.phase === 'error'
                  ? 'attention'
                  : 'neutral'
            }
          >
            {statusLabel[server.phase]}
          </StatusChip>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </section>
      {(missingModel || !config.serverAvailable) && (
        <section className="overview-attention" aria-label="Needs attention">
          <h3>Needs attention</h3>
          {missingModel && (
            <button
              className="text-button"
              onClick={() => setSection(config.models.length ? 'models' : 'model-files')}
            >
              {config.models.length ? 'Choose a model' : 'Choose a models folder'}
            </button>
          )}
          {!config.serverAvailable && (
            <button className="text-button" onClick={() => setSection('llama')}>
              Select a llama.cpp build
            </button>
          )}
        </section>
      )}
      {availableSectionGroups(config.fileRecoveryAvailable).map((group) => (
        <section className="overview-group" key={group.label} aria-label={group.label}>
          <h3 className="settings-eyebrow">
            <group.icon size={14} aria-hidden="true" />
            {group.label}
          </h3>
          <div className="overview-cards">
            {group.sections.map((entry) => {
              const card = data[entry.id];
              return (
                <button
                  key={entry.id}
                  className="overview-card"
                  onClick={() => setSection(entry.id)}
                >
                  <entry.icon size={18} aria-hidden="true" />
                  <span className="row-description">
                    <strong className="overview-card-title">
                      {entry.label}
                      {card.status}
                    </strong>
                    <small>{card.value}</small>
                    {card.detail && <small>{card.detail}</small>}
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
