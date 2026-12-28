import ModelField from './ModelField';
import { useId, useState } from 'react';
import SettingsPanel from './SettingsPanel';
import { Info, MessageSquare, FileText, Brain, SlidersHorizontal } from 'lucide-react';
import { InsertPreset } from '../prompts/PromptPresets';
import NumberField from '../../components/NumberField';
import SettingsField from '../../components/SettingsField';
import HistorySelect from '../../components/HistorySelect';
import Select from '../../components/Select';
import Feedback from '../../components/Feedback';
import { samplingKeys, samplingPreset } from '../../domain/types';
import { registry, otherGenerationKeys } from '../../domain/settingsRegistry';
import { fieldScope, type ChatDefaultKey } from '../../domain/chatDefaults';
import { compactionThresholdPercent } from '../../domain/chat';
import type { SettingsController } from './useSettings';
import type { CloudController } from '../cloud/useCloudModels';
import useChatDefaults from './useChatDefaults';

export default function ChatDefaults({
  controller,
  cloud,
  defaults,
}: {
  controller: SettingsController;
  cloud: CloudController;
  defaults: ReturnType<typeof useChatDefaults>;
}) {
  const id = useId();
  const { values, errors, failure, change } = defaults;
  const [expanded, setExpanded] = useState(false);
  const preset = samplingPreset(
    { ...controller.config.settings, ...values },
    controller.config.presets,
  );
  return (
    <>
      {failure && (
        <Feedback title="Couldn’t save your chat defaults." details={failure}>
          Your edits are kept. Try again.
        </Feedback>
      )}
      <div className="model-columns chat-columns">
        <div className="model-controls">
          <SettingsPanel
            expanded
            title="System prompt"
            icon={FileText}
            description={controller.config.defaultChat ? 'For this configuration' : 'For new chats'}
          >
            <InsertPreset onInsert={(text) => change({ chat_system_prompt: text }, true)} />
            <ChatField
              field="chat_system_prompt"
              defaults={defaults}
              temporary={!!controller.config.defaultChat}
            />
          </SettingsPanel>
          <SettingsPanel
            expanded
            title="Conversation"
            icon={MessageSquare}
            description={
              values.chat_auto_compact === 'on' ? 'Automatic summaries' : 'Automatic summaries off'
            }
          >
            <HistorySelect
              label={registry.chat_history.label}
              value={values.chat_history}
              onChange={(history) => change({ chat_history: history }, true)}
            />
            <p className="field-help">
              {registry.chat_history.hint} Auto keeps recent messages that fit with room for a
              reply. Only Full history uses summaries.
            </p>
            {errors.chat_history && <p role="alert">{errors.chat_history}</p>}
            <ChatField field="chat_auto_compact" defaults={defaults} />
          </SettingsPanel>
        </div>
        <div className="model-controls">
          <SettingsPanel
            expanded
            title="Reasoning"
            icon={Brain}
            description={values.chat_reasoning === 'auto' ? 'Model default' : values.chat_reasoning}
          >
            <ChatField field="chat_reasoning" defaults={defaults} />
            <ModelField field="chat_reasoning_effort" controller={controller} />
          </SettingsPanel>
          <SettingsPanel
            expanded
            title="Generation"
            icon={SlidersHorizontal}
            description={'Reply style · ' + preset}
          >
            <label className="setting-field">
              <span>
                Reply style <code className="tech-term">Sampling preset</code>
              </span>
              <Select
                aria-label="Reply style"
                aria-describedby={`${id}-preset-help`}
                value={preset}
                onChange={(value) => {
                  if (value === 'custom') setExpanded(true);
                  const selected = controller.config.presets[value];
                  if (selected)
                    change(
                      Object.fromEntries(samplingKeys.map((key, index) => [key, selected[index]])),
                      true,
                    );
                }}
                options={['default', 'focused', 'exploratory', 'min-p', 'custom'].map((value) => ({
                  value,
                  label:
                    value === 'min-p' ? 'Min-P' : value.charAt(0).toUpperCase() + value.slice(1),
                }))}
              />
              <small id={`${id}-preset-help`}>
                Presets for the values below. Seed, reply length, context and performance don’t
                change.
              </small>
            </label>
            <details
              className="sampling-details"
              onToggle={(event) => setExpanded(event.currentTarget.open)}
              open={expanded || samplingKeys.some((key) => errors[key]) ? true : undefined}
            >
              <summary>Fine-tune reply style</summary>
              <p className="field-help">Leave a field empty to use the model’s default.</p>
              {samplingKeys.map((key) => (
                <ChatField
                  key={key}
                  field={key}
                  defaults={defaults}
                  scope={fieldScope(key, cloud.status)}
                />
              ))}
            </details>
            <div className="field-grid related-fields">
              {otherGenerationKeys.map((key) => (
                <ChatField
                  key={key}
                  field={key}
                  defaults={defaults}
                  scope={fieldScope(key, cloud.status)}
                />
              ))}
            </div>
            <p className="scope-note">
              <Info size={16} aria-hidden="true" />
              <span>
                <strong>Sent with every message.</strong> A value a service doesn’t accept isn’t
                sent; the field says which.
                {cloud.status.providers.some(
                  (provider) => provider.saved && provider.kind === 'deepseek',
                ) && ' DeepSeek ignores temperature and penalties while thinking.'}
              </span>
            </p>
          </SettingsPanel>
        </div>
      </div>
    </>
  );
}

function ChatField({
  field,
  defaults,
  scope,
  temporary,
}: {
  temporary?: boolean;
  field: ChatDefaultKey;
  defaults: ReturnType<typeof useChatDefaults>;
  scope?: string;
}) {
  const id = useId();
  const { control, options = [] } = registry[field];
  const label = temporary ? 'Configuration system prompt' : registry[field].label;
  const hint = temporary
    ? 'Update the configuration to keep changes. Manage linked presets in Configurations.'
    : registry[field].hint;
  const { values, errors, change, flush } = defaults;
  const value = values[field];
  const error = errors[field];
  const onChange = (next: string, immediate = false) => change({ [field]: next }, immediate);
  if (control === 'textarea')
    return (
      <SettingsField label={label} hint={hint} error={error}>
        {(accessibility) => (
          <textarea
            {...accessibility}
            className="settings-textarea"
            aria-label={label}
            rows={4}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onBlur={flush}
          />
        )}
      </SettingsField>
    );
  if (control === 'switch')
    return (
      <div className="setting-switch">
        <div className="settings-note-group">
          <label htmlFor={`${id}-compact`}>{label}</label>
          <p id={`${id}-compact-help`} className="field-help">
            {hint.replace('{threshold}', String(compactionThresholdPercent))}
          </p>
        </div>
        <button
          type="button"
          id={`${id}-compact`}
          className="toggle-switch"
          role="switch"
          aria-checked={value === 'on'}
          aria-describedby={`${id}-compact-help`}
          onClick={() => onChange(value === 'on' ? 'off' : 'on', true)}
        />
      </div>
    );
  if (control === 'radio')
    return (
      <div className="settings-note-group">
        <fieldset className="choice-group" aria-describedby={`${id}-reasoning-help`}>
          <legend>{label}</legend>
          <div className="segmented">
            {options.map((option) => (
              <label key={option.value}>
                <input
                  type="radio"
                  name={`${id}-reasoning`}
                  checked={value === option.value}
                  onChange={() => onChange(option.value, true)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <p id={`${id}-reasoning-help`} className="field-help">
          {hint}
        </p>
      </div>
    );
  if (control !== 'number') throw new Error(`Unsupported chat control: ${control}`);
  return (
    <NumberField
      label={label}
      hint={hint}
      value={value}
      error={error}
      scope={scope}
      onChange={onChange}
      onBlur={flush}
    />
  );
}
