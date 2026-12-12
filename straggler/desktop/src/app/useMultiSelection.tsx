import { beginChatDrag } from './chatDrag';
import { useRef } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react';
import { ListChecks } from 'lucide-react';
import type { WorkspaceController } from './useWorkspace';
import type { Conversation } from '../domain/types';
import type { Project } from '../domain/projects';

export type Item = Conversation | Project;
export type Selection = ReturnType<typeof useMultiSelection>;

export function useMultiSelection(
  controller: WorkspaceController,
  scope: string,
  values: Item[],
  searching = false,
) {
  const { selection, setSelection } = controller;
  const active = selection?.scope === scope;
  const selected = active ? values.filter((value) => selection.ids.has(value.id)) : [];
  const all = !!values.length && selected.length === values.length;
  const toggleAll = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const sidebar = scope === 'sidebar';
  const projects = scope === 'projects';
  const label = projects ? 'Select projects' : 'Select chats';
  const enabled =
    controller.native &&
    controller.historyReady &&
    controller.projects.ready &&
    !controller.renamingChatId;

  function start(ids: string[] = []) {
    if (!enabled) return;
    setSelection({ scope, ids: new Set(ids), anchor: ids[0] });
    requestAnimationFrame(() => toggleAll.current?.focus({ preventScroll: true }));
  }
  function reset() {
    if (active) setSelection({ scope, ids: new Set() });
  }
  function exit() {
    if (!active) return;
    setSelection(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }
  function toggle(id: string, range: boolean) {
    if (!active) {
      start([id]);
      return;
    }
    const ids = new Set(selected.map((value) => value.id));
    const first = values.findIndex((value) => value.id === selection.anchor);
    const last = values.findIndex((value) => value.id === id);
    if (range && first >= 0) {
      for (const value of values.slice(Math.min(first, last), Math.max(first, last) + 1))
        ids.add(value.id);
      setSelection({ scope, ids, anchor: selection.anchor });
    } else {
      if (!ids.delete(id)) ids.add(id);
      setSelection({ scope, ids, anchor: id });
    }
  }
  function open(event: MouseEvent, id: string, navigate: () => void) {
    if (enabled && (event.ctrlKey || event.metaKey || event.shiftKey)) toggle(id, event.shiftKey);
    else navigate();
  }
  function keyDown(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      !enabled ||
      (event.target as HTMLElement).closest(
        'textarea, input:not([type=checkbox]), [contenteditable=true], [role=menu], dialog',
      )
    )
      return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      if (!searching) start(values.map((value) => value.id));
    } else if (active && event.key === 'Escape') {
      event.preventDefault();
      exit();
    } else if (active && event.key === 'Delete') {
      event.preventDefault();
      deleteButton.current?.click();
    }
  }
  function drag(event: PointerEvent, value: Conversation) {
    if (active && !selection.ids.has(value.id)) return;
    beginChatDrag(
      event,
      controller,
      active ? selected.filter((item): item is Conversation => 'title' in item) : [value],
    );
  }
  function checkbox(value: Item, children: ReactNode) {
    const name = 'title' in value ? value.title : value.name;
    return (
      <label
        className="selection-row"
        title={name}
        onPointerDown={(event) => {
          if ('title' in value) drag(event, value);
        }}
      >
        <input
          type="checkbox"
          aria-label={`Select ${name}`}
          checked={!!selection?.ids.has(value.id)}
          onChange={(event) =>
            toggle(value.id, (event.nativeEvent as MouseEvent['nativeEvent']).shiftKey)
          }
        />
        {children}
      </label>
    );
  }
  const button = !active && (
    <button
      ref={trigger}
      className={sidebar ? 'section-action' : 'text-button'}
      disabled={!enabled || !values.length}
      aria-label={label}
      title={label}
      onClick={() => start()}
      onKeyDown={keyDown}
    >
      <ListChecks size={sidebar ? 15 : 16} />
      {!sidebar && 'Select'}
    </button>
  );
  const header = active && (
    <div className="selection-header" onKeyDown={keyDown}>
      <label title={searching ? 'Searching chat text…' : `Select all (${values.length})`}>
        <input
          ref={(node) => {
            toggleAll.current = node;
            if (node) node.indeterminate = !!selected.length && !all;
          }}
          type="checkbox"
          aria-label={`Select all ${values.length} ${projects ? 'projects' : 'chats'}`}
          checked={all}
          disabled={searching || !values.length}
          onChange={() => start(all ? [] : values.map((value) => value.id))}
        />
        <span role="status">
          {selected.length
            ? `${selected.length} of ${values.length} selected`
            : `Select all (${values.length})`}
        </span>
      </label>
      <button className="text-button" onClick={exit}>
        Cancel
      </button>
    </div>
  );
  return {
    active,
    selected,
    sidebar,
    projects,
    archived: projects && !!values.length && 'archived' in values[0] && values[0].archived,
    reset,
    button,
    header,
    deleteButton,
    trigger,
    checkbox,
    drag,
    open,
    keyDown,
    start,
    exit,
  };
}
