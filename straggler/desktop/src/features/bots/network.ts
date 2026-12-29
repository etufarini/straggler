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

export const tagKey = (name: string) => 'tag:' + name.toLowerCase();
