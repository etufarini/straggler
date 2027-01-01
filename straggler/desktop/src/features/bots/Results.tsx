import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, PanelsTopLeft, PanelLeft, Unlink, Undo2 } from 'lucide-react';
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
import { fileLabels } from './fileNames';
import { ResultTable, useTableScroll } from './ResultTable';
import { clusters, connectionsFor, rowTags, tagKey, coverage } from './network';
import { countLabel } from '../../domain/text';
import { Explore, ExploreSearch } from './Explore';
import { explore, type Category } from './topicSummary';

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
  const [topics, setTopics] = useState<string[]>([]);
  const [category, narrow] = useState<Category>();
  function enter(name: string) {
    narrow(undefined);
    setTopics(name ? [name] : []);
  }
  const [file, select] = useState('');
  const [editResult, setEditResult] = useState(false);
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
  const groupNames = clusters(b.rows).map((group) => group.name);
  const linked = coverage(b.rows, b.hidden);
  // Both legacy List and Graph preferences open the same workspace.
  const reportVisible = !running && !reviewList && (!b.view || b.view === 'Overview');
  const workspaceRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [panelOverride, setPanelOverride] = useState<boolean>();
  const [compactOpen, setCompactOpen] = useState(false);
  const hasResults = b.rows.length > 0;
  useLayoutEffect(() => {
    const element = workspaceRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasResults]);
  const compact = width < 720;
  const showTopics = compact ? compactOpen : (panelOverride ?? (!selected || width >= 1080));
  function toggleTopic(name: string) {
    const key = tagKey(name);
    setTopics((current) =>
      current.some((topic) => tagKey(topic) === key)
        ? current.filter((topic) => tagKey(topic) !== key)
        : [...current, name],
    );
    select('');
    setCompactOpen(false);
  }
  function replaceTopic(from: string, into: string) {
    setTopics((current) => {
      const renamed = current.map((name) => (tagKey(name) === tagKey(from) ? into : name));
      return [...new Map(renamed.map((name) => [tagKey(name), name])).values()];
    });
  }
  const summary = explore(filtered, topics, category, linked);
  const rows = topics.length || category ? summary.matches : filtered;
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
    setCompactOpen(false);
    if (edit || file !== r.id) setEditResult(edit);
    setLastHidden(undefined);
    expand(false);
    select(r.id);
    if (!filtered.includes(r)) {
      setReviewIds(null);
      search('');
      filterStatus('');
    }
    if (!rows.includes(r)) enter('');
    if (r.badge || unreadReview(r))
      void perform(() => botService.request({ action: 'seen', id, file: r.id }));
  }
  function showResults() {
    setReviewIds(null);
    void perform(() => botService.request({ action: 'view', id, graph: true }));
  }
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (
        e.key !== 'Escape' ||
        e.isComposing ||
        e.defaultPrevented ||
        c.confirmation ||
        dialog.current?.open
      )
        return;
      if (category && e.target instanceof Element && e.target.closest('.topic-coverage')) {
        narrow(undefined);
        return;
      }
      if (e.target instanceof Element && e.target.closest('details[open]')) {
        e.target.closest('details')?.removeAttribute('open');
        return;
      }
      if (reportVisible) return;
      if (file) select('');
      else if (category) narrow(undefined);
      else setTopics((current) => current.slice(0, -1));
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [file, reportVisible, category, c.confirmation]);
  const undoButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (undoTarget) undoButton.current?.focus({ preventScroll: true });
  }, [undoTarget?.id]);
  const tableScroll = useTableScroll(
    JSON.stringify([status, query, topics, category]),
    file,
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
          replaceTopic(from, into);
        }),
    });
  }
  function output(items: Row[], report = false) {
    return (
      <div className="bot-tools">
        <button
          disabled={!items.length}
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
      {!reportVisible && (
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
                  if (reviewList) showResults();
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
      )}
      {reportVisible && !b.issue && b.changes && <p>{b.changes}</p>}
      {!running && (refreshing || b.report?.queued) && (
        <p role="status">
          {b.report?.queued
            ? 'The report will update automatically when the selected model is available and authorized.'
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
      {(topics.length > 0 || category || b.hidden.length > 0) && (
        <div className="bot-tools bot-path" role="group" aria-label="Topic filters">
          {topics.map((name) => (
            <button
              key={tagKey(name)}
              aria-label={'Remove topic ' + name}
              onClick={() => toggleTopic(name)}
            >
              {name} ×
            </button>
          ))}
          {category && (
            <button
              onClick={() => {
                narrow(undefined);
                select('');
              }}
            >
              {category} ×
            </button>
          )}
          {(topics.length > 0 || category) && (
            <button
              onClick={() => {
                enter('');
                select('');
              }}
            >
              Clear topics
            </button>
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
        </div>
      )}
      <div className="bot-explore">
        {showTopics && (
          <Explore
            bot={b}
            summary={summary}
            groups={groupNames}
            topics={topics}
            category={category}
            toggle={toggleTopic}
            running={running}
            merge={merge}
            narrow={(value) => {
              narrow(value);
              select('');
              setCompactOpen(false);
            }}
            rename={async (from, into, count) => {
              await botService.request({ action: 'renameGroup', id, from, into, count });
              await perform(async () => {
                replaceTopic(from, into);
                notify('Group renamed');
              });
            }}
          />
        )}
        <div className="bot-data">
          {!rows.length ? (
            <p>No matching files</p>
          ) : (
            <ResultTable
              rows={rows}
              file={file}
              fields={fields}
              open={open}
              topics={topics}
              matchingTopics={
                new Set(
                  summary.options
                    .filter((option) => option.count > 0)
                    .map(({ name }) => tagKey(name)),
                )
              }
              saveReview={saveReview}
              privacy={b.kind === 'privacy'}
              tags={groupNames}
              markRead={
                status === 'Needs review' && !running && !b.stale
                  ? (files) =>
                      void perform(() => botService.request({ action: 'readReviews', id, files }))
                  : undefined
              }
              {...tableScroll}
              onTag={toggleTopic}
            />
          )}
        </div>
        {selected && selectedTags && (
          <aside key={file} className="bot-file-panel" aria-label="File details">
            <div className="bot-detail">
              <FileDetails
                selected={selected}
                close={() => select('')}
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
                  options={groupNames}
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
    <div ref={workspaceRef} className={reportVisible ? 'bot-overview-workspace' : 'bot-workspace'}>
      {!reportVisible && (
        <div className="bot-tools bot-filters">
          <button
            aria-expanded={showTopics}
            onClick={() => (compact ? setCompactOpen(!showTopics) : setPanelOverride(!showTopics))}
          >
            <PanelLeft size={16} /> Topics
          </button>
          <ExploreSearch
            label="Search files and results"
            value={query}
            search={(value) => {
              search(value);
              select('');
            }}
          />
          <strong role="status">{countLabel(rows.length, 'file')}</strong>
        </div>
      )}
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
            showResults();
          }}
          explore={(topic) => {
            search('');
            filterStatus('');
            enter(topic);
            select('');
            showResults();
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
      <div className="bot-tools bot-navigation">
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
            aria-pressed={!reportVisible}
            onClick={() => {
              if (reportVisible) showResults();
            }}
          >
            <PanelsTopLeft size={16} /> Explore
          </button>
        </div>
        {output(reportVisible ? b.rows : rows, reportVisible)}
      </div>
      {notice && <span role="status">{notice}</span>}
      {overview}
      {workspace}
    </>
  );
}
