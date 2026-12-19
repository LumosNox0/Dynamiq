import type { ComplexPoint, OrbitResult } from "./types";

export interface OrbitAnalysis {
  finitePoints: number;
  minMagnitude: number | null;
  maxMagnitude: number | null;
  finalMagnitude: number | null;
  lastStep: number | null;
  apparentPeriod: number | null;
}

/** Descriptive statistics only; a finite orbit does not prove boundedness or convergence. */
export function analyzeOrbit(orbit: OrbitResult): OrbitAnalysis {
  const finite: ComplexPoint[] = orbit.points.filter(p => Number.isFinite(p.re) && Number.isFinite(p.im));
  const magnitudes = finite.map(p => Math.hypot(p.re, p.im));
  const last = orbit.points[orbit.points.length - 1];
  const previous = orbit.points[orbit.points.length - 2];
  const lastFinite = last && Number.isFinite(last.re) && Number.isFinite(last.im);
  const prevFinite = previous && Number.isFinite(previous.re) && Number.isFinite(previous.im);
  // Three repeated cycles reduce accidental matches but do not prove periodicity.
  let apparentPeriod: number | null = null;
  if (!orbit.escaped && finite.length === orbit.points.length) {
    const points = orbit.points;
    for (let period = 1; period <= Math.min(32, Math.floor((points.length - 1) / 3)); period++) {
      let matches = true;
      for (let j = 0; j < period * 2; j++) {
        const a = points[points.length - 1 - j], b = points[points.length - 1 - j - period];
        const tolerance = 1e-7 * Math.max(1, Math.hypot(a.re, a.im), Math.hypot(b.re, b.im));
        if (Math.hypot(a.re - b.re, a.im - b.im) > tolerance) { matches = false; break; }
      }
      if (matches) { apparentPeriod = period; break; }
    }
  }
  return {
    apparentPeriod,
    finitePoints: finite.length,
    minMagnitude: magnitudes.length ? Math.min(...magnitudes) : null,
    maxMagnitude: magnitudes.length ? Math.max(...magnitudes) : null,
    finalMagnitude: lastFinite ? Math.hypot(last.re, last.im) : null,
    lastStep: lastFinite && prevFinite ? Math.hypot(last.re - previous.re, last.im - previous.im) : null,
  };
}

/** Machine-readable export of the sampled points, including the initial value. */
export function orbitToCsv(orbit: OrbitResult): string {
  return "iteration,real,imaginary,magnitude\n" + orbit.points.map((p, i) =>
    `${i},${Number.isFinite(p.re) ? p.re : ""},${Number.isFinite(p.im) ? p.im : ""},${Number.isFinite(p.re) && Number.isFinite(p.im) ? Math.hypot(p.re, p.im) : ""}`
  ).join("\n") + "\n";
}
