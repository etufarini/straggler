import { test, expect } from 'vitest';
import type { Row } from '../src/features/bots/domain';
import { explore } from '../src/features/bots/topicSummary';
import { coverage } from '../src/features/bots/network';

const row = (id: string, ...groups: string[]) => ({ id, groups }) as Row;
const rows = [
  row('a', 'Foo', 'foo', 'Bar', 'Baz'),
  row('b', 'FOO', 'bar'),
  row('c', 'foo', 'Foo'),
  row('d'),
];
test('intersections count files once and preserve topic order', () => {
  const links = coverage(rows);
  const pair = explore(rows, ['foo', 'BAR'], undefined, links);
  expect(pair.options.map((o) => o.name)).toEqual(
    explore(rows, [], undefined, links).options.map((o) => o.name),
  );
  expect(pair.matches).toEqual(rows.slice(0, 2));
  expect(pair.options).toEqual([
    { name: 'Foo', count: 2 },
    { name: 'Bar', count: 2 },
    { name: 'Baz', count: 1 },
  ]);
  expect(explore(rows, ['foo', 'Bar', 'Baz'], undefined, links).matches).toEqual([rows[0]]);
  expect(explore(rows, ['missing'], undefined, links).matches).toEqual([]);
});
test('coverage partitions eligible files and preserves isolation across search', () => {
  const links = coverage(rows, [
    ['a', 'b'],
    ['a', 'c'],
  ]);
  const result = explore(
    [
      ...rows,
      { ...row('e', 'Foo'), status: 'Excluded' },
      { ...row('f'), failure: 'error' },
      { ...row('g'), status: 'Skipped' },
    ],
    [],
    'Single topic',
    links,
  );
  expect(result.buckets.Analyzed).toEqual(rows);
  expect(result.buckets['Multiple topics']).toEqual(rows.slice(0, 2));
  expect(result.matches).toEqual([rows[2]]);
  expect(result.buckets.Untagged).toEqual([rows[3]]);
  expect(result.buckets.Unconnected).toEqual([rows[0]]);
  expect(explore([rows[1]], [], 'Unconnected', links).matches).toEqual([]);
});
