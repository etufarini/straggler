import { BotIconPicker, icons } from './BotIcon';
import { SectionTabs } from '../../components/SectionTabs';
import { Knowledge } from './Knowledge';
import { ReasoningControl } from '../chat/ReasoningMenu';
import { resolveChatOptions } from '../../domain/chat';
import { useState, useEffect, type ReactNode } from 'react';
import { Pencil, Info, Folder, Paperclip } from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import { botService } from '../../services/desktop';
import { errorDetail } from '../../domain/errors';
import type { BotsState } from './useBots';
import { days, frequency, warning, type Schedule, type Draft, type Row } from './domain';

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

export function BotEditor({
  controller: c,
  state: s,
  editor,
  gate,
}: {
  controller: WorkspaceController;
  state: BotsState;
  editor: NonNullable<BotsState['editor']>;
  gate: ReactNode;
}) {
  const { bots, edit, select, perform, job } = s;
  const { draft: d, source, sample, attempted } = editor;
  const [choosingIcon, setChoosingIcon] = useState(false);
  const [picking, setPicking] = useState(false);
  const [trying, setTrying] = useState(false);
  const [changing, setChanging] = useState(false);
  const [samples, setSamples] = useState<{ key: string; name: string }[]>([]);
  const [sampleKey, chooseSample] = useState('');
  const [sampleError, setSampleError] = useState('');
  const sourceKey = editor.draft.source ?? null;
  const editingId = editor.draft.id ?? null;
  const kind = editor.draft.kind;
  const linked = !!editor.source;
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
  const old = bots.find((b) => b.id === d.id);
  function change(patch: Partial<Draft>) {
    edit({
      draft: { ...d, ...patch },
      source,
      attempted,
      sample:
        patch.online === undefined &&
        patch.references === undefined &&
        patch.task === undefined &&
        !('reasoning' in patch || 'effort' in patch)
          ? sample
          : undefined,
    });
  }
  function pick(directory: boolean, reference = false) {
    if (picking) return;
    setPicking(true);
    void perform(async () => {
      const picked = await botService.pick(directory);
      if (!picked) return;
      edit((current) => {
        if (!current || current.draft.id !== editingId) return current;
        const draft = current.draft;
        if (reference) {
          const references = [
            ...(draft.references ?? []),
            { key: picked.key, source: picked.reference ?? picked.source },
          ];
          return { ...current, sample: undefined, draft: { ...draft, references } };
        }
        return {
          source: picked.source,
          draft: {
            ...draft,
            source: picked.key,
            notes: false,
            schedule: directory ? draft.schedule : { mode: 'manual' },
          },
        };
      });
    }).finally(() => setPicking(false));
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
  const Icon = icons[d.icon ?? d.kind];
  return (
    <div className="bot-editor">
      <div className="bot-heading">
        <div className="assistant-heading">
          {d.kind === 'custom' ? (
            <button
              aria-label="Choose bot icon"
              title="Choose bot icon"
              aria-expanded={choosingIcon}
              onClick={() => setChoosingIcon(!choosingIcon)}
            >
              <Icon size={23} />
            </button>
          ) : (
            <Icon size={24} aria-hidden="true" />
          )}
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
        </div>
        <div className="bot-tools">
          <button
            className="primary-button"
            disabled={!d.name.trim() || !d.task.trim() || picking || trying}
            onClick={() =>
              old?.rows.length && d.source
                ? c.setConfirmation({
                    title: 'Replace source?',
                    text: 'Changing the source clears previous results. Original files and notes stay.',
                    actionLabel: 'Save bot',
                    action: save,
                    destructive: true,
                  })
                : void perform(save)
            }
          >
            Save bot
          </button>
        </div>
      </div>
      {choosingIcon && d.kind === 'custom' && (
        <BotIconPicker
          value={d.icon ?? 'custom'}
          choose={(icon) => {
            change({ icon });
            setChoosingIcon(false);
          }}
        />
      )}
      {trying && job && (
        <div role="status">
          Reading sample…{' '}
          <button
            onClick={() => void perform(() => botService.request({ action: 'stop', id: job.id }))}
          >
            Stop
          </button>
        </div>
      )}
      {d.online?.scheduled && <p>Online updates are allowed on scheduled runs.</p>}
      <SectionTabs
        label="Bot settings"
        sections={[
          {
            name: 'Overview',
            content: (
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
                <details>
                  <summary>Supported files and exclusions · 10 MiB per item</summary>
                  <p>
                    Text, code, PDF, Office, OpenDocument, RTF and EPUB up to 10 MiB per work item.
                    Images, scans without text and unsupported formats are skipped. Folder scans
                    exclude protected paths, links, Straggler notes and .local-delegation.json.
                  </p>
                </details>
                {d.kind === 'brain' && source?.folder && (
                  <label>
                    <input
                      type="checkbox"
                      checked={d.notes}
                      onChange={(e) => change({ notes: e.target.checked })}
                    />{' '}
                    Allow one note per file and an index in “Straggler notes”. Your edits are
                    preserved.
                  </label>
                )}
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
                    <button
                      disabled={trying || !!job || !sampleKey || !d.task.trim()}
                      onClick={test}
                    >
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
                      {!!sample.references?.length && (
                        <p>References · {sample.references.join(', ')}</p>
                      )}
                      <blockquote>{sample.quote}</blockquote>
                      {sample.location}
                    </article>
                  )}
                </div>
              </section>
            ),
          },
          {
            name: 'Knowledge',
            content: (
              <Knowledge
                search={c.webSearch}
                draft={d}
                change={change}
                pick={(folder) => pick(folder, true)}
                picking={picking}
              />
            ),
          },
          {
            name: 'Schedule',
            content: (
              <section>
                <h2>Run</h2>
                {source && !source.folder ? (
                  <p>Only when I choose. Attached files can only be run manually.</p>
                ) : source ? (
                  <Timing value={d.schedule} change={(schedule) => change({ schedule })} />
                ) : (
                  <p>Only when I choose. Choose a folder to schedule runs.</p>
                )}
              </section>
            ),
          },
          {
            name: 'Advanced',
            content: (
              <section>
                <h2>Reasoning</h2>
                <div className="bot-tools">
                  <ReasoningControl
                    saved={resolveChatOptions(
                      {
                        systemPrompt: null,
                        reasoning: d.reasoning ?? null,
                        effort: d.effort ?? null,
                      },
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
              </section>
            ),
          },
        ]}
      />
    </div>
  );
}
