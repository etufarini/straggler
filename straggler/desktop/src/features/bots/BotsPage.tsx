import { AssistantProfile, defaultProfile } from './AssistantProfile';
import { KnowledgeSummary } from './Knowledge';
import { useEffect, useRef, useState } from 'react';
import {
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
} from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import { botService } from '../../services/desktop';
import { BotEditor } from './BotEditor';
import { templates, frequency, share, imported, warning } from './domain';
import type { Bot, Kind } from './domain';
import Results from './Results';
import type { BotsState, BotCard as Card } from './useBots';
import { icons } from './BotIcon';
import { SavedBot } from './SavedBot';
import './bots.css';
import './report.css';

const columns = [
  ['Knowledge', 'brain', 'paper'],
  ['Documents', 'invoice', 'contract'],
  ['Checks', 'privacy', 'security'],
] as const;
export default function BotsPage({
  controller: c,
  state: s,
}: {
  controller: WorkspaceController;
  state: BotsState;
}) {
  const { bots, job, editor, edit, select, perform, ready, context } = s;
  const profile = c.preferences.botProfile ?? defaultProfile;
  const bot = bots.find((b) => b.id === s.id);
  const Icon = bot && icons[bot.icon ?? bot.kind];
  const [scheduledOnly, setScheduledOnly] = useState(false);
  const scheduled = bots.filter((item) => item.schedule.mode !== 'manual');
  const filtering = scheduledOnly && scheduled.length > 0;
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
        icon: old?.icon,
        reasoning: old?.reasoning,
        effort: old?.effort,
        references: old?.references,
        enhanced: old?.enhanced,
        online: old?.online,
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
  const cloud = c.cloud.selected;
  function permission(automatic: boolean) {
    if (!cloud) return null;
    const id = cloud.selection.providerId;
    const label = automatic ? 'Allow automatic runs' : 'Allow manual runs';
    return (
      <button
        onClick={() =>
          confirm(
            label + '?',
            `All bots can send instructions, file contents, Knowledge excerpts and prior results to ${cloud.providerName} (${cloud.baseUrl}) for runs started with this provider. Changing models does not redirect an active run. API charges may apply. ` +
              (automatic
                ? 'Scheduled runs and report updates can start without another prompt, including pending work and newly added files.'
                : 'This covers previews, manual runs, retries and report requests. Automatic runs require separate permission.'),
            label,
            () =>
              c.savePreferences(
                automatic
                  ? {
                      cloudAutomaticBotNoticeSeen: {
                        ...c.preferences.cloudAutomaticBotNoticeSeen,
                        [id]: cloud.baseUrl,
                      },
                    }
                  : {
                      cloudBotNoticeSeen: {
                        ...c.preferences.cloudBotNoticeSeen,
                        [id]: cloud.baseUrl,
                      },
                    },
              ),
          )
        }
      >
        {label}
      </button>
    );
  }
  const gate = ready ? null : (
    <div className="bot-warning bot-tools">
      {cloud ? (
        !c.cloud.active ? (
          <>Activate the selected cloud model to run bots. {choose}</>
        ) : !s.compatible ? (
          <>
            Choose a cloud model with a verified context of at least {required}. {choose}
          </>
        ) : (
          <>
            Review file sharing with {cloud.providerName}. {permission(false)}
          </>
        )
      ) : s.loading ? (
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
            {profile.name} needs a {required} context. Your model is running with{' '}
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
  return (
    <div className="bots" ref={top} tabIndex={-1}>
      <div className="bot-wrap">
        {(editor || bot) && (
          <button className="bot-back" onClick={home}>
            <ArrowLeft size={16} /> {profile.name}
          </button>
        )}
        {cloud && ready && !s.automatic && (
          <div className="bot-tools bot-warning">
            Scheduled runs and automatic report updates need permission for {cloud.providerName}.{' '}
            {permission(true)}
          </div>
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
          <BotEditor controller={c} state={s} editor={editor} gate={gate} />
        ) : bot ? (
          <>
            <div className="bot-heading">
              <div>
                <h1 className="assistant-heading">
                  {Icon && <Icon aria-hidden="true" size={26} />}
                  {bot.name}
                </h1>
                <p>{bot.task}</p>
              </div>
              {management(bot)}
            </div>
            <div className="bot-overview">
              <div className="bot-meta">
                {bot.model && <span>Last analysis · {bot.model}</span>}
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
                  {bot.next > Date.now() &&
                    bot.schedule.mode !== 'manual' &&
                    ' · Next run ' + new Date(bot.next).toLocaleString()}
                </span>
              </div>
              {controls(bot)}
            </div>
            {gate}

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
            <KnowledgeSummary bot={bot} state={s} />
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
              <AssistantProfile controller={c} />
              <div className="bot-tools">
                {cloud && s.allowed && (
                  <button
                    disabled={!!job}
                    onClick={() =>
                      confirm(
                        'Revoke bot access?',
                        `All bots will need permission again before sending data to ${cloud.providerName} (${cloud.baseUrl}). This includes scheduled runs. Chat permissions stay unchanged.`,
                        'Revoke access',
                        () => {
                          const manual = { ...c.preferences.cloudBotNoticeSeen };
                          const automatic = { ...c.preferences.cloudAutomaticBotNoticeSeen };
                          delete manual[cloud.selection.providerId];
                          delete automatic[cloud.selection.providerId];
                          return c.savePreferences({
                            cloudBotNoticeSeen: manual,
                            cloudAutomaticBotNoticeSeen: automatic,
                          });
                        },
                      )
                    }
                  >
                    Revoke bot access
                  </button>
                )}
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
                  {cloud
                    ? s.blockedLabel
                    : s.overview.waiting.length === 1
                      ? '1 bot needs a local model'
                      : s.overview.waiting.length + ' bots need a local model'}
                </strong>
                {s.overview.attention.some((card) => card.blocked && card.scheduled) && (
                  <p>
                    Pending scheduled runs start automatically when a compatible model is ready and
                    authorized.
                  </p>
                )}
                {s.overview.attention.some((card) => card.blocked && card.needsRun) && (
                  <p>Once the model is ready, choose the action on each bot to continue.</p>
                )}
                {gate}
              </div>
            )}
            {scheduled.length > 0 && (
              <div className="bot-tools" role="group" aria-label="Show bots">
                <button aria-pressed={!filtering} onClick={() => setScheduledOnly(false)}>
                  All bots · {bots.length}
                </button>
                <button aria-pressed={filtering} onClick={() => setScheduledOnly(true)}>
                  Scheduled · {scheduled.length}
                </button>
              </div>
            )}
            {[s.overview.attention, s.overview.others]
              .map((cards) =>
                filtering ? cards.filter((card) => card.bot.schedule.mode !== 'manual') : cards,
              )
              .map(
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
                      <div className="saved-bots">
                        {cards.map((card) => (
                          <SavedBot
                            key={card.bot.id}
                            card={card}
                            state={s}
                            controls={controls}
                            management={management}
                          />
                        ))}
                      </div>
                    </section>
                  ),
              )}
            <details className="bot-templates" open={!bots.length}>
              <summary>Templates</summary>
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
            </details>
          </>
        )}
      </div>
    </div>
  );
}
