export function matchesFilter(text: string, query: string) {
  const normalized = text.toLowerCase();
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((term) => normalized.includes(term));
}
