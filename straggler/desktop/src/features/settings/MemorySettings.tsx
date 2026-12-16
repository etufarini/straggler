import ModelField from './ModelField';
import type { SettingsController } from './useSettings';

function contextLabel(value: string) {
  if (value === 'auto') return 'Auto';
  if (value === '0') return 'Model maximum';
  const tokens = Number(value);
  if (!Number.isSafeInteger(tokens) || tokens <= 0) return null;
  const count = `${tokens.toLocaleString('en-US')} tokens`;
  return tokens % 1024 === 0 ? `${tokens / 1024}K · ${count}` : count;
}

export default function MemorySettings({ controller }: { controller: SettingsController }) {
  const { config, draft, server, serverDetails } = controller;
  const runningContext = server.runningSettings?.context;
  const actual = serverDetails?.runId === server.runId ? serverDetails?.contextSize : null;
  const pending =
    !!runningContext &&
    (draft.context !== runningContext || draft.model !== server.runningSettings?.model);
  const selectedContext = contextLabel(draft.context);
  return (
    <>
      <ModelField controller={controller} field="context" />
      <p className="field-help">
        The context window is shared by instructions, messages, files and the model’s reply.
      </p>
      {server.phase === 'ready' && (
        <p className="field-help">
          Active context · {actual ? contextLabel(String(actual)) : 'Unavailable'}
        </p>
      )}
      {pending && selectedContext && (
        <p className="field-help">
          Next launch · {selectedContext} ·{' '}
          {draft.context !== config.settings.context || draft.model !== config.settings.model
            ? 'Apply changes and restart'
            : 'Restart required'}
        </p>
      )}
      {draft.context === '0' && (
        <p className="field-help">The model maximum may require more memory.</p>
      )}
      <ModelField controller={controller} field="gpu_layers" />
      <div className="memory-summary">
        <h3>Memory</h3>
        <span>
          Available RAM:{' '}
          {config.memory.availableRamMiB === null
            ? 'Unavailable'
            : `${(config.memory.availableRamMiB / 1024).toFixed(1)} GiB`}
        </span>
        {config.memory.devices.map((device) => (
          <span key={device.name}>
            {device.name}: {(device.availableMiB / 1024).toFixed(1)} GiB reported free
          </span>
        ))}
        <small>Estimate. llama.cpp confirms it at launch.</small>
      </div>
    </>
  );
}

export function CacheSettings({ controller }: { controller: SettingsController }) {
  return (
    <>
      {' '}
      <div className="settings-note-group">
        <h3>
          Memory format <code className="tech-term">KV cache</code>
        </h3>
        <p className="field-help">
          Smaller formats save memory at a slight cost in quality. Compressed values may need Flash
          Attention.
        </p>
      </div>
      <div className="field-grid related-fields">
        <ModelField controller={controller} field="cache_type_k" />
        <ModelField controller={controller} field="cache_type_v" />
      </div>
    </>
  );
}
