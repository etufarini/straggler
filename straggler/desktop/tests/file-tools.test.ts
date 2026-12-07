import { expect, test } from 'vitest';
import { reconcileFileOperations } from '../src/domain/fileTools';
import type { FileChange, FileOperation } from '../src/domain/fileTools';

test('only the current message journal confirms an interrupted or failed write', () => {
  const operations: FileOperation[] = [
    { id: 0, action: 'edit', status: 'failed', path: 'report.txt' },
    {
      id: 1,
      action: 'move',
      status: 'running',
      path: 'report.txt',
      destination: 'archive/report.txt',
    },
    { id: 2, action: 'create', status: 'failed', path: 'notes.txt', changeId: 'published' },
    { id: 3, action: 'delete', status: 'running', path: 'unused.txt' },
  ];
  const changes: FileChange[] = [
    {
      id: 'moved',
      messageId: 'current',
      kind: 'move',
      path: 'report.txt',
      destination: 'archive/report.txt',
    },
    { id: 'published', messageId: 'current', kind: 'write', path: 'notes.txt' },
    { id: 'removed', messageId: 'older', kind: 'delete', path: 'unused.txt' },
  ];
  expect(
    reconcileFileOperations(operations, changes, 'current').map((entry) => entry.status),
  ).toEqual(['failed', 'applied', 'applied', 'running']);
});
