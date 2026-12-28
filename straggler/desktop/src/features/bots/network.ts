import type { Row } from './domain';

export function rowTags(row: Row) {
  const tags = new Map<string, string>();
  for (const tag of row.groups) {
    if (tag && !tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
  }
  return tags;
}

export function clusters(rows: Row[]) {
  const groups = new Map<string, { name: string; files: Row[] }>();
  for (const row of rows) {
    if (row.status === 'Excluded') continue;
    for (const [key, name] of rowTags(row)) {
      if (!groups.has(key)) groups.set(key, { name, files: [] });
      groups.get(key)!.files.push(row);
    }
  }
  return [...groups.values()];
}

export type Connection = { row: Row; shared: string[] };

export function connectionsFor(selected: Row, rows: Row[], hidden: Set<string>) {
  if (selected.status === 'Excluded') return [];
  const tags = [...rowTags(selected)];
  const connections: Connection[] = [];
  for (const row of rows) {
    if (
      row.id === selected.id ||
      hidden.has(row.id) ||
      row.status === 'Skipped' ||
      row.status === 'Excluded'
    )
      continue;
    const other = rowTags(row);
    const shared = tags.filter(([key]) => other.has(key)).map(([, label]) => label);
    if (shared.length) connections.push({ row, shared });
  }
  return connections.sort((a, b) => b.shared.length - a.shared.length);
}

// Membership is computed on the complete run. Searching for a single file
// should not turn a connected file into an orphan.
export function coverage(rows: Row[], hidden: [string, string][] = []) {
  const members = new Map<string, Set<string>>();
  const blocked = new Map<string, Set<string>>();
  for (const [a, b] of hidden) {
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      if (!blocked.has(x)) blocked.set(x, new Set());
      blocked.get(x)!.add(y);
    }
  }
  for (const row of rows) {
    if (row.status === 'Skipped' || row.status === 'Excluded') continue;
    for (const key of rowTags(row).keys()) {
      if (!members.has(key)) members.set(key, new Set());
      members.get(key)!.add(row.id);
    }
  }
  const connected = new Set<string>();
  for (const ids of members.values()) {
    if (ids.size < 2) continue;
    for (const id of ids) {
      const ignore = blocked.get(id);
      if (
        !ignore ||
        ids.size > ignore.size + 1 ||
        [...ids].some((other) => other !== id && !ignore.has(other))
      )
        connected.add(id);
    }
  }
  return connected;
}

export function partition(rows: Row[], connected: Set<string>) {
  const buckets = {
    connected: [] as Row[],
    Unconnected: [] as Row[],
    Untagged: [] as Row[],
    excluded: [] as Row[],
  };
  for (const row of rows) {
    if (
      row.status === 'Skipped' ||
      row.status === 'Excluded' ||
      (row.failure && !row.groups.length && !row.answer)
    )
      buckets.excluded.push(row);
    else if (connected.has(row.id)) buckets.connected.push(row);
    else if (row.groups.length) buckets.Unconnected.push(row);
    else buckets.Untagged.push(row);
  }
  return buckets;
}

export type Point = { x: number; y: number };
export const tagKey = (name: string) => 'tag:' + name.toLowerCase();
export const fileKey = (id: string) => 'file:' + id;
export type Vertex = Point & {
  key: string;
  label: string;
  members: Row[];
  row?: Row;
  slot: number;
};
export type Edge = { from: string; to: string; shared: number };
export type Scene = { vertices: Map<string, Vertex>; edges: Edge[]; center: string };
const polar = (angle: number, r: number) => ({
  x: 1.26 * r * Math.cos(angle),
  y: r * Math.sin(angle),
});

// A hexagonal ring keeps adjacent rows evenly spaced. New tags occupy
// unused slots without moving existing nodes as documents arrive.
function tagPosition(slot: number): Point {
  if (!slot) return { x: 0, y: 0 };
  slot--;
  let ring = 1;
  while (slot >= 6 * ring) {
    slot -= 6 * ring;
    ring++;
  }
  const side = Math.floor(slot / ring);
  const fraction = (slot % ring) / ring;
  const start = ((side - 1) * Math.PI) / 3;
  const a = polar(start, ring * 186);
  const b = polar(start + Math.PI / 3, ring * 186);
  return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
}

function filePosition(slot: number): Point {
  let ring = 1;
  while (slot >= 8 * ring) {
    slot -= 8 * ring;
    ring++;
  }
  const angle =
    ring === 1
      ? ([-3, -1, 3, 1, -2, 2, -4, 0][slot] * Math.PI) / 4
      : -Math.PI / 2 + ((slot + (ring % 2 === 0 ? 0.5 : 0)) * 2 * Math.PI) / (8 * ring);
  return polar(angle, 80 + ring * 112);
}
// Relax new nodes towards their strongest neighbours. Constrain travel to
// a fraction of a seat so streaming updates cannot displace existing nodes.
function relax(nodes: Vertex[], links: Edge[], vertices: Map<string, Vertex>, previous?: Scene) {
  const anchors = nodes.map(({ x, y }) => ({ x, y }));
  for (const v of nodes) {
    const old = previous?.vertices.get(v.key);
    if (old) {
      v.x = old.x;
      v.y = old.y;
    }
  }
  for (let pass = 0; pass < 10; pass++) {
    const forces = new Map(nodes.map((v) => [v.key, { x: 0, y: 0 }]));
    for (const link of links) {
      const a = vertices.get(link.from)!;
      const b = vertices.get(link.to)!;
      const dx = b.x - a.x,
        dy = b.y - a.y;
      const length = Math.max(1, Math.hypot(dx, dy));
      const strength =
        ((length - 180) * Math.min(0.16, 0.04 * Math.log2(1 + link.shared))) / length;
      for (const [v, sign] of [
        [a, 1],
        [b, -1],
      ] as const) {
        const force = forces.get(v.key);
        if (force) {
          force.x += sign * dx * strength;
          force.y += sign * dy * strength;
        }
      }
    }
    nodes.forEach((v, i) => {
      if (previous?.vertices.has(v.key)) return;
      const f = forces.get(v.key)!;
      const dx = v.x + f.x - anchors[i].x,
        dy = v.y + f.y - anchors[i].y;
      const fraction = Math.min(1, 38 / Math.max(1, Math.hypot(dx, dy)));
      v.x = anchors[i].x + dx * fraction;
      v.y = anchors[i].y + dy * fraction;
    });
  }
}

export function network(rows: Row[], active = '', previous?: Scene): Scene {
  const vertices = new Map<string, Vertex>();
  const links = new Map<string, Edge>();
  const center = active ? tagKey(active) : '';
  function node(key: string, label: string, row?: Row) {
    const old = previous?.center === center ? previous.vertices.get(key) : undefined;
    const v = vertices.get(key) ?? {
      key,
      label,
      row,
      members: [] as Row[],
      slot: old?.slot ?? -1,
      x: 0,
      y: 0,
    };
    vertices.set(key, v);
    return v;
  }
  function edge(from: string, to: string) {
    const key = JSON.stringify([from, to]);
    const link = links.get(key) ?? { from, to, shared: 0 };
    link.shared++;
    links.set(key, link);
  }
  for (const row of rows) {
    const tags = rowTags(row);
    const keys = [...tags.keys()].sort();
    const file = fileKey(row.id);
    if (center) {
      if (!tags.has(center)) continue;
      node(center, active).members.push(row);
      node(file, row.name, row);
      edge(center, file);
      for (const [key, label] of tags)
        if (key !== center) {
          node(key, label).members.push(row);
          edge(file, key);
        }
    } else {
      if (!keys.length) continue;
      for (const [key, label] of tags) node(key, label).members.push(row);
      for (const [i, key] of keys.entries())
        for (let j = i + 1; j < keys.length; j++) edge(key, keys[j]);
    }
  }
  const list = [...vertices.values()];
  let satellites = list.filter((v) => v.key !== center && (!center || v.row));
  const neighbours = new Map<string, string[]>();
  if (!center) {
    // Visit the strongest neighbouring tags first so they occupy adjacent slots.
    for (const { from, to } of [...links.values()].sort((a, b) => b.shared - a.shared)) {
      for (const [a, b] of [
        [from, to],
        [to, from],
      ]) {
        if (!neighbours.has(a)) neighbours.set(a, []);
        neighbours.get(a)!.push(b);
      }
    }
    satellites.sort(
      (a, b) =>
        (neighbours.get(b.key)?.length ?? 0) - (neighbours.get(a.key)?.length ?? 0) ||
        b.members.length - a.members.length,
    );
    const ordered = new Set<Vertex>();
    for (const start of satellites) {
      const stack = [start];
      while (stack.length) {
        const v = stack.pop()!;
        if (ordered.has(v)) continue;
        ordered.add(v);
        const adjacent = neighbours.get(v.key) ?? [];
        for (let i = adjacent.length - 1; i >= 0; i--) stack.push(vertices.get(adjacent[i])!);
      }
    }
    satellites = [...ordered];
  }
  const used = new Set(satellites.filter((v) => v.slot >= 0).map((v) => v.slot));
  let next = 0;
  // Put bridge files on the upper branches before ordinary files.
  if (center)
    satellites.sort((a, b) => Number(b.row!.groups.length > 1) - Number(a.row!.groups.length > 1));
  for (const v of satellites) {
    if (v.slot < 0) {
      while (used.has(next)) next++;
      v.slot = next;
      // Prefer nearby seats for strong links within the current ring.
      if (!center && next > 0) {
        const adjacent = (neighbours.get(v.key) ?? [])
          .slice(0, 6)
          .map((k) => vertices.get(k)!)
          .filter((n) => n.slot >= 0);
        // There are 1 + 3r(r+1) slots through ring r, including the center.
        const ring = Math.ceil((Math.sqrt(1 + (4 * next) / 3) - 1) / 2);
        let best = Infinity;
        for (let i = next; adjacent.length && i <= 3 * ring * (ring + 1); i++) {
          if (used.has(i)) continue;
          const p = tagPosition(i);
          const cost = adjacent.reduce((sum, n, index) => {
            const q = tagPosition(n.slot);
            return sum + Math.hypot(p.x - q.x, p.y - q.y) / (index + 1);
          }, 0);
          if (cost < best) {
            best = cost;
            v.slot = i;
          }
        }
      }
      used.add(v.slot);
    }
    Object.assign(v, center ? filePosition(v.slot) : tagPosition(v.slot));
  }
  if (center) {
    // Place related tags beyond the files that lead to them.
    const outer = satellites.reduce(
      (max, v) => Math.max(max, Math.hypot(v.x / 1.26, v.y) + 95),
      210,
    );
    const tags = list.filter((v) => !v.row && v.key !== center);
    const seats = Math.max(8, tags.length, Math.floor((outer * 2 * Math.PI) / 155));
    const occupied = new Set<number>();
    for (const tag of tags) {
      const files = tag.members.map((r) => vertices.get(fileKey(r.id))!);
      const angle = Math.atan2(
        files.reduce((n, p) => n + p.y, 0),
        files.reduce((n, p) => n + p.x / 1.26, 0),
      );
      let seat = Math.round((angle * seats) / (2 * Math.PI)) + seats;
      while (occupied.has(seat % seats)) seat++;
      occupied.add(seat % seats);
      Object.assign(tag, polar((seat * 2 * Math.PI) / seats, outer));
    }
  }
  const edges = [...links.values()];
  if (edges.length)
    relax(satellites, edges, vertices, previous?.center === center ? previous : undefined);
  return { vertices, edges, center };
}
