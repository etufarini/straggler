import { useRef } from 'react';
import type { WorkspaceController } from '../../../app/useWorkspace';

function visibleText(value: string) {
  // Show controls that could otherwise hide or reorder characters in a review.
  return value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, (character) =>
    character === '\n' || character === '\t'
      ? character
      : `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

export default function FileToolReview({ controller }: { controller: WorkspaceController }) {
  const { fileTools } = controller;
  const { folder } = fileTools;
  const heading = useRef<HTMLDivElement>(null);
  const activity = folder?.activity?.value;
  if (!activity) return null;
  const disabled =
    fileTools.busy || controller.chatOptionsDisabled || !!controller.currentProject?.archived;
  async function review(id: string, apply: boolean) {
    await fileTools.review(id, apply);
    heading.current?.focus({ preventScroll: true });
  }
  return (
    <div className="file-tool-review">
      {activity.reads.length > 0 && (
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
      {activity.incompleteReads?.map(({ path, readLines, totalLines, partialLine }) => (
        <p key={path} role="status">
          <code>{path}</code>{' '}
          {readLines === totalLines
            ? 'Some lines were shortened.'
            : `Read ${readLines} of ${totalLines} lines${partialLine ? ' (some shortened)' : ''}.`}
        </p>
      ))}
      {activity.executions?.map((execution) => (
        <details key={execution.id} className="reasoning">
          <summary>{execution.completed ? 'Program completed' : 'Program failed'}</summary>
          {execution.inputPath && (
            <p>
              Input <code>{execution.inputPath}</code>
            </p>
          )}
          <div className="file-tool-diff" tabIndex={0} aria-label="WebAssembly program">
            <pre>{visibleText(execution.program)}</pre>
          </div>
        </details>
      ))}
      <div ref={heading} tabIndex={-1}>
        {folder?.notice && <p role="status">{folder.notice}</p>}
      </div>
      {activity.proposals.map((proposal) => (
        <section key={proposal.id} aria-label={`Proposed change to ${proposal.path}`}>
          <h3>
            {proposal.create ? 'Create' : 'Edit'} <code>{proposal.path}</code>
          </h3>
          <div className="file-tool-diff" tabIndex={0} aria-label={`Diff for ${proposal.path}`}>
            {proposal.hunks.map((hunk) => (
              <div key={hunk.line}>
                <p>Line {hunk.line}</p>
                {hunk.before && (
                  <>
                    <p>Before</p>
                    <pre className="file-tool-before" aria-label="Before">
                      {visibleText(hunk.before)}
                    </pre>
                  </>
                )}
                <p>After</p>
                <pre className="file-tool-after" aria-label="After">
                  {visibleText(hunk.after)}
                </pre>
              </div>
            ))}
          </div>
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
    </div>
  );
}
