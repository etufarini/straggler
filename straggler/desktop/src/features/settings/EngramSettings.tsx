import { registry } from '../../domain/settingsRegistry';
import ChangedSetting from './ChangedSetting';
import ModelFileSelection from './ModelFileSelection';
import FieldError from '../../components/FieldError';
import Select from '../../components/Select';
import type { SettingsController } from './useSettings';

export default function EngramSettings({ controller }: { controller: SettingsController }) {
  return (
    <>
      <EngramFile controller={controller} />
      <EngramLoading controller={controller} />
    </>
  );
}

function EngramLoading({ controller }: { controller: SettingsController }) {
  const { config, draft, change, fieldError } = controller;
  const { lazyMode, lazyModeOverride } = config.capabilities;
  const error = fieldError('engram_loading');
  if (!lazyMode && !lazyModeOverride && draft.engram_loading === 'auto' && !error) return null;

  const hints = {
    auto: registry.engram_loading.hint,
    on: 'Read Engram rows from disk as needed to reduce memory use. A fast SSD is recommended.',
    off: 'Keep the table in memory to reduce disk reads. This can increase memory use.',
  };
  return (
    <div id="setting-engram_loading" className="setting-field">
      <label htmlFor="engram-loading">{registry.engram_loading.label}</label>
      <Select
        id="engram-loading"
        aria-label={registry.engram_loading.label}
        aria-describedby={error ? 'loading-help loading-error' : 'loading-help'}
        aria-invalid={!!error}
        disabled={lazyModeOverride || !draft.model}
        value={draft.engram_loading}
        onChange={(value) => change('engram_loading', value)}
        options={[
          { value: 'auto', label: 'Auto (recommended)' },
          { value: 'on', label: 'On demand (SSD)', disabled: !lazyMode },
          { value: 'off', label: 'Keep in memory', disabled: !lazyMode },
        ]}
      />
      <small id="loading-help">
        {lazyModeOverride
          ? 'Native environment overrides this setting: LLAMA_ARG_LAZY_MODE.'
          : !lazyMode
            ? 'This backend does not advertise --lazy-mode. Choose Auto or switch backends.'
            : hints[draft.engram_loading]}
      </small>
      <ChangedSetting field="engram_loading" />
      <FieldError id="loading-error" message={error} />
    </div>
  );
}

function EngramFile({ controller }: { controller: SettingsController }) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const { engramFile: supported, engramOverride: override } = config.capabilities;
  const missingShard = config.models.find((model) => model.path === draft.model)?.missingShard;
  const error = fieldError('engram_file');
  if (!supported && !override && !draft.engram_file && !missingShard) return null;

  return (
    <div id="setting-engram_file" className="setting-field">
      <label htmlFor="engram-file">{registry.engram_file.label}</label>
      <Select
        id="engram-file"
        aria-label={registry.engram_file.label}
        aria-describedby={error ? 'engram-help engram-error' : 'engram-help'}
        aria-invalid={!!error}
        disabled={override || !draft.model}
        value={draft.engram_file ? 'alternate' : 'default'}
        onChange={(value) => {
          if (value === 'default') change('engram_file', '');
          else void chooseModelFile('engram');
        }}
        options={[
          { value: 'default', label: 'Use model’s table' },
          { value: 'alternate', label: 'Use alternative file…', disabled: !supported },
        ]}
      />
      <small id="engram-help">
        {override
          ? 'Native environment overrides this setting: LLAMA_ARG_SHARD.'
          : !supported
            ? 'This backend does not advertise an Engram file option.'
            : missingShard
              ? 'Restore the missing GGUF part or select an alternative Engram file if that part held only the table.'
              : registry.engram_file.hint}
      </small>
      {draft.engram_file && (
        <ModelFileSelection
          path={draft.engram_file}
          buttonLabel="Change Engram file…"
          disabled={override || !supported}
          onChoose={() => void chooseModelFile('engram')}
        />
      )}
      <ChangedSetting field="engram_file" />
      <FieldError id="engram-error" message={error} />
    </div>
  );
}
