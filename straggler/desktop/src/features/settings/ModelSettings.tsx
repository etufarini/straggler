import ChangedSetting from './ChangedSetting';
import SettingsField from '../../components/SettingsField';
import TemplateSettings from './TemplateSettings';
import { focusSettingsTarget } from './settingsNavigation';
import type { SettingsController } from './useSettings';
import FieldError from '../../components/FieldError';
import Select from '../../components/Select';
import { Folder } from 'lucide-react';
import { fileName, modelFolder } from '../../domain/types';
export default function ModelSettings({ controller }: { controller: SettingsController }) {
  const { config, draft, setSection, change, fieldError } = controller;
  const model = config.models.find((model) => model.path === draft.model);
  const { engramFile, engramOverride } = config.capabilities;
  const efforts =
    controller.server.model === draft.model ? (controller.serverDetails?.effortLevels ?? []) : [];
  const effortOptions = [
    { value: 'auto', label: 'Template default' },
    ...(draft.chat_reasoning_effort !== 'auto' && !efforts.includes(draft.chat_reasoning_effort)
      ? [
          {
            value: draft.chat_reasoning_effort,
            label: `${draft.chat_reasoning_effort} (not listed by the model)`,
            disabled: true,
          },
        ]
      : []),
    ...efforts.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })),
  ];
  return (
    <>
      <div id="setting-model" className="setting-field">
        <label htmlFor="model-file">Model</label>
        <Select
          id="model-file"
          aria-label="Model"
          searchPlaceholder="Search models"
          alwaysSearch
          aria-invalid={fieldError('model') ? true : undefined}
          aria-describedby={fieldError('model') ? 'model-error' : undefined}
          title={model?.label}
          value={draft.model}
          onChange={(value) => change('model', value)}
          options={[
            { value: '', label: 'Choose a model' },
            ...(draft.model && !model
              ? [{ value: draft.model, label: fileName(draft.model) }]
              : []),
            ...config.models.map((model) => ({
              value: model.path,
              label: fileName(model.path) + (model.missingShard ? ' · missing GGUF part' : ''),
              description: modelFolder(model),
            })),
          ]}
        />
        <ChangedSetting field="model" />
        <FieldError id="model-error" message={fieldError('model')} />
        {model?.missingShard && engramFile && !engramOverride && (
          <button
            className="text-button"
            onClick={() => focusSettingsTarget('setting-engram_file')}
          >
            Review Engram table
          </button>
        )}
      </div>
      {!config.models.length && (
        <div className="setup-callout">
          <Folder size={18} />
          <div>
            <strong>No GGUF models found</strong>
            <p>Choose a folder in Model files. Subfolders are included.</p>
            <button onClick={() => setSection('folders')}>Choose models folder</button>
          </div>
        </div>
      )}
      <TemplateSettings controller={controller} />
      <SettingsField
        field="chat_reasoning_effort"
        label="Default effort for this model"
        hint="Levels come from the model’s chat template. A chat can change it from the message box."
        error={fieldError('chat_reasoning_effort')}
      >
        {(accessibility) => (
          <Select
            {...accessibility}
            aria-label="Default effort for this model"
            disabled={!efforts.length}
            value={draft.chat_reasoning_effort}
            onChange={(value) => change('chat_reasoning_effort', value)}
            options={effortOptions}
          />
        )}
      </SettingsField>
    </>
  );
}
