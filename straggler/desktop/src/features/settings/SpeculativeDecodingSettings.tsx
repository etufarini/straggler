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
}: {
  controller: SettingsController;
  modes: Record<'model' | 'file' | 'dspark', boolean>;
}) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const override = config.capabilities.mtpOverride;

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
        disabled={!!override}
        value={draft.mtp}
        onChange={(value) => {
          if (value === 'dspark') void chooseModelFile('dspark');
          else if (value === 'file') void chooseModelFile('mtp');
          else change('mtp', value);
        }}
        options={[
          { value: 'off', label: 'Off' },
          ...(modes.model ? [{ value: 'model', label: "Use model's MTP" }] : []),
          ...(modes.file ? [{ value: 'file', label: 'Use external MTP file…' }] : []),
          ...(modes.dspark ? [{ value: 'dspark', label: 'DSpark draft file…' }] : []),
        ]}
      />
      <small id="mtp-help">
        {override ? `Native environment overrides this setting: ${override}.` : registry.mtp.hint}
      </small>
      {modes.model && draft.mtp === 'model' && (
        <small>Requires MTP components included in the selected model.</small>
      )}
      {external && (
        <ModelFileSelection
          path={draft.mtp_file}
          emptyHint={registry.mtp_file.hint}
          buttonLabel={draft.mtp_file ? `Change ${draftLabel} file…` : `Choose ${draftLabel} file…`}
          disabled={!!override}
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
