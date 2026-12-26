import {
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
  type PointerEvent,
  type KeyboardEvent,
} from 'react';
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

export type CameraMemory = { key: string; frame: Frame; size: Size };

// Store the last manually chosen frame outside the graph. Resizing the
// workspace moves its center, but does not change the user's zoom.
export function useNetworkCamera(
  all: Point[],
  viewKey: string,
  memory: RefObject<{ camera?: CameraMemory }>,
  selected?: Point & { key: string },
) {
  const area = useRef<SVGSVGElement>(null);
  const [size, resize] = useState<Size>({ width: 0, height: 0 });
  const [manual, setManual] = useState(() => memory.current.camera);
  const manuallyPositioned = useRef(false);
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
  const frame =
    manual?.key === viewKey
      ? {
          ...manual.frame,
          x: manual.frame.x + (size.width - manual.size.width) / 2,
          y: manual.frame.y + (size.height - manual.size.height) / 2,
        }
      : fit(all, size);
  function move(next?: Frame, manualChange = true) {
    manuallyPositioned.current = !!next && manualChange;
    memory.current.camera = next ? { key: viewKey, frame: next, size } : undefined;
    setManual(memory.current.camera);
  }
  useLayoutEffect(() => {
    manuallyPositioned.current = false;
  }, [selected?.key, viewKey]);
  useLayoutEffect(() => {
    drag.current = null;
    // Resizing the graph when toggling details must not undo a deliberate pan or zoom.
    if (manuallyPositioned.current) return;
    if (!size.width || !size.height || !selected) return;
    reveal({ x: selected.x * frame.sx + frame.x, y: selected.y * frame.sy + frame.y });
  }, [selected?.key, viewKey, size.width, size.height]);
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
    const margin = Math.min(80, size.width / 4);
    const dx = Math.max(margin, Math.min(size.width - margin, p.x)) - p.x;
    const dy = Math.max(24, Math.min(size.height - 42, p.y)) - p.y;
    if (dx || dy) move({ ...frame, x: frame.x + dx, y: frame.y + dy }, false);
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
    move();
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
