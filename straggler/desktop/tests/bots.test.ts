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
