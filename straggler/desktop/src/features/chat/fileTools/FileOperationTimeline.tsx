import { AlertCircle, Check, Clock3, LoaderCircle, Minus, X } from 'lucide-react';
import { fileOperationChangeKind } from '../../../domain/fileTools';
import type { FileOperation, FileToolPreview } from '../../../domain/fileTools';

const names: Record<FileOperation['action'], [string, string]> = {
  list: ['List', 'Listing files'],
  find: ['Find', 'Finding files'],
  search: ['Search', 'Searching files'],
  read: ['Read', 'Reading file'],
  edit: ['Edit', 'Editing file'],
  write: ['Write', 'Writing file'],
  create: ['Create', 'Creating file'],
  move: ['Move', 'Moving file'],
  delete: ['Remove', 'Preparing removal'],
  execute: ['Run Bash', 'Running Bash'],
  unavailable: ['File tool', 'Running file tool'],
};

const statuses = {
  running: { label: 'In progress', icon: LoaderCircle },
  completed: { label: 'Completed', icon: Check },
  applied: { label: 'Applied', icon: Check },
  proposed: { label: 'Proposal prepared', icon: Clock3 },
  awaiting: { label: 'Awaiting approval', icon: Clock3 },
  failed: { label: 'Failed', icon: AlertCircle },
  rejected: { label: 'Rejected', icon: AlertCircle },
  interrupted: { label: 'Interrupted', icon: X },
  unconfirmed: { label: 'Outcome unconfirmed', icon: AlertCircle },
  expired: { label: 'Proposal expired', icon: X },
  discarded: { label: 'Discarded', icon: Minus },
};

function visibleStatus(
  operation: FileOperation,
  streaming: boolean,
  proposals: FileToolPreview[],
): keyof typeof statuses {
  const { status, changeId, action } = operation;
  if (status === 'running' && !streaming)
    return fileOperationChangeKind[action] ? 'unconfirmed' : 'interrupted';
  if (status === 'proposed' && !streaming)
    return proposals.some((proposal) => proposal.id === changeId) ? 'awaiting' : 'expired';
  return status;
}

export function ActiveFileOperation({ operation }: { operation: FileOperation }) {
  return (
    <>
      <LoaderCircle size={13} className="file-activity-spinner spin" aria-hidden="true" />
      {names[operation.action][1]}
      {operation.path && (
        <>
          {' · '}
          <code>{operation.path}</code>
        </>
      )}
    </>
  );
}

export default function FileOperationTimeline({
  operations,
  streaming,
  proposals,
  limit,
}: {
  operations: FileOperation[];
  streaming: boolean;
  proposals: FileToolPreview[];
  limit?: string;
}) {
  const rows = operations.map((operation) => ({
    operation,
    status: visibleStatus(operation, streaming, proposals),
  }));
  const last = rows.at(-1);
  const active = last?.status === 'running' ? last.operation : undefined;
  const awaiting = rows.filter((row) => row.status === 'awaiting').length;
  // Only listing a known folder can be matched by path. Searches and reads
  // on the same path may have different queries or line ranges.
  const listedLater = new Set<string>();
  let issues = 0;
  for (let index = rows.length - 1; index >= 0; index--) {
    const { operation, status } = rows[index];
    if (operation.action === 'list' && operation.path) {
      if (status === 'completed' && !operation.limited) listedLater.add(operation.path);
      if (status === 'failed' && listedLater.has(operation.path)) continue;
    }
    if (['failed', 'rejected', 'interrupted', 'unconfirmed', 'expired'].includes(status)) issues++;
  }
  return (
    <details className="reasoning file-activity">
      <summary>
        File activity{' '}
        <span role="status">
          {' · '}
          {active ? (
            <ActiveFileOperation operation={active} />
          ) : (
            `${rows.length} ${rows.length === 1 ? 'operation' : 'operations'}`
          )}
          {awaiting > 0 && ` · ${awaiting} to review`}
          {issues > 0 && ` · ${issues} ${issues === 1 ? 'needs' : 'need'} attention`}
          {limit && ' · Limit reached'}
        </span>
      </summary>
      {limit && <p>{limit}</p>}
      <ol className="file-activity-list" role="list">
        {rows.map(({ operation, status }) => {
          const { id, action, path, destination, lines, limited, changeId } = operation;
          const { icon: Icon, label } = statuses[status];
          return (
            <li key={id} data-state={status}>
              <Icon
                size={15}
                aria-hidden="true"
                className={status === 'running' ? 'spin' : undefined}
              />
              <div>
                <span>{names[action][0]}</span>
                {path && (
                  <>
                    {' '}
                    <code>{path}</code>
                  </>
                )}
                {destination && (
                  <>
                    {' '}
                    to <code>{destination}</code>
                  </>
                )}
                {lines && ` · Lines ${lines[0]}–${lines[1]}`}
              </div>
              <div className="file-activity-result">
                <span>
                  {label}
                  {limited && ' · Partial result'}
                  {(status === 'failed' || status === 'rejected') && operation.detail && (
                    <> · {operation.detail}</>
                  )}
                </span>
                {status === 'awaiting' && changeId && (
                  <button
                    type="button"
                    aria-label={`Review change to ${path ?? 'file'}`}
                    onClick={() => document.getElementById(`file-proposal-${changeId}`)?.focus()}
                  >
                    Review
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
