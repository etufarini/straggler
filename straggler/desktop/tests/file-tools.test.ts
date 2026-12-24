import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { reconcileFileOperations } from '../src/domain/fileTools';
import type { FileChange, FileOperation } from '../src/domain/fileTools';
import FileOperationTimeline from '../src/features/chat/fileTools/FileOperationTimeline';

function timeline(operations: FileOperation[]) {
  return renderToStaticMarkup(
    createElement(FileOperationTimeline, { operations, streaming: false, proposals: [] }),
  );
}

test('a later listing of the same folder clears the summary but keeps the failed attempt', () => {
  const html = timeline([
    { id: 0, action: 'list', path: 'src', status: 'failed' },
    { id: 1, action: 'read', path: 'README.md', status: 'completed' },
    { id: 2, action: 'list', path: 'src', status: 'completed' },
  ]);
  expect(html).toContain('3 operations');
  expect(html).not.toContain('attention');
  expect(html).toContain('Failed');
  expect(html).toContain('Completed');
});

test('only a subsequent non-partial listing with a known matching path clears a failed list', () => {
  const failed: FileOperation = { id: 0, action: 'list', path: 'src', status: 'failed' };
  const completed: FileOperation = { ...failed, id: 1, status: 'completed' };
  for (const operations of [
    [completed, failed],
    [failed, { ...completed, path: 'src/app' }],
    [failed, { ...completed, limited: true }],
    [
      { ...failed, path: undefined },
      { ...completed, path: undefined },
    ],
    [{ ...failed, status: 'rejected' }, completed],
    [failed, { ...completed, action: 'read' }],
    [
      { ...failed, action: 'search' },
      { ...completed, action: 'search' },
    ],
    [{ ...failed, action: 'write' }, completed],
  ] satisfies FileOperation[][]) {
    expect(timeline(operations)).toContain('1 needs attention');
  }
});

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
  const reconciled = reconcileFileOperations(operations, changes, 'current');
  expect(reconciled.map((entry) => entry.status)).toEqual([
    'failed',
    'applied',
    'applied',
    'running',
  ]);
  expect(reconciled[1].changeId).toBe('moved');
});

test('a journal entry already tied to a write does not confirm a second attempt', () => {
  const operations: FileOperation[] = [
    { id: 0, action: 'edit', status: 'applied', path: 'report.txt', changeId: 'published' },
    { id: 1, action: 'write', status: 'running', path: 'report.txt' },
  ];
  const changes: FileChange[] = [
    { id: 'published', messageId: 'current', kind: 'write', path: 'report.txt' },
  ];
  expect(reconcileFileOperations(operations, changes, 'current')).toEqual(operations);
});
