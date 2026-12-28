import { networkArc } from '../src/features/bots/networkArc';
import { fileLabels, fileParts } from '../src/features/bots/fileNames';
import { test, expect } from 'vitest';
import type { Row } from '../src/features/bots/domain';
import {
  connectionsFor,
  clusters,
  coverage,
  partition,
  network,
  fileKey,
  tagKey,
} from '../src/features/bots/network';
const row = (id: string, ...groups: string[]) => ({ id, name: id, groups }) as Row;
test('shared memberships count once and untagged files have no invented connections', () => {
  const rows = [row('a', 'One', 'two', 'ONE'), row('b', 'one'), row('c'), row('d', 'two', 'One')];
  const { vertices, edges } = network(rows);
  expect(clusters(rows)[0]).toEqual({ name: 'One', files: [rows[0], rows[1], rows[3]] });
  expect(connectionsFor(rows[0], rows, new Set())).toEqual([
    { row: rows[3], shared: ['One', 'two'] },
    { row: rows[1], shared: ['One'] },
  ]);
  expect(connectionsFor(rows[0], rows, new Set(['d']))).toEqual([
    { row: rows[1], shared: ['One'] },
  ]);
  expect(vertices.size).toBe(2);
  expect(vertices.get(tagKey('One'))?.members).toEqual([rows[0], rows[1], rows[3]]);
  expect(vertices.has(fileKey('c'))).toBe(false);
  expect(partition(rows, coverage(rows)).Untagged).toEqual([rows[2]]);
  expect(edges).toEqual([{ from: tagKey('one'), to: tagKey('two'), shared: 2 }]);
  const branch = network(rows, 'One');
  expect(branch.vertices.get(tagKey('two'))?.members).toEqual([rows[0], rows[3]]);
  expect(branch.edges.filter((e) => e.to === tagKey('two')).map((e) => e.from)).toEqual([
    fileKey('a'),
    fileKey('d'),
  ]);
});
test('dense branches keep distinct positions when streaming or reordering files', () => {
  const rows = Array.from({ length: 500 }, (_, i) => row(String(i), 'common', 'group' + (i % 28)));
  for (const active of ['', 'common']) {
    const before = network(rows, active);
    const after = network([row('new', 'extra', 'common'), ...rows.reverse()], active, before);
    for (const [key, { x, y }] of before.vertices)
      if (!active || key.startsWith('file:'))
        expect(after.vertices.get(key)).toMatchObject({ x, y });
    const points = [...after.vertices.values()];
    for (const [i, p] of points.entries())
      expect(points.slice(i + 1).every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 34)).toBe(true);
  }
});

test('the first nineteen tags fit five staggered rows without moving the innermost ring', () => {
  const files = Array.from({ length: 19 }, (_, i) => row(String(i), 'Topic ' + i));
  const inner = network(files.slice(0, 7));
  const full = network(files, '', inner);
  const points = [...full.vertices.values()];
  expect(new Set(points.map((p) => Math.round(p.y))).size).toBe(5);
  for (const [key, { x, y }] of inner.vertices)
    expect(full.vertices.get(key)).toMatchObject({ x, y });
});

test('298 results use separate buckets without shifting connected nodes or reviving hidden links', () => {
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
  const scope = partition(rows, ids);
  expect(rows).toHaveLength(298);
  expect(scope.excluded).toHaveLength(278);
  expect(scope.Unconnected).toEqual(singletons);
  expect(scope.Untagged).toHaveLength(1);
  expect(scope.connected).toEqual(connected);
  expect(partition([connected[0]], ids).connected).toHaveLength(1);
  expect(coverage(rows, [['a', 'b']]).size).toBe(0);
  expect(network(scope.connected).vertices.size).toBe(1);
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

test('shared links bend away from obstacles and focus follows the visible arc', () => {
  const { focus } = networkArc(
    { x: 0, y: 0 },
    { x: 200, y: 0 },
    [{ x: 100, y: 18, radius: 16 }],
    false,
  );
  expect(focus.x).toBe(100);
  expect(focus.y).toBeLessThan(0);
});
