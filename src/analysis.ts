import type { ComplexPoint, OrbitResult } from "./types";

export interface OrbitAnalysis {
  finitePoints: number;
  minMagnitude: number | null;
  maxMagnitude: number | null;
  finalMagnitude: number | null;
  lastStep: number | null;
}

/** Descriptive statistics only; a finite orbit does not prove boundedness or convergence. */
export function analyzeOrbit(orbit: OrbitResult): OrbitAnalysis {
  const finite: ComplexPoint[] = orbit.points.filter(p => Number.isFinite(p.re) && Number.isFinite(p.im));
  const magnitudes = finite.map(p => Math.hypot(p.re, p.im));
  const last = orbit.points[orbit.points.length - 1];
  const previous = orbit.points[orbit.points.length - 2];
  const lastFinite = last && Number.isFinite(last.re) && Number.isFinite(last.im);
  const prevFinite = previous && Number.isFinite(previous.re) && Number.isFinite(previous.im);
  return {
    finitePoints: finite.length,
    minMagnitude: magnitudes.length ? Math.min(...magnitudes) : null,
    maxMagnitude: magnitudes.length ? Math.max(...magnitudes) : null,
    finalMagnitude: lastFinite ? Math.hypot(last.re, last.im) : null,
    lastStep: lastFinite && prevFinite ? Math.hypot(last.re - previous.re, last.im - previous.im) : null,
  };
}
