export function containTabFocus(
  event: KeyboardEvent,
  container: HTMLElement | null | undefined,
  everyControl = false,
) {
  if (event.key !== 'Tab') return;
  const nodes = container?.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
  );
  if (!nodes?.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (everyControl) {
    // Keep every switch keyboard-accessible when WebKit skips buttons during Tab navigation.
    const active = Array.from(nodes).findIndex((node) => node === document.activeElement);
    const next = event.shiftKey
      ? active <= 0
        ? nodes.length - 1
        : active - 1
      : (active + 1) % nodes.length;
    event.preventDefault();
    nodes[next].focus();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
