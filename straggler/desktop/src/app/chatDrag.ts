import type { PointerEvent as ReactPointerEvent } from 'react';
import { countLabel } from '../domain/text';
import type { Conversation } from '../domain/types';
import type { WorkspaceController } from './useWorkspace';

// Keep internal drags separate from the webview's OS file-drop channel.
// Only a gesture started on one of our saved rows can initiate a move.
export function beginChatDrag(
  event: ReactPointerEvent,
  controller: WorkspaceController,
  chats: Conversation[],
) {
  if (
    !event.isPrimary ||
    event.button !== 0 ||
    event.pointerType === 'touch' ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    controller.editingBusy ||
    controller.storageError ||
    controller.projects.busy ||
    !controller.native ||
    chats.some(
      (chat) =>
        (controller.generating && controller.chat.id === chat.id) ||
        controller.projects.projects.some(
          (project) => project.id === chat.projectId && project.archived,
        ),
    )
  )
    return;
  const { clientX, clientY, pointerId } = event;
  const listeners = new AbortController();
  const options = { signal: listeners.signal, capture: true };
  const badge = document.createElement('span');
  badge.className = 'chat-drag-badge';
  badge.textContent = countLabel(chats.length, 'chat');
  let target: HTMLElement | null = null;
  function move(e: PointerEvent) {
    if (e.pointerId !== pointerId) return;
    if (!badge.isConnected) {
      if (Math.hypot(e.clientX - clientX, e.clientY - clientY) < 6) return;
      document.body.append(badge);
    }
    badge.style.left = Math.min(e.clientX + 10, innerWidth - badge.offsetWidth) + 'px';
    badge.style.top = Math.min(e.clientY + 10, innerHeight - badge.offsetHeight) + 'px';
    target?.classList.remove('chat-drop-target');
    target =
      document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-chat-destination]') ?? null;
    if (chats.every((chat) => chat.projectId === target?.dataset.chatDestination)) target = null;
    target?.classList.add('chat-drop-target');
  }
  function finish() {
    listeners.abort();
    target?.classList.remove('chat-drop-target');
    if (!badge.isConnected) return;
    badge.remove();
    // A canceled drag may finish over its own button or checkbox.
    function suppressClick(click: MouseEvent) {
      click.preventDefault();
      click.stopPropagation();
    }
    document.addEventListener('click', suppressClick, true);
    setTimeout(() => document.removeEventListener('click', suppressClick, true), 0);
  }
  document.addEventListener('pointermove', move, options);
  document.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId !== pointerId) return;
      if (badge.isConnected) move(e);
      const id = target?.dataset.chatDestination;
      finish();
      const destination = controller.projects.current.current.find(
        (value) => value.id === id && !value.archived,
      );
      if (!destination) return;
      const items = chats
        .filter((chat) => chat.projectId !== id)
        .map(({ id, updatedAt }) => ({ id, updatedAt }));
      const label = countLabel(items.length, 'chat');
      controller.setConfirmation({
        title: `Move ${label} to “${destination.name}”?`,
        text: 'From the next message, these chats will use the project’s instructions and included files alongside their own prompt settings.',
        actionLabel: `Move ${label}`,
        action: () =>
          controller.applyBatch(
            { items, action: { kind: 'move', destination: destination.id } },
            `Moved ${label} to ${destination.name}.`,
          ),
      });
    },
    options,
  );
  document.addEventListener('pointercancel', finish, options);
  window.addEventListener('blur', finish, { signal: listeners.signal });
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish();
      }
    },
    options,
  );
}
