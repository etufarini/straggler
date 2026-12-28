import { networkLabels } from './networkLabels';
import { networkArc } from './networkArc';
import { Plus, Minus, Scan } from 'lucide-react';
import { useNetworkCamera, type CameraMemory } from './useNetworkCamera';
import { useLayoutEffect, useMemo, type RefObject, useState } from 'react';
import { type Connection, tagKey, fileKey, network, type Scene, type Vertex } from './network';
import type { Row } from './domain';
import { fileLabels } from './fileNames';
import './network.css';

export type NetworkMemory = { scene?: Scene; camera?: CameraMemory; isolates?: boolean };
type Props = {
  memory: RefObject<NetworkMemory>;
  rows: Row[];
  buckets: { Unconnected: Row[]; Untagged: Row[] };
  explore: (scope: 'Unconnected' | 'Untagged' | [string, string]) => void;
  filterKey: string;
  active?: string;
  selected?: Row;
  showDetails?: () => void;
  connections: Connection[];
  open: (row: Row) => void;
  enter: (tag: string) => void;
};
function count(n: number, noun = 'file') {
  return n + ' ' + noun + (n === 1 ? '' : 's');
}
function short(name: string, limit = 20) {
  return name.length <= limit ? name : name.slice(0, limit - 8) + '…' + name.slice(-7);
}

function Cluster({ members, radius, slot }: { members: Row[]; radius: number; slot: number }) {
  const size = Math.max(0.8, Math.min(4.5, (radius * 0.37) / Math.sqrt(members.length)));
  return (
    <>
      <circle className="cluster-disk" r={radius} />
      {members.map((row, i) => {
        const angle = i * 2.399963 - 1.42 + slot * 0.73;
        const distance = radius * 0.7 * Math.sqrt((i + 0.5) / members.length);
        const shared = row.groups.length > 1;
        return (
          <g
            key={row.id}
            transform={`translate(${Math.cos(angle) * distance} ${Math.sin(angle) * distance})`}
          >
            <circle
              className={shared ? 'shared-dot' : 'file-dot'}
              r={shared ? size * 1.35 : size}
            />
          </g>
        );
      })}
    </>
  );
}

export function BotNetwork({
  rows,
  memory,
  buckets,
  explore,
  filterKey,
  active,
  selected,
  showDetails,
  connections,
  open,
  enter,
}: Props) {
  const scene = useMemo(() => network(rows, active, memory.current.scene), [rows, active, memory]);
  useLayoutEffect(() => {
    memory.current.scene = scene;
  }, [scene, memory]);
  const { vertices, edges, center } = scene;
  const [isolates, showIsolates] = useState(() => memory.current.isolates ?? true);
  const [hover, inspect] = useState('');
  const file = selected ? fileKey(selected.id) : '';
  const target = vertices.get(hover) ?? vertices.get(file);
  const connected = new Set(connections.map(({ row }) => fileKey(row.id)));
  const branch = new Set([target?.key]);
  for (const { from, to } of edges) {
    if (from === target?.key) branch.add(to);
    if (to === target?.key) branch.add(from);
  }
  if (target?.key === file) for (const key of connected) branch.add(key);
  const list = [...vertices.values()];
  const bounds = list.flatMap((v) => {
    if (center) return [v, { x: -v.x, y: -v.y }];
    const padding = v.row ? 0 : 70;
    return [
      { x: v.x - padding, y: v.y - padding },
      { x: v.x + padding, y: v.y + padding + (!center ? 30 : 0) },
    ];
  });
  const { size, frame, zoom, reset, reveal, controls } = useNetworkCamera(
    bounds,
    JSON.stringify([center, filterKey]),
    memory,
    vertices.get(file),
  );
  const points = list.map((v) => ({
    ...v,
    x: v.x * frame.sx + frame.x,
    y: v.y * frame.sy + frame.y,
  }));
  const positions = new Map(points.map((v) => [v.key, v]));
  const tags = list.filter((v) => !v.row).length;
  function title(v: Vertex) {
    return v.row
      ? [v.label, v.row.status, v.row.badge, connected.has(v.key) ? 'Connected' : '']
          .filter(Boolean)
          .join(' · ')
      : v.label +
          ' · ' +
          (center && v.key !== center ? v.members.length + ' shared' : count(v.members.length));
  }
  const members = vertices.get(center)?.members ?? [];
  const names = fileLabels(members);
  const dense = members.length > 12;
  // The hub already expresses the common tag. In a crowded branch reserve
  // direct links for an additional shared tag or the file being inspected.
  const direct = new Set<string>();
  if (selected && dense) {
    for (const { row, shared } of connections) {
      const key = fileKey(row.id);
      if (positions.has(key) && shared.some((tag) => !active || tagKey(tag) !== tagKey(active)))
        direct.add(key);
      if (direct.size === 6) break;
    }
    if (connected.has(hover)) direct.add(hover);
  }
  function radiusFor(v: Vertex) {
    if (v.row) return 9;
    if (center) return v.key === center ? 20 : 12;
    return Math.min(
      145,
      (43 + Math.min(26, Math.sqrt(v.members.length) * 5)) * Math.min(2.2, frame.scale),
    );
  }

  function priority(v: Vertex) {
    if (v.key === center) return 0;
    if (v.key === target?.key) return 1;
    if (v.key === file) return 2;
    if (!v.row) return 3;
    return direct.has(v.key) || v.row.groups.length > 1 ? 4 : 5;
  }
  const measure = useMemo(() => document.createElement('canvas').getContext('2d')!, []);
  const captions = networkLabels(
    points,
    size,
    radiusFor,
    (v) => (v.row ? (names.get(v.row.id) ?? v.label) : v.label),
    priority,
    measure,
    dense ? frame.scale : 1,
  );
  const isolated = (['Unconnected', 'Untagged'] as const).filter((name) => buckets[name].length);
  const obstacles = points
    .filter((v) => !v.row)
    .map((v) => ({ x: v.x, y: v.y, radius: radiusFor(v) }));
  function connection(from: string, to: string, style: string, shared?: number) {
    const a = positions.get(from),
      b = positions.get(to);
    if (!a || !b) return null;
    const { path: arc, focus } = networkArc(a, b, obstacles, dense);
    const bright = target && (target.key === from || target.key === to);
    const weight = shared ? 1.5 + Math.min(3, Math.log2(shared)) : 1.25;
    const showShared = () => explore([a.label, b.label]);
    return (
      <g key={JSON.stringify([from, to, style])}>
        <path
          className={bright ? style + ' highlighted-edge' : style}
          d={arc}
          opacity={
            target && !bright
              ? 0.22
              : dense && style === 'tag-edge' && from === center && !bright
                ? 0.32
                : 1
          }
          strokeWidth={bright ? weight + 1 : weight}
        >
          {shared && <title>{shared} shared</title>}
        </path>
        {shared && (
          <path
            className="network-hit"
            role="link"
            tabIndex={0}
            aria-label={a.label + ' and ' + b.label + ' · ' + shared + ' shared'}
            d={arc}
            onFocus={() => reveal(focus)}
            onClick={showShared}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                showShared();
              }
            }}
          >
            <title>
              {a.label} · {b.label} · {shared} shared
            </title>
          </path>
        )}
      </g>
    );
  }
  return (
    <div className="bot-network">
      <div className="network-bar">
        <span title={target && title(target)}>
          {target
            ? title(target)
            : center
              ? title(vertices.get(center)!)
              : count(rows.length) + ' · ' + count(tags, 'tag')}
        </span>
        {!center && isolated.length > 0 && (
          <button
            aria-pressed={isolates}
            onClick={() => {
              memory.current.isolates = !isolates;
              showIsolates(!isolates);
            }}
          >
            {isolates ? 'Hide' : 'Show'} isolated files
          </button>
        )}
        <button aria-label="Zoom out" onClick={() => zoom(0.75)}>
          <Minus size={16} />
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(4 / 3)}>
          <Plus size={16} />
        </button>
        <button onClick={reset}>
          <Scan size={16} /> Fit to view
        </button>
        {showDetails && <button onClick={showDetails}>Show details</button>}
      </div>
      <svg {...controls} role="group" aria-label="Bot network">
        {edges.map((edge) =>
          connection(
            edge.from,
            edge.to,
            center ? 'tag-edge' : 'group-edge',
            center ? undefined : edge.shared,
          ),
        )}
        {selected &&
          [...(dense ? direct : connected)].map((key) => connection(file, key, 'file-edge'))}
        {points.map((v) => {
          const isCenter = v.key === center;
          const current = v.key === file;
          const cluster = !center && !v.row;
          const radius = radiusFor(v);
          const caption = captions.get(v.key);
          function activate() {
            inspect('');
            if (v.row) open(v.row);
            else enter(isCenter ? '' : v.label);
          }

          const relatedCount =
            center && !isCenter ? v.members.length + ' shared' : count(v.members.length);
          return (
            <g
              key={v.key}
              transform={`translate(${v.x} ${v.y})`}
              role="button"
              aria-label={title(v)}
              aria-pressed={current || isCenter}
              tabIndex={0}
              className={v.row ? 'bot-leaf' : isCenter ? 'bot-center' : 'bot-hub'}
              opacity={
                current || !target || isCenter || direct.has(v.key)
                  ? 1
                  : branch.has(v.key)
                    ? dense
                      ? 0.76
                      : 1
                    : 0.68
              }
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
              {cluster ? (
                <>
                  <Cluster slot={v.slot} members={v.members} radius={radius} />
                  {frame.scale > 2 &&
                    radius > 87 &&
                    v.members.slice(0, 5).map((r, i) => (
                      <text
                        key={r.id}
                        textAnchor="middle"
                        className="file-label"
                        y={(i - (Math.min(5, v.members.length) - 1) / 2) * 21}
                      >
                        {short(r.name, 18)}
                      </text>
                    ))}
                </>
              ) : v.row ? (
                <>
                  <circle r={14} fill="transparent" />
                  <circle
                    r={Math.max(3, Math.min(7, frame.scale * (dense ? 6 : 10)))}
                    className={v.row.groups.length > 1 ? 'shared-dot' : 'file-dot'}
                  />
                  {(current || target?.key === v.key) && (
                    <circle r={12} fill="none" stroke="currentColor" strokeWidth="2" />
                  )}
                </>
              ) : (
                <circle r={radius} className="cluster-disk" />
              )}
              {caption && (
                <text
                  textAnchor="middle"
                  x={caption.x}
                  y={caption.y}
                  className={v.row ? 'file-label' : 'group-label'}
                >
                  {caption.lines.map((line, i) => (
                    <tspan key={i} x={caption.x} dy={i ? 18 : 0}>
                      {i ? ` ${line}` : line}
                    </tspan>
                  ))}
                  {!v.row && (
                    <tspan className="group-count" x={caption.x} dy="18">
                      {relatedCount}
                    </tspan>
                  )}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {!center && isolates && isolated.length > 0 && (
        <div className="network-isolates">
          {isolated.map((name) => (
            <button key={name} onClick={() => explore(name)}>
              <svg width="48" height="48" aria-hidden="true">
                <g transform="translate(24 24)">
                  <Cluster members={buckets[name]} radius={21} slot={0} />
                </g>
              </svg>
              <span>
                {name}
                <small>{count(buckets[name].length)}</small>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
