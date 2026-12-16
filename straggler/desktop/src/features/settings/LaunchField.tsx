import ChangedSetting from './ChangedSetting';
import ModelFileSelection from './ModelFileSelection';
import type { SettingsController } from './useSettings';
import Select from '../../components/Select';
import FieldError from '../../components/FieldError';
import { fileName } from '../../domain/types';
import NumberField from '../../components/NumberField';
import SettingsField from '../../components/SettingsField';
import { registry, type scopeKeys } from '../../domain/settingsRegistry';

type LaunchKey = Exclude<
  (typeof scopeKeys)['model' | 'machine' | 'app'][number],
  'model' | 'engram_file' | 'engram_loading' | 'mtp' | 'mtp_file'
>;

function selectChoices(field: LaunchKey, controller: SettingsController) {
  const { config, draft } = controller;
  const { capabilities } = config;
  const value = draft[field];
  const { hint, options } = registry[field];
  switch (field) {
    case 'device':
      return {
        options: [
          { value: 'auto', label: 'Auto (llama.cpp chooses)' },
          { value: 'none', label: 'CPU only' },
          ...(!['auto', 'none', ...config.devices.map((device) => device.name)].includes(value)
            ? [{ value, label: value }]
            : []),
          ...config.devices.map((device) => ({
            value: device.name,
            label: `${device.name}: ${device.label}`,
          })),
        ],
      };
    case 'split_mode':
      return {
        options: [...new Set(['auto', value, ...capabilities.splitModes])].map((mode) => ({
          value: mode,
          label: mode === 'tensor' ? 'tensor (experimental)' : mode,
        })),
      };
    case 'cache_type_k':
    case 'cache_type_v': {
      const advertised =
        field === 'cache_type_k' ? capabilities.cacheTypesK : capabilities.cacheTypesV;
      return {
        hint: advertised.length ? undefined : hint,
        options: [...new Set([value, ...advertised])].map((format) => ({
          value: format,
          label: format.toUpperCase(),
        })),
      };
    }
    case 'chat_reasoning_effort': {
      const efforts =
        controller.server.model === draft.model
          ? (controller.serverDetails?.effortLevels ?? [])
          : [];
      const effortOptions = [
        { value: 'auto', label: 'Template default' },
        ...(value !== 'auto' && !efforts.includes(value)
          ? [
              {
                value,
                label: `${value} (not listed by the model)`,
                disabled: true,
              },
            ]
          : []),
        ...efforts.map((value) => ({
          value,
          label: value.charAt(0).toUpperCase() + value.slice(1),
        })),
      ];

      return { options: effortOptions, disabled: !efforts.length, hint };
    }
    default:
      return { options: options ?? [], hint };
  }
}

export default function LaunchField({
  controller,
  field,
  custom = false,
}: {
  controller: SettingsController;
  field: LaunchKey;
  custom?: boolean;
}) {
  const { draft, change, fieldError, config, chooseModelFile } = controller;
  const { control, label, term, hint, presets = [], customLabel, customHint } = registry[field];
  const value = draft[field];
  const error = fieldError(field);
  const onChange = (next: string) => change(field, next);
  if (custom)
    return (
      <SettingsField secondary field={field} label={customLabel} hint={customHint} error={error}>
        {(accessibility) => (
          <input
            {...accessibility}
            aria-label={customLabel}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </SettingsField>
    );
  if (control === 'number') {
    const disabled = field === 'gpu_layers' && draft.device === 'none';
    return (
      <NumberField
        field={field}
        label={label}
        term={term}
        value={value}
        error={error}
        disabled={disabled}
        onChange={onChange}
        hint={disabled ? 'Ignored: CPU only always disables GPU layers.' : hint}
      />
    );
  }
  if (control === 'preset-number')
    return (
      <div className="field-grid related-fields">
        <label className="setting-field">
          <span>{label}</span>
          <Select
            id="context-size"
            aria-label={label}
            value={['auto', '0', ...presets.map(String)].includes(value) ? value : 'custom'}
            onChange={(next) => onChange(next === 'custom' ? '2048' : next)}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: '0', label: 'Model maximum' },
              ...presets.map((size) => ({ value: size, label: `${size / 1024}K` })),
              { value: 'custom', label: 'Custom' },
            ]}
          />
          <ChangedSetting field={field} />
        </label>
        <NumberField
          field={field}
          label={customLabel ?? label}
          value={value}
          error={error}
          onChange={onChange}
          hint={hint}
        />
      </div>
    );
  if (control === 'select') {
    const choices = selectChoices(field, controller);
    return (
      <SettingsField
        field={field}
        label={
          <>
            {label}
            {term && (
              <>
                {' '}
                <code className="tech-term">{term}</code>
              </>
            )}
          </>
        }
        error={error}
        hint={choices.hint}
      >
        {(accessibility) => (
          <Select
            {...accessibility}
            aria-label={label}
            disabled={choices.disabled}
            value={value}
            onChange={onChange}
            options={choices.options}
          />
        )}
      </SettingsField>
    );
  }
  const override = config.capabilities.templateOverride;
  const supported = config.capabilities.chatTemplateFile;
  const candidate = config.models.find((model) => model.path === draft.model)?.template;
  if (control !== 'file') throw new Error(`Unsupported launch control: ${control}`);
  return (
    <div id={`setting-${field}`} className="setting-field">
      <label htmlFor="chat-template">{label}</label>
      <Select
        id="chat-template"
        aria-label={label}
        aria-describedby={error ? 'chat-template-help chat-template-error' : 'chat-template-help'}
        aria-invalid={!!error}
        disabled={!!override}
        value={value ? 'custom' : 'default'}
        onChange={(value) => {
          if (value === 'default') onChange('');
          else void chooseModelFile('template');
        }}
        options={[
          { value: 'default', label: 'Default' },
          { value: 'custom', label: 'Custom file…', disabled: !supported },
        ]}
      />
      <small id="chat-template-help">
        {override
          ? `Native environment overrides this setting: ${override}.`
          : supported
            ? hint
            : 'This backend does not advertise custom chat template support.'}
      </small>
      {value && (
        <ModelFileSelection
          path={value}
          buttonLabel="Change template…"
          disabled={!!override || !supported}
          onChoose={() => void chooseModelFile('template')}
        />
      )}
      {!value && candidate && supported && !override && (
        <div className="model-file-selection">
          <small>Template found beside this model: {fileName(candidate)}</small>
          <button onClick={() => onChange(candidate)}>Use this file</button>
        </div>
      )}
      <ChangedSetting field={field} />
      <FieldError id="chat-template-error" message={error} />
    </div>
  );
}
