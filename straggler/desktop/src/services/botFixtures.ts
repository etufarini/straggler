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
  if (localStorage.getItem('straggler-fixture-bot-actions')) {
    const example: Bot = {
      id: 'first',
      name: 'Daily digest',
      kind: 'paper',
      task: 'Summarize papers.',
      source,
      last: Date.now() - 7200000,
      next: Date.now() - 60000,
      schedule: { mode: 'hours', hours: 2 },
      rows: [],
      issue: '',
      changes: '',
      view: null,
      hidden: [],
      stale: false,
      model: '',
      notes: false,
    };
    bots.push(
      example,
      { ...example, id: 'second', name: 'Project overview' },
      { ...example, id: 'later', name: 'Upcoming run', next: Date.now() + 3600000 },
      {
        ...example,
        id: 'review',
        name: 'Check invoices',
        task: 'Check invoice totals and due dates.',
        kind: 'invoice',
        schedule: { mode: 'manual' },
        next: 0,
        rows: [rows[0], { ...rows[1], status: 'Needs review', reason: 'Check the amount.' }],
      },
    );
  }
  let revision = 0;
  let job: Job | null = null;
  const picks = new Map<string, typeof source>();
  return (command: string, args: Record<string, unknown>) => {
    if (command === 'bot_pick') {
      const picked = { ...source, folder: !!args.directory };
      const key = crypto.randomUUID();
      picks.set(key, picked);
      return { key, source: picked };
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
      const due = bots
        .filter(
          (b) => !b.stale && b.schedule.mode !== 'manual' && b.next > 0 && b.next <= Date.now(),
        )
        .map((b) => b.id);
      const snapshot = { due, bots: structuredClone(bots), job: job && { ...job }, revision };
      if (job && !job.paused) {
        const bot = bots.find((b) => b.id === job!.id)!;
        const preview = snapshot.bots.find((b) => b.id === bot.id)!;
        preview.rows = preview.rows.slice(0, job.done);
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
      const picked = picks.get(request.draft.source ?? '') ?? source;
      const next = request.draft.schedule.mode === 'manual' ? 0 : Date.now() + 3600000;
      const old = bots.find((b) => b.id === request.draft.id);
      if (old) {
        Object.assign(old, {
          ...request.draft,
          next,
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
        next,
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
            groups:
              i % 8 === 0
                ? ['Research', 'Inventory Management']
                : ['Research', 'Study ' + (i % 11)],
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
        const topics = [...new Set(b.rows.flatMap((row) => row.groups))].map((label) => ({
          label,
          sources: b.rows.filter((row) => row.groups.includes(label)).map((row) => row.id),
        }));
        b.overview = { topics, connections: [], facts: [] };
        if (b.kind !== 'privacy')
          b.report = {
            eligible: b.rows.filter((row) => !row.failure && row.status !== 'Skipped').length,
            pending: false,
            findings: [
              {
                section: 'Summary',
                label: 'The documents describe related technical work.',
                sources: b.rows.slice(0, 2).map((row) => row.id),
              },
              {
                section: 'Finding',
                label: 'Hardware appears in the notes.',
                sources: [b.rows[0].id],
              },
              { section: 'Conflict', label: 'Check the release dates.', sources: [b.rows[0].id] },
              { section: 'Finding', label: 'Testing is documented.', sources: [b.rows[0].id] },
            ],
          };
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
      if (request.action === 'review') {
        const { change, files } = request;
        for (const row of b.rows.filter((r) => files.some((f) => f.id === r.id))) {
          const { status, reason, answer, groups, values } = row;
          row.original ??= { status, reason, answer, groups, values };
          if (change.type === 'reset') {
            Object.assign(row, row.original);
            delete row.original;
          } else if (change.type === 'tags') {
            row.groups = [
              ...new Set([...groups.filter((g) => !change.remove.includes(g)), ...change.add]),
            ];
          } else {
            row.status = change.status;
            row.reason = '';
            if (change.type === 'edit') {
              row.answer = change.answer;
              row.groups = change.groups;
              row.values = change.values;
            }
          }
          row.reviewSeen = false;
          row.badge = '';
          row.version = crypto.randomUUID();
        }
      }
      if (request.action === 'readReviews') {
        for (const row of b.rows) {
          if (request.files.includes(row.id) && row.status === 'Needs review' && !row.failure) {
            row.badge = '';
            row.reviewSeen = true;
          }
        }
      }
      if (request.action === 'seen') {
        const row = b.rows.find((row) => row.id === request.file)!;
        row.badge = '';
        if (row.status === 'Needs review' && !row.failure) row.reviewSeen = true;
      }
      if (request.action === 'open') return 'Hardware';
      if (request.action === 'mergeTags' || request.action === 'renameGroup') {
        if (
          request.action === 'renameGroup' &&
          b.rows.filter((r) => r.groups.includes(request.from)).length !== request.count
        )
          throw new Error('Group changed.');
        b.suggestions = [];
        if (b.report) b.report = { ...b.report, pending: true, queued: true, findings: [] };
        for (const row of b.rows)
          row.groups = [...new Set(row.groups.map((g) => (g === request.from ? request.into : g)))];
      }
      if (request.action === 'hide' || request.action === 'restore') {
        b.hidden = b.hidden.filter((pair) => !pair.every((key) => request.pair.includes(key)));
        if (request.action === 'hide') b.hidden.push(request.pair);
      }
      if (request.action === 'restoreAll') b.hidden = [];
      if (request.action === 'overview') b.view = 'Overview';
      if (request.action === 'suggestion') {
        const from = request.restore ? 'dismissed' : 'suggestions';
        const to = request.restore ? 'suggestions' : 'dismissed';
        b[from] = b[from]?.filter(([a, b]) => a !== request.pair[0] || b !== request.pair[1]);
        b[to] = [...(b[to] ?? []), request.pair];
      }
      if (request.action === 'view') b.view = request.graph ? 'Graph' : 'List';
      if (request.action === 'delete') bots.splice(bots.indexOf(b), 1);
    }
  };
}
