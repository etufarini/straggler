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
            <circle fill={shared ? 'url(#shared-glow)' : 'url(#file-glow)'} r={size * 3.4} />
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
  // At small scales a full tag rectangle can cover the innermost files.
  // Leave the tag in the breadcrumb and keep a focusable marker instead.
  const compact = dense && frame.scale < 0.25;
  const labels = new Set<string>();
  const captions = new Map<string, { y: number; limit: number; half: number }>();
  function radiusFor(v: Vertex) {
    return Math.min(
      145,
      (43 + Math.min(26, Math.sqrt(v.members.length) * 5)) * Math.min(2.2, frame.scale),
    );
  }
  const taken: { x: number; y: number }[] = [];
  function priority(v: Vertex) {
    if (v.key === center) return compact ? 4 : 0;
    if (v.key === target?.key) return 1;
    if (v.key === file) return 2;
    if (!v.row) return 3;
    return direct.has(v.key) || v.row.groups.length > 1 ? 4 : 5;
  }
  for (const v of [...points].sort((a, b) => priority(a) - priority(b))) {
    if (v.x < 0 || v.x > size.width || v.y < 0 || v.y > size.height) continue;
    if (!center) {
      // Test estimated caption rectangles against both disks and earlier
      // captions. Shrink or move the caption before hiding it until zoom.
      const radius = radiusFor(v);
      for (const limit of [30, 22, 15]) {
        const half = Math.max(32, Math.min(limit, v.label.length) * 4.7 + 6);
        if (v.x - half < 0 || v.x + half > size.width) continue;
        const y = [radius + 20, -radius - 27].find((offset) => {
          const middle = v.y + offset + 4;
          if (middle < 22 || middle > size.height - 22) return false;
          return !points.some((p) => {
            const caption = captions.get(p.key);
            if (
              caption &&
              Math.abs(p.y + caption.y + 4 - middle) < 43 &&
              Math.abs(p.x - v.x) < half + caption.half
            )
              return true;
            return (
              p !== v &&
              Math.hypot(
                Math.max(0, Math.abs(p.x - v.x) - half),
                Math.max(0, Math.abs(p.y - middle) - 20),
              ) <
                radiusFor(p) + 3
            );
          });
        });
        if (y !== undefined) {
          captions.set(v.key, { y, limit, half });
          labels.add(v.key);
          break;
        }
      }
      continue;
    }
    if (dense && priority(v) === 5 && v.slot % Math.max(1, Math.floor(1.8 / frame.scale)) !== 0)
      continue;
    if (
      !taken.some(
        (p) =>
          Math.abs(p.x - v.x) < (dense ? 164 : v.row ? 116 : 140) &&
          Math.abs(p.y - v.y) < (dense ? 57 : 49),
      )
    ) {
      taken.push(v);
      labels.add(v.key);
    }
  }
  const isolated = (['Unconnected', 'Untagged'] as const).filter((name) => buckets[name].length);
  function connection(from: string, to: string, style: string, shared?: number) {
    const a = positions.get(from),
      b = positions.get(to);
    if (!a || !b) return null;
    // Bend perpendicular to the chord. Keep the hit area and keyboard focus on the same arc.
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const bend = Math.min(dense ? 0.08 : 0.18, 72 / Math.max(1, Math.hypot(dx, dy)));
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const arc = `M${a.x} ${a.y} Q${mx - dy * bend} ${my + dx * bend} ${b.x} ${b.y}`;
    const bright = target && (target.key === from || target.key === to);
    const weight = 1.5 + Math.min(4, Math.log2(shared ?? 1));
    const showShared = () => explore([a.label, b.label]);
    return (
      <g key={JSON.stringify([from, to, style])}>
        <path
          className={style}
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
            onFocus={() => reveal({ x: mx - (dy * bend) / 2, y: my + (dx * bend) / 2 })}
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
      {target && (
        <div className="network-focus" aria-hidden="true">
          {title(target)}
        </div>
      )}
      <svg {...controls} role="group" aria-label="Bot network">
        <defs>
          <radialGradient id="cluster-volume" cx="32%" cy="24%" r="80%">
            <stop stopColor="#526580" />
            <stop offset=".48" stopColor="#2b394f" />
            <stop offset=".89" stopColor="#111b2d" />
            <stop offset="1" stopColor="#263750" />
          </radialGradient>
          <linearGradient id="cluster-rim" x2="65%" y2="100%">
            <stop stopColor="#ffdeab" />
            <stop offset=".58" stopColor="#b68b5c" />
            <stop offset="1" stopColor="#53473e" />
          </linearGradient>
          <radialGradient id="file-volume" cx="30%" cy="25%" r="78%">
            <stop stopColor="#fffaf0" />
            <stop offset=".55" stopColor="#ffcf85" />
            <stop offset="1" stopColor="#b8753d" />
          </radialGradient>
          <radialGradient id="shared-volume" cx="30%" cy="25%" r="78%">
            <stop stopColor="#efffff" />
            <stop offset=".55" stopColor="#61d6ff" />
            <stop offset="1" stopColor="#2485af" />
          </radialGradient>
          <radialGradient id="shared-glow">
            <stop stopColor="#61d6ff" stopOpacity=".6" />
            <stop offset="1" stopColor="#61d6ff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="file-glow">
            <stop stopColor="var(--ui-focus-outline)" stopOpacity=".55" />
            <stop offset="1" stopColor="var(--ui-focus-outline)" stopOpacity="0" />
          </radialGradient>
        </defs>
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
          const crowdedTag =
            dense &&
            !v.row &&
            points.some((p) => p.row && Math.abs(p.x - v.x) < 78 && Math.abs(p.y - v.y) < 33);
          const visible = v.row
            ? labels.has(v.key)
            : !crowdedTag && (isCenter || labels.has(v.key));
          function activate() {
            if (v.row) open(v.row);
            else enter(isCenter ? '' : v.label);
          }
          const labelY = caption?.y ?? (v.row ? 27 : -3);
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
                    : 0.45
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
              <title>{title(v)}</title>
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
                  <circle
                    r={16}
                    fill={v.row.groups.length > 1 ? 'url(#shared-glow)' : 'url(#file-glow)'}
                  />
                  <circle
                    r={Math.max(3, Math.min(7, frame.scale * (dense ? 6 : 10)))}
                    className={v.row.groups.length > 1 ? 'shared-dot' : 'file-dot'}
                  />
                  {(current || target?.key === v.key) && (
                    <circle r={12} fill="none" stroke="currentColor" strokeWidth="2" />
                  )}
                </>
              ) : visible ? (
                <rect
                  x={-69}
                  width={138}
                  height={50}
                  y={-25}
                  rx={11}
                  className={isCenter ? 'center-label' : 'cluster-disk'}
                />
              ) : (
                <circle r={7} className="cluster-disk" />
              )}
              {caption && (
                <rect
                  x={-caption.half}
                  y={labelY - 15}
                  width={2 * caption.half}
                  height={38}
                  rx={6}
                  fill="var(--ui-deep)"
                  opacity={0.88}
                  pointerEvents="none"
                />
              )}
              {visible && (
                <text
                  textAnchor="middle"
                  y={labelY}
                  className={v.row ? 'file-label' : 'group-label'}
                >
                  {short(
                    v.row ? (names.get(v.row.id) ?? v.label) : v.label,
                    caption?.limit ?? (center && !v.row ? 16 : size.width < 500 ? 15 : 20),
                  )}
                  {!v.row && (
                    <tspan className="group-count" x="0" dy="18">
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
