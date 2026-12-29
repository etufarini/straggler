import { RenameGroup } from './RenameGroup';
import Select from '../../components/Select';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, Network, List, Unlink, Undo2 } from 'lucide-react';
import { botService } from '../../services/desktop';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { Conversation } from '../../domain/types';
import { describe, resultFields, resultStatus, type Bot, type Row } from './domain';

import { unreadReview } from './attention';
import { ResultActions } from './ResultActions';
import { Overview } from './Overview';
import { exportOverview, markdownResults } from './markdown';
import { Review, type SaveReview } from './Review';
import { FileDetails } from './FileDetails';
import { fileLabels, fileParts } from './fileNames';
import { ResultTable, useTableScroll } from './ResultTable';
import { clusters, connectionsFor, rowTags, tagKey, coverage, partition } from './network';
import { BotNetwork, type NetworkMemory } from './BotNetwork';

type Props = {
  running: boolean;
  refreshing: boolean;
  rebuilding: boolean;
  review: boolean;
  canRetry: boolean;
  bot: Bot;
  controller: WorkspaceController;
  perform: (work: () => Promise<unknown>) => Promise<void>;
};
export default function Results({
  bot: b,
  controller: c,
  perform,
  running,
  refreshing,
  rebuilding,
  review,
  canRetry,
}: Props) {
  const [query, search] = useState('');
  // Freeze the review queue on entry so opening a result keeps it visible.
  const [reviewIds, setReviewIds] = useState(() =>
    review ? new Set(b.rows.filter(unreadReview).map((r) => r.id)) : null,
  );
  const reviewList = reviewIds !== null;
  const [group, setGroup] = useState('');
  const [scope, focus] = useState<'Unconnected' | 'Untagged' | [string, string]>();
  function enter(name: string) {
    focus(undefined);
    setGroup(name);
  }
  const [file, select] = useState('');
  const [editResult, setEditResult] = useState(false);
  const [detailsHidden, setDetailsHidden] = useState(false);
  const [lastHidden, setLastHidden] = useState<[string, string]>();
  const [expanded, expand] = useState(false);
  const [original, show] = useState('');
  const [notice, notify] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = b.rows.find((r) => r.id === file);
  const [status, filterStatus] = useState<ReturnType<typeof resultStatus> | ''>(
    review ? 'Needs review' : '',
  );
  const fields = resultFields(b.kind);
  const filtered = b.rows.filter(
    (r) =>
      (!reviewIds || reviewIds.has(r.id)) &&
      (!status || resultStatus(r) === status) &&
      describe(r).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const groups = clusters(filtered);
  const active = groups.find((g) => g.name === group);
  const allGroups = clusters(b.rows);
  const linked = coverage(b.rows, b.hidden);
  const buckets = partition(filtered, linked);
  const graphAvailable = linked.size > 0;
  const reportVisible = !running && !reviewList && (!b.view || b.view === 'Overview');
  const subset =
    typeof scope === 'string'
      ? buckets[scope]
      : scope
        ? filtered.filter((r) => {
            const tags = rowTags(r);
            return scope.every((name) => tags.has(tagKey(name)));
          })
        : undefined;
  const scopeName = typeof scope === 'string' ? scope : scope?.join(' ∩ ');
  const graph =
    !(reviewList && status === 'Needs review') &&
    !reportVisible &&
    graphAvailable &&
    (b.view && b.view !== 'Overview'
      ? b.view === 'Graph'
      : !['invoice', 'contract'].includes(b.kind));
  const mapVisible = graph && !subset && (!!active || buckets.connected.length > 0);
  // A file selected in All tags needs a branch in Graph, without narrowing List.
  const branch =
    active?.name ??
    (selected && linked.has(selected.id)
      ? groups.find((g) => g.files.includes(selected))?.name
      : undefined);
  const rows = subset ?? active?.files ?? filtered;
  const id = b.id;
  const saveReview: SaveReview | undefined =
    running || b.stale
      ? undefined
      : (targets, change, saved) => {
          const files = targets.map(({ id, version }) => ({ id, version }));
          const apply = () =>
            perform(async () => {
              await botService.request({ action: 'review', id, files, change });
              saved?.();
              notify(change.type === 'reset' ? 'Original restored' : 'Changes saved');
            });
          if (change.type === 'reset') {
            c.setConfirmation({
              title: 'Restore original results?',
              text:
                files.length === 1
                  ? 'Discard manual changes to this result and restore the latest model output.'
                  : `Discard manual changes to all ${files.length} selected results and restore the latest model output.`,
              destructive: true,
              actionLabel: 'Restore original',
              action: apply,
            });
          } else void apply();
        };
  const selectedTags = selected && rowTags(selected);
  const hiddenIds = new Set(b.hidden.filter((pair) => pair.includes(file)).flat());
  hiddenIds.delete(file);
  const connections = selected ? connectionsFor(selected, b.rows, hiddenIds) : [];
  const hidden = b.rows.filter((r) => hiddenIds.has(r.id));
  const undoTarget =
    lastHidden?.[0] === file ? hidden.find((r) => r.id === lastHidden[1]) : undefined;
  const names = fileLabels([...connections.map(({ row }) => row), ...hidden]);
  function restore(other: string) {
    void perform(async () => {
      await botService.request({ action: 'restore', id, pair: [file, other] });
      if (undoTarget?.id === other) setLastHidden(undefined);
    });
  }
  function restoreAll() {
    c.setConfirmation({
      title: 'Restore all connections?',
      text: 'Clear every hidden connection in this bot, including those outside the current filters. Files that still share a tag will be linked again.',
      actionLabel: 'Restore all',
      action: () =>
        perform(async () => {
          await botService.request({ action: 'restoreAll', id });
          setLastHidden(undefined);
        }),
    });
  }
  function open(r: Row, edit = false) {
    if (edit || file !== r.id) setEditResult(edit);
    setLastHidden(undefined);
    expand(false);
    setDetailsHidden(false);
    select(r.id);
    if (!filtered.includes(r)) {
      search('');
      filterStatus('');
    }
    if (!subset?.includes(r) && (graph || active || scope) && !active?.files.includes(r))
      enter(allGroups.find((g) => g.files.includes(r))?.name || '');
    if (r.badge || unreadReview(r))
      void perform(() => botService.request({ action: 'seen', id, file: r.id }));
  }
  function view(graph: boolean) {
    setReviewIds(null);
    setDetailsHidden(false);
    if (graph && scope) focus(undefined);
    void perform(() => botService.request({ action: 'view', id, graph }));
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented || c.confirmation || dialog.current?.open)
        return;
      if (e.target instanceof Element && e.target.closest('details[open]')) {
        e.target.closest('details')?.removeAttribute('open');
        return;
      }
      if (file) select('');
      else enter('');
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [file, c.confirmation]);
  const undoButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (undoTarget) undoButton.current?.focus({ preventScroll: true });
  }, [undoTarget?.id]);
  const networkMemory = useRef<NetworkMemory>({});
  const tableScroll = useTableScroll(
    JSON.stringify([status, query, group, scope]),
    file,
    mapVisible,
    reportVisible,
  );
  if (!b.rows.length && rebuilding)
    return <p role="status">Rebuilding results. Waiting for the first file…</p>;
  if (!b.rows.length && running) return null;
  if (!b.rows.length)
    return <p>{b.last ? 'No files found.' : 'Run this bot to see results here.'}</p>;
  function merge(from: string, into: string) {
    c.setConfirmation({
      title: 'Merge tags?',
      text: `Replace “${from}” with “${into}” in this bot’s results and future runs. Existing notes will stay unchanged. This merge cannot be undone.`,
      actionLabel: 'Merge tags',
      destructive: true,
      action: () =>
        perform(async () => {
          await botService.request({ action: 'mergeTags', id, from, into });
          notify('Tags saved');
          if (!reportVisible) enter(into);
        }),
    });
  }
  function output(items: Row[], report = false) {
    return (
      <div className="bot-tools">
        <button
          onClick={() =>
            void perform(async () => {
              await navigator.clipboard.writeText(
                report ? exportOverview(b, false) : items.map(describe).join('\n\n'),
              );
              notify('Copied');
            })
          }
        >
          Copy
        </button>
        <button
          disabled={!items.length}
          onClick={() =>
            void perform(async () => {
              if (
                await botService.save(
                  report ? exportOverview(b, true) : markdownResults(b, items),
                  false,
                  true,
                )
              )
                notify('Markdown saved');
            })
          }
        >
          Export Markdown
        </button>
      </div>
    );
  }
  const overview = (
    <section>
      <div className="bot-counts" role="group" aria-label="Filter results by status">
        {(['', 'Done', 'Reviewed', 'Needs review', 'Failed', 'Skipped', 'Excluded'] as const)
          .filter(
            (value) =>
              !['Failed', 'Reviewed', 'Excluded'].includes(value) ||
              status === value ||
              b.rows.some((r) => resultStatus(r) === value),
          )
          .map((value) => (
            <button
              key={value}
              aria-pressed={status === value}
              onClick={() => {
                if (
                  reportVisible ||
                  reviewList ||
                  (mapVisible &&
                    (value === 'Needs review' || value === 'Failed' || value === 'Excluded'))
                )
                  view(false);
                filterStatus(value);
                enter('');
                select('');
              }}
            >
              {value || 'All files'}{' '}
              <strong>
                {value ? b.rows.filter((r) => resultStatus(r) === value).length : b.rows.length}
              </strong>
            </button>
          ))}
        <span>
          {rebuilding
            ? 'Rebuilding results as files finish'
            : running
              ? 'Showing saved results as files finish'
              : b.issue
                ? ''
                : b.changes}
        </span>
      </div>
      {!running && (refreshing || b.report?.queued) && (
        <p role="status">
          {b.report?.queued
            ? 'The report will update automatically when a local model is available.'
            : 'Updating the report from saved results…'}
        </p>
      )}
      {!running && (
        <ResultActions
          bot={b}
          canRetry={canRetry}
          merge={merge}
          retry={() => void perform(() => botService.request({ action: 'retry', id }))}
          review={
            reviewList
              ? undefined
              : () => {
                  search('');
                  enter('');
                  select('');
                  setReviewIds(new Set(b.rows.filter(unreadReview).map((r) => r.id)));
                  filterStatus('Needs review');
                }
          }
          decide={(pair, restore) =>
            void perform(() => botService.request({ action: 'suggestion', id, pair, restore }))
          }
        />
      )}
    </section>
  );
  const explorer = (
    <>
      {!graphAvailable && (
        <p>Graph needs at least two files with a shared tag. Showing the list.</p>
      )}
      {graphAvailable && !active && !scope && (
        <>
          <p className="network-coverage">
            {buckets.connected.length} connected · {buckets.Unconnected.length} unconnected ·{' '}
            {buckets.Untagged.length} untagged · {buckets.excluded.length} excluded from graph
          </p>
          {!buckets.connected.length && rows.length > 0 && (
            <p>No connected files in this selection. Showing the list.</p>
          )}
        </>
      )}
      {(graphAvailable || b.hidden.length > 0 || active || selected || scope) && (
        <nav className="bot-tools bot-path" aria-label="Results path">
          <button
            onClick={() => {
              enter('');
              select('');
            }}
          >
            All tags
          </button>
          {active && (
            <>
              {' '}
              / <button onClick={() => select('')}>{active.name}</button>
            </>
          )}
          {scopeName && (
            <>
              {' '}
              /{' '}
              <button onClick={() => select('')}>
                {scopeName} · {rows.length}
              </button>
            </>
          )}
          {selected && (
            <>
              {' '}
              / <span title={selected.name}>{fileParts(selected.name).name}</span>
            </>
          )}
          {b.hidden.length > 0 && (
            <button
              className="bot-restore-all"
              aria-label="Restore all connections"
              title="Restore all connections"
              onClick={restoreAll}
            >
              <Undo2 size={15} />
              <span>Restore all connections</span>
            </button>
          )}
        </nav>
      )}
      <div className="bot-explore">
        <div className="bot-data">
          {!rows.length ? (
            <p>No matching files</p>
          ) : mapVisible ? (
            <BotNetwork
              memory={networkMemory}
              rows={active ? filtered.filter((r) => r.status !== 'Excluded') : buckets.connected}
              buckets={buckets}
              explore={(next) => {
                select('');
                setGroup('');
                focus(next);
              }}
              filterKey={JSON.stringify([status, query])}
              active={branch}
              selected={selected}
              showDetails={selected && detailsHidden ? () => setDetailsHidden(false) : undefined}
              connections={connections}
              open={open}
              enter={(name) => {
                enter(name);
                select('');
              }}
            />
          ) : (
            <ResultTable
              rows={rows}
              file={file}
              fields={fields}
              open={open}
              active={active?.name}
              saveReview={saveReview}
              privacy={b.kind === 'privacy'}
              tags={allGroups.map((g) => g.name)}
              markRead={
                status === 'Needs review' && !running && !b.stale
                  ? (files) =>
                      void perform(() => botService.request({ action: 'readReviews', id, files }))
                  : undefined
              }
              {...tableScroll}
              onTag={(tag) => {
                const name = groups.find((g) => tagKey(g.name) === tagKey(tag))?.name;
                enter(name && name !== active?.name ? name : '');
                select('');
              }}
            />
          )}
        </div>
        {selected && selectedTags && !(mapVisible && detailsHidden) && (
          <aside key={file} className="bot-file-panel" aria-label="File details">
            <div className="bot-detail">
              <FileDetails
                selected={selected}
                close={() => {
                  if (mapVisible) setDetailsHidden(true);
                  else select('');
                }}
                copyPath={() =>
                  void perform(async () => {
                    await navigator.clipboard.writeText(selected.name);
                    notify('Path copied');
                  })
                }
              >
                <Review
                  key={selected.version + (editResult ? '-edit' : '-view')}
                  startEditing={editResult}
                  setEditing={setEditResult}
                  row={selected}
                  bot={b}
                  save={saveReview}
                  options={allGroups.map((g) => g.name)}
                />
              </FileDetails>
              {hidden.length > 0 && (
                <details className="bot-hidden">
                  <summary>Hidden connections · {hidden.length}</summary>
                  {hidden.map((r) => (
                    <div key={r.id}>
                      <span title={r.name}>
                        {names.get(r.id)}
                        {!r.groups.some((tag) => selectedTags.has(tagKey(tag))) && (
                          <small>No shared tag right now</small>
                        )}
                      </span>
                      <button
                        aria-label={'Restore connection to ' + r.name}
                        onClick={() => restore(r.id)}
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </details>
              )}
              <h3>
                Connected to <span>{connections.length}</span>
              </h3>
              {!connections.length && <p>No connections</p>}
              {(expanded ? connections : connections.slice(0, 5)).map(({ row: r, shared }) => (
                <div key={r.id} className="bot-connection">
                  <button
                    title={r.name}
                    aria-label={r.name + ' · Both in ' + shared[0]}
                    onClick={() => open(r)}
                  >
                    <span>{names.get(r.id)}</span>
                    <small>Both in {shared.join(' · ')}</small>
                  </button>
                  <button
                    title="Hide connection"
                    aria-label={'Hide connection to ' + r.name}
                    onClick={() =>
                      void perform(async () => {
                        const pair: [string, string] = [file, r.id];
                        await botService.request({ action: 'hide', id, pair });
                        setLastHidden(pair);
                      })
                    }
                  >
                    <Unlink size={15} />
                  </button>
                </div>
              ))}
              {connections.length > 5 && (
                <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
                  {expanded
                    ? 'Show fewer connections'
                    : 'Show all ' + connections.length + ' connections'}
                </button>
              )}
              <div className="bot-tools">
                <button
                  onClick={() =>
                    void perform(async () => {
                      show(await botService.request<string>({ action: 'open', id, file }));
                      dialog.current?.showModal();
                    })
                  }
                >
                  Open file
                </button>
                <button
                  disabled={c.generating || c.editingBusy || !!c.cloud.active}
                  onClick={() =>
                    void perform(async () => {
                      const chat = await botService.request<Conversation>({
                        action: 'chat',
                        id,
                        file,
                      });
                      c.acceptStoredConversation(chat);
                      c.openChat(chat);
                    })
                  }
                >
                  Ask in chat
                </button>
              </div>
              {c.cloud.active && <small>Switch to a local model for chat.</small>}
              {output([selected])}
            </div>
            {undoTarget && (
              <div className="bot-undo">
                <span role="status" title={undoTarget.name}>
                  Connection hidden · {names.get(undoTarget.id)}
                </span>
                <button ref={undoButton} onClick={() => restore(undoTarget.id)}>
                  <Undo2 size={15} /> Undo
                </button>
              </div>
            )}
          </aside>
        )}
      </div>
    </>
  );
  const workspace = (
    <div className={reportVisible ? 'bot-overview-workspace' : 'bot-workspace'}>
      <div className="bot-tools bot-filters">
        {!reportVisible && (
          <>
            <input
              type="search"
              aria-label="Search files and results"
              placeholder="Search files and results…"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {groups.length > 0 && (
              <Select
                aria-label="Filter by tag"
                value={active?.name ?? ''}
                searchPlaceholder="Find a tag"
                onChange={(name) => {
                  enter(name);
                  select('');
                }}
                options={[
                  { value: '', label: 'All tags' },
                  ...groups.map((g) => ({ value: g.name, label: g.name + ' · ' + g.files.length })),
                ]}
              />
            )}
            {active && b.kind !== 'privacy' && !running && !b.stale && (
              <RenameGroup
                key={active.name}
                bot={b}
                name={active.name}
                rename={async (into, count) => {
                  await botService.request({
                    action: 'renameGroup',
                    id,
                    from: active.name,
                    into,
                    count,
                  });
                  await perform(async () => {
                    enter(into);
                    notify('Group renamed');
                  });
                }}
              />
            )}
            {active && b.kind !== 'privacy' && allGroups.length > 1 && (
              <Select
                aria-label="Merge selected tag into"
                disabled={running}
                value=""
                searchPlaceholder="Find a tag"
                onChange={(into) => merge(active.name, into)}
                options={[
                  { value: '', label: 'Merge tag into…', disabled: true },
                  ...allGroups
                    .filter((g) => g.name !== active.name)
                    .map((g) => ({ value: g.name, label: g.name })),
                ]}
              />
            )}
          </>
        )}
        <div className="bot-switch">
          <button
            aria-pressed={reportVisible}
            disabled={running}
            onClick={() => {
              setReviewIds(null);
              void perform(() => botService.request({ action: 'overview', id }));
            }}
          >
            <BookOpen size={16} /> Overview
          </button>
          <button
            aria-pressed={!!mapVisible}
            disabled={!graphAvailable}
            title={graphAvailable ? 'Graph' : 'Requires files with a shared group'}
            onClick={() => view(true)}
          >
            <Network size={16} /> Graph
          </button>
          <button aria-pressed={!reportVisible && !mapVisible} onClick={() => view(false)}>
            <List size={16} /> List
          </button>
        </div>
        {output(reportVisible ? b.rows : rows, reportVisible)}
        <span role="status">{notice}</span>
      </div>
      {reportVisible ? (
        <Overview
          bot={b}
          isolated={b.rows.filter(
            (r) =>
              !linked.has(r.id) && r.status !== 'Skipped' && r.status !== 'Excluded' && !r.failure,
          )}
          canRun={canRetry}
          refreshing={refreshing}
          refresh={() => void perform(() => botService.request({ action: 'summarize', id }))}
          open={(r) => {
            filterStatus('');
            search('');
            enter('');
            open(r);
            view(false);
          }}
          graph={(topic) => {
            search('');
            filterStatus('');
            enter(topic);
            select('');
            view(true);
          }}
        />
      ) : (
        explorer
      )}
      <dialog ref={dialog} aria-label="Original file" onClose={() => show('')}>
        <button onClick={() => dialog.current?.close()}>Close</button>
        {b.kind === 'privacy' && <p>Masked text · Some information may be missed.</p>}
        <pre>{original}</pre>
      </dialog>
    </div>
  );
  return (
    <>
      {overview}
      {workspace}
    </>
  );
}
