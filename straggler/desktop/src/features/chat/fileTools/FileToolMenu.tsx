import { Check, FolderOpen, Info } from 'lucide-react';
import { useId, useState } from 'react';
import type { WorkspaceController } from '../../../app/useWorkspace';
import Popover from '../../../components/Popover';
import Select from '../../../components/Select';
import { type ActionPolicy, type EditPolicy, visibleFileText } from '../../../domain/fileTools';

const askFirst: EditPolicy = { edit: 'ask', move: 'ask', delete: 'ask' };
const automatic: EditPolicy = { edit: 'automatic', move: 'automatic', delete: 'ask' };
const actions = [
  { id: 'edit', label: 'Edit and create' },
  { id: 'move', label: 'Move and rename' },
  { id: 'delete', label: 'Delete' },
] as const;
const actionOptions = [
  { value: 'ask', label: 'Ask' },
  { value: 'automatic', label: 'Automatic' },
  { value: 'off', label: 'Off' },
];

function editPreset(edit: EditPolicy) {
  if (actions.every(({ id }) => edit[id] === askFirst[id])) return 'Ask first';
  if (actions.every(({ id }) => edit[id] === automatic[id])) return 'Automatic';
  return 'Custom';
}

function FileSwitch({
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  const id = useId();
  return (
    <div className="file-tool-choice">
      <label htmlFor={id} id={`${id}-label`}>
        {label}
      </label>
      <button
        type="button"
        id={id}
        className="toggle-switch"
        role="switch"
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        aria-checked={checked}
        disabled={disabled}
        onClick={onChange}
      />
      <small id={`${id}-help`}>{help}</small>
    </div>
  );
}

export default function FileToolMenu({ controller }: { controller: WorkspaceController }) {
  const { fileTools, fileToolUnavailable, fileToolContextWarning } = controller;
  const { folder, busy, agents } = fileTools;
  const [reviewAgents, setReviewAgents] = useState(false);
  const disabled = controller.chatOptionsDisabled || !!controller.currentProject?.archived;
  const unavailable = !!(fileToolUnavailable || fileToolContextWarning);
  const effectiveRead = !!folder?.read && !unavailable;
  const edit = folder?.edit;
  const bash = folder?.bash;
  const canWrite = !!edit && edit.edit !== 'off';
  const cloud = controller.cloud.active;
  const bashChecked = !!bash && !cloud && effectiveRead;
  const canRun = controller.bashAvailable && !!folder?.read;
  const preset = edit ? editPreset(edit) : undefined;
  const minimum = fileToolContextWarning?.minimum;
  const minimumContext =
    minimum === undefined
      ? undefined
      : minimum % 1024 === 0
        ? `${minimum / 1024}K`
        : minimum.toLocaleString('en-US');
  const status = fileToolContextWarning
    ? `Needs ${minimumContext}`
    : !effectiveRead
      ? 'Paused'
      : bash && canRun
        ? 'Bash'
        : (preset ?? 'Read only');
  const current = fileToolContextWarning?.current;
  const context = current ? `${Math.floor(current / 1024)}K` : 'unknown';
  const running = controller.server.runningSettings;
  const recommendCache =
    !cloud && !!running && (running.cache_type_k === 'q4_0' || running.cache_type_v === 'q4_0');

  return (
    <Popover
      label="Tools"
      valueLabel={
        folder ? `${folder.name} · ${status}` : fileToolContextWarning ? status : undefined
      }
      pressed={effectiveRead}
      className={`file-tool-menu${unavailable ? ' is-unavailable' : ''}`}
      popoverClassName="file-tool-popover"
      disabled={disabled}
      containFocus="all"
      onTrigger={() => {
        setReviewAgents(false);
        void fileTools.refreshAgents();
        return true;
      }}
      trigger={
        <>
          <FolderOpen size={15} aria-hidden="true" />
          <span>Tools</span>
          {folder && <span className="chip-value">{folder.name}</span>}
          {(folder || fileToolContextWarning) && (
            <span className="file-tool-chip-state">{status}</span>
          )}
        </>
      }
    >
      {(close) => (
        <>
          {folder && (
            <div className="file-tool-folder">
              <span className="file-tool-folder-icon">
                <FolderOpen size={18} aria-hidden="true" />
              </span>
              <strong>{folder.name}</strong>
            </div>
          )}
          {fileToolContextWarning ? (
            <div className="file-tool-status">
              <Info size={15} aria-hidden="true" />
              <p>
                File tools need at least {minimumContext} context (current: {context}).{' '}
                {cloud && current ? (
                  'Choose an API model with a larger context window or attach the file instead.'
                ) : (
                  <>
                    {cloud ? 'Refresh models in ' : 'Increase it in '}
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        close();
                        if (cloud) {
                          controller.reviewSettings(
                            'cloud',
                            `cloud-provider-${cloud.selection.providerId}`,
                          );
                        } else {
                          controller.reviewSettings('model', 'context-size');
                        }
                      }}
                    >
                      {cloud ? 'Cloud providers' : 'Model settings'}
                    </button>
                    , or attach the file instead.
                  </>
                )}
              </p>
            </div>
          ) : (
            fileToolUnavailable && (
              <div className="file-tool-status">
                <Info size={15} aria-hidden="true" />
                <p>
                  <strong>File tools unavailable</strong>. {fileToolUnavailable}
                </p>
              </div>
            )
          )}
          {folder ? (
            <>
              <FileSwitch
                label="Read files"
                help="List, search and read. Never asks."
                checked={effectiveRead}
                disabled={busy || unavailable}
                onChange={() => void fileTools.setRead(!folder.read)}
              />
              {!folder.read && !fileToolContextWarning && (
                <p>Turn on Read files to use these options.</p>
              )}
              <FileSwitch
                label="Edit files"
                help="Create, change, move and delete."
                checked={effectiveRead && !!edit}
                disabled={busy || !effectiveRead}
                onChange={() => void fileTools.setEdit(folder.edit ? null : askFirst)}
              />
              {edit && (
                <fieldset className="file-tool-permissions" disabled={busy || !effectiveRead}>
                  <legend>
                    Edit permissions{' '}
                    <span className="file-tool-custom" role="status">
                      {preset === 'Custom' ? 'Custom' : ''}
                    </span>
                  </legend>
                  <div
                    className="row-actions file-tool-presets"
                    role="group"
                    aria-label="Edit preset"
                  >
                    {(['Ask first', 'Automatic'] as const).map((name) => (
                      <button
                        type="button"
                        key={name}
                        className={preset === name ? 'primary-button' : 'secondary-button'}
                        aria-pressed={preset === name}
                        onClick={() =>
                          void fileTools.setEdit(name === 'Automatic' ? automatic : askFirst)
                        }
                      >
                        {name}
                        <Check size={14} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  {actions.map(({ id, label }) => (
                    <div className="file-tool-policy" key={id}>
                      <span>{label}</span>
                      <Select
                        aria-label={label}
                        value={edit[id]}
                        options={actionOptions}
                        disabled={busy || !effectiveRead}
                        onChange={(value) =>
                          void fileTools.setEdit({
                            ...edit,
                            [id]: value as ActionPolicy,
                          })
                        }
                      />
                    </div>
                  ))}
                  <p>
                    {bash && canRun
                      ? 'These permissions limit changes in the shared workspace.'
                      : preset === 'Ask first'
                        ? 'You approve each change in chat.'
                        : preset === 'Automatic'
                          ? 'Changes apply right away inside this folder. Deleting still asks. Undo from the chat.'
                          : 'Actions set to Off are hidden from the model.'}
                  </p>
                </fieldset>
              )}
              {folder.automaticWarning && (
                <p role="status">
                  {bashChecked
                    ? `Outside Bash, automatic actions apply immediately inside ${folder.name}. Bash changes always require review.`
                    : `Changes apply right away, only inside ${folder.name}. You can undo them from the chat.`}
                </p>
              )}
              <hr className="file-tool-divider" />
              <FileSwitch
                label="Run Bash"
                help={
                  cloud
                    ? 'Available only for local models.'
                    : !controller.bashAvailable && !unavailable
                      ? 'Requires an isolated runtime.'
                      : 'Bash and file tools share an offline copy of allowed text files. Changes always require review.'
                }
                checked={bashChecked}
                disabled={busy || (!canRun && !bashChecked)}
                onChange={() =>
                  void fileTools.setBash(bash ? null : { writable: false, automatic: false })
                }
              />
              {bash && canRun && (
                <fieldset className="file-tool-permissions bash-permissions" disabled={busy}>
                  <legend>Bash permissions</legend>
                  <div className="file-tool-policy">
                    <span>Access</span>
                    <Select
                      aria-label="Bash access"
                      value={bash.writable && canWrite ? 'write' : 'read'}
                      options={[
                        { value: 'read', label: 'Read only' },
                        { value: 'write', label: 'Read and write' },
                      ]}
                      disabled={busy || !canWrite}
                      onChange={(value) =>
                        void fileTools.setBash({ ...bash, writable: value === 'write' })
                      }
                    />
                  </div>
                  {!canWrite && <p>Enable Edit and create to allow workspace changes.</p>}
                  <div className="file-tool-policy">
                    <span>Commands</span>
                    <Select
                      aria-label="Bash commands"
                      value={bash.automatic ? 'automatic' : 'ask'}
                      options={[
                        { value: 'ask', label: 'Ask first' },
                        { value: 'automatic', label: 'Automatic' },
                      ]}
                      disabled={busy}
                      onChange={(value) =>
                        void fileTools.setBash({ ...bash, automatic: value === 'automatic' })
                      }
                    />
                  </div>
                  <p>
                    {bash.automatic
                      ? 'Commands run without asking inside the isolated workspace.'
                      : 'Approve each command before it runs.'}
                  </p>
                </fieldset>
              )}
              {agents && (
                <>
                  <FileSwitch
                    label="Use AGENTS.md"
                    help="Adds the folder's AGENTS.md to the instructions."
                    checked={agents.enabled && effectiveRead}
                    disabled={busy || !effectiveRead}
                    onChange={() => {
                      if (agents.enabled) void fileTools.setAgents(null);
                      else setReviewAgents(true);
                    }}
                  />
                  {agents.changed && (
                    <p role="status">AGENTS.md changed. Review it again to enable it.</p>
                  )}
                  {reviewAgents && !agents.enabled && (
                    <section className="file-tool-agents" aria-label="Review AGENTS.md">
                      <pre tabIndex={0}>{visibleFileText(agents.text)}</pre>
                      {agents.truncated && <p>Preview limited to the first 8 KiB.</p>}
                      <div className="row-actions">
                        <button type="button" onClick={() => setReviewAgents(false)}>
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="primary-button"
                          disabled={busy || !effectiveRead}
                          onClick={() => void fileTools.setAgents(agents.fingerprint)}
                        >
                          Use these instructions
                        </button>
                      </div>
                    </section>
                  )}
                </>
              )}
              {recommendCache && (
                <p>
                  For file tools, a q8_0 KV cache is recommended.{' '}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      close();
                      controller.reviewSettings(
                        'model',
                        running.cache_type_k === 'q4_0' ? 'cache_type_k' : 'cache_type_v',
                      );
                    }}
                  >
                    Memory settings
                  </button>
                </p>
              )}
            </>
          ) : (
            !fileToolUnavailable && (
              <p className="file-tool-intro">Link a folder to use its files in this chat.</p>
            )
          )}
          {fileTools.error && <p role="status">{fileTools.error}</p>}
          <div className="file-tool-actions">
            <button
              type="button"
              className={folder ? 'secondary-button' : 'primary-button'}
              disabled={busy || !!fileToolUnavailable}
              onClick={() => {
                close();
                void fileTools.connect();
              }}
            >
              {folder ? 'Change folder…' : 'Link folder…'}
            </button>
            {folder && (
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => {
                  close();
                  void fileTools.disconnect();
                }}
              >
                Unlink folder
              </button>
            )}
          </div>
        </>
      )}
    </Popover>
  );
}
