import ActionMenu from '../../components/ActionMenu';
import { Pencil, Check, CircleMinus, RotateCcw, Undo2, X, Tags } from 'lucide-react';
import Select from '../../components/Select';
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
  topics: string[];
  matchingTopics: ReadonlySet<string>;
  fields: string[];
  onScroll: (top: number) => void;
  open: (row: Row, edit?: boolean) => void;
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
  topics,
  matchingTopics,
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
  const [original, setOriginal] = useState('');
  const [tag, setTag] = useState('');
  const available = saveReview ? rows.filter((r) => !r.failure && r.status !== 'Skipped') : [];
  const selected = available.filter((r) => checked.has(r.id));
  const selectedTags = new Map(selected.flatMap((row) => [...rowTags(row)]));
  const renaming = operation === 'rename';
  const sourceTag = renaming ? original : tag;
  const targets =
    operation === 'rename' || operation === 'remove'
      ? selected.filter((row) => rowTags(row).has(tagKey(sourceTag)))
      : selected;
  const canApply = !!tag.trim() && targets.length > 0 && (!renaming || tag.trim() !== original);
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
    if (!next.size) setOperation('');
  }
  function chooseTagAction(action: string) {
    setTag('');
    setOriginal('');
    setOperation(action);
  }
  function status(status: 'Reviewed' | 'Excluded' | 'Needs review') {
    saveReview?.(selected, { type: 'status', status }, clear);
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
              <div role="group" aria-label="Selected results" className="batch-actions">
                <strong>{selected.length} selected</strong>
                <button onClick={() => status('Reviewed')}>
                  <Check size={16} />
                  Reviewed
                </button>
                {!privacy && (
                  <Select
                    aria-label="Tags"
                    value={operation}
                    allowReselect
                    displayValue={
                      <>
                        <Tags size={15} /> Tags
                      </>
                    }
                    onChange={chooseTagAction}
                    options={[
                      { value: 'add', label: 'Add tag' },
                      {
                        value: 'rename',
                        label: 'Rename in selection',
                        disabled: !selectedTags.size,
                      },
                      { value: 'remove', label: 'Remove tag', disabled: !selectedTags.size },
                    ]}
                  />
                )}
                <button onClick={() => status('Excluded')}>
                  <CircleMinus size={16} />
                  Exclude
                </button>
                <ActionMenu
                  label="More selection actions"
                  title="More selection actions"
                  controlId="button-result-actions"
                  className="batch-more"
                  items={[
                    {
                      label: 'Move to review',
                      controlId: 'review-selected',
                      icon: <Undo2 size={16} />,
                      onSelect: () => status('Needs review'),
                    },
                    {
                      label: 'Restore originals',
                      controlId: 'restore-selected',
                      icon: <RotateCcw size={16} />,
                      disabled: !selected.every((row) => row.original),
                      onSelect: () => saveReview?.(selected, { type: 'reset' }, clear),
                    },
                    {
                      label: 'Clear selection',
                      controlId: 'clear-selected',
                      icon: <X size={16} />,
                      onSelect: clear,
                    },
                  ]}
                />
              </div>
              {operation && !privacy && (
                <form
                  className="review-add"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (canApply)
                      saveReview?.(
                        targets,
                        {
                          type: 'tags',
                          add: operation === 'remove' ? [] : [tag.trim()],
                          remove: operation === 'add' ? [] : [sourceTag],
                        },
                        clear,
                      );
                  }}
                >
                  {operation !== 'add' && (
                    <Select
                      aria-label={renaming ? 'Tag to rename' : 'Tag to remove'}
                      value={sourceTag}
                      searchPlaceholder="Find selected tag"
                      onChange={renaming ? setOriginal : setTag}
                      options={[
                        {
                          value: '',
                          label: renaming ? 'Tag to rename' : 'Tag to remove',
                          disabled: true,
                        },
                        ...[...selectedTags.values()].map((name) => ({ value: name, label: name })),
                      ]}
                    />
                  )}
                  {operation !== 'remove' && (
                    <TagInput
                      label={renaming ? 'New tag name' : 'Tag to add'}
                      options={tags}
                      value={tag}
                      set={setTag}
                    />
                  )}
                  <button className="primary-button" disabled={!canApply}>
                    Apply
                  </button>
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
                      {selectable && !privacy && !r.failure && r.status !== 'Skipped' && (
                        <button
                          className="edit-result"
                          aria-label={'Edit result for ' + r.name}
                          title="Edit result"
                          onClick={() => open(r, true)}
                        >
                          <Pencil size={15} />
                        </button>
                      )}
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
                        ? [...rowTags(r)].map(([key, tag]) => (
                            <button
                              key={key}
                              disabled={!matchingTopics.has(key)}
                              aria-pressed={topics.some((topic) => tagKey(topic) === key)}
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
export function useTableScroll(listKey: string, file: string, reportVisible: boolean) {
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
    // On return from Overview the outer page may have scrolled to the toolbar.
    // Preserve the saved list offset until selection or panel dimensions change.
    if (previous !== file || saved.key !== listKey) revealRow(panel, row);
    if (!file) return;
    let width = panel.clientWidth;
    let height = panel.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === panel.clientWidth && height === panel.clientHeight) return;
      width = panel.clientWidth;
      height = panel.clientHeight;
      revealRow(panel, row);
    });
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
  }, [listKey, file, reportVisible]);
  return {
    list,
    onScroll: (top: number) => {
      position.current = { key: listKey, top };
    },
  };
}
