import type { ViewState } from "./types";

// Finite guardrails prevent arithmetic overflow/underflow; these are not a deep-zoom renderer.
export const MIN_SCALE = 1e-300;
export const MAX_SCALE = 1e100;

export function scaleBy(scale: number, factor: number): number {
  if (!Number.isFinite(scale) || scale <= 0 || Number.isNaN(factor) || factor < 0) return scale;
  const next = scale * factor;
  if (!Number.isFinite(next)) return MAX_SCALE;
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, next));
}

/** At this scale double precision cannot reliably distinguish neighboring pixels. */
export function precisionLimited(view: ViewState): boolean {
  const magnitude = Math.max(Math.abs(view.centerRe), Math.abs(view.centerIm));
  return view.scale <= Math.max(1e-160, magnitude * Number.EPSILON * 4);
}
