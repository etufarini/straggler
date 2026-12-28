import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { fileParts } from './fileNames';
import { resultStatus, type Row } from './domain';
import { unreadReview } from './attention';
import { rowTags, tagKey } from './network';

type Props = {
  list: RefObject<HTMLDivElement | null>;
  rows: Row[];
  file: string;
  active?: string;
  fields: string[];
  onScroll: (top: number) => void;
  open: (row: Row) => void;
  markRead?: (files: string[]) => void;
  onTag: (tag: string) => void;
};

export function ResultTable({
  list,
  rows,
  file,
  active,
  fields,
  onScroll,
  open,
  onTag,
  markRead,
}: Props) {
  const [checked, check] = useState(new Set<string>());
  const unread = markRead ? rows.filter(unreadReview).map((r) => r.id) : [];
  const selected = unread.filter((id) => checked.has(id));
  const selectable = unread.length > 0;
  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    check(next);
  }
  return (
    <div className="bot-table-layout">
      {selectable && (
        <div className="bot-review-tools">
          <label>
            <input
              type="checkbox"
              aria-label="Select all unread results in this list"
              checked={selected.length === unread.length}
              onChange={(e) => check(new Set(e.target.checked ? unread : []))}
            />{' '}
            Select all unread
          </label>
          <button disabled={!selected.length} onClick={() => markRead?.(selected)}>
            {selected.length ? `Mark ${selected.length} as read` : 'Mark as read'}
          </button>
        </div>
      )}
      <div className="bot-list" ref={list} onScroll={(e) => onScroll(e.currentTarget.scrollTop)}>
        <table>
          <colgroup>
            <col style={{ width: '20%' }} />
            <col className="bot-status-column" />
            <col style={{ width: '22%' }} />
            <col />
          </colgroup>
          <thead>
            <tr>
              {['Files', 'Status', 'Tags', 'Results'].map((k) => (
                <th scope="col" key={k}>
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const path = fileParts(r.name);
              return (
                <tr key={r.id} data-file={r.id} aria-selected={file === r.id}>
                  <td>
                    <div className="bot-file-label">
                      {selectable && unreadReview(r) && (
                        <input
                          type="checkbox"
                          aria-label={'Select ' + r.name}
                          checked={checked.has(r.id)}
                          onChange={() => toggle(r.id)}
                        />
                      )}
                      <button
                        className="bot-filename"
                        title={r.name}
                        aria-label={[r.name, r.badge].filter(Boolean).join(' ')}
                        onClick={() => open(r)}
                      >
                        {path.name} {r.badge}
                        {path.folder && <small>{path.folder}</small>}
                      </button>
                    </div>
                  </td>
                  <td>
                    <span className="bot-status" data-status={resultStatus(r)}>
                      {resultStatus(r)}
                    </span>
                    {r.reviewSeen && r.status === 'Needs review' && <small>Viewed</small>}
                  </td>
                  <td>
                    <div className="bot-tags">
                      {r.groups.length
                        ? [...rowTags(r).values()].map((tag) => (
                            <button
                              key={tag}
                              aria-pressed={!!active && tagKey(active) === tagKey(tag)}
                              onClick={() => onTag(tag)}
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
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Keep scroll memory in the parent when changing views unmounts the table.
export function useTableScroll(
  listKey: string,
  file: string,
  mapVisible: boolean,
  reportVisible: boolean,
) {
  const list = useRef<HTMLDivElement>(null);
  const previousFile = useRef('');
  const position = useRef({ key: '', top: 0 });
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
      const header = panel.querySelector('thead')?.getBoundingClientRect().height ?? 0;
      const top = bounds.top + header;
      if (bottom <= top) return;
      if (rect.top < top || rect.height > bottom - top) panel.scrollTop += rect.top - top;
      else if (rect.bottom > bottom) panel.scrollTop += rect.bottom - bottom;
    }
    revealRow(panel, row);
    if (!file) return;
    const observer = new ResizeObserver(() => revealRow(panel, row));
    observer.observe(panel);
    return () => observer.disconnect();
  }, [mapVisible, listKey, file, reportVisible]);
  return {
    list,
    onScroll: (top: number) => {
      position.current = { key: listKey, top };
    },
  };
}
