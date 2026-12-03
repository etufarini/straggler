export interface FileToolConnection {
  grantId: string;
  name: string;
}

export interface FileToolAccess {
  grantId: string;
  write: boolean;
}

export interface FileToolPreview {
  id: string;
  path: string;
  create: boolean;
  hunks: { line: number; before: string; after: string }[];
}

export interface FileToolActivity {
  reads: string[];
  proposals: FileToolPreview[];
}

export const localFilesOnly =
  'This chat has used local files. Continue with a local model and Web search off.';
