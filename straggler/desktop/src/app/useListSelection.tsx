import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ListChecks } from 'lucide-react';

type Entry = { id: string; name: string };

export function useListSelection<T extends Entry>(label: string, items: T[], disabled = false) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<{ ids: Set<string>; anchor?: string } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const toggleAll = useRef<HTMLInputElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const visible = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = visible.filter((item) => selection?.ids.has(item.id));
  const all = visible.length > 0 && selected.length === visible.length;
  const active = !!selection;
  function start(ids: string[] = []) {
    if (disabled) return;
    setSelection({ ids: new Set(ids), anchor: ids[0] });
    requestAnimationFrame(() => toggleAll.current?.focus({ preventScroll: true }));
  }
  function exit() {
    setSelection(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function toggle(id: string, range: boolean) {
    if (disabled) return;
    if (!selection) return start([id]);
    const ids = new Set(selected.map((item) => item.id));
    const first = visible.findIndex((item) => item.id === selection.anchor);
    const last = visible.findIndex((item) => item.id === id);
    if (range && first >= 0 && last >= 0) {
      for (const item of visible.slice(Math.min(first, last), Math.max(first, last) + 1))
        ids.add(item.id);
      setSelection({ ids, anchor: selection.anchor });
    } else {
      if (!ids.delete(id)) ids.add(id);
      setSelection({ ids, anchor: id });
    }
  }
  function keyDown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      (event.target as Element).closest(
        'textarea,input:not([type=checkbox]),[contenteditable=true],[role=menu],dialog',
      )
    )
      return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      start(visible.map((item) => item.id));
    } else if (active && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      exit();
    } else if (active && event.key === 'Delete') {
      event.preventDefault();
      remove.current?.click();
    }
  }
  function modifier(id: string) {
    return (event: MouseEvent) => {
      if (
        !active &&
        !disabled &&
        (event.ctrlKey || event.metaKey || event.shiftKey) &&
        !(event.target as Element).closest('button,input,textarea,select')
      ) {
        event.preventDefault();
        event.stopPropagation();
        start([id]);
      }
    };
  }
  function row(item: T, detail?: ReactNode) {
    return (
      <label
        className="selection-row"
        onKeyDown={keyDown}
        onClick={(event) => {
          if (event.shiftKey) {
            event.preventDefault();
            toggle(item.id, true);
          }
        }}
      >
        <input
          type="checkbox"
          aria-label={'Select ' + item.name}
          checked={!!selection?.ids.has(item.id)}
          disabled={disabled}
          onChange={() => toggle(item.id, false)}
        />
        <span>
          {item.name}
          {detail}
        </span>
      </label>
    );
  }
  const search = (
    <input
      type="search"
      className="collection-search"
      aria-label={'Search ' + label}
      placeholder={'Search ' + label}
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
        if (active) setSelection({ ids: new Set() });
      }}
    />
  );
  const button = !active && items.length > 0 && (
    <button
      type="button"
      ref={trigger}
      className="text-button"
      aria-label={'Select ' + label}
      disabled={disabled}
      onClick={() => start()}
      onKeyDown={keyDown}
    >
      <ListChecks size={16} /> Select
    </button>
  );
  function bar(actions: ReactNode) {
    return (
      active && (
        <div className="selection-bar" onKeyDown={keyDown}>
          <div className="selection-header">
            <label>
              <input
                ref={(node) => {
                  toggleAll.current = node;
                  if (node) node.indeterminate = !!selected.length && !all;
                }}
                type="checkbox"
                aria-label={`Select all ${visible.length} ${label}`}
                checked={all}
                disabled={disabled || !visible.length}
                onChange={() => start(all ? [] : visible.map((item) => item.id))}
              />
              <span role="status">
                {selected.length
                  ? selected.length + ' of ' + visible.length + ' selected'
                  : 'Select all (' + visible.length + ')'}
              </span>
            </label>
            <button type="button" className="text-button" onClick={exit}>
              Cancel
            </button>
          </div>
          <fieldset
            className="selection-actions collection-actions"
            disabled={disabled || !selected.length}
          >
            {actions}
          </fieldset>
        </div>
      )
    );
  }
  return { active, visible, selected, button, search, bar, row, modifier, exit, remove, keyDown };
}
