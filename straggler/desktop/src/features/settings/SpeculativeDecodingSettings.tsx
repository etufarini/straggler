import ChangedSetting from './ChangedSetting';
import ModelFileSelection from './ModelFileSelection';
import type { SettingsController } from './useSettings';
import Select from '../../components/Select';
import FieldError from '../../components/FieldError';

export default function SpeculativeDecodingSettings({
  controller,
}: {
  controller: SettingsController;
}) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const override = config.capabilities.mtpOverride;
  const { mtp, mtpFile, dspark } = config.capabilities;
  const externalMtp = mtp && mtpFile;
  const draftKind = draft.mtp === 'dspark' ? 'dspark' : 'mtp';
  const draftLabel = draftKind === 'dspark' ? 'DSpark draft' : 'MTP';
  const draftSupported = draftKind === 'dspark' ? dspark : externalMtp;
  const error = fieldError('mtp') || fieldError('mtp_file');
  return (
    <div id="setting-mtp" className="setting-field">
      <label htmlFor="mtp">Speculative decoding</label>
      <Select
        id="mtp"
        aria-label="Speculative decoding"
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
          { value: 'model', label: "Use model's MTP", disabled: !mtp },
          { value: 'file', label: 'Use external MTP file…', disabled: !externalMtp },
          { value: 'dspark', label: 'DSpark draft file…', disabled: !dspark },
        ]}
      />
      <small id="mtp-help">
        {override
          ? `Native environment overrides this setting: ${override}.`
          : mtp || dspark
            ? 'May speed up replies with a compatible model. Changes take effect after restarting the server.'
            : 'This backend does not advertise a supported speculative decoding mode.'}
      </small>
      {draft.mtp === 'model' && (
        <small>Requires MTP components included in the selected model.</small>
      )}
      {(draft.mtp === 'file' || draft.mtp === 'dspark') && (
        <ModelFileSelection
          path={draft.mtp_file}
          emptyHint="Choose a GGUF draft compatible with the selected model."
          buttonLabel={draft.mtp_file ? `Change ${draftLabel} file…` : `Choose ${draftLabel} file…`}
          disabled={!!override || !draftSupported}
          onChoose={() => void chooseModelFile(draftKind)}
        />
      )}
      <ChangedSetting field="mtp" />
      <ChangedSetting field="mtp_file" />
      <FieldError id="mtp-error" message={error} />
    </div>
  );
}
