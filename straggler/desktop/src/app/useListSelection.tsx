import { useState, type MouseEvent, type ReactNode } from 'react';
import { useSelectionControls, type SelectedIds } from './useSelectionControls';

type Entry = { id: string; name: string };

export function useListSelection<T extends Entry>(label: string, items: T[], disabled = false) {
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<SelectedIds | null>(null);
  const visible = items.filter((item) =>
    item.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const { active, selected, button, header, toggle, start, exit, keyDown, deleteButton } =
    useSelectionControls(label, visible, selection, setSelection, !disabled);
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
      <label className="selection-row" onKeyDown={keyDown}>
        <input
          type="checkbox"
          aria-label={'Select ' + item.name}
          checked={!!selection?.ids.has(item.id)}
          disabled={disabled}
          onChange={(event) =>
            toggle(item.id, (event.nativeEvent as MouseEvent['nativeEvent']).shiftKey)
          }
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
  function bar(actions: ReactNode) {
    return (
      active && (
        <div className="selection-bar" onKeyDown={keyDown}>
          {header}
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
  return {
    active,
    visible,
    selected,
    button: items.length > 0 && button,
    search,
    bar,
    row,
    modifier,
    exit,
    remove: deleteButton,
    keyDown,
  };
}
