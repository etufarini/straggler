import { Plus, Minus, Scan } from 'lucide-react';
import { useNetworkCamera } from './useNetworkCamera';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fileKey, network, root, tagKey, type Point, type Vertex } from './network';
import type { Row } from './domain';
import './network.css';

type Props = {
  name: string;
  rows: Row[];
  filterKey: string;
  active?: string;
  selected?: Row;
  connections: Row[];
  open: (row: Row) => void;
  enter: (tag: string) => void;
};
type Size = { width: number; height: number };
function curve(a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  return `M${a.x},${a.y} c${dx * 0.42 - dy * 0.18},${dy * 0.42 + dx * 0.18} ${dx * 0.58 + dy * 0.14},${dy * 0.58 - dx * 0.14} ${dx},${dy}`;
}
function radius(v: Vertex) {
  return v.key === root ? 15 : v.row ? 5 : Math.min(14, 8 + Math.sqrt(v.count));
}
function count(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's');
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
    if (v.row && v.key !== highlight && scale < 0.8) continue;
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
        points.some(
          (p) =>
            p !== v &&
            (!p.row || scale >= 0.8) &&
            Math.abs(p.x - x) < 80 &&
            Math.abs(p.y - y) < radius(p) + 12,
        )
      )
        continue;
      boxes.push({ x, y });
      labels.set(v.key, y);
      break;
    }
  }
  return labels;
}

export function BotNetwork({
  name,
  rows,
  filterKey,
  active,
  selected,
  connections,
  open,
  enter,
}: Props) {
  const previous = useRef(new Map<string, Vertex>());
  const nodes = useMemo(() => network(rows, name, previous.current), [rows, name]);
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
  const { size, frame, zoom, reset, reveal, controls } = useNetworkCamera(
    vertices,
    vertices.filter((v) => related(v, focus)),
    JSON.stringify([focus?.key, filterKey]),
  );
  const points = vertices.map((v) => ({
    ...v,
    x: v.x * frame.sx + frame.x,
    y: v.y * frame.sy + frame.y,
  }));
  const positions = new Map(points.map((v) => [v.key, v]));
  const labels = captions(points, target?.key ?? '', branch, size, frame.scale);
  return (
    <div className="bot-network">
      <div className="network-bar">
        <span aria-live="polite">
          {hover && target
            ? target.row
              ? [target.label, target.row.status, target.row.badge].filter(Boolean).join(' · ')
              : target.label + ' · ' + count(target.count, 'file')
            : count(rows.length, 'file') + ' · ' + count(nodes.size - rows.length - 1, 'tag')}
        </span>
        <button aria-label="Zoom out" onClick={() => zoom(0.75)}>
          <Minus size={16} />
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(4 / 3)}>
          <Plus size={16} />
        </button>
        <button onClick={reset}>
          <Scan size={16} /> Fit to view
        </button>
      </div>
      <svg {...controls} role="group" aria-label="Bot network">
        {points.map((v) =>
          v.parents.map((key) => (
            <path
              key={JSON.stringify([v.key, key])}
              d={curve(positions.get(key)!, v)}
              strokeOpacity={target || !v.row ? 1 : Math.max(0.38, Math.min(1, frame.scale * 1.35))}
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
          const r = v.row
            ? Math.max(2, Math.min(5, frame.scale * 6))
            : radius(v) * Math.min(1, Math.max(0.52, frame.scale * 2.7));
          const current = v.key === focus?.key;
          const title = v.row
            ? [v.label, v.row.status, v.row.badge, connected.has(v.key) ? 'Connected' : '']
                .filter(Boolean)
                .join(' · ')
            : v.label + ' · ' + count(v.count, 'file');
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
              onFocus={() => {
                inspect(v.key);
                reveal(v);
              }}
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
              <circle
                r={v.row ? Math.max(4, Math.min(13, frame.scale * 16)) : r + 6}
                fill="currentColor"
                opacity=".12"
              />
              <circle
                r={r}
                fill="currentColor"
                stroke="var(--ui-deep)"
                strokeWidth={r < 4 ? 0.7 : 2}
              />
              {!v.row && <circle r={r * 0.42} fill="var(--ui-deep)" />}
              {(current || target?.key === v.key) && (
                <circle r={r + 5} fill="none" stroke="currentColor" strokeWidth={r < 4 ? 0.7 : 2} />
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
