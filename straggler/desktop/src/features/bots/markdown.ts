import { reportLayout } from './report';
import { summary, warning, type Bot, type ReportItem, type Row } from './domain';
import { fileParts } from './fileNames';

// The table and headings contain untrusted filenames and model output.
// Keep simple labels readable and put markup, URLs and pipes in literal spans.
function inline(value: string, cell = false) {
  const text = value.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
  if (!text) return '—';
  if (!/[\\`*_~|<>&[\]$@:#]|www\./i.test(text)) return text;
  const ticks = fence(text, 1);
  return ticks + ' ' + (cell ? text.replaceAll('|', '\\|') : text) + ' ' + ticks;
}
function fence(text: string, minimum: number) {
  let length = minimum;
  for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  return '`'.repeat(length);
}

export function markdownResults(bot: Pick<Bot, 'name' | 'kind'>, rows: Row[]) {
  const lines = ['# ' + inline(bot.name), '', '## Summary', '', summary(rows), ''];
  const caution = warning(bot.kind);
  if (caution) lines.push(caution, '');
  lines.push('## Results', '', '| Files | Status | Tags | Results |', '| --- | --- | --- | --- |');
  for (const r of rows) {
    const result = [r.answer, r.reason].filter(Boolean).join(' · ');
    lines.push(
      '| ' +
        [r.name, r.status, r.groups.join(', '), result]
          .map((value) => inline(value, true))
          .join(' | ') +
        ' |',
    );
  }
  lines.push('', '## File details', '');
  for (const r of rows) {
    const { name, folder } = fileParts(r.name);
    lines.push('### ' + inline(name), '');
    const field = (label: string, value: string) => {
      if (value) lines.push('**' + label + '** ' + inline(value), '');
    };
    if (folder) field('Path', r.name);
    field('Status', r.status);
    field('Tags', r.groups.join(', '));
    field('Result', r.answer);
    field('Reason', r.reason);
    for (const [key, value] of Object.entries(r.values))
      lines.push('- ' + inline(key) + ' · ' + inline(value));
    if (Object.keys(r.values).length) lines.push('');
    if (r.quote) {
      const ticks = fence(r.quote, 3);
      lines.push('**Original passage**', '', ticks, r.quote, ticks, '');
      field('Location', r.location);
    }
  }
  return lines.join('\n');
}

// Overview always describes the entire run. Keep filtered table exports independent.
export function exportOverview(bot: Bot, markdown: boolean) {
  const literal = (text: string) => (markdown ? inline(text) : text);
  const included = bot.rows.filter((row) => row.status !== 'Excluded');
  const indexes = new Map(included.map((r, i) => [r.id, i + 1]));
  const lines = [(markdown ? '# ' : '') + literal(bot.name), summary(bot.rows), warning(bot.kind)];
  const heading = (label: string) => lines.push('', (markdown ? '## ' : '') + label);
  const item = (entry: ReportItem) => {
    const ids = entry.sources.map((id) => indexes.get(id)).filter(Boolean);
    if (ids.length && ids.length === entry.sources.length)
      lines.push('- ' + literal(entry.label) + ' · Sources ' + ids.join(', '));
  };
  if (bot.stale) lines.push('Previous results · task changed.');
  else if (bot.kind !== 'privacy') {
    const { groups, coverage } = reportLayout(bot);
    lines.push(coverage);
    for (const group of groups) {
      heading(group.title);
      group.items.forEach(item);
    }
    if (!groups.length)
      lines.push(bot.report?.queued ? 'Report update queued.' : 'Summary unavailable.');
  }
  for (const [title, entries] of [
    [
      bot.kind === 'invoice' ? 'Invoice totals and suppliers' : 'Deadlines and notice terms',
      bot.overview?.facts,
    ],
    [bot.kind === 'privacy' ? 'Masked categories' : 'Topics', bot.overview?.topics],
    ['Shared topics', bot.overview?.connections],
  ] as const) {
    if (entries?.length) {
      heading(title);
      entries.forEach(item);
    }
  }
  heading('Sources');
  included.forEach((row, i) => {
    lines.push(
      '',
      (markdown ? '### ' : '') + (i + 1) + ' · ' + literal(row.name),
      '',
      literal([row.status, row.reason, row.location].filter(Boolean).join(' · ')),
    );
    if (row.quote && bot.kind !== 'privacy') {
      const ticks = fence(row.quote, 3);
      if (markdown) lines.push('', ticks, row.quote, ticks);
      else lines.push(row.quote);
    }
  });
  return lines.join('\n');
}
