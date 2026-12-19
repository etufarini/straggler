import { useState } from 'react';
import {
  Cpu,
  MemoryStick,
  Database,
  Zap,
  MessageSquare,
  SlidersHorizontal,
  FileText,
  Monitor,
  type LucideIcon,
} from 'lucide-react';
import Select from '../../components/Select';
import { fileName, samplingPreset, type Configuration } from '../../domain/types';
import { usePromptPresets } from '../prompts/PromptPresets';
import { context, cacheLabel, type Setup } from './configurations';
import type { ConfigurationController } from './useConfigurations';

interface Props {
  target: string;
  library: ConfigurationController;
  setup: Setup;
}

function PromptSelector({ target, library, setup }: Props) {
  const { presets, edit, ready, error } = usePromptPresets();
  const linked = presets.find((p) => p.id === setup.promptId);
  const text = setup.chat?.chat_system_prompt ?? '';
  const [custom, setCustom] = useState<string | null>(null);
  const choice = custom !== null ? 'custom' : (linked?.id ?? (text ? 'custom' : 'none'));
  return (
    <div className="configuration-prompt">
      <div className="row-actions">
        <strong>System prompt</strong>
        <Select
          aria-label="System prompt"
          searchPlaceholder="Search presets"
          value={choice}
          disabled={library.busy}
          options={[
            { value: 'none', label: 'No system prompt' },
            ...presets.map((p) => ({ value: p.id, label: p.name })),
            { value: 'custom', label: 'Custom text' },
          ]}
          onChange={(value) => {
            if (value === 'custom') {
              setCustom(text);
              return;
            }
            const preset = presets.find((p) => p.id === value);
            if (value !== 'none' && !preset) return;
            setCustom(null);
            library.setPrompt(target, preset?.id ?? null, preset?.prompt ?? '');
          }}
        />
        {linked && custom === null && (
          <button disabled={!ready} onClick={() => edit(linked, linked.id)}>
            Edit preset
          </button>
        )}
        {custom === null && text && (
          <button onClick={() => setCustom(text)}>
            {linked ? 'Use custom text' : 'Edit text'}
          </button>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
      {custom === null ? (
        <>
          {text && <p className="preset-preview">{text}</p>}
          {linked && <small>Changes to this preset apply automatically.</small>}
        </>
      ) : (
        <>
          <textarea
            className="settings-textarea"
            rows={4}
            aria-label="Custom system prompt"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <div className="row-actions">
            <button
              className="primary-button"
              disabled={library.busy || (!linked && custom === text)}
              onClick={() => library.setPrompt(target, null, custom)}
            >
              Save text
            </button>
            <button onClick={() => setCustom(null)}>Cancel</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function ConfigurationDetails({
  config,
  ...props
}: Props & { config: Configuration }) {
  const { setup } = props;
  const { model, modelSettings, chat } = setup;
  const rows: [LucideIcon, string, string][] = [];
  if (model) rows.push([Cpu, 'Model', fileName(model)]);
  if (modelSettings) {
    rows.push(
      [SlidersHorizontal, 'Context', context(modelSettings.context)],
      [Monitor, 'GPU layers', modelSettings.gpu_layers],
      [MemoryStick, 'KV cache', cacheLabel(modelSettings)],
    );
    if (modelSettings.reasoning_budget !== 'auto')
      rows.push([SlidersHorizontal, 'Reasoning budget', modelSettings.reasoning_budget]);
    if (modelSettings.ssd_offload === 'on') rows.push([Database, 'SSD offload', 'On']);
    if (modelSettings.engram_file || modelSettings.engram_loading !== 'auto')
      rows.push([
        Database,
        'Engram',
        [
          fileName(modelSettings.engram_file),
          { auto: 'Auto', on: 'On demand (SSD)', off: 'In memory' }[modelSettings.engram_loading],
        ]
          .filter(Boolean)
          .join(' · '),
      ]);
    if (modelSettings.mtp !== 'off')
      rows.push([
        Zap,
        'Speculative decoding',
        [modelSettings.mtp === 'dspark' ? 'DSpark' : 'MTP', fileName(modelSettings.mtp_file)]
          .filter(Boolean)
          .join(' · '),
      ]);
    if (modelSettings.chat_template_file)
      rows.push([FileText, 'Chat template', fileName(modelSettings.chat_template_file)]);
  }
  if (chat)
    rows.push(
      [MessageSquare, 'Reasoning', chat.chat_reasoning],
      [
        SlidersHorizontal,
        'Reply style',
        samplingPreset({ ...config.settings, ...chat }, config.presets),
      ],
    );
  return (
    <div className="configuration-details">
      <dl className="setup-summary">
        {rows.map(([Icon, label, value]) => (
          <div key={label}>
            <dt>
              <Icon size={16} aria-hidden="true" />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <PromptSelector key={JSON.stringify([setup.promptId, chat?.chat_system_prompt])} {...props} />
    </div>
  );
}
