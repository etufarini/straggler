import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Network, List, Star, X } from 'lucide-react';
import { botService } from '../../services/desktop';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { Conversation } from '../../domain/types';
import { describe, resultFields, summary, type Bot, type Row } from './domain';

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
function shared(a: Group, b: Group) {
  return a.files.some((r) => b.files.includes(r));
}
// Keep each group's slot while files stream in. Edges are built from membership,
// so two unrelated groups never require a pairwise scan of all their files.
function Galaxy({
  groups,
  slots,
  enter,
}: {
  groups: Group[];
  slots: Map<string, number>;
  enter: (name: string) => void;
}) {
  const members = new Map<string, number[]>();
  const edges = new Map<string, [number, number]>();
  const point = (slot: number) => ({
    x: slot % 2 ? '72%' : '28%',
    y: 115 + Math.floor(slot / 2) * 216 + (slot % 2) * 37,
  });
  for (const g of groups) {
    const slot = slots.get(g.name)!;
    for (const r of g.files) {
      const neighbors = members.get(r.id) ?? [];
      for (const other of neighbors) edges.set(`${other}-${slot}`, [other, slot]);
      neighbors.push(slot);
      members.set(r.id, neighbors);
    }
  }
  return (
    <div className="bot-map">
      <div
        style={{
          position: 'relative',
          minWidth: 455,
          height: Math.ceil(slots.size / 2) * 216 + 56,
        }}
      >
        <svg aria-hidden="true" width="100%" height="100%">
          {[...edges].map(([key, [i, j]]) => (
            <line
              key={key}
              x1={point(i).x}
              y1={point(i).y - 18}
              x2={point(j).x}
              y2={point(j).y - 18}
              stroke="var(--ui-chip-border)"
              strokeDasharray="4 4"
            />
          ))}
        </svg>
        {groups.map((g) => {
          const center = point(slots.get(g.name)!);
          return (
            <button
              className="bot-cluster"
              key={g.name}
              title={g.name}
              style={{ left: center.x, top: center.y }}
              onClick={() => enter(g.name)}
            >
              <svg width="176" height="110" aria-hidden="true">
                {g.files.map((r, j) => {
                  const angle = j * 2.39996;
                  const radius = 47 * Math.sqrt((j * 0.41421356237 + 0.12) % 1);
                  const x = 88 + radius * 1.52 * Math.cos(angle);
                  const y = 55 + radius * Math.sin(angle);
                  const size = g.files.length > 120 ? 1 : g.files.length > 25 ? 2 : 4;
                  return (
                    <g
                      key={r.id}
                      transform={`translate(${x},${y})`}
                      fill={j % 4 === 0 ? 'var(--star-m)' : 'var(--star-a)'}
                    >
                      <circle r={size * 2} opacity=".14" />
                      <path
                        transform={`scale(${size})`}
                        d="M0 -1.8 Q.22 -.22 1.65 0 Q.22 .22 0 1.8 Q-.22 .22 -1.65 0 Q-.22 -.22 0 -1.8"
                      />
                    </g>
                  );
                })}
              </svg>
              <strong>{g.name}</strong>
              {g.files.length} {g.files.length === 1 ? 'file' : 'files'}
            </button>
          );
        })}
      </div>
    </div>
  );
}
function Constellation({
  rows,
  file,
  connections,
  open,
}: {
  rows: Row[];
  file: string;
  connections: Row[];
  open: (row: Row) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<string[]>([]);
  useLayoutEffect(() => {
    const root = area.current!;
    const observer = new ResizeObserver(() => {
      const origin = root.getBoundingClientRect();
      const buttons = [...root.querySelectorAll('button')];
      function center(button: HTMLButtonElement) {
        const star = button.querySelector('svg')!.getBoundingClientRect();
        return [star.left - origin.left + star.width / 2, star.top - origin.top + star.height / 2];
      }
      const selected = buttons.find((btn) => btn.getAttribute('aria-pressed') === 'true');
      if (!selected) {
        setLines([]);
        return;
      }
      const [x, y] = center(selected);
      setLines(
        buttons
          .filter((btn) => btn.dataset.connected === 'true')
          .map((btn) => {
            const [u, v] = center(btn);
            return `M${x} ${y} Q${(x + u) / 2} ${(y + v) / 2 - 24} ${u} ${v}`;
          }),
      );
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [rows, file, connections]);
  const linked = new Set(connections.map((r) => r.id));
  return (
    <div className="bot-stars" ref={area}>
      <svg aria-hidden="true" className="bot-lines" width="100%" height="100%">
        {lines.map((line) => (
          <path
            key={line}
            d={line}
            stroke="var(--ui-chip-border)"
            fill="none"
            strokeDasharray="3 4"
          />
        ))}
      </svg>
      {rows.map((r) => (
        <button
          key={r.id}
          data-connected={linked.has(r.id)}
          aria-pressed={r.id === file}
          onClick={() => open(r)}
        >
          <Star size={16} fill="currentColor" />
          {r.name} {r.badge}
          {linked.has(r.id) && <small>Connected</small>}
          <small>{r.status}</small>
        </button>
      ))}
    </div>
  );
}
type Props = {
  running: boolean;
  bot: Bot;
  controller: WorkspaceController;
  perform: (work: () => Promise<unknown>) => Promise<void>;
};
export default function Results({ bot: b, controller: c, perform, running }: Props) {
  const [query, search] = useState('');
  const [group, enter] = useState('');
  const [file, select] = useState('');
  const [original, show] = useState('');
  const [notice, notify] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const selected = b.rows.find((r) => r.id === file);
  const [status, filterStatus] = useState<Row['status'] | ''>('');
  const fields = resultFields(b.kind);
  const filtered = b.rows.filter(
    (r) =>
      (!status || r.status === status) &&
      describe(r).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const groups = clusters(filtered);
  const active = groups.find((g) => g.name === group);
  const allGroups = clusters(b.rows);
  const graphAvailable = allGroups.some((g) => g.files.length > 1);
  const previous = useRef(new Map<string, number>());
  const slots = new Map(previous.current);
  for (const g of allGroups) if (!slots.has(g.name)) slots.set(g.name, slots.size);
  useLayoutEffect(() => {
    previous.current = slots;
  });
  const grouped = new Set(groups.flatMap((g) => g.files.map((r) => r.id)));

  const graph =
    graphAvailable && (b.view ? b.view === 'Graph' : !['invoice', 'contract'].includes(b.kind));
  const rows = active?.files ?? filtered;
  const id = b.id;
  const connections = selected ? b.rows.filter((r) => connection(b, selected, r)) : [];
  function open(r: Row) {
    select(r.id);
    if (!filtered.includes(r)) {
      search('');
      filterStatus('');
    }
    if ((graph || active) && !active?.files.includes(r))
      enter(allGroups.find((g) => g.files.includes(r))?.name || '');
    if (r.badge) void perform(() => botService.request({ action: 'seen', id, file: r.id }));
  }
  function view(graph: boolean) {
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
  if (!b.rows.length)
    return <p>{b.last ? 'No files found.' : 'Run this bot to see results here.'}</p>;
  const contents = rows.map(describe).join('\n\n');
  function output(text: string) {
    return (
      <div className="bot-tools">
        <button
          onClick={() =>
            void perform(async () => {
              await navigator.clipboard.writeText(text);
              notify('Copied');
            })
          }
        >
          Copy
        </button>
        <button
          onClick={() =>
            void perform(async () => {
              if (await botService.save(text, false)) notify('Saved');
            })
          }
        >
          Save results
        </button>
      </div>
    );
  }
  return (
    <section>
      <div className="bot-counts" role="group" aria-label={summary(b.rows)}>
        {(['', 'Done', 'Needs review', 'Skipped'] as const).map((value) => (
          <button
            key={value}
            aria-pressed={status === value}
            onClick={() => {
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
        <span>{b.changes}</span>
      </div>
      <div className="bot-tools bot-filters">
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
        <div className="bot-switch">
          <button
            aria-pressed={graph}
            disabled={!graphAvailable}
            title={graphAvailable ? 'Graph' : 'Requires files with a shared group'}
            onClick={() => view(true)}
          >
            <Network size={16} /> Graph
          </button>
          <button aria-pressed={!graph} onClick={() => view(false)}>
            <List size={16} /> List
          </button>
        </div>
        {output(contents)}
        <span role="status">{notice}</span>
      </div>
      {(graph || active || selected) && (
        <nav className="bot-tools" aria-label="Results path">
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
          {selected && <> / {selected.name}</>}
        </nav>
      )}
      <div className="bot-explore">
        <div className="bot-data">
          {!rows.length ? (
            <p>No matching files</p>
          ) : graph ? (
            !active ? (
              <>
                <Galaxy
                  slots={slots}
                  groups={groups}
                  enter={(name) => {
                    enter(name);
                    select('');
                  }}
                />
                {filtered
                  .filter((r) => !grouped.has(r.id))
                  .map((r) => (
                    <button key={r.id} onClick={() => open(r)}>
                      {r.name} · {r.status}
                    </button>
                  ))}
              </>
            ) : (
              <div className="bot-map">
                <div className="bot-tools">
                  {groups
                    .filter((g) => g !== active && shared(g, active))
                    .map((g) => (
                      <button
                        key={g.name}
                        onClick={() => {
                          enter(g.name);
                          select('');
                        }}
                      >
                        ↗ {g.name}
                      </button>
                    ))}
                </div>
                <Constellation rows={rows} file={file} connections={connections} open={open} />
              </div>
            )
          ) : (
            <>
              <table>
                <colgroup>
                  <col style={{ width: '20%' }} />
                  <col style={{ width: 'max(112px, 13%)' }} />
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
                    <tr key={r.id} aria-selected={file === r.id}>
                      <td>
                        <button onClick={() => open(r)}>
                          {r.name} {r.badge}
                        </button>
                      </td>
                      <td>
                        <span className="bot-status" data-status={r.status}>
                          {r.status}
                        </span>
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
            </>
          )}
        </div>
        {selected && (
          <aside className="bot-detail">
            <button aria-label="Close file detail" onClick={() => select('')}>
              <X size={15} />
            </button>
            <h3>{selected.name}</h3>
            <p>
              {selected.status}
              {selected.reason && ' · ' + selected.reason}
            </p>
            <strong>Result</strong>
            <p>{selected.answer}</p>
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
            {selected.groups.length > 0 && <p>{selected.groups.join(' · ')}</p>}
            <h3>Connected to</h3>
            {!connections.length && <p>No connections</p>}
            {connections.map((r) => (
              <div key={r.id} className="bot-tools">
                <button onClick={() => open(r)}>
                  {r.name} · Both in {connection(b, selected, r)}
                </button>
                <button
                  aria-label={'Remove connection to ' + r.name}
                  onClick={() =>
                    void perform(() =>
                      botService.request({ action: 'hide', id, pair: [file, r.id] }),
                    )
                  }
                >
                  <X size={14} />
                </button>
              </div>
            ))}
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
            {output(describe(selected))}
          </aside>
        )}
      </div>
      <dialog ref={dialog} aria-label="Original file" onClose={() => show('')}>
        <button onClick={() => dialog.current?.close()}>Close</button>
        {b.kind === 'privacy' && <p>Masked text · Some information may be missed.</p>}
        <pre>{original}</pre>
      </dialog>
    </section>
  );
}
