import { test, expect } from 'vitest';
import type { Row } from '../src/features/bots/domain';
import { network, fileKey, tagKey } from '../src/features/bots/network';
const row = (id: string, ...groups: string[]) => ({ id, name: id, groups }) as Row;
test('shared memberships count once and untagged files have no invented connections', () => {
  const rows = [row('a', 'One', 'two', 'ONE'), row('b', 'one'), row('c'), row('d', 'two', 'One')];
  const { vertices, edges } = network(rows);
  expect(vertices.size).toBe(3);
  expect(vertices.get(tagKey('One'))?.members).toEqual([rows[0], rows[1], rows[3]]);
  expect(vertices.has(fileKey('c'))).toBe(true);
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
