import { explore } from '../src/features/bots/topicSummary';
import { fileLabels, fileParts } from '../src/features/bots/fileNames';
import { test, expect } from 'vitest';
import type { Row } from '../src/features/bots/domain';
import { connectionsFor, clusters, coverage } from '../src/features/bots/network';
const row = (id: string, ...groups: string[]) => ({ id, name: id, groups }) as Row;
test('shared memberships count once and untagged files have no invented connections', () => {
  const rows = [row('a', 'One', 'two', 'ONE'), row('b', 'one'), row('c'), row('d', 'two', 'One')];
  expect(clusters(rows)[0]).toEqual({ name: 'One', files: [rows[0], rows[1], rows[3]] });
  expect(connectionsFor(rows[0], rows, new Set())).toEqual([
    { row: rows[3], shared: ['One', 'two'] },
    { row: rows[1], shared: ['One'] },
  ]);
  expect(connectionsFor(rows[0], rows, new Set(['d']))).toEqual([
    { row: rows[1], shared: ['One'] },
  ]);
  const summary = explore(rows, ['One'], undefined, coverage(rows));
  expect(summary.options).toEqual([
    { name: 'One', count: 3 },
    { name: 'two', count: 2 },
  ]);
  expect(explore(rows, [], undefined, coverage(rows)).buckets.Untagged).toEqual([rows[2]]);
});
test('298 results use separate buckets without reviving hidden links', () => {
  const connected = [row('a', 'Shared'), row('b', 'shared')];
  const skipped = Array.from({ length: 179 }, (_, i) => ({
    ...row('skip' + i),
    status: 'Skipped' as const,
  }));
  const failed = Array.from({ length: 99 }, (_, i) => ({
    ...row('failed' + i),
    failure: 'Invalid response',
    status: 'Needs review' as const,
  }));
  const singletons = Array.from({ length: 17 }, (_, i) => row('single' + i, 'topic' + i));
  const rows = [...skipped, ...failed, ...singletons, ...connected, row('untagged')];
  const ids = coverage(rows);
  const scope = explore(rows, [], undefined, ids).buckets;
  expect(rows).toHaveLength(298);
  expect(scope.Analyzed).toHaveLength(20);
  expect(scope.Unconnected).toEqual(singletons);
  expect(scope.Untagged).toHaveLength(1);
  expect([...ids]).toEqual(connected.map((r) => r.id));
  expect(explore([connected[0]], [], undefined, ids).buckets.Unconnected).toHaveLength(0);
  expect(coverage(rows, [['a', 'b']]).size).toBe(0);
  expect(clusters(connected).length).toBe(1);
});

test('file labels use the shortest unique suffix and preserve the extension', () => {
  const rows = [
    row('src/lib/index.ts'),
    row('test/lib/index.ts'),
    row('docs/guide.md'),
    row('lib.ts'),
  ];
  expect([...fileLabels(rows).values()]).toEqual([
    'src/lib/index.ts',
    'test/lib/index.ts',
    'guide.md',
    'lib.ts',
  ]);
  expect(fileParts('test/lib/index.ts')).toEqual({ folder: 'test/lib', name: 'index.ts' });
});
