import { useRef } from 'react';
import { visibleFileText } from '../../../domain/fileTools';
import type { WorkspaceController } from '../../../app/useWorkspace';
import FileOperationTimeline from './FileOperationTimeline';

export default function FileToolReview({
  controller,
  messageId,
  streaming,
}: {
  controller: WorkspaceController;
  messageId: string;
  streaming: boolean;
}) {
  const { fileTools } = controller;
  const { folder } = fileTools;
  const heading = useRef<HTMLDivElement>(null);
  const turn = folder?.turn?.messageId === messageId ? folder.turn : undefined;
  const { activity, operations = [], notice } = turn ?? {};
  const proposals = activity?.proposals ?? [];
  const changes =
    fileTools.changes?.changes.filter((change) => change.messageId === messageId) ?? [];
  const result = fileTools.undoResult?.messageId === messageId ? fileTools.undoResult : undefined;
  const discarded =
    fileTools.changes?.discarded && fileTools.changes.changes[0]?.messageId === messageId;
  if (!activity && operations.length === 0 && changes.length === 0 && !result) return null;
  const disabled =
    fileTools.busy || controller.chatOptionsDisabled || !!controller.currentProject?.archived;
  async function review(id: string, apply: boolean) {
    await fileTools.review(id, apply);
    heading.current?.focus({ preventScroll: true });
  }
  return (
    <div className="file-tool-review">
      {operations.length > 0 || activity?.limit ? (
        <FileOperationTimeline
          operations={operations}
          streaming={streaming}
          proposals={proposals}
          limit={activity?.limit}
        />
      ) : null}
      {!!activity?.reads.length && (
        <details className="reasoning">
          <summary>{`Read ${activity.reads.length} ${activity.reads.length === 1 ? 'file' : 'files'}`}</summary>
          <ul>
            {activity.reads.map((path) => (
              <li key={path}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {activity?.incompleteReads?.map(({ path, readLines, totalLines, partialLine }) => (
        <p key={path} role="status">
          <code>{path}</code>{' '}
          {readLines === totalLines
            ? 'Some lines were shortened.'
            : `Read ${readLines} of ${totalLines} lines${partialLine ? ' (some shortened)' : ''}.`}
        </p>
      ))}
      {activity?.executions?.map((execution) => (
        <details key={execution.id} className="reasoning">
          <summary>
            Bash · exit {execution.code} · {execution.elapsedMs} ms
          </summary>
          <div className="file-tool-diff" tabIndex={0} aria-label="Bash command and output">
            <pre>{visibleFileText(execution.program)}</pre>
            <pre>{visibleFileText(execution.output)}</pre>
          </div>
        </details>
      ))}
      {activity?.workspaceStatus && <p role="status">{activity.workspaceStatus}</p>}
      <div ref={heading} tabIndex={-1}>
        {notice && <p role="status">{notice}</p>}
      </div>
      {proposals.length > 1 && (
        <button type="button" disabled={disabled} onClick={() => void fileTools.reviewAll()}>
          Apply all
        </button>
      )}
      {proposals.map((proposal) => (
        <section
          key={proposal.id}
          id={`file-proposal-${proposal.id}`}
          tabIndex={-1}
          aria-label={`Proposed change to ${proposal.path}`}
        >
          <h3>
            {proposal.kind === 'delete'
              ? 'Remove'
              : proposal.kind === 'move'
                ? 'Move'
                : proposal.create
                  ? 'Create'
                  : 'Edit'}{' '}
            <code>{proposal.path}</code>
            {proposal.destination && (
              <>
                {' '}
                to <code>{proposal.destination}</code>
              </>
            )}
          </h3>
          {proposal.approximate && (
            <p role="status">
              The original text differed in punctuation, spacing or line endings. Review the match
              before applying.
            </p>
          )}
          {!!proposal.folders?.length && (
            <ul aria-label="Folders to create">
              {proposal.folders.map((path) => (
                <li key={path}>
                  <code>{path}</code>
                </li>
              ))}
            </ul>
          )}
          {proposal.hunks.length > 0 && (
            <div className="file-tool-diff" tabIndex={0} aria-label={`Diff for ${proposal.path}`}>
              {proposal.hunks.map((hunk) => (
                <div key={hunk.line}>
                  <p>Line {hunk.line}</p>
                  {hunk.before && (
                    <>
                      <p>Before</p>
                      <pre className="file-tool-before" aria-label="Before">
                        {visibleFileText(hunk.before)}
                      </pre>
                    </>
                  )}
                  <p>After</p>
                  <pre className="file-tool-after" aria-label="After">
                    {visibleFileText(hunk.after)}
                  </pre>
                </div>
              ))}
            </div>
          )}
          <div className="row-actions">
            <button
              type="button"
              disabled={disabled}
              aria-label={`Discard change to ${proposal.path}`}
              onClick={() => void review(proposal.id, false)}
            >
              Discard
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={disabled}
              aria-label={`Apply change to ${proposal.path}`}
              onClick={() => void review(proposal.id, true)}
            >
              Apply
            </button>
          </div>
        </section>
      ))}
      {!!changes.length && (
        <section aria-label="Applied file changes">
          <ul>
            {changes.map((change) => (
              <li key={change.id}>
                <code>{change.path}</code>{' '}
                {change.destination && (
                  <>
                    to <code>{change.destination}</code>{' '}
                  </>
                )}
                <button
                  type="button"
                  disabled={disabled || !folder?.grantId}
                  aria-label={`Undo change to ${change.path}`}
                  onClick={() =>
                    void fileTools.undo(messageId, { scope: 'operation', id: change.id })
                  }
                >
                  Undo
                </button>
              </li>
            ))}
          </ul>
          <div className="row-actions">
            <button
              type="button"
              disabled={disabled || !folder?.grantId}
              onClick={() => void fileTools.undo(messageId, { scope: 'message', id: messageId })}
            >
              Undo all
            </button>
            <button
              type="button"
              disabled={disabled || !folder?.grantId}
              onClick={() => void fileTools.undo(messageId, { scope: 'restore', id: messageId })}
            >
              Restore files to before this message
            </button>
          </div>
        </section>
      )}
      {discarded && (
        <p role="status">
          Some older file changes exceeded the storage limit and can no longer be undone.
        </p>
      )}
      {result &&
        (result.errors.length ? (
          <ul aria-label="Files that could not be restored">
            {result.errors.map(({ path, message }, index) => (
              <li key={`${path}-${index}`}>
                {path && (
                  <>
                    <code>{path}</code>{' '}
                  </>
                )}
                {message}
              </li>
            ))}
          </ul>
        ) : (
          <p role="status">File changes undone.</p>
        ))}
    </div>
  );
}
