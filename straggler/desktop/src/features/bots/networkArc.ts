import type { Point } from './network';

// Quadratic control points on either side of the chord let links skirt
// nearby nodes. Keep the same curve for drawing, hit testing and focus.
export function networkArc(
  a: Point,
  b: Point,
  obstacles: (Point & { radius: number })[],
  dense: boolean,
) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / length,
    uy = dy / length;
  const bend = Math.min(dense ? 12 : 36, length * (dense ? 0.04 : 0.09));
  let best = bend,
    cost = Infinity;
  for (const offset of [bend, -bend, 2 * bend, -2 * bend]) {
    let score = Math.abs(offset) * 0.1;
    for (const p of obstacles) {
      const x = p.x - a.x,
        y = p.y - a.y;
      const t = (x * ux + y * uy) / length;
      if (t <= 0.000001 || t >= 0.999999) continue;
      const distance = Math.abs(y * ux - x * uy - 4 * t * (1 - t) * offset);
      score += Math.max(0, p.radius + 5 - distance);
    }
    if (score < cost) {
      best = offset;
      cost = score;
    }
    if (score === Math.abs(offset) * 0.1) break;
  }
  const mx = (a.x + b.x) / 2,
    my = (a.y + b.y) / 2;
  const focus = { x: mx - uy * best, y: my + ux * best };
  return {
    focus,
    path: `M${a.x} ${a.y} Q${mx - 2 * uy * best} ${my + 2 * ux * best} ${b.x} ${b.y}`,
  };
}
