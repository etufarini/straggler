import { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceController } from './useWorkspace';

function useNarrowWindow(width: number) {
  const [query] = useState(() => matchMedia(`(max-width: ${width}px)`));
  const [matches, setMatches] = useState(query.matches);
  useLayoutEffect(() => {
    const update = () => setMatches(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export default function useChatPanels(controller: WorkspaceController) {
  const previousFocus = useRef<HTMLElement | null>(null);
  const drawer = useNarrowWindow(899);
  const overlay = useNarrowWindow(1100);
  // Temporary panels must never overwrite the desktop layout.
  const [open, setOpen] = useState<'navigation' | 'details' | null>(null);
  const { chat, view, panel, projectId, preferences, changePreferences, renamingChatId } =
    controller;
  useLayoutEffect(() => {
    setOpen(null);
  }, [drawer, overlay, chat.id, view, projectId, panel]);

  // Project menus edit the title in the navigation list too.
  useLayoutEffect(() => {
    if (!renamingChatId) return;
    if (drawer) setOpen('navigation');
    else changePreferences({ sidebarCollapsed: false });
  }, [drawer, renamingChatId, changePreferences]);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = previousFocus.current ?? document.getElementById(`open-${open}`);
    previousFocus.current = null;
    document
      .querySelector<HTMLElement>(open === 'navigation' ? '.sidebar-toggle' : '.details-close')
      ?.focus();
    function escape(event: KeyboardEvent) {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"], [role="menu"]')
      )
        setOpen(null);
    }
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      requestAnimationFrame(() => {
        if (document.activeElement === document.body || document.activeElement?.closest('[hidden]'))
          trigger?.focus({ preventScroll: true });
      });
    };
  }, [open]);

  function showDetails(expanded: boolean) {
    if (overlay) setOpen(expanded ? 'details' : null);
    else changePreferences({ presenceExpanded: expanded });
  }

  function rememberFocus() {
    const active = document.activeElement;
    if (overlay && !expanded && active instanceof HTMLElement && active.closest('.chat-main'))
      previousFocus.current = active;
  }
  const expanded = overlay ? open === 'details' : preferences.presenceExpanded === true;
  return { rememberFocus, drawer, overlay, open, setOpen, showDetails, expanded };
}
