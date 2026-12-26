import { test, expect } from 'vitest';
import type { Row } from '../src/features/bots/domain';
import { network, root, fileKey, tagKey } from '../src/features/bots/network';
const row = (id: string, ...groups: string[]) => ({ id, name: id, groups }) as Row;
test('a shared file bridges tags once and untagged files only belong to the bot', () => {
  const nodes = network([row('a', 'One', 'two', 'ONE'), row('b', 'one'), row('c')], 'Demo');
  expect(nodes.size).toBe(6);
  expect(nodes.get(fileKey('a'))?.parents).toEqual([tagKey('one'), tagKey('two')]);
  expect(nodes.get(tagKey('One'))?.count).toBe(2);
  expect(nodes.get(fileKey('c'))?.parents).toEqual([root]);
});
test('dense branches keep distinct positions when streaming or reordering files', () => {
  const rows = Array.from({ length: 500 }, (_, i) => row(String(i), 'common', 'group' + (i % 28)));
  const before = network(rows, 'Demo');
  const after = network([row('new', 'extra'), ...rows.reverse()], 'Demo', before);
  for (const [key, { x, y }] of before) expect(after.get(key)).toMatchObject({ x, y });
  const points = [...after.values()];
  for (const [i, p] of points.entries())
    expect(points.slice(i + 1).every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 34)).toBe(true);
});
