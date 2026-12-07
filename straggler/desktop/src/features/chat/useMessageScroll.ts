import { useCallback, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, WheelEvent } from 'react';

const bottomTolerance = 1;

function measure(list: HTMLDivElement) {
  const { scrollHeight, clientHeight, clientWidth } = list;
  const bottom = Math.max(0, scrollHeight - clientHeight);
  // WebKit can report an offset outside the scroll range during rubber-banding.
  const top = Math.min(bottom, Math.max(0, list.scrollTop));
  return { top, bottom, scrollHeight, clientHeight, clientWidth };
}

export default function useMessageScroll() {
  const listRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const mode = useRef<'following' | 'paused' | 'reasoning'>('following');
  const lastPosition = useRef<ReturnType<typeof measure> | null>(null);
  const frame = useRef<number | null>(null);
  const [canJump, setCanJump] = useState(false);

  const readPosition = useCallback((list: HTMLDivElement) => {
    const previous = lastPosition.current;
    const current = measure(list);
    lastPosition.current = current;
    const atBottom = current.bottom - current.top <= bottomTolerance;
    // A reflow can clamp the offset or move it through browser scroll anchoring.
    if (
      previous &&
      current.scrollHeight === previous.scrollHeight &&
      current.clientHeight === previous.clientHeight &&
      current.clientWidth === previous.clientWidth
    ) {
      if (current.top < previous.top && !atBottom) mode.current = 'paused';
      if (current.top > previous.top && atBottom) mode.current = 'following';
    }

    setCanJump(mode.current !== 'following' && !atBottom);
    return current;
  }, []);

  const scheduleScroll = useCallback(() => {
    if (!listRef.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const list = listRef.current;
      if (!list) return;
      // Input can move the viewport before its scroll event is delivered.
      const { top, bottom } = readPosition(list);
      if (mode.current === 'following' && bottom - top > bottomTolerance) {
        list.scrollTo({ top: bottom, behavior: 'instant' });
        lastPosition.current = measure(list);
      }
    });
  }, [readPosition]);

  const observeLayout = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(scheduleScroll);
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
  }, [scheduleScroll]);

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

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    if (
      mode.current === 'paused' ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.shiftKey ||
      event.deltaY >= 0 ||
      Math.abs(event.deltaY) < Math.abs(event.deltaX) ||
      list.scrollTop <= 0 ||
      !(event.target instanceof Element) ||
      !list.contains(event.target)
    )
      return;

    for (
      let element: Element | null = event.target;
      element && element !== list;
      element = element.parentElement
    ) {
      if (element.scrollHeight <= element.clientHeight) continue;
      const { overflowY, overscrollBehaviorY } = getComputedStyle(element);
      if (
        ['auto', 'scroll', 'overlay'].includes(overflowY) &&
        (element.scrollTop > 0 ||
          overscrollBehaviorY === 'contain' ||
          overscrollBehaviorY === 'none')
      )
        return;
    }

    // Pause before the default scroll so a concurrent layout change cannot overwrite it.
    pause();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const list = event.currentTarget;
    if (event.target !== list || event.defaultPrevented || list.scrollTop <= 0) return;
    const { key, altKey, ctrlKey, metaKey, shiftKey } = event;
    if (!['ArrowUp', 'PageUp', 'Home'].includes(key) && !(shiftKey && key === ' ')) return;

    pause();
    if (key === 'Home' && !altKey && !ctrlKey && !metaKey && !shiftKey) {
      // Some WebKit ports leave a focused overflow container in place on Home.
      event.preventDefault();
      list.scrollTo({ top: 0, behavior: 'instant' });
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
    handleScroll: readPosition,
    handleWheel,
    handleKeyDown,
    handlePointerDown,
    toggleLiveReasoning,
  };
}
