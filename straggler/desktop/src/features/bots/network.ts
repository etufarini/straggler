import type { Row } from './domain';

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
    if (row.status === 'Skipped') continue;
    for (const name of row.groups.filter(Boolean)) {
      const key = tagKey(name);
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
    if (row.status === 'Skipped' || (row.failure && !row.groups.length && !row.answer))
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

// Grow in concentric rings, leaving room for the two-line captions.
// Existing slots are retained as more results arrive.
function orbit(slot: number, detail: boolean): Point {
  let ring = 1;
  const capacity = detail ? 8 : 6;
  while (slot >= capacity * ring) {
    slot -= capacity * ring;
    ring++;
  }
  const angle =
    detail && ring === 1
      ? ([-3, -1, 3, 1, -2, 2, -4, 0][slot] * Math.PI) / 4
      : -Math.PI / 2 + ((slot + (ring % 2 === 0 ? 0.5 : 0)) * 2 * Math.PI) / (capacity * ring);
  // Reserve room for the tag label at the center of the file rings.
  return polar(angle, detail ? 80 + ring * 112 : ring * 186);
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
    const tags = new Map(row.groups.filter(Boolean).map((tag) => [tagKey(tag), tag]));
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
  if (!center) {
    // Visit the strongest neighbouring tags first so they occupy adjacent slots.
    const neighbours = new Map<string, string[]>();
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
      v.slot = next++;
    }
    if (center) Object.assign(v, orbit(v.slot, true));
    else if (v.slot > 0) {
      // Start on a diagonal so that small networks use both axes.
      Object.assign(v, orbit(v.slot <= 6 ? v.slot % 6 : v.slot - 1, false));
    }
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
  return { vertices, edges: [...links.values()], center };
}
