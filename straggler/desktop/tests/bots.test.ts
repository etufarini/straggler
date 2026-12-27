import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { exportOverview, markdownResults } from '../src/features/bots/markdown';
import type { Row } from '../src/features/bots/domain';
import { test, expect } from 'vitest';
import { resultFields, imported, share, summary, type Bot } from '../src/features/bots/domain';
test('bot exports allow only portable fields and import rejects extra access', () => {
  const b = {
    name: 'Read',
    task: 'Summarize',
    schedule: { mode: 'hours', hours: 4 },
    model: 'local.gguf',
    source: { folder: true, name: 'private' },
    rows: [{ status: 'Done' }, { status: 'Skipped' }, { status: 'Needs review' }],
  } as Bot;
  expect(summary(b.rows)).toBe('3 files · 1 done · 1 need review · 1 skipped');
  expect(imported(share(b))).toEqual({
    name: 'Read',
    task: 'Summarize',
    kind: 'custom',
    schedule: b.schedule,
    model: b.model,
  });
  expect(() => imported(JSON.stringify(b))).toThrow();
  for (const schedule of [
    { mode: 'hours', hours: 25 },
    { mode: 'days', days: [1], time: '25:00' },
    { mode: 'manual', source: 'private' },
  ])
    expect(() => imported(JSON.stringify({ ...JSON.parse(share(b)), schedule }))).toThrow();
});
test('comparison fields have a stable order and stay within Results', () => {
  expect(resultFields('invoice')).toEqual(['Supplier', 'Date', 'Total']);
  expect(resultFields('contract')).toEqual(['Counterparty', 'Deadline', 'Notice']);
  expect(resultFields('security')).toEqual([]);
});

test('Markdown contains only supplied results and keeps markup and quotations inert', () => {
  const row: Row = {
    id: 'internal-id',
    name: 'docs/sub/a|b.md',
    status: 'Needs review',
    reason: 'Missing date',
    badge: '',
    groups: ['Writing', '<img src=x>'],
    values: { Total: '12' },
    answer: '[Click](https://example.org)\n| rogue | row |',
    quote: 'line one\n```\n![image](https://example.org/x)\n<div>',
    location: 'line 4',
  };
  const markdown = markdownResults({ name: 'Notes', kind: 'brain' }, [row]);
  expect(markdown).toContain('1 file · 0 done · 1 need review · 0 skipped');
  expect(markdown).toContain('**Location** line 4');
  expect(markdown).toContain('Total · 12');
  expect(markdown).not.toContain('internal-id');
  const html = renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm] }, markdown),
  );
  expect(html).not.toMatch(/<(img|a |div)/);
  expect(html.match(/<td>/g)).toHaveLength(4);
  expect(html).toContain('a|b.md');
  expect(html).not.toContain('a\\|b.md');
  const bot = {
    name: 'Example',
    kind: 'brain',
    rows: [row],
    report: {
      eligible: 1,
      pending: false,
      findings: [
        { label: row.answer, section: 'Summary', sources: [row.id] },
        { label: 'Invalid evidence', section: 'Action', sources: ['unknown'] },
      ],
    },
  } as Bot;
  const report = exportOverview(bot, true);
  expect(report).toContain('Sources 1');
  expect(report).not.toContain('internal-id');
  expect(report).not.toContain('Invalid evidence');
  expect(renderToStaticMarkup(createElement(Markdown, null, report))).not.toMatch(/<(img|a |div)/);
  expect(exportOverview({ ...bot, kind: 'privacy' }, false)).not.toContain(row.quote);
  expect(html).toContain('line one\n```');
});
