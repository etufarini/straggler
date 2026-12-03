import { FolderOpen } from 'lucide-react';
import type { WorkspaceController } from '../../../app/useWorkspace';
import Popover from '../../../components/Popover';

export default function FileToolMenu({ controller }: { controller: WorkspaceController }) {
  const { fileTools, fileToolUnavailable } = controller;
  const { folder, busy } = fileTools;
  const disabled = controller.chatOptionsDisabled || !!controller.currentProject?.archived;
  const connect = (close: () => void) => {
    close();
    void fileTools.connect();
  };
  return (
    <Popover
      label="Tools"
      valueLabel={folder?.connection.name}
      pressed={!!folder?.read}
      className="file-tool-menu"
      disabled={disabled || busy}
      containFocus
      trigger={
        <>
          <FolderOpen size={15} aria-hidden="true" />
          <span>Tools</span>
          {folder && <span className="chip-value">{folder.connection.name}</span>}
        </>
      }
    >
      {(close) =>
        folder ? (
          <>
            <p className="file-tool-folder">{folder.connection.name}</p>
            <label>
              <input
                type="checkbox"
                checked={folder.read}
                disabled={!folder.read && !!fileToolUnavailable}
                onChange={(event) => fileTools.setRead(event.currentTarget.checked)}
              />
              Read
            </label>
            <label>
              <input
                type="checkbox"
                checked={folder.write}
                disabled={!folder.read || !!fileToolUnavailable}
                onChange={(event) => fileTools.setWrite(event.currentTarget.checked)}
              />
              Write for the next message
            </label>
            <label>
              <input
                type="checkbox"
                checked={folder.execute}
                disabled={!folder.read || !!fileToolUnavailable}
                aria-describedby={
                  folder.execute && !fileToolUnavailable ? 'file-tool-execute-help' : undefined
                }
                onChange={(event) => fileTools.setExecute(event.currentTarget.checked)}
              />
              Execute for the next message
            </label>
            <p>
              {fileToolUnavailable ?? 'Review proposed changes in the chat before applying them.'}
            </p>
            {folder.execute && !fileToolUnavailable && (
              <p id="file-tool-execute-help">
                Run WebAssembly in memory. A program can receive a copy of a linked text file.
              </p>
            )}
            <div className="row-actions">
              <button type="button" disabled={!!fileToolUnavailable} onClick={() => connect(close)}>
                Change folder…
              </button>
              <button
                type="button"
                onClick={() => {
                  close();
                  void fileTools.disconnect();
                }}
              >
                Disconnect
              </button>
            </div>
          </>
        ) : (
          <>
            <p>{fileToolUnavailable ?? 'Connect a folder to use Read, Write, and Execute.'}</p>
            <button type="button" disabled={!!fileToolUnavailable} onClick={() => connect(close)}>
              Connect folder…
            </button>
          </>
        )
      }
    </Popover>
  );
}
