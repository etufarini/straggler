import { formatBytes } from '../../domain/huggingFace';
import { textFilter } from '../../domain/filter';
import { useState } from 'react';
import StatusChip from '../../components/StatusChip';
import ChangedSetting from './ChangedSetting';

import { registry } from '../../domain/settingsRegistry';
import { focusSettingsTarget } from './settingsNavigation';
import type { SettingsController } from './useSettings';
import FieldError from '../../components/FieldError';
import Select from '../../components/Select';
import { Folder, Cpu, ChevronRight } from 'lucide-react';
import { fileName, modelFolder } from '../../domain/types';
export default function ModelSettings({ controller }: { controller: SettingsController }) {
  const { config, draft, setSection, change, fieldError } = controller;
  const [showOthers, setShowOthers] = useState(false);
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
            ...config.models
              .filter((m) => showOthers || !m.embedding || m.path === draft.model)
              .map((model) => ({
                value: model.path,
                label: fileName(model.path) + (model.missingShard ? ' · missing GGUF part' : ''),
                description: [
                  modelFolder(model),
                  model.embedding && 'Embedding',
                  model.sizeBytes != null && formatBytes(model.sizeBytes),
                ]
                  .filter(Boolean)
                  .join(' · '),
              })),
          ]}
        />
        {config.models.some((m) => m.embedding) && (
          <button
            className="text-button"
            aria-pressed={showOthers}
            onClick={() => setShowOthers(!showOthers)}
          >
            {showOthers ? 'Hide other models' : 'Show other models'}
          </button>
        )}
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
            <p>Choose a folder in Folders &amp; downloads. Subfolders are included.</p>
            <button onClick={() => setSection('folders')}>Choose models folder</button>
          </div>
        </div>
      )}
    </>
  );
}

export function LocalModels({ controller }: { controller: SettingsController }) {
  const { config, draft, change, setSection } = controller;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('All');
  if (!config.models.length) return <ModelSettings controller={controller} />;
  const filter = textFilter(query);
  const matches = config.models.filter(
    (model) =>
      filter(model.label) && (kind === 'All' || !!model.embedding === (kind === 'Embedding')),
  );
  const selected = matches.find((model) => model.path === draft.model);
  const rows = selected ? [selected, ...matches.filter((model) => model !== selected)] : matches;
  return (
    <>
      <Select
        aria-label="Local model type"
        value={kind}
        onChange={setKind}
        options={['All', 'Chat', 'Embedding'].map((value) => ({ value, label: value }))}
      />
      <input
        type="search"
        aria-label="Search local models"
        placeholder="Search by model or folder"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {!rows.length && <p role="status">No models match your search.</p>}
      <div className="overview-cards">
        {rows.map((model) => (
          <button
            className="overview-card"
            key={model.path}
            aria-current={model === selected ? 'true' : undefined}
            onClick={() => {
              if (model.embedding) {
                setSection('file-search');
                return;
              }
              if (model !== selected) change('model', model.path);
              setSection('model');
            }}
          >
            <Cpu size={18} aria-hidden="true" />
            <span className="row-description">
              <strong>{fileName(model.path)}</strong>
              {modelFolder(model) && <small>{modelFolder(model)}</small>}
              <small>
                {[
                  model.embedding ? 'Embedding · File search' : 'Chat model',
                  model.missingShard && 'Missing GGUF part',
                  model.mtp && 'MTP',
                  model.dspark && 'DSpark draft',
                  model.engram && 'Engram',
                  model.projector && 'Vision',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </span>
            {model === selected && <StatusChip tone="positive">Selected</StatusChip>}
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
    </>
  );
}
