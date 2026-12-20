export interface FileToolConnection {
  grantId: string;
  name: string;
}

export interface BashPolicy {
  automatic: boolean;
  writable: boolean;
}

export interface FileToolAccess {
  grantId: string;
  write?: boolean;
  edit?: EditPolicy;
  bash: BashPolicy | null;
}

export type ActionPolicy = 'ask' | 'automatic' | 'off';

export interface EditPolicy {
  edit: ActionPolicy;
  move: ActionPolicy;
  delete: ActionPolicy;
}

export interface FileSettings {
  read: boolean;
  edit: EditPolicy | null;
  bash: BashPolicy | null;
}

export interface FilePreferences {
  name: string;
  settings: FileSettings;
  showAutomaticWarning: boolean;
}

export interface AgentsPreview {
  text: string;
  fingerprint: string;
  truncated: boolean;
  enabled: boolean;
  changed: boolean;
}

type FileChangeKind = 'write' | 'move' | 'delete';

export interface FileChange {
  id: string;
  messageId: string;
  path: string;
  destination?: string;
  kind: FileChangeKind;
}

export interface FileChangeLog {
  changes: FileChange[];
  discarded: boolean;
}

export interface FileReviewReport {
  removed: string[];
  error: string | null;
}

export interface FileUndoError {
  path: string;
  message: string;
}

export interface FileUndoChoice {
  scope: 'operation' | 'message' | 'restore';
  id: string;
}

interface FileToolExecution {
  id: string;
  program: string;
  output: string;
  code: number;
  elapsedMs: number;
}

export interface FileToolPreview {
  id: string;
  path: string;
  create: boolean;
  kind?: FileChangeKind;
  destination?: string;
  folders?: string[];
  approximate?: boolean;
  hunks: { line: number; before: string; after: string }[];
}

export interface FileToolActivity {
  reads: string[];
  incompleteReads?: { path: string; readLines: number; totalLines: number; partialLine: boolean }[];
  proposals: FileToolPreview[];
  executions?: FileToolExecution[];
  workspaceStatus?: string;
  limit?: string;
}

export interface FileOperation {
  id: number;
  action:
    | 'list'
    | 'find'
    | 'search'
    | 'read'
    | 'edit'
    | 'write'
    | 'create'
    | 'move'
    | 'delete'
    | 'execute'
    | 'unavailable';
  status: 'running' | 'completed' | 'applied' | 'proposed' | 'failed' | 'rejected' | 'discarded';
  path?: string;
  destination?: string;
  changeId?: string;
  lines?: [number, number];
  limited?: boolean;
  detail?: string;
}

export const fileOperationChangeKind: Partial<Record<FileOperation['action'], FileChangeKind>> = {
  edit: 'write',
  write: 'write',
  create: 'write',
  move: 'move',
  delete: 'delete',
};

export function reconcileFileOperations(
  operations: FileOperation[],
  changes: FileChange[],
  messageId: string,
): FileOperation[] {
  const confirmedChanges = changes.filter((change) => change.messageId === messageId);
  if (!confirmedChanges.length) return operations;
  const knownChangeIds = new Set(operations.map((operation) => operation.changeId));
  return operations.map((operation) => {
    const { status, changeId, path, destination, action } = operation;
    const kind = fileOperationChangeKind[action];
    if (!kind || (status !== 'failed' && status !== 'running')) return operation;
    // Stop can win the IPC race against a blocking write. Fall back to the
    // target only when the journal entry is not tied to another operation.
    const confirmed = confirmedChanges.find((change) =>
      changeId
        ? change.id === changeId
        : status === 'running' &&
          !knownChangeIds.has(change.id) &&
          change.kind === kind &&
          change.path === path &&
          change.destination === destination,
    );
    if (!confirmed) return operation;
    knownChangeIds.add(confirmed.id);
    return { ...operation, status: 'applied', changeId: confirmed.id };
  });
}

export const linkedFilesWithoutSearch =
  'This chat has used linked files. Turn Web search off to continue.';

export function visibleFileText(value: string) {
  // Show controls that could otherwise hide or reorder characters in a review.
  return value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, (character) =>
    character === '\n' || character === '\t'
      ? character
      : `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}
export interface RecoveryItem {
  id: string;
  folderName: string;
  path: string;
  canDelete: boolean;
}

export interface RecoveryList {
  items: RecoveryItem[];
  unavailable: boolean;
}
