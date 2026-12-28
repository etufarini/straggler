import { useEffect, useRef } from 'react';
export default function useModelPopover() {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function positionPanel() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || !panel.current) return;
    panel.current.style.top = rect.bottom + 8 + 'px';
    panel.current.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 328)) + 'px';
  }
  useEffect(() => {
    function reposition() {
      if (panel.current?.matches(':popover-open')) positionPanel();
    }
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, []);
  function close() {
    panel.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
  }
  return { trigger, panel, positionPanel, close };
}
