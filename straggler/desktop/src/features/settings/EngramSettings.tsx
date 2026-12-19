import type { Model } from '../../domain/types';
import { Inheritance } from './ModelField';
import { registry } from '../../domain/settingsRegistry';
import ChangedSetting from './ChangedSetting';
import ModelFileSelection from './ModelFileSelection';
import FieldError from '../../components/FieldError';
import Select from '../../components/Select';
import type { SettingsController } from './useSettings';

export default function EngramSettings({
  controller,
  model,
}: {
  controller: SettingsController;
  model?: Model;
}) {
  const caps = controller.config.capabilities;
  return (
    <>
      {!model ? (
        <small>Select a local model first.</small>
      ) : (
        !model.engram &&
        !model.missingShard &&
        caps.engramFile && (
          <small>Engram was not detected. Only choose a table compatible with this model.</small>
        )
      )}
      <EngramFile
        controller={controller}
        disabled={!model || !caps.engramFile || caps.engramOverride}
        missingShard={model?.missingShard}
      />
      <EngramLoading
        controller={controller}
        disabled={!model || !caps.lazyMode || caps.lazyModeOverride}
      />
    </>
  );
}

function EngramLoading({
  controller,
  disabled,
}: {
  controller: SettingsController;
  disabled: boolean;
}) {
  const { config, draft, change, fieldError } = controller;
  const { lazyModeOverride } = config.capabilities;
  const error = fieldError('engram_loading');

  const hints = {
    auto: registry.engram_loading.hint,
    on: 'Read Engram rows from disk as needed to reduce memory use. Keep the GGUF on a fast SSD. This option does not move files.',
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
        disabled={disabled}
        value={draft.engram_loading}
        onChange={(value) => change('engram_loading', value)}
        options={[
          { value: 'auto', label: 'Auto (recommended)' },
          { value: 'on', label: 'On demand (SSD)' },
          { value: 'off', label: 'Keep in memory' },
        ]}
      />
      <small id="loading-help">
        {lazyModeOverride
          ? 'Native environment overrides this setting: LLAMA_ARG_LAZY_MODE.'
          : !config.capabilities.lazyMode
            ? 'This backend does not advertise --lazy-mode.'
            : hints[draft.engram_loading]}
      </small>
      <ChangedSetting field="engram_loading" />
      <Inheritance field="engram_loading" controller={controller} />
      <FieldError id="loading-error" message={error} />
    </div>
  );
}

function EngramFile({
  controller,
  disabled,
  missingShard,
}: {
  controller: SettingsController;
  disabled: boolean;
  missingShard?: boolean;
}) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const { engramOverride: override } = config.capabilities;
  const error = fieldError('engram_file');

  return (
    <div id="setting-engram_file" className="setting-field">
      <label htmlFor="engram-file">{registry.engram_file.label}</label>
      <Select
        id="engram-file"
        aria-label={registry.engram_file.label}
        aria-describedby={error ? 'engram-help engram-error' : 'engram-help'}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft.engram_file ? 'alternate' : 'default'}
        onChange={(value) => {
          if (value === 'default') change('engram_file', '');
          else void chooseModelFile('engram');
        }}
        options={[
          { value: 'default', label: 'Use model’s table' },
          { value: 'alternate', label: 'Use alternative file…' },
        ]}
      />
      <small id="engram-help">
        {override
          ? 'Native environment overrides this setting: LLAMA_ARG_SHARD.'
          : !config.capabilities.engramFile
            ? 'This backend does not advertise an Engram file option.'
            : missingShard
              ? 'Restore the missing GGUF part or select an alternative Engram file if that part held only the table.'
              : registry.engram_file.hint}
      </small>
      {draft.engram_file && (
        <ModelFileSelection
          path={draft.engram_file}
          buttonLabel="Change Engram file…"
          disabled={disabled}
          onChoose={() => void chooseModelFile('engram')}
        />
      )}
      <ChangedSetting field="engram_file" />
      <Inheritance field="engram_file" controller={controller} />
      <FieldError id="engram-error" message={error} />
    </div>
  );
}
