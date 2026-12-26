import type { Row } from './domain';

export function comparisonColumns(rows: Row[]) {
  const values = new Map<string, string[]>();
  let count = 0;
  for (const row of rows) {
    if (row.status === 'Skipped') continue;
    count++;
    for (const [key, value] of Object.entries(row.values)) {
      if (!value.trim()) continue;
      if (!values.has(key)) values.set(key, []);
      values.get(key)!.push(value);
    }
  }
  // Favor repeated, concise measurements and categories over isolated metadata.
  return [...values]
    .flatMap(([key, items]) => {
      const longest = items.reduce((size, value) => Math.max(size, value.length), key.length);
      if (items.length < 2 || items.length * 2 < count || longest > 40 || new Set(items).size < 2)
        return [];
      const numeric = items.every((value) => /\d/.test(value) && value.length <= 24);
      return [{ key, score: items.length / count + (numeric ? 1 : 0) - longest / 100 }];
    })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .map((item) => item.key);
}

export function columnWidth(key: string) {
  return Math.min(196, Math.max(136, key.length * 8 + 32));
}
export function fitColumns(keys: string[], width: number) {
  // Reserve space for the file, status and a readable result.
  let remaining = width - 580;
  return keys.filter((key) => {
    const size = columnWidth(key);
    if (size > remaining) return false;
    remaining -= size;
    return true;
  });
}
