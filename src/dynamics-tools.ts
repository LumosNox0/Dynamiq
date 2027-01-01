import { DEFAULT_FORMULA_PARAMS, type CompiledFormula, type FormulaParams } from "./formula";
import { computeOrbitWeb } from "./fractal";
import type { ComplexPoint, OrbitResult, PresetId } from "./types";

export interface DualOrbitResult {
  primary: OrbitResult;
  perturbed: OrbitResult;
  epsilon: number;
  separations: number[]; // |z2_n - z1_n| for each shared iteration
  logGrowth: number[]; // ln(|Δz_n| / epsilon)
  lyapunovEstimate: number | null; // finite-time Lyapunov exponent (per iteration)
  divergenceIter: number | null; // first iteration where |Δz_n| >= 0.1
}

/**
 * Traces two orbits starting epsilon apart to visualize sensitive dependence ("butterfly effect").
 * In Julia mode (or custom seed mode "c"), perturbs z0; otherwise perturbs parameter c.
 */
export function computeDualOrbit(
  preset: PresetId,
  z0: ComplexPoint,
  c: ComplexPoint,
  epsilon: number,
  maxIter: number,
  bailoutRadius: number,
  compiledFormula: CompiledFormula | null,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
  perturbZ0 = false,
): DualOrbitResult {
  const eps = Number.isFinite(epsilon) && epsilon > 0 ? epsilon : 1e-9;
  const primary = computeOrbitWeb(preset, z0, c, maxIter, bailoutRadius, compiledFormula, formulaParams);
  const z0b = perturbZ0 ? { re: z0.re + eps, im: z0.im } : z0;
  const cb = perturbZ0 ? c : { re: c.re + eps, im: c.im };
  const perturbed = computeOrbitWeb(preset, z0b, cb, maxIter, bailoutRadius, compiledFormula, formulaParams);

  const count = Math.min(primary.points.length, perturbed.points.length);
  const separations: number[] = [];
  const logGrowth: number[] = [];
  let divergenceIter: number | null = null;
  let lyapSum = 0;
  let lyapCount = 0;

  for (let i = 0; i < count; i++) {
    const a = primary.points[i];
    const b = perturbed.points[i];
    const sep =
      Number.isFinite(a.re) && Number.isFinite(a.im) && Number.isFinite(b.re) && Number.isFinite(b.im)
        ? Math.hypot(b.re - a.re, b.im - a.im)
        : NaN;
    separations.push(sep);
    if (Number.isFinite(sep) && sep > 0) {
      logGrowth.push(Math.log(sep / eps));
      if (divergenceIter === null && i > 0 && sep >= 0.1) {
        divergenceIter = i;
      }
      if (i > 0 && sep < 1) {
        const prev = separations[i - 1];
        if (Number.isFinite(prev) && prev > 1e-18) {
          lyapSum += Math.log(sep / prev);
          lyapCount++;
        }
      }
    } else {
      logGrowth.push(NaN);
    }
  }

  let lyapunovEstimate: number | null = null;
  if (lyapCount >= 2) {
    lyapunovEstimate = lyapSum / lyapCount;
  } else if (count >= 4) {
    const endIdx = Math.min(count - 1, divergenceIter ?? count - 1);
    const endSep = separations[endIdx];
    if (endIdx >= 1 && Number.isFinite(endSep) && endSep > 0) {
      lyapunovEstimate = Math.log(endSep / eps) / endIdx;
    }
  }

  return {
    primary,
    perturbed,
    epsilon: eps,
    separations,
    logGrowth,
    lyapunovEstimate,
    divergenceIter,
  };
}

/**
 * Solves f'(z) = 0 numerically for custom expressions using damped Newton iteration
 * on df/dz (with central finite-difference f''(z)). Deduplicates converged critical points.
 */
export function findCriticalPoints(
  compiledFormula: CompiledFormula,
  c: ComplexPoint = { re: 0, im: 0 },
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
  maxRoots = 6,
): ComplexPoint[] {
  const h = 1e-5;
  const fPrime = (zr: number, zi: number): [number, number] => {
    const res = compiledFormula.evalWithDerivatives(zr, zi, c.re, c.im, formulaParams);
    return [res.dz[0], res.dz[1]];
  };

  const seeds: ComplexPoint[] = [];
  for (let gx = -2; gx <= 2; gx++) {
    for (let gy = -2; gy <= 2; gy++) {
      seeds.push({ re: gx * 0.65 + 0.03, im: gy * 0.65 - 0.02 });
    }
  }
  seeds.unshift({ re: 0, im: 0 }, { re: 0.5, im: 0 }, { re: -0.5, im: 0 }, { re: 0, im: 0.5 }, { re: 0, im: -0.5 });

  const found: ComplexPoint[] = [];
  for (const seed of seeds) {
    let zr = seed.re;
    let zi = seed.im;
    let converged = false;
    for (let iter = 0; iter < 36; iter++) {
      const [fr, fi] = fPrime(zr, zi);
      if (!Number.isFinite(fr) || !Number.isFinite(fi)) break;
      const fMag = Math.hypot(fr, fi);
      if (fMag < 1e-7) {
        converged = true;
        break;
      }
      // Central finite-difference derivative of f'(z) -> f''(z)
      const [pxr, pxi] = fPrime(zr + h, zi);
      const [mxr, mxi] = fPrime(zr - h, zi);
      const dfr = (pxr - mxr) / (2 * h);
      const dfi = (pxi - mxi) / (2 * h);
      const denom = dfr * dfr + dfi * dfi;
      if (!Number.isFinite(denom) || denom < 1e-14) break;
      const sr = (fr * dfr + fi * dfi) / denom;
      const si = (fi * dfr - fr * dfi) / denom;
      const stepMag = Math.hypot(sr, si);
      const damp = stepMag > 1 ? 1 / stepMag : 1;
      zr -= sr * damp;
      zi -= si * damp;
      if (!Number.isFinite(zr) || !Number.isFinite(zi) || Math.hypot(zr, zi) > 100) break;
      if (stepMag < 1e-9 && fMag < 1e-4) {
        converged = true;
        break;
      }
    }
    if (!converged) continue;
    // Clean near-zero rounding noise
    const cleanR = Math.abs(zr) < 1e-8 ? 0 : zr;
    const cleanI = Math.abs(zi) < 1e-8 ? 0 : zi;
    if (found.every((p) => Math.hypot(p.re - cleanR, p.im - cleanI) > 1e-3)) {
      found.push({ re: cleanR, im: cleanI });
      if (found.length >= maxRoots) break;
    }
  }
  found.sort((a, b) => Math.hypot(a.re, a.im) - Math.hypot(b.re, b.im));
  return found;
}

/**
 * Fast apparent cycle-period detector for bulb hovering (returns 1..maxPeriod or null).
 */
export function detectCyclePeriod(
  preset: PresetId,
  z0: ComplexPoint,
  c: ComplexPoint,
  maxIter: number,
  bailoutRadius: number,
  compiledFormula: CompiledFormula | null,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
  maxPeriod = 64,
): number | null {
  const limit = Math.max(48, Math.min(800, maxIter));
  const orbit = computeOrbitWeb(preset, z0, c, limit, bailoutRadius, compiledFormula, formulaParams);
  if (orbit.escaped || orbit.points.length < 12) return null;
  const pts = orbit.points;
  const n = pts.length;
  const last = pts[n - 1];
  if (!Number.isFinite(last.re) || !Number.isFinite(last.im)) return null;
  const tolBase = 1e-5;
  const cap = Math.min(maxPeriod, Math.floor((n - 4) / 2));
  for (let p = 1; p <= cap; p++) {
    let ok = true;
    const checks = Math.min(p, 6);
    for (let j = 0; j < checks; j++) {
      const a = pts[n - 1 - j];
      const b = pts[n - 1 - j - p];
      const tol = tolBase * Math.max(1, Math.hypot(a.re, a.im), Math.hypot(b.re, b.im));
      if (Math.hypot(a.re - b.re, a.im - b.im) > tol) {
        ok = false;
        break;
      }
    }
    if (ok) return p;
  }
  return null;
}

/**
 * Draws a compact separation-vs-iteration sparkline (log10 |Δz|) onto a canvas element.
 */
export function drawDivergenceChart(canvas: HTMLCanvasElement, result: DualOrbitResult): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#060a12";
  ctx.fillRect(0, 0, w, h);

  const vals = result.separations
    .map((s) => (Number.isFinite(s) && s > 0 ? Math.log10(s) : null));
  const finite = vals.filter((v): v is number => v !== null);
  if (finite.length < 2) return;

  const minY = Math.min(Math.log10(result.epsilon) - 0.5, ...finite);
  const maxY = Math.max(0.5, ...finite);
  const spanY = Math.max(1, maxY - minY);
  const pad = 6;

  // Threshold reference line at |Δz| = 0.1 (log10 = -1)
  if (-1 >= minY && -1 <= maxY) {
    const ty = h - pad - ((-1 - minY) / spanY) * (h - pad * 2);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.35)";
    if (typeof ctx.setLineDash === "function") ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, ty);
    ctx.lineTo(w - pad, ty);
    ctx.stroke();
    if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);
  }

  ctx.strokeStyle = "#f472b6";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < vals.length; i++) {
    const v = vals[i];
    if (v === null) continue;
    const x = pad + (i / Math.max(1, vals.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - minY) / spanY) * (h - pad * 2);
    if (!started) {
      ctx.moveTo(x, y);
      started = true;
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.stroke();

  if (result.divergenceIter !== null) {
    const dx = pad + (result.divergenceIter / Math.max(1, vals.length - 1)) * (w - pad * 2);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.7)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(dx, pad);
    ctx.lineTo(dx, h - pad);
    ctx.stroke();
  }
}
