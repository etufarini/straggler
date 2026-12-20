import { beginChatDrag } from './chatDrag';
import { useSelectionControls } from './useSelectionControls';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';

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
  const sidebar = scope === 'sidebar';
  const projects = scope === 'projects';

  const enabled =
    controller.native &&
    controller.historyReady &&
    controller.projects.ready &&
    !controller.renamingChatId;

  const controls = useSelectionControls(
    projects ? 'projects' : 'chats',
    values,
    selection?.scope === scope ? selection : null,
    (next) => setSelection(next ? { scope, ...next } : null),
    enabled,
    searching,
  );
  const { active, selected, toggle } = controls;
  function reset() {
    if (active) setSelection({ scope, ids: new Set() });
  }
  function open(event: MouseEvent, id: string, navigate: () => void) {
    if (enabled && (event.ctrlKey || event.metaKey || event.shiftKey)) toggle(id, event.shiftKey);
    else navigate();
  }
  function drag(event: PointerEvent, value: Conversation) {
    if (active && !selection?.ids.has(value.id)) return;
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
  return {
    ...controls,
    sidebar,
    projects,
    archived: projects && !!values.length && 'archived' in values[0] && values[0].archived,
    reset,
    button: !sidebar && controls.button,
    checkbox,
    drag,
    open,
  };
}
