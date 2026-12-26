import { useState } from 'react';
import { registry } from '../../domain/settingsRegistry';
import { chatDefaults, chatDefaultKeys } from '../../domain/chatDefaults';
import { type Configuration, type Settings } from '../../domain/types';
import { usePromptPresets } from '../prompts/PromptPresets';
import { systemPromptError } from '../../domain/systemPrompts';
import HistorySelect from '../../components/HistorySelect';
import Select from '../../components/Select';
import { partLabels, selectedValues, type Setup, type SetupChange } from './configurations';
import type { ConfigurationController } from './useConfigurations';

type Row = { name: string; setup: Setup };
type Field = keyof Settings;
type Section = 'chat' | 'modelSettings';

function choices(field: Field, config: Configuration) {
  const options = (values: string[]) => values.map((value) => ({ value, label: value }));
  switch (field) {
    case 'cache_type_k':
      return options(config.capabilities.cacheTypesK);
    case 'cache_type_v':
      return options(config.capabilities.cacheTypesV);
    case 'chat_auto_compact':
    case 'ssd_offload':
      return options(['on', 'off']);
    default:
      return registry[field].options;
  }
}

export default function BatchConfigurationEditor({
  rows,
  config,
  library,
  apply,
  close,
}: {
  rows: Row[];
  config: Configuration;
  library: ConfigurationController;
  apply: (changes: SetupChange[]) => Promise<void>;
  close: () => void;
}) {
  const { presets } = usePromptPresets();
  const [values, setValues] = useState<Partial<Record<Field, string>>>({});
  const [missing, setMissing] = useState<Record<Section, string>>({ chat: '', modelSettings: '' });
  const [prompt, setPrompt] = useState('');
  const preset = presets.find((item) => item.id === prompt);
  const capabilities = config.capabilities;
  const fields: Record<Section, Field[]> = {
    modelSettings: ['context', 'gpu_layers', 'cache_type_k', 'cache_type_v', 'prompt_processing'],
    chat: [...chatDefaultKeys],
  };
  if (capabilities.reasoningBudget && !capabilities.reasoningBudgetOverride)
    fields.modelSettings.push('reasoning_budget');
  if (
    capabilities.moeCacheFit &&
    !capabilities.moeCacheFitOverride &&
    config.settings.device !== 'none' &&
    config.settings.split_mode !== 'tensor'
  )
    fields.modelSettings.push('ssd_offload');
  const sections: Section[] = ['modelSettings', 'chat'];
  const enabled = Object.keys(values) as Field[];
  const defaults = {
    chat: config.defaultChat ?? chatDefaults(config.settings),
    modelSettings: config.modelDefaults,
  };
  const needsChoice = (section: Section) =>
    fields[section].some((key) => enabled.includes(key)) && rows.some((row) => !row.setup[section]);
  const promptText =
    preset?.prompt ?? (prompt === 'custom' ? (values.chat_system_prompt ?? '') : '');
  const invalidPrompt =
    enabled.includes('chat_system_prompt') &&
    (!prompt || (!preset && !['none', 'custom'].includes(prompt)) || systemPromptError(promptText));
  function fieldControl(key: Field) {
    const options = choices(key, config);
    if (options && !options.length) return null;
    const label = registry[key].label;
    const active = values[key] !== undefined;
    const all = rows.map(({ setup }) => selectedValues(setup)[key]);
    const mixed = new Set(all).size > 1;
    const initial = mixed ? '' : (all[0] ?? '');
    const value = values[key] ?? initial;
    const change = (next: string) => setValues({ ...values, [key]: next });
    return (
      <div className="batch-field" key={key}>
        <label>
          <input
            type="checkbox"
            checked={active}
            onChange={() => {
              if (active) {
                const next = { ...values };
                delete next[key];
                setValues(next);
                if (key === 'chat_system_prompt') setPrompt('');
              } else change(initial);
            }}
          />
          {label}
        </label>
        {!active ? (
          <span className="field-help">{mixed ? 'Mixed values' : 'Keep unchanged'}</span>
        ) : key === 'chat_system_prompt' ? (
          <div>
            <Select
              aria-label={label}
              value={prompt}
              onChange={setPrompt}
              options={[
                { value: '', label: 'Choose prompt…', disabled: true },
                { value: 'none', label: 'No system prompt' },
                { value: 'custom', label: 'Use custom text' },
                ...presets.map((item) => ({ value: item.id, label: item.name })),
              ]}
            />
            {prompt === 'custom' && (
              <textarea
                aria-label="Custom prompt"
                value={value}
                onChange={(e) => change(e.target.value)}
              />
            )}
            {typeof invalidPrompt === 'string' && <p role="alert">{invalidPrompt}</p>}
          </div>
        ) : key === 'chat_history' ? (
          <HistorySelect label={label} value={value} onChange={change} />
        ) : options ? (
          <Select
            aria-label={label}
            value={value}
            options={options}
            onChange={change}
            displayValue={value ? undefined : 'Choose…'}
          />
        ) : (
          <input
            type="text"
            aria-label={label}
            placeholder={mixed ? 'Mixed values' : registry[key].label}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        )}
      </div>
    );
  }
  function review() {
    const changes: SetupChange[] = [];
    const lines: string[] = [];
    for (const { name, setup } of rows) {
      const next = structuredClone(setup);
      const summary: string[] = [];
      for (const section of sections) {
        const checked = fields[section].filter((key) => enabled.includes(key));
        if (!checked.length) continue;
        if (!next[section]) {
          if (missing[section] !== 'add') {
            summary.push('Skip missing ' + partLabels[section]);
            continue;
          }
          Object.assign(next, { [section]: { ...defaults[section] } });
          summary.push('Add ' + partLabels[section] + ' using defaults');
        }
        const target = next[section]!;
        for (const key of checked) {
          const old = selectedValues(next)[key];
          const value = key === 'chat_system_prompt' ? promptText : values[key]!.trim();
          if (key === 'chat_system_prompt') {
            if (old === value && next.promptId === preset?.id) continue;
            if (preset) next.promptId = preset.id;
            else delete next.promptId;
            summary.push(
              'System prompt → ' +
                (preset ? 'Link to ' + preset.name : value ? 'Custom text' : 'None'),
            );
          } else {
            if (old === value) continue;
            summary.push(
              registry[key].label + ': ' + (old || 'Default') + ' → ' + (value || 'Default'),
            );
          }
          Object.assign(target, { [key]: value });
        }
      }
      if (JSON.stringify(next) !== JSON.stringify(setup))
        changes.push({ name, before: setup, after: next });
      lines.push(
        name +
          (library.name === name ? ' (active)' : '') +
          '\n' +
          (summary.join('\n') || 'Unchanged'),
      );
    }
    if (!changes.length) {
      setError('No saved values would change.');
      return;
    }
    library.confirm({
      title: 'Update ' + changes.length + ' saved configurations?',
      text: [
        ...lines,
        'Current settings and the running server stay unchanged. Reload a configuration to apply its saved values.',
      ].join('\n\n'),
      actionLabel: 'Save changes',
      action: () => apply(changes),
    });
  }
  const [error, setError] = useState('');
  return (
    <section
      className="batch-editor"
      aria-label="Edit configurations"
      onChange={() => setError('')}
    >
      <h3>Edit {rows.length} configurations</h3>
      <p className="field-help">Only checked values will change.</p>
      {sections.map((section) => (
        <fieldset key={section}>
          <legend>{partLabels[section]}</legend>
          {needsChoice(section) && (
            <Select
              aria-label={'Missing ' + partLabels[section]}
              value={missing[section]}
              options={[
                { value: '', label: 'Missing section — choose…', disabled: true },
                { value: 'skip', label: 'Skip entries without this section' },
                { value: 'add', label: 'Add section using defaults' },
              ]}
              onChange={(value) => setMissing({ ...missing, [section]: value })}
            />
          )}
          {fields[section].map(fieldControl)}
        </fieldset>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="row-actions">
        <button onClick={close}>Close editor</button>
        <button
          className="primary-button"
          disabled={
            !enabled.length ||
            !!invalidPrompt ||
            sections.some((section) => needsChoice(section) && !missing[section]) ||
            enabled.some((key) => key !== 'chat_system_prompt' && !values[key]?.trim())
          }
          onClick={review}
        >
          Review changes
        </button>
      </div>
    </section>
  );
}
