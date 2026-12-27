import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookOpen, Network, List, X, FileText, Copy, Unlink, Undo2 } from 'lucide-react';
import { botService } from '../../services/desktop';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { Conversation } from '../../domain/types';
import { describe, resultFields, summary, type Bot, type Row } from './domain';

import { unreadReview } from './attention';
import { Overview } from './Overview';
import { exportOverview, markdownResults } from './markdown';
import { fileParts, fileLabels } from './fileNames';
import { coverage, partition } from './network';
import { BotNetwork, type NetworkMemory } from './BotNetwork';

type Group = { name: string; files: Row[] };
function topics(r: Row) {
  return r.groups.map((g) => g.toLowerCase());
}
export function connection(bot: Bot, a: Row, b: Row) {
  if (a.id === b.id || bot.hidden.some((pair) => pair.includes(a.id) && pair.includes(b.id)))
    return '';
  return a.groups.find((g) => topics(b).includes(g.toLowerCase())) || '';
}
function clusters(rows: Row[]) {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    for (const name of row.groups) {
      if (!name) continue;
      const key = name.toLowerCase();
      if (!groups.has(key)) groups.set(key, { name, files: [] });
      groups.get(key)!.files.push(row);
    }
  }
  return [...groups.values()];
}
type Props = {
  running: boolean;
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
  rebuilding,
  review,
  canRetry,
}: Props) {
  const [query, search] = useState('');
  const [reviewList, setReviewList] = useState(review);
  const [group, setGroup] = useState('');
  const [scope, focus] = useState<'Unconnected' | 'Untagged' | [string, string]>();
  function enter(name: string) {
    focus(undefined);
    setGroup(name);
  }
  const [file, select] = useState('');
  const [detailsHidden, setDetailsHidden] = useState(false);
  const [lastHidden, setLastHidden] = useState<[string, string]>();
  const [expanded, expand] = useState(false);
  const [original, show] = useState('');
  const [notice, notify] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = b.rows.find((r) => r.id === file);
  const [status, filterStatus] = useState<Row['status'] | ''>(review ? 'Needs review' : '');
  const fields = resultFields(b.kind);
  const filtered = b.rows.filter(
    (r) =>
      (!status || r.status === status) &&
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
        ? filtered.filter((r) => scope.every((name) => topics(r).includes(name.toLowerCase())))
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
  const connections = selected ? b.rows.filter((r) => connection(b, selected, r)) : [];
  if (selected) {
    const tags = new Set(topics(selected));
    const score = (r: Row) => topics(r).filter((tag) => tags.has(tag)).length;
    connections.sort((a, b) => score(b) - score(a));
  }
  const selectedPath = selected && fileParts(selected.name);
  const hiddenIds = new Set(b.hidden.filter((pair) => pair.includes(file)).flat());
  hiddenIds.delete(file);
  const hidden = b.rows.filter((r) => hiddenIds.has(r.id));
  const undoTarget =
    lastHidden?.[0] === file ? hidden.find((r) => r.id === lastHidden[1]) : undefined;
  const names = fileLabels([...connections, ...hidden]);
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
  function open(r: Row) {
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
    setReviewList(false);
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
  const list = useRef<HTMLDivElement>(null);
  const previousFile = useRef('');
  const position = useRef({ key: '', top: 0 });
  const listKey = JSON.stringify([status, query, group, scope]);
  useLayoutEffect(() => {
    const previous = previousFile.current;
    previousFile.current = file;
    const panel = list.current;
    if (!panel) return;
    const saved = position.current;
    panel.scrollTop = saved.key === listKey ? saved.top : 0;
    const anchor = file || (saved.key === listKey ? previous : '');
    if (!anchor) return;
    const row = panel.querySelector<HTMLElement>('tr[data-file="' + CSS.escape(anchor) + '"]');
    if (!row) return;
    function revealRow(panel: HTMLElement, row: HTMLElement) {
      // Scroll only the data panel. scrollIntoView can move the enclosing workspace.
      const bounds = panel.getBoundingClientRect();
      const rect = row.getBoundingClientRect();
      const bottom = Math.min(bounds.bottom, window.innerHeight);
      const top = bounds.top + (panel.querySelector('thead')?.getBoundingClientRect().height ?? 0);
      if (rect.top < top || rect.height > bottom - top) panel.scrollTop += rect.top - top;
      else if (rect.bottom > bottom) panel.scrollTop += rect.bottom - bottom;
    }
    revealRow(panel, row);
    if (!file) return;
    const observer = new ResizeObserver(() => revealRow(panel, row));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [mapVisible, listKey, file]);
  if (!b.rows.length && rebuilding)
    return <p role="status">Rebuilding results. Waiting for the first file…</p>;
  if (!b.rows.length && running) return null;
  if (!b.rows.length)
    return <p>{b.last ? 'No files found.' : 'Run this bot to see results here.'}</p>;
  const failures = new Map<string, number>();
  for (const r of b.rows)
    if (r.failure) failures.set(r.failure, (failures.get(r.failure) ?? 0) + 1);
  function merge(from: string, into: string) {
    c.setConfirmation({
      title: 'Merge tags?',
      text: `Replace “${from}” with “${into}” in this bot’s results and future runs. Existing notes will stay unchanged. This merge cannot be undone.`,
      actionLabel: 'Merge tags',
      destructive: true,
      action: () =>
        perform(async () => {
          await botService.request({ action: 'mergeTags', id, from, into });
          enter(into);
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
      <div className="bot-counts" role="group" aria-label={summary(b.rows)}>
        {(['', 'Done', 'Needs review', 'Skipped'] as const).map((value) => (
          <button
            key={value}
            aria-pressed={status === value}
            onClick={() => {
              if (reportVisible) view(false);
              else setReviewList(false);
              filterStatus(value);
              enter('');
              select('');
            }}
          >
            {value || 'All files'}{' '}
            <strong>
              {value ? b.rows.filter((r) => r.status === value).length : b.rows.length}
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
      {!running && failures.size > 0 && (
        <div className="bot-tools">
          <details>
            <summary>
              Analysis failed or incomplete · {b.rows.filter((r) => r.failure).length}
            </summary>
            <ul>
              {[...failures].map(([reason, n]) => (
                <li key={reason}>
                  {n} · {reason}
                </li>
              ))}
            </ul>
          </details>
          {!b.stale && (
            <button
              disabled={!canRetry}
              onClick={() => void perform(() => botService.request({ action: 'retry', id }))}
            >
              Retry failed files
            </button>
          )}
        </div>
      )}
      {!running && !!b.suggestions?.length && (
        <details>
          <summary>Possible synonyms · {b.suggestions.length}</summary>
          <p>Review these suggestions before combining tags. Related topics can stay separate.</p>
          {b.suggestions.map(([from, into]) => (
            <div key={from} className="bot-tools">
              <span>
                {from} → {into}
              </span>
              <button onClick={() => merge(from, into)}>Review merge</button>
            </div>
          ))}
        </details>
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
              / <span title={selected.name}>{selectedPath?.name}</span>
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
              rows={active ? filtered : buckets.connected}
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
            <div
              className="bot-list"
              ref={list}
              onScroll={(e) => {
                position.current = { key: listKey, top: e.currentTarget.scrollTop };
              }}
            >
              <table>
                <colgroup>
                  <col style={{ width: '20%' }} />
                  <col className="bot-status-column" />
                  <col style={{ width: '22%' }} />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    {['Files', 'Status', 'Tags', 'Results'].map((k, i) => (
                      <th scope="col" key={i}>
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} data-file={r.id} aria-selected={file === r.id}>
                      <td>
                        <button
                          className="bot-filename"
                          title={r.name}
                          aria-label={[r.name, r.badge].filter(Boolean).join(' ')}
                          onClick={() => open(r)}
                        >
                          {fileParts(r.name).name} {r.badge}
                          {fileParts(r.name).folder && <small>{fileParts(r.name).folder}</small>}
                        </button>
                      </td>
                      <td>
                        <span className="bot-status" data-status={r.status}>
                          {r.status}
                        </span>
                        {r.reviewSeen && r.status === 'Needs review' && <small>Viewed</small>}
                      </td>
                      <td>
                        <div className="bot-tags">
                          {r.groups.length
                            ? r.groups.map((tag) => (
                                <button
                                  key={tag}
                                  aria-pressed={active?.name.toLowerCase() === tag.toLowerCase()}
                                  onClick={() => {
                                    const name = groups.find(
                                      (g) => g.name.toLowerCase() === tag.toLowerCase(),
                                    )?.name;
                                    enter(name && name !== active?.name ? name : '');
                                    select('');
                                  }}
                                >
                                  {tag}
                                </button>
                              ))
                            : '—'}
                        </div>
                      </td>
                      <td>
                        {r.status !== 'Skipped' &&
                          fields.map((key) => (
                            <div key={key}>
                              <strong>{key}</strong> {r.values[key] || '—'}
                            </div>
                          ))}
                        {r.reason && <div className="bot-reason">{r.reason}</div>}
                        <span className="bot-text">{r.answer}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {selected && selectedPath && !(mapVisible && detailsHidden) && (
          <aside key={file} className="bot-file-panel" aria-label="File details">
            <div className="bot-detail">
              <div className="bot-detail-heading">
                <FileText size={18} aria-hidden="true" />
                <h3>{selectedPath.name}</h3>
                <button
                  aria-label="Close file detail"
                  onClick={() => {
                    if (mapVisible) setDetailsHidden(true);
                    else select('');
                  }}
                >
                  <X size={15} />
                </button>
              </div>
              {selectedPath.folder && (
                <div className="bot-folder">
                  <span title={selected.name}>{selectedPath.folder}</span>
                  <button
                    title="Copy relative path"
                    aria-label="Copy relative path"
                    onClick={() =>
                      void perform(async () => {
                        await navigator.clipboard.writeText(selected.name);
                        notify('Path copied');
                      })
                    }
                  >
                    <Copy size={14} />
                  </button>
                </div>
              )}
              <p>
                <span className="bot-status" data-status={selected.status}>
                  {selected.status}
                </span>
              </p>
              {selected.reason && <p className="bot-reason">{selected.reason}</p>}
              {selected.answer && (
                <>
                  <strong>Result</strong>
                  <p>{selected.answer}</p>
                </>
              )}
              {Object.entries(selected.values).map(([k, v]) => (
                <p key={k}>
                  {k} · {v}
                </p>
              ))}
              {selected.quote && (
                <>
                  <strong>Original passage</strong>
                  <blockquote>{selected.quote}</blockquote>
                  <small>{selected.location}</small>
                </>
              )}
              {selected.groups.length > 0 && (
                <div className="bot-tags detail-tags">
                  {selected.groups.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
              )}
              {hidden.length > 0 && (
                <details className="bot-hidden">
                  <summary>Hidden connections · {hidden.length}</summary>
                  {hidden.map((r) => (
                    <div key={r.id}>
                      <span title={r.name}>
                        {names.get(r.id)}
                        {!r.groups.some((tag) => topics(selected).includes(tag.toLowerCase())) && (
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
              {(expanded ? connections : connections.slice(0, 5)).map((r) => (
                <div key={r.id} className="bot-connection">
                  <button
                    title={r.name}
                    aria-label={r.name + ' · Both in ' + connection(b, selected, r)}
                    onClick={() => open(r)}
                  >
                    <span>{names.get(r.id)}</span>
                    <small>
                      Both in{' '}
                      {selected.groups
                        .filter((tag) => topics(r).includes(tag.toLowerCase()))
                        .join(' · ')}
                    </small>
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
              <select
                aria-label="Filter by tag"
                value={active?.name ?? ''}
                onChange={(e) => {
                  enter(e.target.value);
                  select('');
                }}
              >
                <option value="">All tags</option>
                {groups.map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.name} · {g.files.length}
                  </option>
                ))}
              </select>
            )}
            {active && b.kind !== 'privacy' && allGroups.length > 1 && (
              <select
                aria-label="Merge selected tag into"
                disabled={running}
                value=""
                onChange={(event) => {
                  const into = event.target.value;
                  const from = active.name;
                  if (!into) return;
                  merge(from, into);
                }}
              >
                <option value="">Merge tag into…</option>
                {allGroups
                  .filter((g) => g.name !== active.name)
                  .map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name}
                    </option>
                  ))}
              </select>
            )}
          </>
        )}
        <div className="bot-switch">
          <button
            aria-pressed={reportVisible}
            disabled={running}
            onClick={() => {
              setReviewList(false);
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
          isolated={b.rows.filter((r) => !linked.has(r.id) && r.status !== 'Skipped' && !r.failure)}
          canRun={canRetry}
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
