import { ReasoningControl } from '../chat/ReasoningMenu';
import { resolveChatOptions } from '../../domain/chat';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot as BotIcon,
  Brain,
  BookOpen,
  CalendarClock,
  FileText,
  ShieldCheck,
  ScanEye,
  Plus,
  Import,
  Play,
  ArrowLeft,
  Folder,
  Paperclip,
  Pencil,
  Download,
  Trash2,
  Pause,
  Square,
  Clock,
  Info,
} from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import { botService } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import { templates, frequency, share, imported, warning, days } from './domain';
import type { Bot, Draft, Job, Kind, Source, Row, Snapshot, Schedule } from './domain';
import Results from './Results';
import { botOverview } from './attention';
import './bots.css';

type Editor = { draft: Draft; source: Source | null; attempted?: boolean; sample?: Row };
export function useBots(c: WorkspaceController) {
  const [bots, setBots] = useState<Bot[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState('');
  const [id, setId] = useState('');
  const [review, setReview] = useState(false);
  const [due, setDue] = useState<string[]>([]);
  function select(id: string, review = false) {
    setId(id);
    setReview(review);
    setError('');
  }
  const [editor, edit] = useState<Editor | null>(null);
  const revision = useRef<number | undefined>(undefined);
  const polling = useRef<Promise<void> | null>(null);
  const context =
    c.localServerDetails?.runId === c.server.runId ? c.localServerDetails?.contextSize : null;
  const minimum = c.config?.fileToolMinimumContext ?? 65536;
  const ready = !c.temporary && c.server.phase === 'ready' && !!context && context >= minimum;
  const loading = c.server.phase === 'loading' || c.server.phase === 'stopping';
  async function refresh() {
    // User actions need a fresh snapshot after any in-flight read.
    while (polling.current) await polling.current.catch(() => {});
    const read = async () => {
      const data = await botService.request<Snapshot>({
        action: 'list',
        revision: revision.current,
      });
      if (data.bots) {
        setBots(data.bots);
        revision.current = data.revision;
      }
      setDue((previous) =>
        previous.length === data.due.length && previous.every((id, i) => data.due[i] === id)
          ? previous
          : data.due,
      );
      setJob(data.job);
    };
    polling.current = read();
    try {
      await polling.current;
    } finally {
      polling.current = null;
    }
  }
  async function perform(work: () => Promise<unknown>) {
    setError('');
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(errorDetail(e).message);
    }
  }
  const native = c.native;
  const running = !!job;
  const visible = c.panel === 'bots';
  useEffect(() => {
    if (!native) return;
    // Slow snapshots must finish before the next timer tick can supersede them.
    const update = () => {
      if (!polling.current) void refresh().catch((e) => setError(errorDetail(e).message));
    };
    update();
    const timer = setInterval(update, running || visible ? 700 : 8000);
    return () => clearInterval(timer);
  }, [native, running, visible]);
  const overview = useMemo(
    () => botOverview(bots, job, due, ready, loading),
    [bots, job, due, ready, loading],
  );
  return {
    bots,
    job,
    error,
    setError,
    id,
    select,
    editor,
    edit,
    ready,
    context,
    overview,
    minimum,
    loading,
    review,
    perform,
    refresh,
  };
}

const columns = [
  ['Knowledge', 'brain', 'paper'],
  ['Documents', 'invoice', 'contract'],
  ['Checks', 'privacy', 'security'],
] as const;
const icons = {
  brain: Brain,
  paper: BookOpen,
  invoice: FileText,
  contract: CalendarClock,
  privacy: ScanEye,
  security: ShieldCheck,
};

function Timing({ value, change }: { value: Schedule; change: (s: Schedule) => void }) {
  return (
    <>
      <div className="bot-tools">
        <select
          aria-label="Run frequency"
          value={value.mode}
          onChange={(e) =>
            change(
              e.target.value === 'days'
                ? { mode: 'days', days: [1], time: '09:00' }
                : e.target.value === 'hours'
                  ? { mode: 'hours', hours: 4 }
                  : { mode: 'manual' },
            )
          }
        >
          <option value="manual">Only when I choose</option>
          <option value="hours">Every few hours</option>
          <option value="days">On chosen days</option>
        </select>
        {value.mode === 'hours' && (
          <label>
            Hours{' '}
            <input
              type="number"
              min={1}
              max={24}
              value={value.hours}
              onChange={(e) => change({ ...value, hours: Number(e.target.value) })}
            />
          </label>
        )}
        {value.mode === 'days' && (
          <>
            {days.map((day, i) => (
              <button
                key={day}
                aria-pressed={value.days.includes(i)}
                onClick={() =>
                  change({
                    ...value,
                    days: value.days.includes(i)
                      ? value.days.filter((d) => d !== i)
                      : [...value.days, i].sort(),
                  })
                }
              >
                {day}
              </button>
            ))}
            <input
              aria-label="Run time"
              type="time"
              value={value.time}
              onChange={(e) => change({ ...value, time: e.target.value })}
            />
          </>
        )}
      </div>
      <p>
        {frequency(value)}. Scheduled bots run only while Straggler is open and a local model is
        ready. Missed runs are combined into one.
      </p>
    </>
  );
}

export default function BotsPage({
  controller: c,
  state: s,
}: {
  controller: WorkspaceController;
  state: ReturnType<typeof useBots>;
}) {
  const { bots, job, editor, edit, select, perform, ready, context } = s;
  const bot = bots.find((b) => b.id === s.id);
  const [trying, setTrying] = useState(false);
  const [changing, setChanging] = useState(false);
  const [samples, setSamples] = useState<{ key: string; name: string }[]>([]);
  const [sampleKey, chooseSample] = useState('');
  const [sampleError, setSampleError] = useState('');
  const sourceKey = editor?.draft.source ?? null;
  const editingId = editor?.draft.id ?? null;
  const kind = editor?.draft.kind;
  const linked = !!editor?.source;
  useEffect(() => {
    let current = true;
    setChanging(false);
    setSamples([]);
    chooseSample('');
    setSampleError('');
    if (!linked) return;
    void botService
      .request<{ key: string; name: string }[]>({
        action: 'samples',
        id: editingId,
        source: sourceKey,
        security: kind === 'security',
        privacy: kind === 'privacy',
      })
      .then(
        (items) => {
          if (current) {
            setSamples(items);
            chooseSample(items[0]?.key ?? '');
          }
        },
        (error) => {
          if (current) setSampleError(errorDetail(error).message);
        },
      );
    return () => {
      current = false;
    };
  }, [editingId, sourceKey, linked, kind]);
  const top = useRef<HTMLDivElement>(null);
  const editing = !!editor;
  useEffect(() => {
    top.current?.scrollTo(0, 0);
    top.current?.focus();
  }, [s.id, editing]);
  useEffect(() => {
    if (s.error) top.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' });
  }, [s.error]);
  function home() {
    edit(null);
    select('');
  }
  function start(
    kind: Kind = 'custom',
    old?: Bot,
    picked?: Awaited<ReturnType<typeof botService.pick>>,
  ) {
    const [name, task] = kind === 'custom' ? ['', ''] : templates[kind];
    edit({
      draft: {
        id: old?.id ?? null,
        name: old?.name ?? name,
        reasoning: old?.reasoning,
        effort: old?.effort,
        task: old?.task ?? task,
        kind,
        source: picked?.key ?? null,
        schedule: old?.schedule ?? { mode: 'manual' },
        notes: picked ? false : (old?.notes ?? false),
      },
      source: picked?.source ?? old?.source ?? null,
    });
    s.setError('');
  }
  async function chooseSource(b: Bot) {
    await perform(async () => {
      const picked = await botService.pick(!!b.source?.folder);
      if (picked) start(b.kind, b, picked);
    });
  }
  function confirm(
    title: string,
    text: string,
    actionLabel: string,
    action: () => Promise<void>,
    destructive = false,
  ) {
    c.setConfirmation({ title, text, actionLabel, action, destructive });
  }
  function importBot() {
    void perform(async () => {
      const raw = await botService.read();
      if (!raw) return;
      const data = imported(raw);
      confirm(
        'Import bot?',
        `${data.name} — ${data.task}\nSuggested schedule: ${frequency(data.schedule)}. Model: ${data.model || 'None'}. No files will be linked. Runs are manual.`,
        'Import bot',
        async () => {
          const id = await botService.request<string>({
            action: 'save',
            draft: {
              id: null,
              name: data.name,
              task: data.task,
              kind: data.kind,
              schedule: { mode: 'manual' },
              source: null,
              notes: false,
            },
          });
          await s.refresh();
          select(id);
        },
      );
    });
  }
  const max = c.config?.models.find(
    (m) => m.path === (c.server.runningSettings?.model || c.selected),
  )?.kv?.contextLength;
  const unsupported = !!max && max < s.minimum;
  const required = s.minimum % 1024 === 0 ? s.minimum / 1024 + 'K' : s.minimum + ' tokens';
  const choose = <button onClick={() => c.setPanel('models')}>Choose another model</button>;
  const gate = ready ? null : (
    <div className="bot-warning bot-tools">
      {s.loading ? (
        c.server.phase === 'loading' ? (
          'Loading the local model…'
        ) : (
          'Stopping the local model…'
        )
      ) : unsupported ? (
        <>
          This model does not support the required context ({required}). {choose}
        </>
      ) : c.server.phase !== 'ready' ? (
        <>
          {(editor || bot) && 'A local model is required.'}
          <button
            className="primary-button"
            disabled={c.busy || c.active}
            onClick={() => (c.selected ? void c.start() : c.setPanel('models'))}
          >
            {c.selected ? 'Launch model' : 'Choose model'}
          </button>
        </>
      ) : context ? (
        <>
          <span>
            Straggler Bot needs a {required} context. Your model is running with{' '}
            {context % 1024 === 0 ? context / 1024 + 'K' : context + ' tokens'}.
          </span>
          <button
            disabled={c.busy}
            onClick={() =>
              confirm(
                'Increase context and restart?',
                required +
                  ' may need more memory than is available. The selected model will restart with the saved settings. Any active chat response will stop and be saved.',
                'Set ' + required + ' and restart',
                c.restartForBots,
              )
            }
          >
            Increase context and restart
          </button>
          {choose}
        </>
      ) : (
        <>Cannot verify the local context. {choose}</>
      )}
    </div>
  );
  type Card = (typeof s.overview.attention)[number];
  function management(b: Bot) {
    return (
      <div className="bot-tools bot-management">
        <button onClick={() => start(b.kind, b)}>
          <Pencil size={15} />
          Edit
        </button>
        <button
          onClick={() =>
            confirm(
              'Export bot?',
              `Only the name, task, suggested frequency and model name are included. Files, results and folder location are excluded. Check your wording for private details.\n${b.name} — ${b.task}`,
              'Export',
              async () => {
                await botService.save(share(b), true);
              },
            )
          }
        >
          <Download size={15} /> Export
        </button>
        <button
          className="bot-delete"
          onClick={() =>
            confirm(
              'Delete ' + b.name + '?',
              'The bot and its results will be deleted. Original files and created notes will stay.',
              'Delete',
              async () => {
                await botService.request({ action: 'delete', id: b.id });
                await s.refresh();
                home();
              },
              true,
            )
          }
        >
          <Trash2 size={15} /> Delete
        </button>
      </div>
    );
  }
  function controls(b: Bot, card?: Card) {
    const run = (all: boolean) => {
      select(b.id);
      if (!ready || !b.source) return;
      void perform(() => botService.request({ action: 'run', id: b.id, all }));
    };
    const again = () =>
      confirm(
        'Run again on all files?',
        'Results will rebuild from scratch as files finish. Stopping restores the previous results.',
        'Run again',
        async () => {
          run(true);
        },
      );
    if (card) {
      const action = card.action;
      if (action && action !== 'resume') {
        const handle = () => {
          switch (action) {
            case 'review':
              select(b.id, true);
              break;
            case 'details':
              select(b.id);
              break;
            case 'source':
              void chooseSource(b);
              break;
            case 'retry':
              select(b.id);
              void perform(() => botService.request({ action: 'retry', id: b.id }));
              break;
            case 'run':
              run(false);
              break;
            case 'refresh':
              again();
              break;
          }
        };
        return (
          <div className="bot-tools">
            <button className="primary-button" onClick={handle}>
              {card.label}
            </button>
          </div>
        );
      }
      if (card.blocked || card.scheduled || card.needsRun) return null;
    }
    return (
      <div className="bot-tools bot-run">
        {job?.id === b.id ? (
          <>
            <div className="bot-progress">
              <strong role="status">
                {job.paused
                  ? 'Paused'
                  : job.waiting
                    ? 'Waiting for chat'
                    : job.all
                      ? 'Reprocessing all files'
                      : 'Working'}
                {job.total > 0 && ` · ${job.done} / ${job.total}`}
              </strong>
              <progress
                aria-label="Files completed"
                value={job.total ? job.done : undefined}
                max={job.total || 1}
              />
              <span>
                {job.stage} · Elapsed {Math.floor(job.elapsed / 60)}:
                {String(job.elapsed % 60).padStart(2, '0')}
              </span>
            </div>
            <button
              onClick={() =>
                void perform(() =>
                  botService.request({ action: 'pause', id: b.id, paused: !job.paused }),
                )
              }
            >
              {job.paused ? <Play size={14} /> : <Pause size={14} />}{' '}
              {job.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              onClick={() => void perform(() => botService.request({ action: 'stop', id: b.id }))}
            >
              <Square size={14} /> Stop
            </button>
          </>
        ) : (
          <>
            <button
              className="primary-button"
              disabled={!!job}
              onClick={() => (b.stale ? again() : run(false))}
            >
              <Play size={14} />{' '}
              {b.stale ? 'Refresh results' : b.issueKind === 'stopped' ? 'Run again' : 'Run'}
            </button>
            {b.rows.length > 0 && !b.stale && s.id === b.id && (
              <button disabled={!!job || !ready} onClick={again}>
                Run again on all files
              </button>
            )}
          </>
        )}
      </div>
    );
  }
  function form({ draft: d, source, sample, attempted }: Editor) {
    const old = bots.find((b) => b.id === d.id);
    function change(patch: Partial<Draft>) {
      edit({
        draft: { ...d, ...patch },
        source,
        attempted,
        sample:
          patch.task === undefined && !('reasoning' in patch || 'effort' in patch)
            ? sample
            : undefined,
      });
    }
    function pick(directory: boolean) {
      void perform(async () => {
        const picked = await botService.pick(directory);
        if (!picked) return;
        edit({
          source: picked.source,
          draft: {
            ...d,
            source: picked.key,
            notes: false,
            schedule: directory ? d.schedule : { mode: 'manual' },
          },
        });
      });
    }
    function test() {
      setTrying(true);
      edit({ draft: d, source, attempted: true });
      void perform(async () => {
        const row = await botService.request<Row>({
          action: 'try',
          sample: sampleKey,
          draft: { ...d, name: d.name || 'Preview', notes: false, schedule: { mode: 'manual' } },
        });
        edit((current) =>
          current?.draft === d ? { ...current, attempted: true, sample: row } : current,
        );
      }).finally(() => setTrying(false));
    }
    async function save() {
      const id = await botService.request<string>({ action: 'save', draft: d });
      await s.refresh();
      edit(null);
      select(id);
    }
    return (
      <div className="bot-editor">
        <div className="bot-heading">
          <label className="bot-title">
            <input
              id="bot-name"
              aria-label="Bot name"
              placeholder="New bot"
              maxLength={100}
              value={d.name}
              onChange={(e) => change({ name: e.target.value })}
            />
            <Pencil size={16} aria-hidden="true" />
          </label>
          <div className="bot-tools">
            <button
              className="primary-button"
              disabled={!d.name.trim() || !d.task.trim() || trying}
              onClick={() =>
                old?.rows.length && d.source
                  ? confirm(
                      'Replace source?',
                      'Changing the source clears previous results. Original files and notes stay.',
                      'Save bot',
                      save,
                      true,
                    )
                  : void perform(save)
              }
            >
              Save bot
            </button>
          </div>
        </div>
        <section className="bot-task">
          <label htmlFor="bot-task">What should the bot find?</label>
          <textarea
            id="bot-task"
            rows={4}
            placeholder="Example: Identify the main findings of each paper and compare their conclusions."
            value={d.task}
            onChange={(e) => change({ task: e.target.value })}
          />
          {warning(d.kind) && (
            <p className="bot-hint">
              <Info size={16} />
              {warning(d.kind)}
            </p>
          )}
          <h2>Files</h2>
          {source && !changing ? (
            <div className="bot-source">
              {source.folder ? <Folder size={18} /> : <Paperclip size={18} />}
              <strong>{source.name}</strong>
              <button onClick={() => setChanging(true)}>Change</button>
            </div>
          ) : (
            <div className="bot-tools">
              <button onClick={() => pick(true)}>
                <Folder size={16} /> Choose folder
              </button>
              <button onClick={() => pick(false)}>
                <Paperclip size={16} /> Attach files
              </button>
              {source && <button onClick={() => setChanging(false)}>Cancel</button>}
            </div>
          )}
          <p>
            Text, code, PDF, DOCX, PPTX and XLSX up to 10 MB. Images, scans without text and
            unsupported formats are skipped. Folder scans exclude protected paths, links, Straggler
            notes and .local-delegation.json.
          </p>
          {d.kind === 'brain' && source?.folder && (
            <label>
              <input
                type="checkbox"
                checked={d.notes}
                onChange={(e) => change({ notes: e.target.checked })}
              />{' '}
              Allow one note per file and an index in “Straggler notes”. Your edits are preserved.
            </label>
          )}
          <div className="bot-tools">
            <ReasoningControl
              saved={resolveChatOptions(
                { systemPrompt: null, reasoning: d.reasoning ?? null, effort: d.effort ?? null },
                c.config?.settings,
              )}
              serverDetails={c.localServerDetails}
              disabled={trying}
              inherited={d.reasoning == null && d.effort == null}
              update={({ reasoning = d.reasoning, effort = d.effort }) =>
                change({ reasoning, effort })
              }
            />
            <small>
              {d.reasoning == null && d.effort == null
                ? 'Using chat defaults'
                : 'Only for this bot'}
            </small>
          </div>
          <div className="bot-preview">
            {source && (
              <>
                <h2>Preview</h2>
                {sampleError ? (
                  <p role="status">{sampleError}</p>
                ) : samples.length ? (
                  <label>
                    Sample file
                    <select
                      disabled={trying}
                      value={sampleKey}
                      onChange={(event) => {
                        chooseSample(event.target.value);
                        edit({ draft: d, source });
                      }}
                    >
                      {samples.map((item) => (
                        <option key={item.key} value={item.key}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p>Looking for a readable file…</p>
                )}
              </>
            )}
            {gate || (
              <button disabled={trying || !!job || !sampleKey || !d.task.trim()} onClick={test}>
                {trying ? 'Reading…' : attempted ? 'Try again' : 'Try on one file'}
              </button>
            )}
            {sample && (
              <article>
                <strong>
                  {sample.name} · {sample.status}
                </strong>
                <p>
                  {sample.answer} {sample.reason}
                </p>
                {sample.groups.length > 0 && <p>Tags · {sample.groups.join(' · ')}</p>}
                <blockquote>{sample.quote}</blockquote>
                {sample.location}
              </article>
            )}
            {trying && job && (
              <button
                onClick={() =>
                  void perform(() => botService.request({ action: 'stop', id: job.id }))
                }
              >
                Stop
              </button>
            )}
          </div>

          <h2>Run</h2>
          {source && !source.folder ? (
            <p>Only when I choose. Attached files can only be run manually.</p>
          ) : source ? (
            <Timing value={d.schedule} change={(schedule) => change({ schedule })} />
          ) : (
            <p>Only when I choose. Choose a folder to schedule runs.</p>
          )}
        </section>
      </div>
    );
  }
  function savedCard(card: Card) {
    const { bot: b, status, notice } = card;
    const Icon = b.kind === 'custom' ? BotIcon : icons[b.kind];
    const busy = job?.id === b.id;
    return (
      <article className="saved-bot" key={b.id}>
        <header>
          <button className="saved-bot-title" onClick={() => select(b.id)}>
            <Icon size={22} aria-hidden="true" />
            {b.name}
          </button>
          {!busy && (
            <span className="saved-bot-status" data-warning={!!b.issue || card.action === 'retry'}>
              {status}
            </span>
          )}
          {!busy && controls(b, card)}
        </header>
        <div>{b.task}</div>
        <div className="bot-meta">
          <span>
            {b.source?.folder ? <Folder size={15} /> : <Paperclip size={15} />}
            {b.source?.name || 'Choose files'}
          </span>
          <span>
            <Clock size={15} />
            {frequency(b.schedule)}
            {!!b.next && !card.scheduled && !busy && !b.stale && (
              <>
                {' '}
                · Next run{' '}
                {new Date(b.next).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </>
            )}
          </span>
        </div>
        {busy ? (
          controls(b)
        ) : (
          <>
            {notice && (
              <div className="saved-bot-notice">
                <Info size={15} />
                {notice}
              </div>
            )}
            {card.needsRun && job && <div>Available when the current run finishes.</div>}
          </>
        )}
        {b.rows.length > 0 && <strong className="saved-bot-summary">{card.summary}</strong>}
        <footer>
          {b.last > 0 && (
            <span>
              Last run ·{' '}
              {new Date(b.last).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </span>
          )}
          {management(b)}
        </footer>
      </article>
    );
  }
  return (
    <div className="bots" ref={top} tabIndex={-1}>
      <div className="bot-wrap">
        {(editor || bot) && (
          <button className="bot-back" onClick={home}>
            <ArrowLeft size={16} /> Straggler Bot
          </button>
        )}
        {s.error && (editor || bot?.issue !== s.error) && (
          <div role="alert" className="bot-warning">
            {s.error}{' '}
            {bot && !editor && <button onClick={() => start(bot.kind, bot)}>Review bot</button>}
            {s.error.includes('Try it in chat') && (
              <button onClick={() => c.setPanel(null)}>Open chat</button>
            )}
          </div>
        )}
        {editor ? (
          form(editor)
        ) : bot ? (
          <>
            <div className="bot-heading">
              <div>
                <h1>{bot.name}</h1>
                <p>{bot.task}</p>
              </div>
              {management(bot)}
            </div>
            <div className="bot-overview">
              <div className="bot-meta">
                {bot.source && (
                  <span>
                    {bot.source.folder ? <Folder size={16} /> : <Paperclip size={16} />}{' '}
                    {bot.source.name}
                  </span>
                )}
                <span>
                  <Clock size={16} />
                  {frequency(bot.schedule)}
                </span>
                <span>
                  {bot.last ? 'Last run ' + new Date(bot.last).toLocaleString() : 'Not run yet'}
                </span>
              </div>
              {controls(bot)}
            </div>
            {gate}
            {c.cloud.active && <p>Bots only use a local model. Cloud chat is separate.</p>}
            {!bot.source && (
              <div className="bot-tools">
                Choose files before running.{' '}
                <button onClick={() => start(bot.kind, bot)}>Choose files</button>
              </div>
            )}
            {bot.stale && (
              <p className="bot-warning">
                The task or note settings changed. Run again on all files to refresh previous
                results.
              </p>
            )}
            {bot.issue && job?.id !== bot.id && (
              <p className="bot-warning" role="alert">
                {bot.issue}{' '}
                {bot.issueKind === 'source' ? (
                  <button onClick={() => void chooseSource(bot)}>
                    {bot.source?.folder ? 'Choose folder' : 'Choose files'}
                  </button>
                ) : (
                  bot.issueKind !== 'stopped' &&
                  bot.issueKind !== 'rebuildStopped' && (
                    <button onClick={() => start(bot.kind, bot)}>Edit bot</button>
                  )
                )}
                {bot.issue.includes('Try it in chat') && (
                  <button onClick={() => c.setPanel(null)}>Open chat</button>
                )}
              </p>
            )}
            {warning(bot.kind) && <p>{warning(bot.kind)}</p>}
            {bot.comparisonPending && job?.id !== bot.id && (
              <p role="status">
                Some similar tags may remain separate. Straggler will check again on the next run.
              </p>
            )}
            <Results
              rebuilding={job?.id === bot.id && job.all}
              review={s.review}
              canRetry={ready && !job}
              running={job?.id === bot.id && !job.reportOnly}
              refreshing={job?.id === bot.id && !!job.reportOnly}
              key={job?.id === bot.id && job.all ? bot.id + '-rebuild' : bot.id}
              bot={bot}
              controller={c}
              perform={perform}
            />
          </>
        ) : (
          <>
            <div className="bot-heading">
              <div>
                <h1>Straggler Bot</h1>
                <p>Analyze files and review the findings together. Private, on this computer.</p>
              </div>
              <div className="bot-tools">
                <button onClick={importBot}>
                  <Import size={16} /> Import bot
                </button>
                <button className="primary-button" onClick={() => start()}>
                  <Plus size={16} /> New bot
                </button>
              </div>
            </div>
            {s.overview.waiting.length > 0 && (
              <div className="bot-waiting">
                <strong>
                  {s.overview.waiting.length === 1
                    ? '1 bot needs a local model'
                    : s.overview.waiting.length + ' bots need a local model'}
                </strong>
                {s.overview.attention.some((card) => card.blocked && card.scheduled) && (
                  <p>
                    Pending scheduled runs start automatically when a compatible model is ready.
                  </p>
                )}
                {s.overview.attention.some((card) => card.blocked && card.needsRun) && (
                  <p>Once the model is ready, choose the action on each bot to continue.</p>
                )}
                {gate}
              </div>
            )}
            {[s.overview.attention, s.overview.others].map(
              (cards, index) =>
                cards.length > 0 && (
                  <section key={index}>
                    <h2>
                      {index === 0
                        ? 'Needs attention'
                        : s.overview.attention.length
                          ? 'Your other bots'
                          : 'Your bots'}
                    </h2>
                    <div className="saved-bots">{cards.map(savedCard)}</div>
                  </section>
                ),
            )}
            <h2>Ready to use</h2>
            <div className="bot-grid">
              {columns.map(([label, ...keys]) => (
                <section key={label}>
                  <h3>{label}</h3>
                  {keys.map((k) => {
                    const Icon = icons[k];
                    return (
                      <button key={k} className="bot-card" onClick={() => start(k)}>
                        <Icon size={24} />
                        <strong>{templates[k][0]}</strong>
                        <span>{templates[k][1]}</span>
                      </button>
                    );
                  })}
                </section>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
