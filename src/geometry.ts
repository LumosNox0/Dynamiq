/** Clip a line segment to a rectangle without discarding paths that start off-screen. */
export function clipSegment(
  x0: number, y0: number, x1: number, y1: number, width: number, height: number,
): [number, number, number, number] | null {
  if (![x0, y0, x1, y1, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const dx = x1 - x0, dy = y1 - y0;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  let lo = 0, hi = 1;
  for (const [p, q] of [[-dx, x0], [dx, width - x0], [-dy, y0], [dy, height - y0]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) lo = Math.max(lo, r); else hi = Math.min(hi, r);
    if (lo > hi) return null;
  }
  return [x0 + lo * dx, y0 + lo * dy, x0 + hi * dx, y0 + hi * dy];
}
