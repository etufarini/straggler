import { countLabel } from '../../domain/text';
import type { Bot, Job, Row } from './domain';

export function unreadReview(row: Row) {
  return row.status === 'Needs review' && !row.failure && !row.reviewSeen;
}

type Action = 'source' | 'refresh' | 'review' | 'retry' | 'run' | 'details' | 'resume';
type Status = { status: string; notice?: string; action?: Action; label?: string };

function cardStatus(bot: Bot, active: Job | null, due: boolean): Status {
  if (active) {
    if (active.paused) return { status: 'Paused', action: 'resume', label: 'Resume' };
    return { status: active.waiting ? 'Waiting for chat' : 'Working' };
  }
  if (bot.issueKind === 'source')
    return {
      status: 'Source unavailable',
      notice: bot.issue,
      action: 'source',
      label: bot.source?.folder ? 'Choose folder' : 'Choose files',
    };
  if (bot.stale)
    return {
      status: 'Outdated',
      notice: 'The task or note settings changed. Run again on all files to update the results.',
      action: 'refresh',
      label: 'Refresh results',
    };
  if (bot.issueKind === 'stopped')
    return {
      status: 'Stopped',
      notice: 'Completed results were saved. Run again to process remaining changes.',
      action: 'run',
      label: 'Run again',
    };
  if (bot.issue)
    return {
      status: 'Needs attention',
      notice: bot.issue,
      action: 'details',
      label: 'View details',
    };
  const failures = bot.rows.filter((row) => row.failure).length;
  if (failures)
    return {
      status: 'Incomplete',
      notice: `Analysis failed or was incomplete for ${countLabel(failures, 'file')}. Other results are kept.`,
      action: 'retry',
      label: `Retry ${countLabel(failures, 'file')}`,
    };
  const unread = bot.rows.filter(unreadReview).length;
  if (unread)
    return {
      status: 'Needs review',
      notice: unread === 1 ? '1 result needs your review.' : `${unread} results need your review.`,
      action: 'review',
      label: 'Review results',
    };
  if (due) return { status: 'Queued' };
  if (bot.rows.some((row) => row.status === 'Needs review')) return { status: 'Results viewed' };
  return { status: bot.last ? 'Completed' : 'Not run yet' };
}

// Count the next action on each card. A shared prerequisite gets one control,
// even when several scheduled runs or retries need the same model.
export function botOverview(
  bots: Bot[],
  job: Job | null,
  dueIds: string[],
  ready: boolean,
  loading: boolean,
) {
  const due = new Set(dueIds);
  const waiting: Bot[] = [];
  const actions: { name: string; label: string }[] = [];
  const cards = bots.map((bot) => {
    const active = job?.id === bot.id ? job : null;
    const scheduled = !active && due.has(bot.id);
    const info = cardStatus(bot, active, scheduled);
    const needsRun = info.action === 'refresh' || info.action === 'retry' || info.action === 'run';
    const blocked = !ready && (scheduled || needsRun);
    if (blocked) waiting.push(bot);
    if (scheduled && !info.action && !ready)
      info.status = loading ? 'Loading model' : 'Waiting for model';
    const action = needsRun && (blocked || job) ? undefined : info.action;
    if (action && info.label) actions.push({ name: bot.name, label: info.label });
    return { bot, ...info, action, blocked, scheduled, needsRun };
  });
  if (waiting.length && !loading)
    actions.unshift({ name: waiting.map((b) => b.name).join(', '), label: 'Local model required' });
  const count = actions.length;
  const progress =
    job && !job.paused
      ? job.waiting
        ? 'Waiting for chat'
        : job.total
          ? `Processing ${job.done} of ${job.total} files`
          : 'Working'
      : '';
  const label = count ? (count === 1 ? actions[0].label : `${count} actions available`) : progress;
  // Show independent actions before cards covered by the shared model notice.
  const attention = cards.filter((card) => card.action);
  if (!loading) attention.push(...cards.filter((card) => card.blocked && !card.action));
  const others = cards.filter((card) => !card.action && (!card.blocked || loading));
  return {
    attention,
    others,
    waiting,
    sidebar: {
      count,
      label,
      description: [...actions.map((item) => item.name + ' · ' + item.label), progress]
        .filter(Boolean)
        .join('\n'),
    },
  };
}
