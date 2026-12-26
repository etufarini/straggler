import type { Row } from './domain';

export type Point = { x: number; y: number };
export type Vertex = Point & {
  key: string;
  label: string;
  count: number;
  row?: Row;
  parents: string[];
};
export const root = 'bot';
export const tagKey = (name: string) => 'tag:' + name.toLowerCase();
export const fileKey = (id: string) => 'file:' + id;

// Place new branches near their neighbours. A local collision grid avoids
// running a force simulation over the entire graph on every streamed result.
export function network(rows: Row[], name: string, previous = new Map<string, Vertex>()) {
  const nodes = new Map<string, Vertex>();
  const add = (key: string, label: string, parents: string[], row?: Row) => {
    const node = { key, label, parents, row, count: 0, x: 0, y: 0 };
    nodes.set(key, node);
    return node;
  };
  add(root, name, []).count = rows.length;
  const neighbours = new Map<string, Set<string>>();
  for (const row of rows) {
    const tags = new Map(row.groups.filter(Boolean).map((tag) => [tagKey(tag), tag]));
    const keys = [...tags.keys()];
    for (const [key, label] of tags) {
      const tag = nodes.get(key) ?? add(key, label, [root]);
      tag.count++;
      if (!neighbours.has(key)) neighbours.set(key, new Set());
      for (const other of keys) if (other !== key) neighbours.get(key)!.add(other);
    }
    add(fileKey(row.id), row.name, keys.length ? keys : [root], row);
  }
  const cells = new Map<string, Vertex[]>();
  const placed = new Set<string>();
  const cell = (n: number) => Math.floor(n / 100);
  function pin(node: Vertex, p: Point) {
    node.x = p.x;
    node.y = p.y;
    const key = cell(p.x) + ',' + cell(p.y);
    const bucket = cells.get(key) ?? [];
    bucket.push(node);
    cells.set(key, bucket);
    placed.add(node.key);
  }
  function free(p: Point, file: boolean) {
    for (let x = cell(p.x) - 1; x <= cell(p.x) + 1; x++)
      for (let y = cell(p.y) - 1; y <= cell(p.y) + 1; y++)
        for (const v of cells.get(x + ',' + y) ?? []) {
          if (Math.hypot(v.x - p.x, v.y - p.y) < (file && v.row ? 34 : file || v.row ? 66 : 100))
            return false;
        }
    return true;
  }
  pin(nodes.get(root)!, { x: 0, y: 0 });
  for (const node of nodes.values()) {
    const old = previous.get(node.key);
    if (old && node.key !== root && JSON.stringify(old.parents) === JSON.stringify(node.parents))
      pin(node, old);
  }
  const cursors = new Map<string, number>();
  let angleIndex = 0;
  for (const files of [false, true]) {
    for (const node of nodes.values()) {
      if (placed.has(node.key) || !!node.row !== files) continue;
      const keys = files
        ? node.parents
        : [...neighbours.get(node.key)!].filter((k) => placed.has(k));
      const anchors = keys.map((k) => nodes.get(k)!);
      const mean = (axis: 'x' | 'y') =>
        anchors.reduce((sum, n) => sum + n[axis], 0) / (anchors.length || 1);
      const center = { x: mean('x'), y: mean('y') };
      if (!files) {
        center.x *= 0.4;
        center.y *= 0.4;
      }
      const branch = JSON.stringify([files, ...keys]);
      let i = cursors.get(branch) ?? 0;
      // Golden-angle sampling expands outwards until the new node has room.
      for (; ; i++) {
        const angle = files ? i * 2.399963 + 0.85 : angleIndex++ * 2.399963 - 0.36;
        const radius = files
          ? Math.sqrt((keys.length > 1 ? 0 : 78 ** 2) + i * 485)
          : Math.sqrt((keys.length ? 206 : 172) ** 2 + i * 4900);
        const point = {
          x: center.x + radius * 1.48 * Math.cos(angle),
          y: center.y + radius * Math.sin(angle),
        };
        if (free(point, files)) {
          pin(node, point);
          cursors.set(branch, i + 1);
          break;
        }
      }
    }
  }
  return nodes;
}
