import { expect, test } from 'vitest';
import { botOverview } from '../src/features/bots/attention';
import type { Bot, Job, Row } from '../src/features/bots/domain';

const bot: Bot = {
  id: 'a',
  name: 'Daily',
  kind: 'custom',
  task: 'Summarize',
  source: { folder: true, name: 'Docs' },
  schedule: { mode: 'hours', hours: 2 },
  notes: false,
  rows: [],
  model: '',
  last: 1,
  next: 2,
  view: null,
  changes: '',
  hidden: [],
  stale: false,
  issue: '',
};
const row: Row = {
  id: 'record',
  status: 'Needs review',
  reason: 'Check the amount.',
  name: 'Sample',
  badge: '',
  answer: '',
  quote: '',
  groups: [],
  values: {},
  location: '',
};

test('only due runs prompt for a model, with one action per shared prerequisite', () => {
  const bots = [bot, { ...bot, id: 'b', name: 'Second' }];
  expect(botOverview(bots, null, [], false, false).sidebar.count).toBe(0);
  const due = ['a', 'b'];
  const blocked = botOverview(bots, null, due, false, false);
  expect(blocked.sidebar.count).toBe(1);
  expect(blocked.waiting).toEqual(bots);
  expect(blocked.attention.every((c) => c.status === 'Waiting for model')).toBe(true);
  expect(botOverview(bots, null, due, false, true).sidebar.count).toBe(0);
  expect(botOverview(bots, null, due, true, false).sidebar.count).toBe(0);
  const queued = { ...bot, report: { eligible: 2, queued: true, pending: true, findings: [] } };
  const permission = botOverview(
    [queued, bots[1]],
    null,
    ['b'],
    true,
    false,
    false,
    'Cloud permission required',
  );
  expect(permission.sidebar.label).toBe('Cloud permission required');
  expect(permission.waiting).toEqual([queued, bots[1]]);
  expect(permission.attention.every((card) => card.status === 'Waiting for permission')).toBe(true);
});

test('viewing a doubt clears the prompt without hiding a failed analysis', () => {
  const check = (rows: Row[]) => botOverview([{ ...bot, rows }], null, [], true, false);
  expect(check([row, row]).attention[0].label).toBe('Review results');
  const seen = { ...row, reviewSeen: true };
  expect(check([seen]).sidebar.count).toBe(0);
  const failure = { ...seen, failure: 'Incomplete' };
  expect(check([row, failure]).attention[0].label).toBe('Retry 1 file');
  expect(check([failure]).sidebar.count).toBe(1);
  expect(check([row, seen, failure]).attention[0].summary).toBe(
    '3 files · 1 incomplete · 1 to review · 1 viewed',
  );
});

test('specific recovery actions use native classifications and preserve unknown diagnostics', () => {
  const status = (patch: Partial<Bot>) =>
    botOverview([{ ...bot, ...patch }], null, [], true, false).attention[0];
  expect(status({ issueKind: 'source', issue: 'Folder changed' }).action).toBe('source');
  expect(status({ issueKind: 'stopped', issue: 'Stopped' }).action).toBe('run');
  expect(status({ stale: true, rows: [{ ...row, failure: 'Incomplete' }] }).action).toBe('refresh');
  const unknown = status({ issue: 'Stopped. Unrecognized diagnostic' });
  expect(unknown.action).toBe('details');
  expect(unknown.notice).toBe('Stopped. Unrecognized diagnostic');
});

test('progress and chat priority are informational, and a paused job offers Resume', () => {
  const job: Job = {
    id: 'a',
    done: 1,
    total: 3,
    elapsed: 12,
    stage: 'Reading',
    paused: false,
    waiting: false,
    all: false,
  };
  const overview = (patch: Partial<Job>) =>
    botOverview([{ ...bot, issue: 'Old problem' }], { ...job, ...patch }, ['a'], true, false);
  expect(overview({}).sidebar.label).toBe('Processing 1 of 3 files');
  expect(overview({ waiting: true }).sidebar).toMatchObject({
    label: 'Waiting for chat',
    count: 0,
  });
  expect(overview({ paused: true }).attention[0].action).toBe('resume');
});

test('reviewed and excluded results are separate from unread and automatic results', () => {
  const overview = botOverview(
    [
      {
        ...bot,
        rows: [
          { ...row, status: 'Reviewed' },
          { ...row, status: 'Excluded' },
        ],
      },
    ],
    null,
    [],
    true,
    false,
  );
  expect(overview.sidebar.count).toBe(0);
  expect(overview.others[0].summary).toBe('2 files · 1 reviewed · 1 excluded');
});
