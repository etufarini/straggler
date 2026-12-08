import ChangedSetting from './ChangedSetting';
import FieldError from '../../components/FieldError';
import Select from '../../components/Select';
import { fileName } from '../../domain/types';
import type { SettingsController } from './useSettings';

export default function EngramSettings({ controller }: { controller: SettingsController }) {
  const { config, draft, change, chooseModelFile, fieldError } = controller;
  const { engramFile: supported, engramOverride: override } = config.capabilities;
  const missingShard = config.models.find((model) => model.path === draft.model)?.missingShard;
  const error = fieldError('engram_file');
  if (!supported && !override && !draft.engram_file && !missingShard) return null;

  return (
    <div id="setting-engram_file" className="setting-field">
      <label htmlFor="engram-file">Engram table</label>
      <Select
        id="engram-file"
        aria-label="Engram table"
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
              : 'Choose a compatible GGUF that contains only the Engram table. Changes apply after restarting the server.'}
      </small>
      {draft.engram_file && (
        <div className="model-file-selection">
          <details>
            <summary>{fileName(draft.engram_file)}</summary>
            <code>{draft.engram_file}</code>
          </details>
          <button disabled={override || !supported} onClick={() => void chooseModelFile('engram')}>
            Change Engram file…
          </button>
        </div>
      )}
      <ChangedSetting field="engram_file" />
      <FieldError id="engram-error" message={error} />
    </div>
  );
}
