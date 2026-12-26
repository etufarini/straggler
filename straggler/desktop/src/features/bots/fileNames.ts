import type { Row } from './domain';

export function fileParts(path: string) {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return { name: path.slice(slash + 1), folder: slash < 0 ? '' : path.slice(0, slash) };
}

// Show only enough parent directories to distinguish duplicate names.
export function fileLabels(rows: Row[]) {
  const paths = rows.map((r) => r.name.split(/[\\/]/));
  const counts = new Map<string, number>();
  for (const parts of paths) {
    for (let i = 0; i < parts.length; i++) {
      const suffix = parts.slice(i).join('/');
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    }
  }
  return new Map(
    rows.map((r, index) => {
      const parts = paths[index];
      let start = parts.length - 1;
      while (start > 0 && counts.get(parts.slice(start).join('/')) !== 1) start--;
      return [r.id, parts.slice(start).join('/')];
    }),
  );
}
