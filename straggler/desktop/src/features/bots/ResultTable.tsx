import { useLayoutEffect, useRef, type RefObject } from 'react';
import { fileParts } from './fileNames';
import type { Row } from './domain';
import { rowTags, tagKey } from './network';

type Props = {
  list: RefObject<HTMLDivElement | null>;
  rows: Row[];
  file: string;
  active?: string;
  fields: string[];
  onScroll: (top: number) => void;
  open: (row: Row) => void;
  onTag: (tag: string) => void;
};

export function ResultTable({ list, rows, file, active, fields, onScroll, open, onTag }: Props) {
  return (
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
            {['Files', 'Status', 'Tags', 'Results'].map((k, i) => (
              <th scope="col" key={i}>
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
                  <button
                    className="bot-filename"
                    title={r.name}
                    aria-label={[r.name, r.badge].filter(Boolean).join(' ')}
                    onClick={() => open(r)}
                  >
                    {path.name} {r.badge}
                    {path.folder && <small>{path.folder}</small>}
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
      const top = bounds.top + (panel.querySelector('thead')?.getBoundingClientRect().height ?? 0);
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
