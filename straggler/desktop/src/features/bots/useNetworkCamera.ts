import { useLayoutEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import type { Point } from './network';

type Frame = Point & { scale: number; sx: number; sy: number };
type Size = { width: number; height: number };
function fit(points: Point[], { width, height }: Size) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  // Allow modest stretching to use both axes without flattening small branches.
  const horizontal = Math.max(80, width - Math.min(width * 0.48, 164)) / Math.max(1, right - left);
  const vertical = Math.max(100, height - 114) / Math.max(1, bottom - top);
  const scale = Math.min(1.85, horizontal, vertical);
  const sx = Math.min(horizontal, scale * 2.6, 2.1);
  const sy = Math.min(vertical, scale * 1.65, 1.85);
  return {
    scale,
    sx,
    sy,
    x: width / 2 - (sx * (left + right)) / 2,
    y: height / 2 - (sy * (top + bottom)) / 2,
  };
}

// Manual framing survives incoming results until navigation or resize.
export function useNetworkCamera(all: Point[], viewKey: string) {
  const area = useRef<SVGSVGElement>(null);
  const [size, resize] = useState({ width: 800, height: 420 });
  const [manual, move] = useState<Frame>();
  const drag = useRef<(Point & { id: number }) | null>(null);
  useLayoutEffect(() => {
    const rect = area.current!.getBoundingClientRect();
    resize({ width: rect.width, height: rect.height });
    const observer = new ResizeObserver(([entry]) =>
      resize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    move(undefined);
    drag.current = null;
  }, [viewKey, size]);
  const frame = manual ?? fit(all, size);
  function zoom(factor: number) {
    const scale = Math.max(fit(all, size).scale / 2, Math.min(6, frame.scale * factor));
    const ratio = scale / frame.scale;
    move({
      scale,
      sx: frame.sx * ratio,
      sy: frame.sy * ratio,
      x: size.width / 2 + (frame.x - size.width / 2) * ratio,
      y: size.height / 2 + (frame.y - size.height / 2) * ratio,
    });
  }
  function reveal(p: Point) {
    if (p.x < 20 || p.x > size.width - 20 || p.y < 20 || p.y > size.height - 20)
      move({ ...frame, x: frame.x + size.width / 2 - p.x, y: frame.y + size.height / 2 - p.y });
  }
  function onPointerDown(e: PointerEvent<SVGSVGElement>) {
    if (e.target !== e.currentTarget || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX - frame.x, y: e.clientY - frame.y };
  }
  function onPointerMove(e: PointerEvent<SVGSVGElement>) {
    const start = drag.current;
    if (start?.id === e.pointerId)
      move({ ...frame, x: e.clientX - start.x, y: e.clientY - start.y });
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = 48;
    switch (e.key) {
      case '+':
      case '=':
        zoom(4 / 3);
        break;
      case '-':
        zoom(0.75);
        break;
      case 'ArrowLeft':
        move({ ...frame, x: frame.x + step });
        break;
      case 'ArrowRight':
        move({ ...frame, x: frame.x - step });
        break;
      case 'ArrowUp':
        move({ ...frame, y: frame.y + step });
        break;
      case 'ArrowDown':
        move({ ...frame, y: frame.y - step });
        break;
      case 'Home':
        reset();
        break;
      default:
        return;
    }
    e.preventDefault();
  }
  function reset() {
    move(fit(all, size));
  }
  return {
    size,
    frame,
    zoom,
    reset,
    reveal,
    controls: {
      ref: area,
      onKeyDown,
      onPointerDown,
      onPointerMove,
      onLostPointerCapture: () => {
        drag.current = null;
      },
    },
  };
}
