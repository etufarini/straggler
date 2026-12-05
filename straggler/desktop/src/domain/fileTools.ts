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

export type FileChangeKind = 'write' | 'move' | 'delete';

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

export interface FileToolExecution {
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

export const localFilesOnly =
  'This chat has used local files. Continue with a local model and Web search off.';
