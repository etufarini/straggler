export const templates = {
  brain: [
    'Second Brain',
    'Connect notes and documents by their main topics. Summarize the key idea.',
  ],
  paper: ['Paper Digest', 'Identify the research question, method and main finding of each paper.'],
  invoice: ['Invoice Reader', 'Find the supplier, invoice date and total including currency.'],
  contract: [
    'Contract Deadlines',
    'Find the counterparty, explicit deadline and terms for giving notice.',
  ],
  privacy: [
    'Privacy Check',
    'Flag possible personal or confidential information without repeating sensitive values.',
  ],
  security: [
    'Security Review',
    'Flag possible problems in this code and suggest defensive improvements.',
  ],
} as const;
export type Kind = keyof typeof templates | 'custom';
export type Schedule =
  | { mode: 'manual' }
  | { mode: 'hours'; hours: number }
  | { mode: 'days'; days: number[]; time: string };
export type Source = { folder: boolean; name: string };
export type Online = {
  urls: string[];
  queries: string[];
  sites?: string[];
  limit?: number | null;
  provider: string | null;
  engines: string[];
  scheduled: boolean;
  manual: boolean;
};
export type Draft = {
  icon?: Kind | null;
  enhanced?: boolean | null;
  online?: Online;
  references?: { key: string; source: Source }[];
  reasoning?: 'auto' | 'on' | 'off' | null;
  effort?: string | null;
  id: string | null;
  name: string;
  task: string;
  kind: Kind;
  source: string | null;
  schedule: Schedule;
  notes: boolean;
};
export type ReviewStatus = 'Reviewed' | 'Excluded' | 'Needs review';
export type ReviewText = {
  status: ReviewStatus | 'Done' | 'Skipped';
  reason: string;
  answer: string;
  groups: string[];
  values: Record<string, string>;
};
export type ReviewChange =
  | {
      type: 'edit';
      status: ReviewStatus;
      answer: string;
      groups: string[];
      values: Record<string, string>;
    }
  | { type: 'status'; status: ReviewStatus }
  | { type: 'tags'; add: string[]; remove: string[] }
  | { type: 'reset' };
export type Row = ReviewText & {
  model?: string;
  version?: string;
  original?: ReviewText;
  previous?: ReviewText;
  references?: string[];
  id: string;
  name: string;
  failure?: string;
  quote: string;
  location: string;
  badge: string;
  reviewSeen?: boolean;
};
export type ReportItem = { label: string; sources: string[] };
export type Overview = { topics: ReportItem[]; connections: ReportItem[]; facts: ReportItem[] };
export type Bot = Omit<Draft, 'source' | 'id'> & {
  id: string;
  source: Source | null;
  rows: Row[];
  searchUsed?: string;
  skippedReferences?: number;
  knowledgeStatus?: { updated: number | null; notice: string };
  model: string;
  overview?: Overview;
  report?: {
    eligible: number;
    queued?: boolean;
    pending: boolean;
    findings: (ReportItem & {
      section: 'Summary' | 'Finding' | 'Conflict' | 'Question' | 'Action';
    })[];
  } | null;
  suggestions?: [string, string][];
  hidden: [string, string][];
  dismissed?: [string, string][];
  view: 'Overview' | 'Graph' | 'List' | null;
  last: number;
  next: number;
  issueKind?: 'stopped' | 'rebuildStopped' | 'source' | null;
  comparisonPending?: boolean;
  changes: string;
  issue: string;
  stale: boolean;
};
export type Job = {
  reportOnly?: boolean;
  stage: string;
  elapsed: number;
  all: boolean;
  id: string;
  paused: boolean;
  waiting: boolean;
  done: number;
  total: number;
};
export type Snapshot = { due: string[]; revision: number; bots: Bot[] | null; job: Job | null };
export type Action =
  | {
      action: 'review';
      id: string;
      files: { id: string; version?: string }[];
      change: ReviewChange;
    }
  | { action: 'list'; revision?: number }
  | { action: 'save'; draft: Draft }
  | { action: 'try'; draft: Draft; sample?: string }
  | {
      action: 'samples';
      id: string | null;
      source: string | null;
      security: boolean;
      privacy: boolean;
    }
  | { action: 'run'; id: string; all: boolean }
  | {
      action: 'refreshKnowledge' | 'delete' | 'stop' | 'retry' | 'restoreAll' | 'summarize';
      id: string;
    }
  | { action: 'pause'; id: string; paused: boolean }
  | { action: 'readReviews'; id: string; files: string[] }
  | { action: 'open' | 'chat' | 'seen'; id: string; file: string }
  | { action: 'renameGroup'; id: string; from: string; into: string; count: number }
  | { action: 'mergeTags'; id: string; from: string; into: string }
  | { action: 'hide' | 'restore'; id: string; pair: [string, string] }
  | { action: 'suggestion'; id: string; pair: [string, string]; restore: boolean }
  | { action: 'overview'; id: string }
  | { action: 'view'; id: string; graph: boolean };
export const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export function frequency(s: Schedule) {
  if (s.mode === 'manual') return 'Only when I choose';
  if (s.mode === 'hours') return s.hours === 1 ? 'Every hour' : `Every ${s.hours} hours`;
  return s.days.length
    ? s.days.map((d) => days[d]).join(', ') + ' at ' + s.time
    : 'Choose at least one day';
}
export function resultStatus(row: Row) {
  return row.failure ? 'Failed' : row.status;
}
export function summary(rows: Row[]) {
  const done = rows.filter((r) => r.status === 'Done').length;
  const skipped = rows.filter((r) => r.status === 'Skipped').length;
  const reviewed = rows.filter((r) => r.status === 'Reviewed').length;
  const excluded = rows.filter((r) => r.status === 'Excluded').length;
  const failed = rows.filter((r) => r.failure).length;
  return [
    rows.length + (rows.length === 1 ? ' file' : ' files'),
    done + ' done',
    reviewed && reviewed + ' reviewed',
    rows.length - done - reviewed - excluded - skipped - failed + ' need review',
    failed && failed + ' failed',
    skipped + ' skipped',
    excluded && excluded + ' excluded',
  ]
    .filter(Boolean)
    .join(' · ');
}
export function describe(r: Row) {
  return [
    r.name,
    r.status,
    r.reason,
    r.answer,
    ...Object.entries(r.values).map(([k, v]) => k + ': ' + v),
    r.quote,
    r.location,
    r.groups.join(', '),
  ]
    .filter(Boolean)
    .join('\n');
}
export function share({ name, task, schedule, model }: Bot) {
  return JSON.stringify({ name, task, schedule, model }, null, 2);
}
export function imported(text: string) {
  const data = JSON.parse(text);
  const invalid = new Error('Choose a valid Straggler Bot file.');
  if (!data || Object.keys(data).sort().join() !== 'model,name,schedule,task') throw invalid;
  const { name, task, schedule: s, model } = data;
  if (
    ![name, task, model].every((v) => typeof v === 'string') ||
    !name.trim() ||
    !task.trim() ||
    name.length > 100 ||
    task.length > 8192 ||
    model.length > 512 ||
    !s
  )
    throw invalid;
  const keys = Object.keys(s).sort().join();
  if (!(
    (s.mode === 'manual' && keys === 'mode') ||
    (s.mode === 'hours' &&
      keys === 'hours,mode' &&
      Number.isInteger(s.hours) &&
      s.hours >= 1 &&
      s.hours <= 24) ||
    (s.mode === 'days' &&
      keys === 'days,mode,time' &&
      Array.isArray(s.days) &&
      s.days.length > 0 &&
      s.days.length <= 7 &&
      s.days.every((d: number) => Number.isInteger(d) && d >= 0 && d <= 6) &&
      typeof s.time === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))
  ))
    throw invalid;
  const kind: Kind =
    (Object.keys(templates) as (keyof typeof templates)[]).find(
      (k) => templates[k][1] === task || templates[k][0] === name,
    ) ?? 'custom';
  return {
    name: String(name),
    task: String(task),
    kind,
    model: String(model),
    schedule: s as Schedule,
  };
}
export function warning(kind: Kind) {
  if (kind === 'security')
    return 'Possible problems only. Issues across files may be missed. No findings does not mean the code is safe.';
  if (kind === 'privacy')
    return 'Values are masked. Some personal or confidential information may be missed.';
  if (kind === 'contract') return 'Dates that are not explicit need review.';
  return '';
}

export function resultFields(kind: Kind) {
  if (kind === 'invoice') return ['Supplier', 'Date', 'Total'];
  if (kind === 'contract') return ['Counterparty', 'Deadline', 'Notice'];
  return [];
}
