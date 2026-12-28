import Select from '../../components/Select';
import { systemPromptError, availablePresetName } from '../../domain/systemPrompts';
import { usePromptPresets } from '../prompts/PromptPresets';
import { useState } from 'react';
import { ChevronDown, FileText } from 'lucide-react';
import Popover from '../../components/Popover';
import type { WorkspaceController } from '../../app/useWorkspace';
import { ownSystemPrompt } from '../../domain/projects';
import { composeSystemPrompt } from '../../domain/projectContext';

function SystemPromptEditor({
  controller,
  close,
}: {
  controller: WorkspaceController;
  close: () => void;
}) {
  const { chat, config, currentProject, setChatOptions, reviewSettings } = controller;
  const defaultPrompt = config?.settings.chat_system_prompt ?? '';
  const readOnly = !!currentProject?.archived;
  const [source, setSource] = useState(ownSystemPrompt(chat) === null ? 'default' : 'chat');
  const [text, setText] = useState(ownSystemPrompt(chat) ?? defaultPrompt);
  const { presets, ready, error, edit } = usePromptPresets();
  const [selectedPreset, setSelectedPreset] = useState('');
  const selected = presets.find((preset) => preset.id === selectedPreset);
  const matching = presets.find((preset) => preset.prompt === text);
  const tooLong = systemPromptError(text);
  const chatPrompt = source === 'default' ? defaultPrompt : text;
  return (
    <>
      <p className="popover-note">
        {readOnly
          ? 'This project is archived. Restore it to edit the chat prompt.'
          : 'Changes apply from the next message.'}
      </p>
      {currentProject && (
        <button
          type="button"
          className="text-button"
          data-control-id="button-project-instructions-from-prompt"
          onClick={() => {
            close();
            controller.setProjectDialog({ kind: 'instructions', id: currentProject.id });
          }}
        >
          Project instructions
        </button>
      )}
      <fieldset className="choice-group" disabled={readOnly}>
        <legend>Source</legend>
        <div className="segmented">
          <label>
            <input
              type="radio"
              name="system-source"
              checked={source === 'default'}
              onChange={() => setSource('default')}
            />
            <span>
              Default<small>From Settings</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="system-source"
              checked={source === 'chat'}
              onChange={() => setSource('chat')}
            />
            <span>
              This chat<small>Custom text</small>
            </span>
          </label>
        </div>
      </fieldset>
      {source === 'chat' && (
        <label className="setting-field">
          <span>Preset</span>
          <Select
            aria-label="Preset"
            searchPlaceholder="Search presets"
            value={selectedPreset}
            disabled={!ready || readOnly}
            options={[
              { value: '', label: 'None' },
              ...presets.map((preset) => ({ value: preset.id, label: preset.name })),
            ]}
            onChange={(id) => {
              setSelectedPreset(id);
              const preset = presets.find((preset) => preset.id === id);
              if (preset) setText(preset.prompt);
            }}
          />
        </label>
      )}
      {error && (
        <p className="field-error" role="alert">
          Couldn’t load presets. {error}
        </p>
      )}
      <textarea
        className="instructions-input"
        aria-label="System prompt instructions"
        value={chatPrompt}
        readOnly={source === 'default' || readOnly}
        rows={5}
        placeholder={
          currentProject?.instructions.trim()
            ? 'Use project instructions only'
            : 'Use the model’s default'
        }
        onChange={(event) => setText(event.target.value)}
      />
      {source === 'chat' && (matching || selected) && (
        <p className="popover-note">
          {matching ? `From preset ‘${matching.name}’` : `Edited from ‘${selected!.name}’`}
        </p>
      )}
      {source === 'chat' && tooLong && (
        <p className="field-error" role="alert">
          {tooLong}
        </p>
      )}
      {currentProject && (
        <details className="popover-note">
          <summary>Effective system prompt</summary>
          <textarea
            className="instructions-input"
            aria-label="Effective system prompt"
            value={composeSystemPrompt(chatPrompt, currentProject.instructions)}
            placeholder="Use the model’s default"
            readOnly
            rows={5}
          />
        </details>
      )}
      <div className="popover-actions">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            close();
            reviewSettings('chat-defaults');
          }}
        >
          Edit default
        </button>
        <button
          type="button"
          className="text-button"
          disabled={!ready || (source === 'chat' && !!tooLong)}
          onClick={() => {
            edit({
              name: availablePresetName(selected?.name ?? 'Chat prompt', presets),
              description: '',
              prompt: chatPrompt,
            });
            close();
          }}
        >
          Save as preset…
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={readOnly || controller.chatOptionsDisabled || (source === 'chat' && !!tooLong)}
          onClick={() => {
            setChatOptions({ systemPrompt: source === 'default' ? null : text });
            close();
          }}
        >
          Apply to this chat
        </button>
      </div>
    </>
  );
}

export default function SystemPromptMenu({ controller }: { controller: WorkspaceController }) {
  const { chat, currentProject } = controller;
  const inherits = ownSystemPrompt(chat) === null;
  const source = inherits ? 'From Settings' : 'Custom instructions for this chat';
  return (
    <Popover
      key={chat.id}
      label="System prompt"
      containFocus={!!currentProject}
      valueLabel={currentProject ? `${source} · ${currentProject.name}` : source}
      disabled={
        chat.projectId
          ? !currentProject || !controller.projects.ready
          : controller.chatOptionsDisabled
      }
      pressed={!inherits || !!currentProject}
      className={`system-menu${currentProject ? ' is-project' : ''}`}
      controlId="button-system-prompt"
      trigger={
        <>
          <FileText size={14} />
          <span>System prompt</span>
          <span className="chip-value">{inherits ? 'Default' : 'This chat'}</span>
          <ChevronDown size={12} />
        </>
      }
    >
      {(close) => <SystemPromptEditor controller={controller} close={close} />}
    </Popover>
  );
}
