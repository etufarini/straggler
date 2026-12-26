import { comparisonColumns, fitColumns } from '../src/features/bots/columns';
import { test, expect } from 'vitest';
import { imported, share, summary, type Bot } from '../src/features/bots/domain';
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
test('comparison columns depend on coverage, variation and available width', () => {
  const rows = [1, 2, 3, 4].map((n) => ({
    status: 'Done',
    id: String(n),
    name: 'file',
    reason: '',
    quote: '',
    answer: '',
    location: '',
    groups: [],
    badge: '',
    values: {
      Amount: String(n),
      Note: 'x'.repeat(50) + n,
      Constant: 'same',
      Rare: n === 1 ? 'only' : '',
      Supplier: n % 2 ? 'Local' : 'Foreign',
    },
  })) as Bot['rows'];
  const keys = comparisonColumns(rows);
  expect(keys).toEqual(['Amount', 'Supplier']);
  expect(fitColumns(keys, 740)).toEqual(['Amount']);
  expect(fitColumns(keys, 520)).toEqual([]);
});
