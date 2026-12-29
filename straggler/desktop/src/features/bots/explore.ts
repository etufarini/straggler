import type { Row } from './domain';
import { clusters, rowTags, tagKey } from './network';

export const categories = ['Multiple topics', 'Single topic', 'Untagged'] as const;
export type Category = (typeof categories)[number] | 'Unconnected' | 'Analyzed';

export function explore(
  rows: Row[],
  topics: string[],
  category: Category | undefined,
  linked: Set<string>,
) {
  const keys = topics.map(tagKey);
  const buckets: Record<Category, Row[]> = {
    Analyzed: [],
    'Multiple topics': [],
    'Single topic': [],
    Untagged: [],
    Unconnected: [],
  };
  for (const row of rows) {
    if (
      row.status === 'Skipped' ||
      row.status === 'Excluded' ||
      (row.failure && !row.groups.length && !row.answer)
    )
      continue;
    const tags = rowTags(row);
    if (!keys.every((key) => tags.has(key))) continue;
    buckets.Analyzed.push(row);
    buckets[tags.size > 1 ? 'Multiple topics' : tags.size ? 'Single topic' : 'Untagged'].push(row);
    // Isolation depends on visible file links, independently of the number of topics.
    if (tags.size && !linked.has(row.id)) buckets.Unconnected.push(row);
  }
  const matches = buckets[category ?? 'Analyzed'];
  const related = clusters(matches)
    .filter((g) => !keys.includes(tagKey(g.name)))
    .sort((a, b) => b.files.length - a.files.length || a.name.localeCompare(b.name));
  return { buckets, matches, related };
}
