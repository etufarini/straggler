import type { Bot, ReportItem } from './domain';

const titles = {
  Summary: 'Summary',
  Finding: 'Key findings',
  Conflict: 'Possible conflicts',
  Question: 'Open questions',
  Action: 'Suggested actions',
};

// Use the same order, evidence and counts in Overview, Copy and Markdown.
export function reportLayout(bot: Bot) {
  const valid = new Set(bot.rows.filter((r) => r.status !== 'Excluded').map((row) => row.id));
  const cited = new Set<string>();
  const groups = Object.entries(titles).flatMap(([section, title]) => {
    const entries = new Map<string, ReportItem>();
    for (const item of bot.report?.findings ?? []) {
      if (
        item.section !== section ||
        !item.sources.length ||
        !item.sources.every((id) => valid.has(id))
      )
        continue;
      const label = item.label.trim();
      const key = label.replace(/\s+/g, ' ');
      const sources = [...new Set([...(entries.get(key)?.sources ?? []), ...item.sources])];
      sources.forEach((id) => cited.add(id));
      entries.set(key, { label: key, sources });
    }
    const items = [...entries.values()];
    return items.length
      ? [
          {
            section,
            title: section === 'Summary' ? title : title + ' (' + items.length + ')',
            items,
          },
        ]
      : [];
  });
  const incomplete = bot.rows.filter((r) => r.failure).length;
  const skipped = bot.rows.filter((r) => r.status === 'Skipped').length;
  const coverage = [
    (bot.report?.eligible ?? 0) + ' of ' + bot.rows.length + ' files with supporting passages',
    groups.length && cited.size + (cited.size === 1 ? ' cited file' : ' cited files'),
    incomplete && incomplete + ' incomplete',
    bot.rows.some((r) => r.status === 'Excluded') &&
      bot.rows.filter((r) => r.status === 'Excluded').length + ' excluded',
    skipped && skipped + ' skipped',
  ]
    .filter(Boolean)
    .join(' · ');
  return { groups, coverage };
}
