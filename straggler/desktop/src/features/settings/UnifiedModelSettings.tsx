import { fileName } from '../../domain/types';
import ModelSettings from './ModelSettings';
import MemorySettings, { CacheSettings } from './MemorySettings';
import ModelField from './ModelField';
import EngramSettings from './EngramSettings';
import SpeculativeDecodingSettings from './SpeculativeDecodingSettings';
import type { SettingsController } from './useSettings';

export default function UnifiedModelSettings({ controller }: { controller: SettingsController }) {
  const { config, draft, setDraft, fieldError } = controller;
  const model = config.models.find((item) => item.path === draft.model);
  const caps = config.capabilities;
  const engram = !!(model?.engram || model?.missingShard);
  const table = engram && caps.engramFile;
  const loading = engram && caps.lazyMode;
  const modes = {
    model: !!model?.mtp && caps.mtp,
    file: !!model?.externalMtp && caps.mtp && caps.mtpFile,
    dspark: !!model?.dspark && caps.dspark,
  };
  const projector = caps.projector && model?.projector;
  const speculation = Object.values(modes).some(Boolean);
  const unavailable = draft.mtp !== 'off' && !modes[draft.mtp];
  const staleFile = !table && !!draft.engram_file;
  const staleLoading = !loading && draft.engram_loading !== 'auto';
  return (
    <div className="unified-model-settings">
      <section id="model-model" aria-label="Model">
        <ModelSettings controller={controller} />
      </section>
      <section id="model-memory" className="model-settings-block" aria-label="Essentials">
        <h3>Essentials</h3>
        <MemorySettings controller={controller} />
        <ModelField controller={controller} field="chat_reasoning_effort" />
      </section>
      <details
        className="model-advanced"
        open={
          fieldError('chat_template_file') ||
          fieldError('prompt_processing') ||
          fieldError('cache_type_k') ||
          fieldError('cache_type_v')
            ? true
            : undefined
        }
      >
        <summary>Advanced</summary>
        <div className="model-settings-block">
          <CacheSettings controller={controller} />
          <ModelField controller={controller} field="prompt_processing" />
          <ModelField controller={controller} field="chat_template_file" />
        </div>
      </details>
      {(table || loading || speculation || projector) && (
        <section className="model-settings-block" aria-label="Model features">
          <h3>Model features</h3>
          {engram && <EngramSettings controller={controller} />}
          {speculation && <SpeculativeDecodingSettings controller={controller} modes={modes} />}
          {projector && <p>Vision projector · {fileName(projector)}</p>}
        </section>
      )}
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
              setDraft({
                ...draft,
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
