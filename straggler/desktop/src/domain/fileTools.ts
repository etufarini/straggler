export interface FileToolConnection {
  grantId: string;
  name: string;
}

export interface FileToolAccess {
  grantId: string;
  write: boolean;
  execute: boolean;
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
