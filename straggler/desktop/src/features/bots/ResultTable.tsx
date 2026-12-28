import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { fileParts } from './fileNames';
import { resultStatus, type Row } from './domain';
import { TagInput, type SaveReview } from './Review';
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
  saveReview?: SaveReview;
  privacy: boolean;
  tags: string[];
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
  saveReview,
  privacy,
  tags,
}: Props) {
  const [checked, check] = useState(new Set<string>());
  const unread = markRead ? rows.filter(unreadReview).map((r) => r.id) : [];
  const [operation, setOperation] = useState('');
  const [tag, setTag] = useState('');
  const available = saveReview ? rows.filter((r) => !r.failure && r.status !== 'Skipped') : [];
  const selected = available.filter((r) => checked.has(r.id));
  const selectUnread = unread.length > 0;
  const ids = selectUnread ? unread : available.map((r) => r.id);
  const unreadSelected = selected.filter(unreadReview).map((r) => r.id);
  const allChecked = ids.every((id) => checked.has(id));
  const selectable = available.length > 0;
  function clear() {
    check(new Set());
    setTag('');
    setOperation('');
  }
  function toggle(id: string) {
    const next = new Set(selected.map((r) => r.id));
    if (!next.delete(id)) next.add(id);
    check(next);
  }
  function apply(action: string) {
    if (!saveReview || !selected.length) return;
    switch (action) {
      case 'Reviewed':
      case 'Excluded':
      case 'Needs review':
        saveReview(selected, { type: 'status', status: action }, clear);
        break;
      case 'reset':
        saveReview(selected, { type: 'reset' }, clear);
        break;
      case 'add':
      case 'remove':
        setTag('');
        setOperation(action);
        break;
    }
  }
  return (
    <div className="bot-table-layout">
      {selectable && (
        <div className="bot-review-tools">
          <label>
            <input
              type="checkbox"
              aria-label={
                selectUnread
                  ? 'Select all unread results in this list'
                  : 'Select all editable results in this list'
              }
              checked={allChecked}
              ref={(node) => {
                if (node) node.indeterminate = !allChecked && ids.some((id) => checked.has(id));
              }}
              onChange={(e) => {
                clear();
                if (e.target.checked) check(new Set(ids));
              }}
            />{' '}
            {selectUnread ? 'Select all unread' : 'Select all'}
          </label>
          {selectUnread && (
            <button
              disabled={!unreadSelected.length}
              onClick={() => {
                markRead?.(unreadSelected);
                clear();
              }}
            >
              {unreadSelected.length ? `Mark ${unreadSelected.length} as read` : 'Mark as read'}
            </button>
          )}
          {!!selected.length && (
            <>
              <select
                aria-label="Selected results"
                value=""
                onChange={(e) => apply(e.target.value)}
              >
                <option value="" disabled>
                  {selected.length} selected
                </option>
                <option value="Reviewed">Mark as reviewed</option>
                <option value="Needs review">Move to review</option>
                <option value="Excluded">Exclude</option>
                {!privacy && (
                  <>
                    <option value="add">Add tag</option>
                    <option value="remove">Remove tag</option>
                  </>
                )}
                <option value="reset" disabled={!selected.every((r) => r.original)}>
                  Restore originals
                </option>
              </select>
              {operation && (
                <form
                  className="review-add"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (tag.trim())
                      saveReview?.(
                        selected,
                        {
                          type: 'tags',
                          add: operation === 'add' ? [tag] : [],
                          remove: operation === 'remove' ? [tag] : [],
                        },
                        clear,
                      );
                  }}
                >
                  <TagInput
                    label={operation === 'add' ? 'Tag to add' : 'Tag to remove'}
                    options={tags}
                    value={tag}
                    set={setTag}
                  />
                  <button disabled={!tag.trim()}>Apply</button>
                  <button type="button" onClick={() => setOperation('')}>
                    Cancel
                  </button>
                </form>
              )}
            </>
          )}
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
                      {selectable && !r.failure && r.status !== 'Skipped' && (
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
    const onResize = () => {
      // Stacking the detail pane above the list can push the entire list below
      // the viewport. Keep view switches local to the list, but reveal it on resize.
      panel.scrollIntoView({ block: 'nearest' });
      revealRow(panel, row);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      observer.disconnect();
    };
  }, [mapVisible, listKey, file, reportVisible]);
  return {
    list,
    onScroll: (top: number) => {
      position.current = { key: listKey, top };
    },
  };
}
