import ChangedSetting from './ChangedSetting';

import { registry } from '../../domain/settingsRegistry';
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
  return (
    <>
      <div id="setting-model" className="setting-field">
        <label htmlFor="model-file">{registry.model.label}</label>
        <Select
          id="model-file"
          aria-label={registry.model.label}
          searchPlaceholder="Search models"
          alwaysSearch
          aria-invalid={fieldError('model') ? true : undefined}
          aria-describedby={fieldError('model') ? 'model-error' : undefined}
          title={model?.label}
          value={draft.model}
          onChange={(value) => change('model', value)}
          options={[
            { value: '', label: registry.model.hint },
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
    </>
  );
}

export function LocalModels({ controller }: { controller: SettingsController }) {
  const { config, draft, change, setSection } = controller;
  if (!config.models.length) return <ModelSettings controller={controller} />;
  return (
    <div className="overview-cards">
      {config.models.map((model) => (
        <button
          className="overview-card"
          key={model.path}
          aria-current={model.path === draft.model ? 'true' : undefined}
          onClick={() => {
            change('model', model.path);
            setSection('model');
          }}
        >
          <strong>{fileName(model.path)}</strong>
          {modelFolder(model) && <small>{modelFolder(model)}</small>}
          {model.missingShard && <small>Missing GGUF part</small>}
          <span className="overview-card-link">
            {model.path === draft.model ? 'Selected · ' : ''}Edit model settings →
          </span>
        </button>
      ))}
    </div>
  );
}
