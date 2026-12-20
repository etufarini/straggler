import { useRef, type KeyboardEvent } from 'react';
import { ListChecks } from 'lucide-react';

export type SelectedIds = { ids: Set<string>; anchor?: string };

export function useSelectionControls<T extends { id: string }>(
  label: string,
  values: T[],
  selection: SelectedIds | null,
  setSelection: (next: SelectedIds | null) => void,
  enabled: boolean,
  searching = false,
) {
  const active = !!selection;
  const selected = values.filter((value) => selection?.ids.has(value.id));
  const all = values.length > 0 && selected.length === values.length;
  const toggleAll = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  function start(ids: string[] = []) {
    if (!enabled) return;
    setSelection({ ids: new Set(ids), anchor: ids[0] });
    requestAnimationFrame(() => toggleAll.current?.focus({ preventScroll: true }));
  }
  function exit() {
    if (!active) return;
    setSelection(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function toggle(id: string, range: boolean) {
    if (!enabled) return;
    if (!selection) return start([id]);
    const ids = new Set(selected.map((item) => item.id));
    const first = values.findIndex((item) => item.id === selection.anchor);
    const last = values.findIndex((item) => item.id === id);
    if (range && first >= 0 && last >= 0) {
      for (const item of values.slice(Math.min(first, last), Math.max(first, last) + 1))
        ids.add(item.id);
      setSelection({ ids, anchor: selection.anchor });
    } else {
      if (!ids.delete(id)) ids.add(id);
      setSelection({ ids, anchor: id });
    }
  }
  function keyDown(event: KeyboardEvent) {
    if (
      !enabled ||
      event.defaultPrevented ||
      (event.target as Element).closest(
        'textarea,input:not([type=checkbox]),[contenteditable=true],[role=menu],dialog',
      )
    )
      return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      if (!searching) start(values.map((item) => item.id));
    } else if (active && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      exit();
    } else if (active && event.key === 'Delete') {
      event.preventDefault();
      deleteButton.current?.click();
    }
  }
  const canStart = enabled && !!values.length;
  const button = !active && (
    <button
      type="button"
      ref={trigger}
      className="text-button"
      aria-label={'Select ' + label}
      title={'Select ' + label}
      disabled={!canStart}
      onClick={() => start()}
      onKeyDown={keyDown}
    >
      <ListChecks size={16} /> Select
    </button>
  );
  const header = active && (
    <div className="selection-header" onKeyDown={keyDown}>
      <label title={searching ? 'Searching chat text…' : 'Select all (' + values.length + ')'}>
        <input
          ref={(node) => {
            toggleAll.current = node;
            if (node) node.indeterminate = !!selected.length && !all;
          }}
          type="checkbox"
          aria-label={`Select all ${values.length} ${label}`}
          checked={all}
          disabled={!canStart || searching}
          onChange={() => start(all ? [] : values.map((item) => item.id))}
        />
        <span role="status">
          {selected.length
            ? selected.length + ' of ' + values.length + ' selected'
            : 'Select all (' + values.length + ')'}
        </span>
      </label>
      <button type="button" className="text-button" onClick={exit}>
        Cancel
      </button>
    </div>
  );
  return {
    active,
    selected,
    header,
    button,
    keyDown,
    exit,
    toggle,
    trigger,
    deleteButton,
    canStart,
    start,
  };
}
