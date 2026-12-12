import { useCallback, useRef, useState } from 'react';
import type {
  FocusEvent,
  KeyboardEvent,
  PointerEvent,
  TouchEvent,
  UIEvent,
  WheelEvent,
} from 'react';

const bottomTolerance = 1;

function measure(list: HTMLDivElement) {
  const { scrollHeight, clientHeight, clientWidth } = list;
  const bottom = Math.max(0, scrollHeight - clientHeight);
  // WebKit can report an offset outside the scroll range during rubber-banding.
  const top = Math.min(bottom, Math.max(0, list.scrollTop));
  const atBottom = bottom - top <= bottomTolerance;
  return { top, bottom, atBottom, scrollHeight, clientHeight, clientWidth };
}

function canScrollUp(list: HTMLDivElement, target: EventTarget) {
  if (list.scrollTop <= 0 || !(target instanceof Element) || !list.contains(target)) return false;

  for (
    let element: Element | null = target;
    element && element !== list;
    element = element.parentElement
  ) {
    if (element.scrollHeight <= element.clientHeight) continue;
    const { overflowY, overscrollBehaviorY } = getComputedStyle(element);
    if (
      ['auto', 'scroll', 'overlay'].includes(overflowY) &&
      (element.scrollTop > 0 || overscrollBehaviorY === 'contain' || overscrollBehaviorY === 'none')
    )
      return false;
  }
  return true;
}

export default function useMessageScroll(generating: boolean) {
  const listRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const mode = useRef<'following' | 'paused' | 'reasoning'>('following');
  const lastPosition = useRef<ReturnType<typeof measure> | null>(null);
  const frame = useRef<number | null>(null);
  const lastTouch = useRef<{ x: number; y: number } | null>(null);
  const [canJump, setCanJump] = useState(false);

  const updateScroll = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    let position = measure(list);
    if (mode.current === 'following' && !position.atBottom) {
      list.scrollTo({ top: position.bottom, behavior: 'instant' });
      position = measure(list);
    }
    lastPosition.current = position;
    setCanJump(mode.current !== 'following' && !position.atBottom);
  }, []);

  const scheduleScroll = useCallback(() => {
    if (!listRef.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      updateScroll();
    });
  }, [updateScroll]);

  const observeLayout = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    // Follow content growth in the same rendering cycle, before the next paint.
    const observer = new ResizeObserver(updateScroll);
    // The viewport can change while the messages retain the same height, and vice versa.
    observer.observe(list);
    if (columnRef.current) observer.observe(columnRef.current, { box: 'border-box' });
    scheduleScroll();
    return () => {
      observer.disconnect();
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      lastPosition.current = null;
    };
  }, [scheduleScroll, updateScroll]);

  const pause = useCallback(() => {
    mode.current = 'paused';
    scheduleScroll();
  }, [scheduleScroll]);

  const followLatest = useCallback(() => {
    mode.current = 'following';
    lastPosition.current = null;
    setCanJump(false);
    scheduleScroll();
  }, [scheduleScroll]);

  function handleScroll({ currentTarget: list }: UIEvent<HTMLDivElement>) {
    const previous = lastPosition.current;
    const current = measure(list);
    lastPosition.current = current;
    if (
      previous &&
      current.scrollHeight === previous.scrollHeight &&
      current.clientHeight === previous.clientHeight &&
      current.clientWidth === previous.clientWidth
    ) {
      // WebKit can reveal a control before it gets focus or a pointer event.
      // During streaming, transient reflows can mimic that upward movement.
      if (!generating && !current.atBottom && current.top < previous.top) mode.current = 'paused';
      if (current.atBottom && current.top > previous.top) mode.current = 'following';
    }
    if (mode.current === 'following') {
      if (!current.atBottom) scheduleScroll();
      return;
    }
    setCanJump(!current.atBottom);
  }

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (
      mode.current === 'paused' ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.shiftKey ||
      event.deltaY >= 0 ||
      Math.abs(event.deltaY) < Math.abs(event.deltaX) ||
      !canScrollUp(event.currentTarget, event.target)
    )
      return;

    // Pause before the default scroll so a concurrent layout change cannot overwrite it.
    pause();
  }

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    const touch = event.touches.length === 1 ? event.touches[0] : null;
    lastTouch.current = touch && { x: touch.clientX, y: touch.clientY };
  }

  function handleTouchMove(event: TouchEvent<HTMLDivElement>) {
    const previous = lastTouch.current;
    handleTouchStart(event);
    const current = lastTouch.current;
    if (mode.current === 'paused' || event.defaultPrevented || !previous || !current) return;
    const vertical = current.y - previous.y;
    if (
      vertical > 0 &&
      vertical >= Math.abs(current.x - previous.x) &&
      canScrollUp(event.currentTarget, event.target)
    ) {
      pause();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof HTMLElement)) return;
    if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    const pageUp = ['ArrowUp', 'PageUp', 'Home'].includes(key);
    const scrollOnSpace = target === list && shiftKey && key === ' ';
    if ((!pageUp && !scrollOnSpace) || !canScrollUp(list, target)) return;

    pause();
    if (target === list && key === 'Home' && !altKey && !ctrlKey && !metaKey && !shiftKey) {
      // Some WebKit ports leave a focused overflow container in place on Home.
      event.preventDefault();
      list.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  function handleFocus(event: FocusEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    const target = event.target;
    if (target === list || !list.contains(target)) return;

    // Keyboard focus can reveal an earlier control before the scroll event arrives.
    const previous = lastPosition.current;
    if (
      (previous && measure(list).top < previous.top) ||
      target.getBoundingClientRect().top < list.getBoundingClientRect().top
    ) {
      pause();
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    if (
      event.target !== list ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.pointerType !== 'mouse' ||
      list.scrollTop <= 0
    )
      return;

    // Let the reader take control as soon as the scrollbar is pressed, before it moves.
    const clientStart = list.getBoundingClientRect().left + list.clientLeft;
    if (event.clientX < clientStart || event.clientX >= clientStart + list.clientWidth) pause();
  }

  function toggleLiveReasoning(details: HTMLDetailsElement) {
    if (!details.open && mode.current === 'following') {
      mode.current = 'reasoning';
      scheduleScroll();
    } else if (details.open && mode.current === 'reasoning') {
      followLatest();
    }
  }

  return {
    listRef,
    columnRef,
    observeLayout,
    pause,
    followLatest,
    canJump,
    listEvents: {
      onScroll: handleScroll,
      onWheel: handleWheel,
      onKeyDown: handleKeyDown,
      onFocus: handleFocus,
      onPointerDown: handlePointerDown,
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
    },
    toggleLiveReasoning,
  };
}
