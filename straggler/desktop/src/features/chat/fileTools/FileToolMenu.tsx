import { FolderOpen, Info } from 'lucide-react';
import { useId } from 'react';
import type { WorkspaceController } from '../../../app/useWorkspace';
import Popover from '../../../components/Popover';

export default function FileToolMenu({ controller }: { controller: WorkspaceController }) {
  const { fileTools, fileToolUnavailable } = controller;
  const { folder, busy } = fileTools;
  const disabled = controller.chatOptionsDisabled || !!controller.currentProject?.archived;
  const permissionsDisabled = busy || !folder?.read || !!fileToolUnavailable;
  const readPaused = folder?.read === false && !fileToolUnavailable;
  const id = useId();
  const statusId = `${id}-status`;
  const connect = (close: () => void) => {
    close();
    void fileTools.connect();
  };
  return (
    <Popover
      label="Tools"
      valueLabel={folder?.name}
      pressed={!!folder?.read}
      className={`file-tool-menu${fileToolUnavailable ? ' is-unavailable' : ''}`}
      popoverClassName="file-tool-popover"
      disabled={disabled || busy}
      containFocus
      trigger={
        <>
          <FolderOpen size={15} aria-hidden="true" />
          <span>Tools</span>
          {folder && <span className="chip-value">{folder.name}</span>}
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
              <div>
                <strong>{folder.name}</strong>
                <small>This chat only</small>
              </div>
            </div>
          )}
          {fileToolUnavailable && (
            <div className="file-tool-status" id={statusId}>
              <Info size={15} aria-hidden="true" />
              <p>
                <strong>File tools unavailable</strong>. {fileToolUnavailable}
              </p>
            </div>
          )}
          {folder ? (
            <>
              <div className="setting-switch file-tool-read">
                <label htmlFor={`${id}-read`}>Read files</label>
                <button
                  type="button"
                  id={`${id}-read`}
                  className="toggle-switch"
                  role="switch"
                  aria-checked={folder.read}
                  aria-describedby={fileToolUnavailable ? statusId : undefined}
                  disabled={busy || (!folder.read && !!fileToolUnavailable)}
                  onClick={() => fileTools.setRead(!folder.read)}
                />
              </div>
              <fieldset
                className="file-tool-permissions"
                aria-describedby={fileToolUnavailable || readPaused ? statusId : undefined}
              >
                <legend>Next message only</legend>
                {readPaused && <p id={statusId}>Turn on Read files to use these options.</p>}
                <label className="file-tool-choice">
                  <span>
                    <span id={`${id}-write-label`}>Suggest edits</span>
                    <small id={`${id}-write-help`}>You approve changes in chat.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={folder.write}
                    disabled={permissionsDisabled}
                    aria-labelledby={`${id}-write-label`}
                    aria-describedby={`${id}-write-help`}
                    onChange={(event) => fileTools.setWrite(event.currentTarget.checked)}
                  />
                </label>
                <label className="file-tool-choice">
                  <span>
                    <span id={`${id}-execute-label`}>Run calculations</span>
                    <small id={`${id}-execute-help`}>Can use a copy of one linked text file.</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={folder.execute}
                    disabled={permissionsDisabled}
                    aria-labelledby={`${id}-execute-label`}
                    aria-describedby={`${id}-execute-help`}
                    onChange={(event) => fileTools.setExecute(event.currentTarget.checked)}
                  />
                </label>
              </fieldset>
            </>
          ) : (
            !fileToolUnavailable && (
              <p className="file-tool-intro">Link a folder to use its files in this chat.</p>
            )
          )}
          <div className="file-tool-actions">
            <button
              type="button"
              className={folder ? 'secondary-button' : 'primary-button'}
              disabled={busy || !!fileToolUnavailable}
              onClick={() => connect(close)}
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
