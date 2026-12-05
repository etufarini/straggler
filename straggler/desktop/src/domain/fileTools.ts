export interface FileToolConnection {
  grantId: string;
  name: string;
}

export interface FileToolAccess {
  grantId: string;
  write?: boolean;
  edit?: EditPolicy;
  execute: boolean;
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
  execute: boolean;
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
  inputPath?: string;
  completed: boolean;
}

export interface FileToolPreview {
  id: string;
  path: string;
  create: boolean;
  kind?: FileChangeKind;
  destination?: string;
  folders?: string[];
  hunks: { line: number; before: string; after: string }[];
}

export interface FileToolActivity {
  reads: string[];
  incompleteReads?: { path: string; readLines: number; totalLines: number; partialLine: boolean }[];
  proposals: FileToolPreview[];
  executions?: FileToolExecution[];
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
