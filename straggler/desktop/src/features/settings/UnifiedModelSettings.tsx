import type { ReactNode } from 'react';
import {
  ChevronDown,
  Cpu,
  MemoryStick,
  Zap,
  Database,
  FileText,
  Gauge,
  type LucideIcon,
} from 'lucide-react';
import { fileName } from '../../domain/types';
import { registry } from '../../domain/settingsRegistry';
import ModelSettings from './ModelSettings';
import MemorySettings, { CacheSettings } from './MemorySettings';
import ModelField, { effortLevels } from './ModelField';
import EngramSettings from './EngramSettings';
import SpeculativeDecodingSettings from './SpeculativeDecodingSettings';
import type { SettingsController } from './useSettings';

function ModelPanel({
  title,
  icon: Icon,
  description,
  children,
  expanded,
}: {
  title: string;
  icon: LucideIcon;
  description: string;
  children: ReactNode;
  expanded?: boolean;
}) {
  return (
    <details className="model-panel" open={expanded || undefined}>
      <summary>
        <Icon size={18} aria-hidden="true" />
        <span className="row-description">
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

export default function UnifiedModelSettings({ controller }: { controller: SettingsController }) {
  const { config, draft, launchEdits, fieldError } = controller;
  const model = config.models.find((item) => item.path === draft.model);
  const caps = config.capabilities;
  // Discovery can suggest sidecars, but cannot rule out a file chosen elsewhere.
  const table = !!model && caps.engramFile;
  const loading = !!model && caps.lazyMode;
  const modes = {
    model: !!model?.mtp && caps.mtp,
    file: !!model && caps.mtp && caps.mtpFile,
    dspark: !!model && caps.dspark,
  };
  const draftMode = { off: 'Off', model: 'Embedded MTP', file: 'External MTP', dspark: 'DSpark' }[
    draft.mtp
  ];
  const storage = { auto: 'Auto', on: 'On demand (SSD)', off: 'Keep in memory' }[
    draft.engram_loading
  ];
  const context = [
    `Context ${draft.context}`,
    draft.device === 'none' ? 'CPU only' : `GPU layers ${draft.gpu_layers || 'auto'}`,
    effortLevels(controller).length > 0 && `Reasoning effort ${draft.chat_reasoning_effort}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const unsupported = !model
    ? 'Select a model'
    : !config.serverAvailable
      ? 'Check llama.cpp'
      : 'Backend support missing';
  const projector = caps.projector && model?.projector;
  const unavailable = draft.mtp !== 'off' && !modes[draft.mtp];
  const staleFile = !table && !!draft.engram_file;
  const staleLoading = !loading && draft.engram_loading !== 'auto';
  return (
    <div className="unified-model-settings">
      <section id="model-model" aria-label="Model">
        <ModelSettings controller={controller} />
        {projector && <p className="field-help">Vision projector · {fileName(projector)}</p>}
      </section>
      {model && !table && !loading && !caps.mtp && !caps.dspark && (
        <div className="settings-note-group">
          <small>
            {config.serverAvailable ? caps.buildNote : 'No working llama-server found.'}
          </small>
          <button className="text-button" onClick={() => controller.setSection('llama')}>
            Review llama.cpp and hardware
          </button>
        </div>
      )}
      <div className="model-columns">
        <div className="model-controls">
          <ModelPanel title="Context & GPU" icon={Cpu} expanded description={context}>
            <MemorySettings controller={controller} />
            <ModelField controller={controller} field="chat_reasoning_effort" />
          </ModelPanel>
          <ModelPanel
            title="Memory & KV cache"
            icon={MemoryStick}
            description={`Keys ${draft.cache_type_k.toUpperCase()} · Values ${draft.cache_type_v.toUpperCase()}`}
            expanded={!!(fieldError('cache_type_k') || fieldError('cache_type_v'))}
          >
            <CacheSettings controller={controller} />
          </ModelPanel>
          <ModelPanel
            title="Prompt processing"
            icon={Gauge}
            description={
              registry.prompt_processing.options?.find(
                (option) => option.value === draft.prompt_processing,
              )?.label ?? draft.prompt_processing
            }
            expanded={!!fieldError('prompt_processing')}
          >
            <ModelField controller={controller} field="prompt_processing" />
          </ModelPanel>
        </div>
        <section className="model-features" aria-label="Model features">
          <ModelPanel
            title="Speculative decoding"
            icon={Zap}
            description={`MTP · DSpark · ${modes.file || modes.model || modes.dspark ? draftMode : unsupported}`}
            expanded={!!(fieldError('mtp') || fieldError('mtp_file'))}
          >
            <SpeculativeDecodingSettings controller={controller} modes={modes} model={model} />
          </ModelPanel>
          <ModelPanel
            title="Engram"
            icon={Database}
            description={`Alternative table · RAM / SSD · ${table || loading ? storage : unsupported}${draft.engram_file ? ' · Custom file' : ''}`}
            expanded={!!(fieldError('engram_file') || fieldError('engram_loading'))}
          >
            <EngramSettings controller={controller} model={model} />
          </ModelPanel>
          <ModelPanel
            title="Chat template"
            icon={FileText}
            description={draft.chat_template_file ? 'Custom file' : 'Default'}
            expanded={!!fieldError('chat_template_file')}
          >
            <ModelField controller={controller} field="chat_template_file" />
          </ModelPanel>
        </section>
      </div>
      {(unavailable || staleFile || staleLoading) && (
        <div className="settings-note-group">
          <p>
            Some saved options are unavailable for this model or backend.{' '}
            {fieldError('mtp') ||
              fieldError('mtp_file') ||
              fieldError('engram_file') ||
              fieldError('engram_loading')}
          </p>
          <button
            onClick={() =>
              launchEdits.editLaunch({
                ...(unavailable && { mtp: 'off', mtp_file: '' }),
                ...(staleFile && { engram_file: '' }),
                ...(staleLoading && { engram_loading: 'auto' }),
              })
            }
          >
            Clear unavailable options
          </button>
        </div>
      )}
    </div>
  );
}
