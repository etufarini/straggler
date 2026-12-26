import { useLayoutEffect, useRef, useState } from 'react';
import { fileKey, network, root, tagKey, type Point, type Vertex } from './network';
import type { Row } from './domain';
import './network.css';

type Props = {
  name: string;
  rows: Row[];
  active?: string;
  selected?: Row;
  connections: Row[];
  open: (row: Row) => void;
  enter: (tag: string) => void;
};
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
  const scale = Math.min(
    1.85,
    Math.max(80, width - 164) / Math.max(1, right - left),
    Math.max(100, height - 114) / Math.max(1, bottom - top),
  );
  return {
    scale,
    x: width / 2 - (scale * (left + right)) / 2,
    y: height / 2 - (scale * (top + bottom)) / 2,
  };
}
function curve(a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  return `M${a.x},${a.y} c${dx * 0.42 - dy * 0.18},${dy * 0.42 + dx * 0.18} ${dx * 0.58 + dy * 0.14},${dy * 0.58 - dx * 0.14} ${dx},${dy}`;
}
function radius(v: Vertex) {
  return v.key === root ? 15 : v.row ? 5 : Math.min(14, 8 + Math.sqrt(v.count));
}
function caption(v: Vertex) {
  return v.row ? v.label : v.label + ' · ' + v.count;
}
// Reserve screen space for higher-priority labels first. A focused node
// always gets a label even when the overview is too dense to show every name.
function captions(
  points: Vertex[],
  highlight: string,
  branch: Set<string>,
  size: Size,
  scale: number,
) {
  const labels = new Map<string, number>();
  const boxes: Point[] = [];
  const priority = (v: Vertex) =>
    v.key === highlight ? 0 : v.key === root ? 1 : !v.row ? 2 : branch.has(v.key) ? 3 : 4;
  for (const v of [...points].sort((a, b) => priority(a) - priority(b))) {
    if (priority(v) === 4 && scale < 1) continue;
    if (v.x < 0 || v.x > size.width || v.y < 0 || v.y > size.height) continue;
    const x = Math.max(74, Math.min(size.width - 74, v.x));
    for (const side of [1, -1]) {
      const y = v.y + side * (radius(v) + 17);
      if (
        y < 12 ||
        y > size.height - 12 ||
        boxes.some((p) => Math.abs(p.x - x) < 148 && Math.abs(p.y - y) < 26)
      )
        continue;
      if (
        v.key !== highlight &&
        points.some((p) => p !== v && Math.abs(p.x - x) < 80 && Math.abs(p.y - y) < radius(p) + 12)
      )
        continue;
      boxes.push({ x, y });
      labels.set(v.key, y);
      break;
    }
  }
  return labels;
}

export function BotNetwork({ name, rows, active, selected, connections, open, enter }: Props) {
  const area = useRef<SVGSVGElement>(null);
  const [size, resize] = useState({ width: 800, height: 420 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      resize({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  const previous = useRef(new Map<string, Vertex>());
  const nodes = network(rows, name, previous.current);
  useLayoutEffect(() => {
    previous.current = nodes;
  }, [nodes]);
  const [hover, inspect] = useState('');
  const group = active ? tagKey(active) : '';
  const file = selected ? fileKey(selected.id) : '';
  const focus = nodes.get(file) || nodes.get(group);
  const target = nodes.get(hover) || focus;
  const connected = new Set(connections.map((r) => fileKey(r.id)));
  const vertices = [...nodes.values()];
  function related(v: Vertex, to?: Vertex) {
    if (
      !to ||
      to.key === root ||
      v === to ||
      v.parents.includes(to.key) ||
      to.parents.includes(v.key)
    )
      return true;
    return to.key === file && connected.has(v.key);
  }
  const branch = new Set(vertices.filter((v) => related(v, target)).map((v) => v.key));
  const frame = fit(
    vertices.filter((v) => related(v, focus)),
    size,
  );
  const points = vertices.map((v) => ({
    ...v,
    x: v.x * frame.scale + frame.x,
    y: v.y * frame.scale + frame.y,
  }));
  const positions = new Map(points.map((v) => [v.key, v]));
  const labels = captions(points, target?.key ?? '', branch, size, frame.scale);
  return (
    <div className="bot-network">
      <svg ref={area} role="group" aria-label="Bot network">
        {points.map((v) =>
          v.parents.map((key) => (
            <path
              key={JSON.stringify([v.key, key])}
              d={curve(positions.get(key)!, v)}
              className={key === root ? 'run-edge' : 'tag-edge'}
              opacity={!target ? 1 : branch.has(key) && branch.has(v.key) ? 1 : 0.16}
            />
          )),
        )}
        {selected &&
          positions.has(file) &&
          points
            .filter((v) => connected.has(v.key))
            .map((v) => (
              <path key={v.key} className="file-edge" d={curve(positions.get(file)!, v)} />
            ))}
        {points.map((v) => {
          const r = radius(v);
          const current = v.key === focus?.key;
          const title = v.row
            ? [v.label, v.row.status, v.row.badge, connected.has(v.key) ? 'Connected' : '']
                .filter(Boolean)
                .join(' · ')
            : caption(v) + ' files';
          function activate() {
            if (v.row) open(v.row);
            else enter(v.key === root ? '' : v.label);
          }
          return (
            <g
              key={v.key}
              transform={`translate(${v.x} ${v.y})`}
              role="button"
              aria-label={title}
              aria-pressed={current}
              tabIndex={0}
              className={v.key === root ? 'bot-core' : v.row ? 'bot-leaf' : 'bot-hub'}
              opacity={branch.has(v.key) ? 1 : 0.38}
              onMouseEnter={() => inspect(v.key)}
              onMouseLeave={() => inspect('')}
              onFocus={() => inspect(v.key)}
              onBlur={() => inspect('')}
              onClick={activate}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  activate();
                }
              }}
            >
              <title>{title}</title>
              <circle r={Math.max(13, r + 6)} fill="currentColor" opacity=".12" />
              <circle r={r} fill="currentColor" stroke="var(--ui-deep)" strokeWidth="2" />
              {!v.row && <circle r={r * 0.42} fill="var(--ui-deep)" />}
              {(current || target?.key === v.key) && (
                <circle r={r + 5} fill="none" stroke="currentColor" strokeWidth="2" />
              )}
            </g>
          );
        })}
        {points.map((v) => {
          const y = labels.get(v.key);
          if (y === undefined) return null;
          const x = Math.max(74, Math.min(size.width - 74, v.x));
          const text = caption(v);
          const short = text.length > 21 ? text.slice(0, 10) + '…' + text.slice(-9) : text;
          return (
            <text
              key={v.key}
              x={x}
              y={y + 4}
              opacity={branch.has(v.key) ? 1 : 0.55}
              textAnchor="middle"
              fontWeight={v.row ? 400 : 600}
            >
              {short}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
