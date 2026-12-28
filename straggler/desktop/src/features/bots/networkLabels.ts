import type { Vertex } from './network';

type Caption = { x: number; y: number; lines: string[] };
type Box = { x: number; y: number; half: number; height: number };

function variants(text: string, measure: (line: string) => number) {
  const options = [[text]];
  const words = text.split(/\s+/);
  if (words.length > 1) {
    let best = Infinity;
    for (let i = 1; i < words.length; i++) {
      const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const width = Math.max(...lines.map(measure));
      if (width < best) {
        best = width;
        options[1] = lines;
      }
    }
  }
  return options;
}

// Place whole words before sacrificing a label. The inspection bar always
// exposes the full name, including when a single word exceeds the viewport.
export function networkLabels(
  points: Vertex[],
  size: { width: number; height: number },
  radius: (v: Vertex) => number,
  name: (v: Vertex) => string,
  priority: (v: Vertex) => number,
  measure: CanvasRenderingContext2D,
  scale: number,
) {
  const result = new Map<string, Caption>();
  const taken: Box[] = [];
  const font = getComputedStyle(document.body).fontFamily;
  const width = (line: string) => measure.measureText(line).width;
  for (const v of [...points].sort((a, b) => priority(a) - priority(b))) {
    if (v.x < 0 || v.x > size.width || v.y < 0 || v.y > size.height) continue;
    if (v.row && priority(v) === 5 && v.slot % Math.max(1, Math.ceil(1 / scale)) !== 0) continue;
    measure.font = v.row ? '13px ' + font : '600 15px ' + font;
    const label = name(v);
    for (const lines of v.row ? [[label]] : variants(label, width)) {
      const half = Math.max(v.row ? 0 : 68, ...lines.map(width)) / 2 + 7;
      const height = v.row ? 11 : lines.length * 9 + 12;
      if (half > 135 || half * 2 > size.width) continue;
      const x = Math.min(size.width - half, Math.max(half, v.x));
      const gap = radius(v) + height + 5;
      for (const y of [v.y + gap, v.y - gap]) {
        if (y < height || y + height > size.height) continue;
        if (
          taken.some(
            (p) => Math.abs(p.x - x) < half + p.half && Math.abs(p.y - y) < height + p.height,
          )
        )
          continue;
        if (
          points.some(
            (p) =>
              p !== v &&
              Math.hypot(
                Math.max(0, Math.abs(p.x - x) - half),
                Math.max(0, Math.abs(p.y - y) - height),
              ) <
                radius(p) + 2,
          )
        )
          continue;
        taken.push({ x, y, half, height });
        result.set(v.key, { x: x - v.x, y: y - v.y - height + 15, lines });
        break;
      }
      if (result.has(v.key)) break;
    }
  }
  return result;
}
