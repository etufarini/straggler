import type { Model } from '../../domain/types';
import { Inheritance } from './ModelField';
import { registry } from '../../domain/settingsRegistry';
import ChangedSetting from './ChangedSetting';
import ModelFileSelection from './ModelFileSelection';
import type { SettingsController } from './useSettings';
import Select from '../../components/Select';
import FieldError from '../../components/FieldError';

export default function SpeculativeDecodingSettings({
  controller,
  modes,
  model,
}: {
  controller: SettingsController;
  model?: Model;
  modes: Record<'model' | 'file' | 'dspark', boolean>;
}) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const override = config.capabilities.mtpOverride;

  const available = modes.file || modes.model || modes.dspark;
  const disabled = !!override || !available;
  const draftKind = draft.mtp === 'dspark' ? 'dspark' : 'mtp';
  const draftLabel = draftKind === 'dspark' ? 'DSpark draft' : 'MTP';
  const external = (draft.mtp === 'dspark' || draft.mtp === 'file') && modes[draft.mtp];
  const error = fieldError('mtp') || fieldError('mtp_file');
  return (
    <div id="setting-mtp" className="setting-field">
      <label htmlFor="mtp">{registry.mtp.label}</label>
      <Select
        id="mtp"
        aria-label={registry.mtp.label}
        aria-describedby={error ? 'mtp-help mtp-error' : 'mtp-help'}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft.mtp}
        onChange={(value) => {
          if (value === 'dspark') void chooseModelFile('dspark');
          else if (value === 'file') void chooseModelFile('mtp');
          else change('mtp', value);
        }}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'model', label: "Use model's MTP", disabled: !modes.model },
          { value: 'file', label: 'Use external MTP file…', disabled: !modes.file },
          { value: 'dspark', label: 'DSpark draft file…', disabled: !modes.dspark },
        ]}
      />
      <small id="mtp-help">
        {override
          ? `Native environment overrides this setting: ${override}.`
          : !model
            ? 'Select a local model first.'
            : registry.mtp.hint}
        {!override && model && (
          <>
            {!config.capabilities.mtp
              ? ' This backend does not advertise MTP.'
              : !model.mtp &&
                ' Embedded MTP was not detected. You can try it manually, but startup may fail.'}
            {config.capabilities.mtp &&
              !config.capabilities.mtpFile &&
              ' This backend does not advertise external MTP files.'}
            {!config.capabilities.dspark &&
              ' This backend does not advertise DSpark draft support.'}
            {modes.file && !model.externalMtp && ' External MTP compatibility is unknown.'}
            {modes.dspark &&
              !model.dspark &&
              ' No matching DSpark draft detected. You can choose one manually.'}
            {(modes.dspark || modes.file) && ' An incompatible draft can prevent startup.'}
          </>
        )}
      </small>
      {modes.model && draft.mtp === 'model' && (
        <small>Requires MTP components included in the selected model.</small>
      )}
      {external && (
        <ModelFileSelection
          path={draft.mtp_file}
          emptyHint={registry.mtp_file.hint}
          buttonLabel={draft.mtp_file ? `Change ${draftLabel} file…` : `Choose ${draftLabel} file…`}
          disabled={disabled}
          onChoose={() => void chooseModelFile(draftKind)}
        />
      )}
      <Inheritance controller={controller} field="mtp" />
      {(external || draft.mtp_file) && <Inheritance controller={controller} field="mtp_file" />}
      <ChangedSetting field="mtp" />
      <ChangedSetting field="mtp_file" />
      <FieldError id="mtp-error" message={error} />
    </div>
  );
}
