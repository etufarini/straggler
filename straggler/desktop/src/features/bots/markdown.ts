import { summary, warning, type Bot, type Row } from './domain';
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
