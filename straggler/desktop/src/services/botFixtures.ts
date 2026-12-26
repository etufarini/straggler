import type { Action, Bot, Job, Row } from '../features/bots/domain';

export function botFixture() {
  const bots: Bot[] = [];
  const source = { folder: true, name: 'Test documents' };
  const rows: Row[] = ['Board', 'Driver', 'Design'].map((name, i) => ({
    name: name + '.md',
    id: name,
    status: 'Done',
    reason: '',
    answer: 'Fixture result for ' + name,
    quote: 'Hardware',
    location: 'Extracted text · line 1',
    groups: i === 0 ? ['Hardware'] : i === 1 ? ['Hardware', 'Software'] : ['Software'],
    values: {
      Score: String(i + 1),
      Category: i === 1 ? 'Other' : 'Main',
      ...Object.fromEntries(
        Array.from({ length: 12 }, (_, n) => ['Long field ' + n, 'long/'.repeat(32)]),
      ),
      ...(i === 0 ? { Rare: 'Only here' } : {}),
    },
    badge: '',
  }));
  let revision = 0;
  let job: Job | null = null;
  let picked = source;
  return (command: string, args: Record<string, unknown>) => {
    if (command === 'bot_pick') {
      picked = { ...source, folder: !!args.directory };
      return { key: 'fixture', source: picked };
    }
    if (command === 'bot_import')
      return JSON.stringify({
        name: 'Imported sample',
        task: 'Find key dates',
        model: 'sample.gguf',
        schedule: { mode: 'hours', hours: 6 },
      });
    if (command === 'bot_save') {
      window.dispatchEvent(new CustomEvent('fixture-bot-save', { detail: args }));
      return true;
    }
    const request = args.action as Action;
    if (request.action === 'list') {
      const snapshot = { bots: structuredClone(bots), job: job && { ...job }, revision };
      if (job && !job.paused) {
        const bot = bots.find((b) => b.id === job!.id)!;
        job.done++;
        if (job.done === rows.length) {
          bot.changes = '3 files reprocessed';
          job = null;
          revision++;
        } else {
          job.elapsed++;
          job.stage = 'Analyzing ' + rows[job.done].name;
        }
        // Slower than the normal polling interval.
        return new Promise((resolve) => setTimeout(() => resolve(snapshot), 900));
      }
      return snapshot;
    }
    if (request.action === 'samples') return rows.map((r) => ({ name: r.name, key: r.id }));
    if (request.action === 'try') return rows.find((r) => r.id === request.sample) ?? rows[0];
    revision++;
    if (request.action === 'save') {
      const old = bots.find((b) => b.id === request.draft.id);
      if (old) {
        Object.assign(old, {
          ...request.draft,
          source: request.draft.source ? picked : old.source,
        });
        return old.id;
      }
      const id = crypto.randomUUID();
      bots.push({
        ...request.draft,
        id,
        source: request.draft.source ? picked : null,
        rows: [],
        model: '',
        last: 0,
        issue: '',
        changes: '',
        view: null,
        hidden: [],
        stale: false,
      });
      return id;
    }
    if ('id' in request) {
      const b = bots.find((b) => b.id === request.id)!;
      if (request.action === 'run' && request.all) {
        job = {
          id: b.id,
          all: true,
          paused: false,
          waiting: false,
          done: 0,
          total: rows.length,
          stage: 'Analyzing Board.md · Part 1 of 2',
          elapsed: 0,
        };
        return;
      }
      if (request.action === 'pause' && job) job.paused = request.paused;
      if (request.action === 'stop') job = null;
      if (request.action === 'run') {
        b.rows = structuredClone(rows);
        if (b.kind === 'paper') {
          b.rows = Array.from({ length: 48 }, (_, i) => ({
            ...rows[0],
            id: String(i),
            name: 'papers/volume-' + (i % 4) + '/research-paper-' + i + '.md',
            groups: i % 8 === 0 ? ['Research', 'Methods'] : ['Research'],
            values: {},
            answer: 'Study ' + i + ' describes the findings of a synthetic experiment.',
          }));
        }
        if (b.kind === 'security') {
          const base = { ...rows[0], groups: [], quote: '', answer: '' };
          b.rows.push(
            { ...base, id: 'unique', name: 'Unique.md', groups: ['Writing'] },
            { ...base, id: 'empty', name: 'Empty.md', answer: 'No clear topic.' },
            {
              ...base,
              id: 'failed',
              name: 'Failed.md',
              status: 'Needs review',
              reason: 'Missing local answer.',
              failure: 'Missing local answer.',
            },
            {
              ...base,
              id: 'skipped',
              name: 'Skipped.bin',
              status: 'Skipped',
              reason: 'Unsupported format.',
            },
          );
          b.suggestions = [['Writing', 'Software']];
        }
        b.last = Date.now();
      }
      if (request.action === 'retry') {
        for (const row of b.rows)
          if (row.failure) {
            delete row.failure;
            Object.assign(row, {
              status: 'Done',
              reason: '',
              answer: 'Recovered.',
              groups: ['Hardware'],
              quote: 'Hardware',
            });
          }
      }
      if (request.action === 'open') return 'Hardware';
      if (request.action === 'mergeTags') {
        b.suggestions = [];
        for (const row of b.rows)
          row.groups = [...new Set(row.groups.map((g) => (g === request.from ? request.into : g)))];
      }
      if (request.action === 'hide' || request.action === 'restore') {
        b.hidden = b.hidden.filter((pair) => !pair.every((key) => request.pair.includes(key)));
        if (request.action === 'hide') b.hidden.push(request.pair);
      }
      if (request.action === 'restoreAll') b.hidden = [];
      if (request.action === 'view') b.view = request.graph ? 'Graph' : 'List';
      if (request.action === 'delete') bots.splice(bots.indexOf(b), 1);
    }
  };
}
