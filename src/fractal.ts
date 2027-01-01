import { DEFAULT_FORMULA_PARAMS, type CompiledFormula, type FormulaParams } from "./formula";
import { buildPaletteLut, getPalette } from "./palettes";
import {
  PRESET_META,
  type Bookmark,
  type ColorLayer,
  type ColorLayerBlend,
  type ComplexPoint,
  type CustomSeedMode,
  type InteriorMode,
  type OrbitResult,
  type OutcolorMode,
  type RenderParams,
  type ViewState,
} from "./types";

const LUT_SIZE = 1024;
const SOLID_TILE = 8;

export interface EscapeField {
  width: number;
  height: number;
  maxIter: number;
  view: ViewState;
  flipIm: boolean;
  iter: Int32Array;
  mu: Float32Array;
  trapMin: Float32Array;
  trapMax: Float32Array;
  trapMean: Float32Array;
  // Escape angle normalized to [0, 1): (atan2(Im z, Re z) / 2π + 1) % 1 at escape
  angle: Float32Array;
  // Distance estimate to the set boundary (0 when unavailable, e.g. interior)
  dist: Float32Array;
  // Encoded final sign: 1 when final Im >= 0, 0 when < 0 (used by XaoS binary decomposition)
  sign: Uint8Array;
  // Newton root index (0, 1, 2) or 255 if unconverged / non-Newton
  root?: Uint8Array;
  // Optional interior shading fields (allocated when interiorMode !== "flat")
  lyapunov?: Float32Array;
  curvature?: Float32Array;
  stripe?: Float32Array;
  // Optional domain-coloring fields (allocated when outcolorMode === "domain")
  domainPhase?: Float32Array;
  domainMag?: Float32Array;
}

export function getFormulaParams(
  params: Pick<RenderParams, "paramA" | "paramB" | "paramP">,
): FormulaParams {
  return {
    a: typeof params.paramA === "number" && Number.isFinite(params.paramA) ? params.paramA : DEFAULT_FORMULA_PARAMS.a,
    b: typeof params.paramB === "number" && Number.isFinite(params.paramB) ? params.paramB : DEFAULT_FORMULA_PARAMS.b,
    p: typeof params.paramP === "number" && Number.isFinite(params.paramP) ? params.paramP : DEFAULT_FORMULA_PARAMS.p,
  };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 1) + 1) % 1;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue * 6) % 2) - 1));
  const m = l - c * 0.5;
  let r = 0;
  let g = 0;
  let b = 0;
  const seg = hue * 6;
  if (seg < 1) { r = c; g = x; }
  else if (seg < 2) { r = x; g = c; }
  else if (seg < 3) { g = c; b = x; }
  else if (seg < 4) { g = x; b = c; }
  else if (seg < 5) { r = x; b = c; }
  else { r = c; b = x; }
  return [
    Math.round(Math.max(0, Math.min(1, r + m)) * 255),
    Math.round(Math.max(0, Math.min(1, g + m)) * 255),
    Math.round(Math.max(0, Math.min(1, b + m)) * 255),
  ];
}

function newtonRootIndex(zr: number, zi: number, cr: number, ci: number): number {
  const r = Math.cbrt(Math.hypot(cr, ci));
  const theta = Math.atan2(ci, cr);
  let bestIdx = 0;
  let bestDistSq = Infinity;
  for (let k = 0; k < 3; k++) {
    const a = (theta + k * Math.PI * 2) / 3;
    const rr = r * Math.cos(a);
    const ri = r * Math.sin(a);
    const dr = zr - rr;
    const di = zi - ri;
    const dSq = dr * dr + di * di;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = k;
    }
  }
  return bestIdx;
}

const lutCache = new Map<string, Uint8ClampedArray>();

function getLut(id: RenderParams["palette"]): Uint8ClampedArray {
  let cached = lutCache.get(id);
  if (!cached) {
    cached = buildPaletteLut(id, LUT_SIZE);
    lutCache.set(id, cached);
  }
  return cached;
}

export function clearPaletteCache(): void { lutCache.clear(); }

function stepBuiltin(
  preset: RenderParams["preset"],
  zr: number,
  zi: number,
  cr: number,
  ci: number,
  prevR = zr,
  prevI = zi,
  phoenixP = DEFAULT_FORMULA_PARAMS.p,
): [number, number] {
  switch (preset) {
    case "mandelbrot":
    case "julia":
      return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
    case "burning_ship": {
      const ax = Math.abs(zr);
      const ay = Math.abs(zi);
      return [ax * ax - ay * ay + cr, 2 * ax * ay + ci];
    }
    case "tricorn":
      return [zr * zr - zi * zi + cr, -2 * zr * zi + ci];
    case "multibrot3": {
      const r2 = zr * zr;
      const i2 = zi * zi;
      return [zr * (r2 - 3 * i2) + cr, zi * (3 * r2 - i2) + ci];
    }
    case "celtic": return [Math.abs(zr*zr-zi*zi)+cr, 2*zr*zi+ci];
    case "phoenix": return [zr*zr-zi*zi+cr+phoenixP*prevR, 2*zr*zi+ci+phoenixP*prevI];
    case "magnet": { const ur=zr*zr-zi*zi+cr, ui=2*zr*zi+ci, vr=ur*ur-ui*ui+cr, vi=2*ur*ui+ci, wr=2*zr+cr, wi=2*zi+ci, d=wr*wr+wi*wi; if (d === 0) return [NaN, NaN]; return [(vr*wr+vi*wi)/d,(vi*wr-vr*wi)/d]; }
    case "newton": { const ar=zr*zr-zi*zi, ai=2*zr*zi, nr=2*(ar*zr-ai*zi)+cr, ni=2*(ar*zi+ai*zr)+ci, dr=3*ar, di=3*ai, d=dr*dr+di*di; if (d === 0) return [NaN, NaN]; return [(nr*dr+ni*di)/d,(ni*dr-nr*di)/d]; }
    case "custom":
      return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
  }
}

export interface ResolvedCustomSeed {
  useC: boolean;
  z0Re: number;
  z0Im: number;
  autoFallback: boolean;
}

/**
 * Resolves the initial z0 seed for custom expressions.
 * In "auto" mode, probes z = 0 against representative c values; if the formula
 * hits a pole/branch singularity at z = 0 (e.g. `((z+1)^2)/z + c`, `ln(z) + c`),
 * it automatically switches to z0 = c instead of returning NaN on every pixel.
 */
export function resolveCustomSeed(
  compiledFormula: CompiledFormula,
  mode: CustomSeedMode,
  customZ0Re: number,
  customZ0Im: number,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
): ResolvedCustomSeed {
  if (mode === "c") {
    return { useC: true, z0Re: 0, z0Im: 0, autoFallback: false };
  }
  if (mode === "zero") {
    return { useC: false, z0Re: 0, z0Im: 0, autoFallback: false };
  }
  if (mode === "custom") {
    return {
      useC: false,
      z0Re: Number.isFinite(customZ0Re) ? customZ0Re : 0,
      z0Im: Number.isFinite(customZ0Im) ? customZ0Im : 0,
      autoFallback: false,
    };
  }

  // "auto": probe whether z = 0 is valid
  const probes: Array<[number, number]> = [
    [0.5, 0.2],
    [-0.4, 0.3],
  ];
  let validAtZero = true;
  for (const [cr, ci] of probes) {
    const [re, im] = compiledFormula.eval(0, 0, cr, ci, formulaParams);
    if (!Number.isFinite(re) || !Number.isFinite(im)) {
      validAtZero = false;
      break;
    }
  }

  if (!validAtZero) {
    return { useC: true, z0Re: 0, z0Im: 0, autoFallback: true };
  }
  return { useC: false, z0Re: 0, z0Im: 0, autoFallback: false };
}

export function renderEscapeField(
  width: number,
  height: number,
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
  enableSolidGuess = true,
): EscapeField {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const total = safeW * safeH;

  const iterBuf = new Int32Array(total);
  const muBuf = new Float32Array(total);
  const trapMinBuf = new Float32Array(total);
  const trapMaxBuf = new Float32Array(total);
  const trapMeanBuf = new Float32Array(total);
  const angleBuf = new Float32Array(total);
  const distBuf = new Float32Array(total);
  const signBuf = new Uint8Array(total);
  const formulaParams = getFormulaParams(params);
  const phoenixP = formulaParams.p;
  const interiorMode: InteriorMode = params.interiorMode ?? "flat";
  const enabledLayers = params.layers?.filter((l) => l.enabled) ?? [];
  const hasLayers = enabledLayers.length > 0;
  const needLyap =
    interiorMode === "lyapunov" || enabledLayers.some((l) => l.mode === "interior-lyapunov");
  const needCurv =
    interiorMode === "curvature" || enabledLayers.some((l) => l.mode === "interior-curvature");
  const needStripe =
    interiorMode === "stripe" || enabledLayers.some((l) => l.mode === "interior-stripe");
  const wantInterior = needLyap || needCurv || needStripe;
  const wantRoot = params.preset === "newton";
  const wantDomain =
    params.outcolorMode === "domain" || enabledLayers.some((l) => l.mode === "domain");
  const rootBuf = wantRoot ? new Uint8Array(total) : undefined;
  const lyapunovBuf = needLyap ? new Float32Array(total) : undefined;
  const curvatureBuf = needCurv ? new Float32Array(total) : undefined;
  const stripeBuf = needStripe ? new Float32Array(total) : undefined;
  const domainPhaseBuf = wantDomain ? new Float32Array(total) : undefined;
  const domainMagBuf = wantDomain ? new Float32Array(total) : undefined;
  const isTrapMode =
    params.outcolorMode === "trap-min" ||
    params.outcolorMode === "trap-max" ||
    params.outcolorMode === "trap-mean" ||
    enabledLayers.some((l) => l.mode === "trap-min" || l.mode === "trap-max" || l.mode === "trap-mean");
  const wantDist =
    params.outcolorMode === "distance" ||
    Boolean(params.reliefShading) ||
    enabledLayers.some((l) => l.mode === "distance" || l.mode === "relief");
  const wantTrackMag = isTrapMode || wantInterior;
  const evalScratch = new Float64Array(2);
  const useSolidGuess =
    enableSolidGuess &&
    params.preset !== "custom" &&
    !isTrapMode &&
    !wantInterior &&
    !wantDomain &&
    !hasLayers &&
    params.outcolorMode !== "root-basin";
  const computed = useSolidGuess ? new Uint8Array(total) : null;

  const { centerRe, centerIm, scale } = params.view;
  const halfW = safeW * 0.5;
  const halfH = safeH * 0.5;
  const ySign = params.flipIm ? 1 : -1;
  const maxIter = Math.max(1, Math.floor(params.maxIter));
  const bailout = Math.max(2, params.bailoutRadius);
  const bailoutSq = bailout * bailout;
  const preset = params.preset;
  const isJulia = preset === "julia";
  const isCustom = preset === "custom" && compiledFormula !== null;
  const customSeed = isCustom
    ? resolveCustomSeed(
        compiledFormula,
        params.customSeedMode,
        params.customZ0Re,
        params.customZ0Im,
        formulaParams,
      )
    : null;
  const juliaRe = params.juliaRe;
  const juliaIm = params.juliaIm;
  const logDegree = Math.log(PRESET_META[preset].degree);
  const logBailout = Math.log(bailout);

  const samplePixel = (px: number, py: number): number => {
    const idx = py * safeW + px;
    if (computed && computed[idx] === 1) {
      return iterBuf[idx];
    }

    const planeRe = centerRe + (px - halfW) * scale;
    const planeIm = centerIm + ySign * (py - halfH) * scale;

    if (wantDomain && domainPhaseBuf && domainMagBuf) {
      let fRe: number;
      let fIm: number;
      if (isCustom && compiledFormula) {
        [fRe, fIm] = compiledFormula.eval(planeRe, planeIm, planeRe, planeIm, formulaParams);
      } else if (preset === "newton") {
        // Show f(z) = z^3 - 1 so all three roots appear as phase vortices
        const z2r = planeRe * planeRe - planeIm * planeIm;
        const z2i = 2 * planeRe * planeIm;
        fRe = z2r * planeRe - z2i * planeIm - 1;
        fIm = z2r * planeIm + z2i * planeRe;
      } else {
        const dCr = isJulia ? juliaRe : planeRe;
        const dCi = isJulia ? juliaIm : planeIm;
        [fRe, fIm] = stepBuiltin(preset, planeRe, planeIm, dCr, dCi, planeRe, planeIm, phoenixP);
      }
      if (Number.isFinite(fRe) && Number.isFinite(fIm)) {
        domainPhaseBuf[idx] = ((Math.atan2(fIm, fRe) / (Math.PI * 2)) % 1 + 1) % 1;
        domainMagBuf[idx] = Math.log(Math.max(1e-18, Math.hypot(fRe, fIm)));
      } else {
        domainPhaseBuf[idx] = 0;
        domainMagBuf[idx] = 0;
      }
      // If domain is purely the primary outcoloring mode (no escape layers), return early
      if (params.outcolorMode === "domain" && !hasLayers) {
        iterBuf[idx] = 1;
        muBuf[idx] = 1;
        if (rootBuf) rootBuf[idx] = 255;
        if (computed) computed[idx] = 1;
        return 1;
      }
    }

    let zr: number;
    let zi: number;
    if (isJulia) {
      zr = planeRe;
      zi = planeIm;
    } else if (customSeed) {
      zr = customSeed.useC ? planeRe : customSeed.z0Re;
      zi = customSeed.useC ? planeIm : customSeed.z0Im;
    } else if (preset === "newton") {
      // Newton iteration divides by z^2, so z0 = 0 would be an immediate pole
      zr = 1;
      zi = 0;
    } else {
      zr = 0;
      zi = 0;
    }
    const cr = isJulia ? juliaRe : planeRe;
    const ci = isJulia ? juliaIm : planeIm;

    // Analytical Mandelbrot main cardioid & period-2 bulb early-out (exact mathematical interior)
    if (preset === "mandelbrot" && !wantTrackMag && !wantDomain) {
      const xm = cr - 0.25;
      const ci2 = ci * ci;
      const q = xm * xm + ci2;
      if (q * (q + xm) <= 0.25 * ci2 || (cr + 1) * (cr + 1) + ci2 <= 0.0625) {
        iterBuf[idx] = maxIter;
        muBuf[idx] = maxIter;
        angleBuf[idx] = 0;
        distBuf[idx] = 0;
        signBuf[idx] = 0;
        if (computed) computed[idx] = 1;
        return maxIter;
      }
    }

    let iter = 0;
    let magSq = zr * zr + zi * zi;
    let minMag = Infinity;
    let maxMag = 0;
    let sumMag = 0;
    let magCount = 0;
    let lyapSum = 0;
    let curvSum = 0;
    let stripeSum = 0;
    let interiorCount = 0;
    let curvCount = 0;
    let prevStepR = 0;
    let prevStepI = 0;
    let prevStepMag = 0;
    let lastZr = zr;
    let lastZi = zi;
    // Derivative d = dz_n/dc (Mandelbrot-like) or dz_n/dz0 (Julia-like) for distance estimation
    let derivR = isJulia || (customSeed?.useC ?? false) ? 1 : 0;
    let derivI = 0;
    let prevR = zr;
    let prevI = zi;
    let prevDerivR = derivR;
    let prevDerivI = derivI;
    let converged = false;

    const trackMag = () => {
      if (!wantTrackMag) return;
      const m = Math.sqrt(magSq);
      if (Number.isFinite(m)) {
        if (m < minMag) minMag = m;
        if (m > maxMag) maxMag = m;
        sumMag += m;
        magCount++;
        if (wantInterior) {
          const dR = zr - lastZr;
          const dI = zi - lastZi;
          const stepMag = Math.hypot(dR, dI);
          if (lyapunovBuf) {
            if (preset === "mandelbrot" || preset === "julia") {
              lyapSum += Math.log(Math.max(1e-12, 2 * m));
            } else if (prevStepMag > 1e-12) {
              lyapSum += Math.log(Math.max(1e-12, Math.min(1e12, stepMag / prevStepMag)));
            }
          }
          if (stripeBuf) {
            stripeSum += 0.5 + 0.5 * Math.sin(4 * Math.atan2(zi, zr));
          }
          if (curvatureBuf && interiorCount > 0 && stepMag > 1e-12 && prevStepMag > 1e-12) {
            const cross = dI * prevStepR - dR * prevStepI;
            const dot = dR * prevStepR + dI * prevStepI;
            curvSum += Math.abs(Math.atan2(cross, dot));
            curvCount++;
          }
          prevStepR = dR;
          prevStepI = dI;
          prevStepMag = stepMag;
          lastZr = zr;
          lastZi = zi;
          interiorCount++;
        }
      }
    };

    const fastPath = !wantTrackMag && !wantDist;

    if (preset === "mandelbrot" || preset === "julia") {
      if (fastPath) {
        let r2 = zr * zr;
        let i2 = zi * zi;
        let perR = zr;
        let perI = zi;
        let checkPeriod = 1;
        let periodSteps = 0;
        while (iter < maxIter && r2 + i2 <= bailoutSq) {
          zi = 2 * zr * zi + ci;
          zr = r2 - i2 + cr;
          r2 = zr * zr;
          i2 = zi * zi;
          iter++;
          // Brent's periodicity detection catches attracting cycles inside bulbs
          const dr = zr - perR;
          const di = zi - perI;
          if (dr * dr + di * di <= 1e-28) {
            iter = maxIter;
            break;
          }
          if (++periodSteps === checkPeriod) {
            perR = zr;
            perI = zi;
            periodSteps = 0;
            checkPeriod <<= 1;
          }
        }
        magSq = r2 + i2;
      } else {
        const dAdd = isJulia ? 0 : 1;
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          const r2 = oldR * oldR;
          const i2 = oldI * oldI;
          zr = r2 - i2 + cr;
          zi = 2 * oldR * oldI + ci;
          if (wantDist) {
            const oldDR = derivR;
            const oldDI = derivI;
            derivR = 2 * (oldR * oldDR - oldI * oldDI) + dAdd;
            derivI = 2 * (oldR * oldDI + oldI * oldDR);
          }
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    } else if (preset === "burning_ship") {
      if (fastPath) {
        let r2 = zr * zr;
        let i2 = zi * zi;
        while (iter < maxIter && r2 + i2 <= bailoutSq) {
          const ax = zr < 0 ? -zr : zr;
          const ay = zi < 0 ? -zi : zi;
          zr = r2 - i2 + cr;
          zi = 2 * ax * ay + ci;
          r2 = zr * zr;
          i2 = zi * zi;
          iter++;
        }
        magSq = r2 + i2;
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          const ax = zr < 0 ? -zr : zr;
          const ay = zi < 0 ? -zi : zi;
          zr = ax * ax - ay * ay + cr;
          zi = 2 * ax * ay + ci;
          if (wantDist) {
            const oldDR = derivR;
            const oldDI = derivI;
            // Approximate holomorphic derivative f' ≈ 2w with w = |Re z| + i|Im z|
            derivR = 2 * (ax * oldDR - ay * oldDI) + 1;
            derivI = 2 * (ax * oldDI + ay * oldDR);
          }
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    } else if (preset === "tricorn") {
      if (fastPath) {
        let r2 = zr * zr;
        let i2 = zi * zi;
        while (iter < maxIter && r2 + i2 <= bailoutSq) {
          zi = -2 * zr * zi + ci;
          zr = r2 - i2 + cr;
          r2 = zr * zr;
          i2 = zi * zi;
          iter++;
        }
        magSq = r2 + i2;
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          zr = oldR * oldR - oldI * oldI + cr;
          zi = -2 * oldR * oldI + ci;
          if (wantDist) {
            const oldDR = derivR;
            const oldDI = derivI;
            // d' = 2*conj(z)*conj(d) + 1 (anti-holomorphic chain rule)
            derivR = 2 * (oldR * oldDR - oldI * oldDI) + 1;
            derivI = -2 * (oldR * oldDI + oldI * oldDR);
          }
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    } else if (preset === "multibrot3") {
      if (fastPath) {
        let r2 = zr * zr;
        let i2 = zi * zi;
        while (iter < maxIter && r2 + i2 <= bailoutSq) {
          const nextRe = zr * (r2 - 3 * i2) + cr;
          zi = zi * (3 * r2 - i2) + ci;
          zr = nextRe;
          r2 = zr * zr;
          i2 = zi * zi;
          iter++;
        }
        magSq = r2 + i2;
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          const r2 = oldR * oldR;
          const i2 = oldI * oldI;
          zr = oldR * (r2 - 3 * i2) + cr;
          zi = oldI * (3 * r2 - i2) + ci;
          if (wantDist) {
            const oldDR = derivR;
            const oldDI = derivI;
            const z2r = r2 - i2;
            const z2i = 2 * oldR * oldI;
            derivR = 3 * (z2r * oldDR - z2i * oldDI) + 1;
            derivI = 3 * (z2r * oldDI + z2i * oldDR);
          }
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    } else if (preset === "celtic") {
      if (fastPath) {
        let r2 = zr * zr;
        let i2 = zi * zi;
        while (iter < maxIter && r2 + i2 <= bailoutSq) {
          const diff = r2 - i2;
          zi = 2 * zr * zi + ci;
          zr = (diff < 0 ? -diff : diff) + cr;
          r2 = zr * zr;
          i2 = zi * zi;
          iter++;
        }
        magSq = r2 + i2;
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          const diff = oldR * oldR - oldI * oldI;
          zr = (diff < 0 ? -diff : diff) + cr;
          zi = 2 * oldR * oldI + ci;
          if (wantDist) {
            const oldDR = derivR;
            const oldDI = derivI;
            derivR = 2 * (oldR * oldDR - oldI * oldDI) + 1;
            derivI = 2 * (oldR * oldDI + oldI * oldDR);
          }
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    } else if (preset === "magnet") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const ur = oldR * oldR - oldI * oldI + cr;
        const ui = 2 * oldR * oldI + ci;
        const vr = ur * ur - ui * ui + cr;
        const vi = 2 * ur * ui + ci;
        const wr = 2 * oldR + cr;
        const wi = 2 * oldI + ci;
        const denom = wr * wr + wi * wi;
        if (denom === 0) break;
        const invD = 1 / denom;
        zr = (vr * wr + vi * wi) * invD;
        zi = (vi * wr - vr * wi) * invD;
        if (wantDist) {
          const oldDR = derivR;
          const oldDI = derivI;
          const vzr = 4 * (ur * oldR - ui * oldI);
          const vzi = 4 * (ur * oldI + ui * oldR);
          const vcr = 2 * ur + 1;
          const vci = 2 * ui;
          const w2r = wr * wr - wi * wi;
          const w2i = 2 * wr * wi;
          const w2Denom = w2r * w2r + w2i * w2i;
          if (w2Denom === 0) break;
          const invW2 = 1 / w2Denom;
          const numZr = vzr * wr - vzi * wi - 2 * vr;
          const numZi = vzr * wi + vzi * wr - 2 * vi;
          const numCr = vcr * wr - vci * wi - vr;
          const numCi = vcr * wi + vci * wr - vi;
          const fzr = (numZr * w2r + numZi * w2i) * invW2;
          const fzi = (numZi * w2r - numZr * w2i) * invW2;
          const fcr = (numCr * w2r + numCi * w2i) * invW2;
          const fci = (numCi * w2r - numCr * w2i) * invW2;
          derivR = fzr * oldDR - fzi * oldDI + fcr;
          derivI = fzr * oldDI + fzi * oldDR + fci;
        }
        magSq = zr * zr + zi * zi;
        if (wantTrackMag) trackMag();
        iter++;
      }
    } else if (preset === "phoenix") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        zr = oldR * oldR - oldI * oldI + cr + phoenixP * prevR;
        zi = 2 * oldR * oldI + ci + phoenixP * prevI;
        if (wantDist) {
          const oldDR = derivR;
          const oldDI = derivI;
          const oldPrevDR = prevDerivR;
          const oldPrevDI = prevDerivI;
          derivR = 2 * (oldR * oldDR - oldI * oldDI) + 1 + phoenixP * oldPrevDR;
          derivI = 2 * (oldR * oldDI + oldI * oldDR) + phoenixP * oldPrevDI;
          prevDerivR = oldDR;
          prevDerivI = oldDI;
        }
        prevR = oldR;
        prevI = oldI;
        magSq = zr * zr + zi * zi;
        if (wantTrackMag) trackMag();
        iter++;
      }
    } else if (preset === "newton") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const z2r = oldR * oldR - oldI * oldI;
        const z2i = 2 * oldR * oldI;
        const z3r = z2r * oldR - z2i * oldI;
        const z3i = z2r * oldI + z2i * oldR;
        const nr = 2 * z3r + cr;
        const ni = 2 * z3i + ci;
        const dr = 3 * z2r;
        const di = 3 * z2i;
        const denom = dr * dr + di * di;
        if (denom === 0) break;
        const invD = 1 / denom;
        zr = (nr * dr + ni * di) * invD;
        zi = (ni * dr - nr * di) * invD;
        if (wantDist) {
          const oldDR = derivR;
          const oldDI = derivI;
          const z3Denom = z3r * z3r + z3i * z3i;
          let fzr = 0;
          let fzi = 0;
          let fcr = 0;
          let fci = 0;
          if (z3Denom > 0) {
            const invZ3 = 1 / z3Denom;
            fzr = (2 / 3) * (1 - (cr * z3r + ci * z3i) * invZ3);
            fzi = -(2 / 3) * ((ci * z3r - cr * z3i) * invZ3);
          }
          const z2Denom = z2r * z2r + z2i * z2i;
          if (z2Denom > 0) {
            const invZ2 = 1 / (3 * z2Denom);
            fcr = z2r * invZ2;
            fci = -z2i * invZ2;
          }
          derivR = fzr * oldDR - fzi * oldDI + fcr;
          derivI = fzr * oldDI + fzi * oldDR + fci;
        }
        magSq = zr * zr + zi * zi;
        if (wantTrackMag) trackMag();
        iter++;
        // Convergence to a root counts as escape with iteration = steps to converge
        const zr2 = zr * zr;
        const zi2 = zi * zi;
        const fR = zr * (zr2 - 3 * zi2) - cr;
        const fI = zi * (3 * zr2 - zi2) - ci;
        const deltaR = zr - oldR;
        const deltaI = zi - oldI;
        if (fR * fR + fI * fI < 1e-12 || deltaR * deltaR + deltaI * deltaI < 1e-14) {
          converged = true;
          break;
        }
      }
    } else if (isCustom && compiledFormula) {
      if (wantDist) {
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldDR = derivR;
          const oldDI = derivI;
          const { value, dz, dc } = compiledFormula.evalWithDerivatives(zr, zi, cr, ci, formulaParams);
          derivR = dz[0] * oldDR - dz[1] * oldDI + dc[0];
          derivI = dz[0] * oldDI + dz[1] * oldDR + dc[1];
          zr = value[0];
          zi = value[1];
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          compiledFormula.evalInto(zr, zi, cr, ci, evalScratch, formulaParams);
          zr = evalScratch[0];
          zi = evalScratch[1];
          magSq = zr * zr + zi * zi;
          if (wantTrackMag) trackMag();
          iter++;
        }
      }
    }

    iterBuf[idx] = iter;
    if (wantTrackMag) {
      trapMinBuf[idx] = Number.isFinite(minMag) ? minMag : 0;
      trapMaxBuf[idx] = maxMag;
      trapMeanBuf[idx] = magCount > 0 ? sumMag / magCount : 0;
    }
    signBuf[idx] = zi >= 0 ? 1 : 0;
    if (rootBuf) {
      rootBuf[idx] = converged ? newtonRootIndex(zr, zi, cr, ci) : 255;
    }
    if (lyapunovBuf) {
      lyapunovBuf[idx] = interiorCount > 0 ? lyapSum / interiorCount : 0;
    }
    if (curvatureBuf) {
      curvatureBuf[idx] = curvCount > 0 ? curvSum / curvCount : 0;
    }
    if (stripeBuf) {
      stripeBuf[idx] = interiorCount > 0 ? stripeSum / interiorCount : 0;
    }

    if (iter < maxIter && Number.isFinite(zr) && Number.isFinite(zi)) {
      const a = Math.atan2(zi, zr) * (1 / (Math.PI * 2));
      angleBuf[idx] = a < 0 ? a + 1 : a;
    } else {
      angleBuf[idx] = 0;
    }

    if (wantDist && iter < maxIter && !converged && magSq > 1 && Number.isFinite(magSq)) {
      const derivMag = Math.sqrt(derivR * derivR + derivI * derivI);
      if (derivMag > 0 && Number.isFinite(derivMag)) {
        const mag = Math.sqrt(magSq);
        distBuf[idx] = (mag * Math.log(mag)) / derivMag;
      } else {
        distBuf[idx] = 0;
      }
    } else {
      distBuf[idx] = 0;
    }

    if (iter >= maxIter) {
      muBuf[idx] = maxIter;
    } else if (magSq > 1 && Number.isFinite(magSq)) {
      const logZn = Math.log(magSq) * 0.5;
      const nu = Math.log(Math.max(1e-12, logZn / logBailout)) / logDegree;
      muBuf[idx] = iter + 1 - nu;
    } else {
      muBuf[idx] = iter;
    }

    if (computed) computed[idx] = 1;
    return iter;
  };

  // XaoS / Mariani-Silver inspired solid-guessing for interior regions of built-in sets.
  // Checking every perimeter pixel of an 8x8 tile skips large solid interiors cleanly.
  // Disable for orbit-trap, interior-shading, root-basin, and domain modes.
  if (useSolidGuess && safeW >= SOLID_TILE * 2 && safeH >= SOLID_TILE * 2) {
    for (let ty = 0; ty < safeH; ty += SOLID_TILE) {
      const yEnd = Math.min(safeH - 1, ty + SOLID_TILE - 1);
      for (let tx = 0; tx < safeW; tx += SOLID_TILE) {
        const xEnd = Math.min(safeW - 1, tx + SOLID_TILE - 1);
        const wTile = xEnd - tx + 1;
        const hTile = yEnd - ty + 1;

        if (wTile <= 2 || hTile <= 2) {
          for (let py = ty; py <= yEnd; py++) {
            for (let px = tx; px <= xEnd; px++) samplePixel(px, py);
          }
          continue;
        }

        let allInterior = true;
        for (let px = tx; px <= xEnd; px++) {
          if (samplePixel(px, ty) < maxIter) allInterior = false;
          if (samplePixel(px, yEnd) < maxIter) allInterior = false;
        }
        for (let py = ty + 1; py < yEnd; py++) {
          if (samplePixel(tx, py) < maxIter) allInterior = false;
          if (samplePixel(xEnd, py) < maxIter) allInterior = false;
        }

        if (allInterior) {
          // Verify center cross before filling tile as solid interior so thin filaments stay intact
          const midX = (tx + xEnd) >> 1;
          const midY = (ty + yEnd) >> 1;
          let crossInterior = true;
          for (let px = tx + 1; px < xEnd; px++) {
            if (samplePixel(px, midY) < maxIter) {
              crossInterior = false;
              break;
            }
          }
          if (crossInterior) {
            for (let py = ty + 1; py < yEnd; py++) {
              if (samplePixel(midX, py) < maxIter) {
                crossInterior = false;
                break;
              }
            }
          }
          if (crossInterior) {
            const centerIdx = midY * safeW + midX;
            const centerTrapMin = trapMinBuf[centerIdx];
            const centerTrapMax = trapMaxBuf[centerIdx];
            const centerTrapMean = trapMeanBuf[centerIdx];
            for (let py = ty + 1; py < yEnd; py++) {
              let rowOff = py * safeW + tx + 1;
              for (let px = tx + 1; px < xEnd; px++, rowOff++) {
                if (computed && computed[rowOff] === 1) continue;
                iterBuf[rowOff] = maxIter;
                muBuf[rowOff] = maxIter;
                trapMinBuf[rowOff] = centerTrapMin;
                trapMaxBuf[rowOff] = centerTrapMax;
                trapMeanBuf[rowOff] = centerTrapMean;
                angleBuf[rowOff] = 0;
                distBuf[rowOff] = 0;
                signBuf[rowOff] = 0;
              }
            }
            continue;
          }
        }

        for (let py = ty + 1; py < yEnd; py++) {
          for (let px = tx + 1; px < xEnd; px++) samplePixel(px, py);
        }
      }
    }
  } else {
    for (let py = 0; py < safeH; py++) {
      for (let px = 0; px < safeW; px++) samplePixel(px, py);
    }
  }

  return {
    width: safeW,
    height: safeH,
    maxIter,
    view: { ...params.view },
    flipIm: params.flipIm,
    iter: iterBuf,
    mu: muBuf,
    trapMin: trapMinBuf,
    trapMax: trapMaxBuf,
    trapMean: trapMeanBuf,
    angle: angleBuf,
    dist: distBuf,
    sign: signBuf,
    root: rootBuf,
    lyapunov: lyapunovBuf,
    curvature: curvatureBuf,
    stripe: stripeBuf,
    domainPhase: domainPhaseBuf,
    domainMag: domainMagBuf,
  };
}

const INV_255 = 1 / 255;

function applyReliefPass(
  data: Uint8ClampedArray,
  field: EscapeField,
  useDomainH: boolean,
  strength = 2.6,
  opacity = 1,
): void {
  const { width, height, maxIter, iter, mu, dist, domainMag } = field;
  if (width < 3 || height < 3 || opacity <= 0) return;
  const total = width * height;
  const heights = new Float32Array(total);
  if (useDomainH && domainMag) {
    for (let i = 0; i < total; i++) {
      const v = domainMag[i];
      heights[i] = v < -6 ? -6 : v > 6 ? 6 : v;
    }
  } else {
    for (let i = 0; i < total; i++) {
      if (iter[i] >= maxIter) {
        heights[i] = 0;
      } else {
        const d = dist[i];
        if (d > 0 && d < Infinity) {
          const lv = Math.log(d > 1e-7 ? d : 1e-7) * 0.42;
          heights[i] = lv < -4 ? -4 : lv > 4 ? 4 : lv;
        } else {
          heights[i] = Math.log1p(mu[i] > 0 ? mu[i] : 0) * 1.4;
        }
      }
    }
  }

  const lx = -0.479;
  const ly = -0.559;
  const lz = 0.678;
  const hxLen = Math.sqrt(lx * lx + ly * ly + (lz + 1) * (lz + 1));
  const hvx = lx / hxLen;
  const hvy = ly / hxLen;
  const hvz = (lz + 1) / hxLen;
  const mix = opacity < 0 ? 0 : opacity > 1 ? 1 : opacity;
  const inv = 1 - mix;
  const halfStr = 0.5 * strength;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const rowUp = (y > 0 ? y - 1 : y) * width;
    const rowDn = (y < height - 1 ? y + 1 : y) * width;
    for (let x = 0; x < width; x++) {
      const xL = x > 0 ? x - 1 : x;
      const xR = x < width - 1 ? x + 1 : x;
      const gx = (heights[row + xR] - heights[row + xL]) * halfStr;
      const gy = (heights[rowDn + x] - heights[rowUp + x]) * halfStr;
      const invLen = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const nx = -gx * invLen;
      const ny = -gy * invLen;
      const nz = invLen;
      const dDot = nx * lx + ny * ly + nz * lz;
      const diff = dDot > 0 ? dDot : 0;
      const sDot = nx * hvx + ny * hvy + nz * hvz;
      let spec = 0;
      if (sDot > 0) {
        // Fast exact sDot^26 via repeated squaring (6 muls instead of Math.pow)
        const s2 = sDot * sDot;
        const s4 = s2 * s2;
        const s8 = s4 * s4;
        const s16 = s8 * s8;
        spec = s16 * s8 * s2 * 92;
      }
      const shade = 0.44 + 0.72 * diff;
      const off = (row + x) * 4;
      const r0 = data[off];
      const g0 = data[off + 1];
      const b0 = data[off + 2];
      let nr = r0 * shade + spec;
      let ng = g0 * shade + spec;
      let nb = b0 * shade + spec;
      if (nr > 255) nr = 255;
      if (ng > 255) ng = 255;
      if (nb > 255) nb = 255;
      if (mix === 1) {
        data[off] = (nr + 0.5) | 0;
        data[off + 1] = (ng + 0.5) | 0;
        data[off + 2] = (nb + 0.5) | 0;
      } else {
        data[off] = (r0 * inv + nr * mix + 0.5) | 0;
        data[off + 1] = (g0 * inv + ng * mix + 0.5) | 0;
        data[off + 2] = (b0 * inv + nb * mix + 0.5) | 0;
      }
    }
  }
}

export function createDefaultColorLayers(outcolorMode: OutcolorMode, interiorMode: InteriorMode, reliefShading: boolean): ColorLayer[] {
  const layers: ColorLayer[] = [
    { id: "base", mode: outcolorMode, enabled: true, opacity: 1, blend: "normal" },
    { id: "trap", mode: "trap-min", enabled: false, opacity: 0.45, blend: "screen" },
    { id: "dist", mode: "distance", enabled: false, opacity: 0.55, blend: "overlay" },
  ];
  if (interiorMode !== "flat") {
    layers.push({ id: "interior", mode: `interior-${interiorMode}` as ColorLayer["mode"], enabled: true, opacity: 0.85, blend: "normal" });
  } else {
    layers.push({ id: "interior", mode: "interior-lyapunov", enabled: false, opacity: 0.85, blend: "normal" });
  }
  layers.push({ id: "relief", mode: "relief", enabled: reliefShading, opacity: 0.85, blend: "overlay" });
  return layers;
}

export function colorizeEscapeField(
  field: EscapeField,
  paletteId: RenderParams["palette"],
  outcolorMode: RenderParams["outcolorMode"],
  colorPhase = 0,
  interiorMode: InteriorMode = "flat",
  reliefShading = false,
  layers?: ColorLayer[],
): ImageData {
  const { width, height, maxIter, iter, mu, trapMin, trapMax, trapMean, angle, dist, sign } = field;
  const total = width * height;
  const lut = getLut(paletteId);
  const interior = getPalette(paletteId).interior;
  const phase = ((colorPhase % 1) + 1) % 1;

  const activeLayers = layers?.filter((l) => l.enabled) ?? [];
  if (activeLayers.length > 0) {
    const out = new Uint8ClampedArray(total * 4);
    for (let i = 0; i < total; i++) {
      const off = i * 4;
      out[off] = interior[0];
      out[off + 1] = interior[1];
      out[off + 2] = interior[2];
      out[off + 3] = 255;
    }

    const domMagArr = field.domainMag;
    const rootArr = field.root;
    const lyapArr = field.lyapunov;
    const curvArr = field.curvature;
    const stripeArr = field.stripe;

    const invLut = LUT_SIZE - 1;
    const blendPixel = (base: number, top: number, blend: ColorLayerBlend, op: number, invOp: number): number => {
      let blended: number;
      if (blend === "screen") blended = base + top - base * top * INV_255;
      else if (blend === "multiply") blended = base * top * INV_255;
      else if (blend === "overlay") {
        const b = base * INV_255;
        const t = top * INV_255;
        blended = (b < 0.5 ? 2 * b * t : 1 - 2 * (1 - b) * (1 - t)) * 255;
      } else {
        blended = top;
      }
      return (base * invOp + blended * op + 0.5) | 0;
    };

    for (let li = 0; li < activeLayers.length; li++) {
      const layer = activeLayers[li];
      const op = layer.opacity < 0 ? 0 : layer.opacity > 1 ? 1 : layer.opacity;
      if (op <= 0) continue;
      const invOp = 1 - op;
      const blend = layer.blend;

      if (layer.mode === "relief") {
        applyReliefPass(out, field, outcolorMode === "domain" && !!domMagArr, 2.6, op);
        continue;
      }

      if (layer.mode === "interior-lyapunov" || layer.mode === "interior-curvature" || layer.mode === "interior-stripe") {
        const isLyap = layer.mode === "interior-lyapunov";
        const isCurv = layer.mode === "interior-curvature";
        const srcArr = isLyap ? lyapArr : isCurv ? curvArr : stripeArr;
        if (!srcArr) continue;
        const directNormal = blend === "normal" && op === 1;
        for (let i = 0; i < total; i++) {
          if (iter[i] < maxIter) continue;
          const sv = srcArr[i];
          let r: number;
          let g: number;
          let b: number;
          if (isLyap) {
            const raw = sv * 0.48 + 0.5 + phase;
            const lIdx = (((raw - Math.floor(raw)) * invLut) | 0) * 3;
            r = lut[lIdx] * 0.7; g = lut[lIdx + 1] * 0.7; b = lut[lIdx + 2] * 0.8;
          } else if (isCurv) {
            const raw = sv * 0.42 + phase;
            const lIdx = (((raw - Math.floor(raw)) * invLut) | 0) * 3;
            r = lut[lIdx] * 0.65; g = lut[lIdx + 1] * 0.65; b = lut[lIdx + 2] * 0.75;
          } else {
            const raw = sv * 0.85 + phase;
            const lIdx = (((raw - Math.floor(raw)) * invLut) | 0) * 3;
            const glow = 0.35 + 0.55 * sv;
            r = lut[lIdx] * glow; g = lut[lIdx + 1] * glow; b = lut[lIdx + 2] * glow;
          }
          const off = i * 4;
          if (directNormal) {
            out[off] = (r + 0.5) | 0;
            out[off + 1] = (g + 0.5) | 0;
            out[off + 2] = (b + 0.5) | 0;
          } else {
            out[off] = blendPixel(out[off], r, blend, op, invOp);
            out[off + 1] = blendPixel(out[off + 1], g, blend, op, invOp);
            out[off + 2] = blendPixel(out[off + 2], b, blend, op, invOp);
          }
        }
        continue;
      }

      // Standard color layer (escape/trap/distance/angle/domain/root-basin)
      const layerImg = colorizeEscapeField(field, paletteId, layer.mode, colorPhase, "flat", false);
      const src = layerImg.data;
      const isTrap = layer.mode === "trap-min" || layer.mode === "trap-max" || layer.mode === "trap-mean";
      const isDomain = layer.mode === "domain";
      const isRootBasin = layer.mode === "root-basin";

      // Fast path: opaque normal base layer copies directly via typed array blit
      if (blend === "normal" && op === 1 && !(isRootBasin && rootArr)) {
        out.set(src);
        continue;
      }

      const skipInterior = !isTrap && !isDomain && blend !== "normal";
      const checkRoot = isRootBasin && !!rootArr;

      if (blend === "normal") {
        for (let i = 0; i < total; i++) {
          if (checkRoot && rootArr![i] > 2) continue;
          const off = i * 4;
          out[off] = (out[off] * invOp + src[off] * op + 0.5) | 0;
          out[off + 1] = (out[off + 1] * invOp + src[off + 1] * op + 0.5) | 0;
          out[off + 2] = (out[off + 2] * invOp + src[off + 2] * op + 0.5) | 0;
        }
      } else if (blend === "screen") {
        for (let i = 0; i < total; i++) {
          if ((skipInterior && iter[i] >= maxIter) || (checkRoot && rootArr![i] > 2)) continue;
          const off = i * 4;
          const r0 = out[off], g0 = out[off + 1], b0 = out[off + 2];
          const sr = src[off], sg = src[off + 1], sb = src[off + 2];
          out[off] = (r0 * invOp + (r0 + sr - r0 * sr * INV_255) * op + 0.5) | 0;
          out[off + 1] = (g0 * invOp + (g0 + sg - g0 * sg * INV_255) * op + 0.5) | 0;
          out[off + 2] = (b0 * invOp + (b0 + sb - b0 * sb * INV_255) * op + 0.5) | 0;
        }
      } else if (blend === "multiply") {
        for (let i = 0; i < total; i++) {
          if ((skipInterior && iter[i] >= maxIter) || (checkRoot && rootArr![i] > 2)) continue;
          const off = i * 4;
          const r0 = out[off], g0 = out[off + 1], b0 = out[off + 2];
          out[off] = (r0 * invOp + r0 * src[off] * INV_255 * op + 0.5) | 0;
          out[off + 1] = (g0 * invOp + g0 * src[off + 1] * INV_255 * op + 0.5) | 0;
          out[off + 2] = (b0 * invOp + b0 * src[off + 2] * INV_255 * op + 0.5) | 0;
        }
      } else {
        for (let i = 0; i < total; i++) {
          if ((skipInterior && iter[i] >= maxIter) || (checkRoot && rootArr![i] > 2)) continue;
          const off = i * 4;
          const r0 = out[off], g0 = out[off + 1], b0 = out[off + 2];
          const sr = src[off], sg = src[off + 1], sb = src[off + 2];
          const br = r0 * INV_255, tr = sr * INV_255;
          const bg = g0 * INV_255, tg = sg * INV_255;
          const bb = b0 * INV_255, tb = sb * INV_255;
          const or = (br < 0.5 ? 2 * br * tr : 1 - 2 * (1 - br) * (1 - tr)) * 255;
          const og = (bg < 0.5 ? 2 * bg * tg : 1 - 2 * (1 - bg) * (1 - tg)) * 255;
          const ob = (bb < 0.5 ? 2 * bb * tb : 1 - 2 * (1 - bb) * (1 - tb)) * 255;
          out[off] = (r0 * invOp + or * op + 0.5) | 0;
          out[off + 1] = (g0 * invOp + og * op + 0.5) | 0;
          out[off + 2] = (b0 * invOp + ob * op + 0.5) | 0;
        }
      }
    }
    return new ImageData(out, width, height);
  }

  const data = new Uint8ClampedArray(total * 4);

  const trapValue = (i: number): number => {
    if (outcolorMode === "trap-max") return trapMax[i];
    if (outcolorMode === "trap-mean") return trapMean[i];
    return trapMin[i];
  };
  const isTrapMode =
    outcolorMode === "trap-min" || outcolorMode === "trap-max" || outcolorMode === "trap-mean";

  const rootArr = field.root;
  const lyapArr = field.lyapunov;
  const curvArr = field.curvature;
  const stripeArr = field.stripe;
  const domPhaseArr = field.domainPhase;
  const domMagArr = field.domainMag;

  let offset = 0;
  for (let i = 0; i < total; i++) {
    if (outcolorMode === "domain" && domPhaseArr && domMagArr) {
      const h = (domPhaseArr[i] + phase) % 1;
      const lm = domMagArr[i];
      // Log-magnitude contour rings + gentle radial lightness modulation
      const ring = lm / Math.LN2;
      const ringFrac = ring - Math.floor(ring);
      const contour = 0.72 + 0.28 * Math.pow(ringFrac, 0.35);
      const gridEdge = Math.min(ringFrac, 1 - ringFrac);
      const lineShade = gridEdge < 0.045 ? 0.62 + (gridEdge / 0.045) * 0.38 : 1;
      const lightness = Math.max(0.12, Math.min(0.88, (0.52 + 0.24 * Math.tanh(lm * 0.22)) * contour * lineShade));
      const [r, g, b] = hslToRgb(h, 0.84, lightness);
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
      offset += 4;
      continue;
    }

    const it = iter[i];
    if (it >= maxIter) {
      if (interiorMode === "lyapunov" && lyapArr) {
        const lVal = ((lyapArr[i] * 0.48 + 0.5) + phase) % 1;
        const idx = Math.floor(((lVal < 0 ? lVal + 1 : lVal)) * (LUT_SIZE - 1)) * 3;
        data[offset] = Math.round(lut[idx] * 0.62);
        data[offset + 1] = Math.round(lut[idx + 1] * 0.62);
        data[offset + 2] = Math.round(lut[idx + 2] * 0.72);
        data[offset + 3] = 255;
      } else if (interiorMode === "curvature" && curvArr) {
        const cVal = ((curvArr[i] * 0.42) + phase) % 1;
        const idx = Math.floor(((cVal < 0 ? cVal + 1 : cVal)) * (LUT_SIZE - 1)) * 3;
        data[offset] = Math.round(lut[idx] * 0.58);
        data[offset + 1] = Math.round(lut[idx + 1] * 0.58);
        data[offset + 2] = Math.round(lut[idx + 2] * 0.68);
        data[offset + 3] = 255;
      } else if (interiorMode === "stripe" && stripeArr) {
        const sVal = ((stripeArr[i] * 0.85) + phase) % 1;
        const idx = Math.floor(((sVal < 0 ? sVal + 1 : sVal)) * (LUT_SIZE - 1)) * 3;
        const glow = 0.35 + 0.45 * stripeArr[i];
        data[offset] = Math.round(lut[idx] * glow);
        data[offset + 1] = Math.round(lut[idx + 1] * glow);
        data[offset + 2] = Math.round(lut[idx + 2] * glow);
        data[offset + 3] = 255;
      } else if (isTrapMode) {
        // Reveal subtle internal orbit-trap contours inside bounded basins
        const tVal = (Math.log1p(trapValue(i) * 8) * 0.45 + phase) % 1;
        const idx = Math.floor(tVal * (LUT_SIZE - 1)) * 3;
        data[offset] = Math.round(lut[idx] * 0.55);
        data[offset + 1] = Math.round(lut[idx + 1] * 0.55);
        data[offset + 2] = Math.round(lut[idx + 2] * 0.65);
        data[offset + 3] = 255;
      } else {
        data[offset] = interior[0];
        data[offset + 1] = interior[1];
        data[offset + 2] = interior[2];
        data[offset + 3] = 255;
      }
      offset += 4;
      continue;
    }

    if (outcolorMode === "root-basin" && rootArr) {
      const rIdx = rootArr[i];
      if (rIdx <= 2) {
        const hue = (rIdx / 3 + phase) % 1;
        const speed = Math.min(1, it / Math.max(8, Math.min(maxIter, 42)));
        const lightness = Math.max(0.16, 0.72 - speed * 0.52);
        const sat = 0.78 + (1 - speed) * 0.14;
        const [r, g, b] = hslToRgb(hue, sat, lightness);
        data[offset] = r;
        data[offset + 1] = g;
        data[offset + 2] = b;
        data[offset + 3] = 255;
        offset += 4;
        continue;
      }
    }

    let val: number;
    if (outcolorMode === "smooth") {
      val = mu[i] * 0.032 + phase;
    } else if (outcolorMode === "bands") {
      val = it * 0.04 + phase;
    } else if (outcolorMode === "binary") {
      const base = (mu[i] * 0.025 + phase) % 1;
      const idx = Math.floor(((base < 0 ? base + 1 : base)) * (LUT_SIZE - 1)) * 3;
      const shade = sign[i] === 1 ? 1.0 : 0.42;
      data[offset] = Math.round(lut[idx] * shade);
      data[offset + 1] = Math.round(lut[idx + 1] * shade);
      data[offset + 2] = Math.round(lut[idx + 2] * shade);
      data[offset + 3] = 255;
      offset += 4;
      continue;
    } else if (outcolorMode === "distance") {
      const d = dist[i];
      if (Number.isFinite(d) && d > 0) {
        // Log-distance shading: near-boundary pixels (tiny DE) glow, far pixels settle
        val = (Math.log(Math.max(d, 1e-9)) + 4.5) * 0.14 + phase;
      } else {
        val = mu[i] * 0.032 + phase;
      }
    } else if (outcolorMode === "angle" || outcolorMode === "root-basin") {
      val = angle[i] + mu[i] * 0.004 + phase;
    } else if (outcolorMode === "domain") {
      val = mu[i] * 0.032 + phase;
    } else {
      val = Math.log1p(trapValue(i) * 12) * 0.36 + mu[i] * 0.008 + phase;
    }

    const wrapped = val - Math.floor(val);
    const idx = ((wrapped * (LUT_SIZE - 1)) | 0) * 3;
    data[offset] = lut[idx];
    data[offset + 1] = lut[idx + 1];
    data[offset + 2] = lut[idx + 2];
    data[offset + 3] = 255;
    offset += 4;
  }

  // Optional normal-map / 3D relief shading from potential, distance estimate, or domain magnitude
  if (reliefShading) {
    applyReliefPass(data, field, outcolorMode === "domain" && !!domMagArr, 2.6, 1);
  }

  return new ImageData(data, width, height);
}

/**
 * Renders an anti-aliased ImageData using ss x ss supersampling (2x2 or 4x4),
 * box-filtering subpixels down to the target resolution. Falls back to 1x when ss <= 1.
 */
export function renderSupersampledImageData(
  width: number,
  height: number,
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
  colorPhase = 0,
  enableSolidGuess = true,
): ImageData {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  let ss = params.supersample === 4 ? 4 : params.supersample === 2 ? 2 : 1;
  if (ss === 4 && safeW * safeH * 16 > 12_000_000) ss = 2;
  if (ss === 2 && safeW * safeH * 4 > 12_000_000) ss = 1;

  if (ss === 1) {
    const field = renderEscapeField(safeW, safeH, params, compiledFormula, enableSolidGuess);
    return colorizeEscapeField(
      field,
      params.palette,
      params.outcolorMode,
      colorPhase,
      params.interiorMode ?? "flat",
      Boolean(params.reliefShading),
      params.layers,
    );
  }

  const hiW = safeW * ss;
  const hiH = safeH * ss;
  const hiParams: RenderParams = {
    ...params,
    view: {
      ...params.view,
      scale: params.view.scale / ss,
    },
  };
  const hiField = renderEscapeField(hiW, hiH, hiParams, compiledFormula, enableSolidGuess);
  const hiImg = colorizeEscapeField(
    hiField,
    params.palette,
    params.outcolorMode,
    colorPhase,
    params.interiorMode ?? "flat",
    Boolean(params.reliefShading),
    params.layers,
  );
  const src = hiImg.data;
  const dst = new Uint8ClampedArray(safeW * safeH * 4);
  const samples = ss * ss;

  const invSamples = 1 / samples;
  for (let y = 0; y < safeH; y++) {
    const baseY = y * ss;
    for (let x = 0; x < safeW; x++) {
      const baseX = x * ss;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < ss; sy++) {
        let rowOff = ((baseY + sy) * hiW + baseX) * 4;
        for (let sx = 0; sx < ss; sx++, rowOff += 4) {
          r += src[rowOff];
          g += src[rowOff + 1];
          b += src[rowOff + 2];
        }
      }
      const dOff = (y * safeW + x) * 4;
      dst[dOff] = (r * invSamples + 0.5) | 0;
      dst[dOff + 1] = (g * invSamples + 0.5) | 0;
      dst[dOff + 2] = (b * invSamples + 0.5) | 0;
      dst[dOff + 3] = 255;
    }
  }

  return new ImageData(dst, safeW, safeH);
}

/**
 * XaoS-style autopilot target picker: samples rings around the current viewport
 * and chooses a point with high iteration variance (boundary filament) rather than empty space.
 */
export function findAutopilotTarget(field: EscapeField): ComplexPoint | null {
  const { width, height, maxIter, iter, view, flipIm } = field;
  if (width < 24 || height < 24) return null;

  const ySign = flipIm ? 1 : -1;
  const cx = width * 0.5;
  const cy = height * 0.5;
  let bestScore = -1;
  let bestPt: ComplexPoint | null = null;

  const radii = [0.16, 0.28, 0.38];
  const angles = 16;

  for (const rFrac of radii) {
    const rx = width * rFrac;
    const ry = height * rFrac;
    for (let k = 0; k < angles; k++) {
      const a = (k / angles) * Math.PI * 2;
      const sx = Math.floor(cx + Math.cos(a) * rx);
      const sy = Math.floor(cy + Math.sin(a) * ry);
      if (sx < 3 || sy < 3 || sx >= width - 3 || sy >= height - 3) continue;

      let minIt = maxIter;
      let maxIt = 0;
      let hasInterior = false;
      let hasExterior = false;
      for (let dy = -3; dy <= 3; dy += 2) {
        for (let dx = -3; dx <= 3; dx += 2) {
          const val = iter[(sy + dy) * width + (sx + dx)];
          if (val < minIt) minIt = val;
          if (val > maxIt) maxIt = val;
          if (val >= maxIter) hasInterior = true;
          else hasExterior = true;
        }
      }

      // Strongly prefer boundary regions touching both the set interior and rich exterior detail
      const variance = maxIt - minIt;
      const boundaryBonus = hasInterior && hasExterior ? 180 : 0;
      const score = variance + boundaryBonus - Math.abs(rFrac - 0.22) * 80;
      if (score > bestScore && variance > 2) {
        bestScore = score;
        bestPt = {
          re: view.centerRe + (sx - cx) * view.scale,
          im: view.centerIm + ySign * (sy - cy) * view.scale,
        };
      }
    }
  }

  return bestPt;
}

function labelForRegion(re: number, im: number, centerRe: number, centerIm: number, span: number, flipIm: boolean, hasBoundary: boolean): string {
  const dx = (re - centerRe) / Math.max(span, 1e-12);
  const dyRaw = (im - centerIm) / Math.max(span, 1e-12);
  // Visual vertical direction matches what the user sees on screen
  const dyScreenUp = flipIm ? -dyRaw : dyRaw;

  let dir = "Center";
  if (Math.hypot(dx, dyScreenUp) >= 0.08) {
    const v = dyScreenUp > 0.08 ? "N" : dyScreenUp < -0.08 ? "S" : "";
    const h = dx > 0.08 ? "E" : dx < -0.08 ? "W" : "";
    dir = `${v}${h}`;
  }
  return `${dir} ${hasBoundary ? "Edge" : "Filament"}`;
}

/**
 * Automatically scans a custom expression's complex plane to discover up to 6 distinct,
 * visually rich landmarks using iteration diversity and boundary-crossing detection.
 */
export function discoverCustomLandmarks(
  compiledFormula: CompiledFormula,
  bailoutRadius: number,
  flipIm: boolean,
  maxIter = 128,
  searchCenter: ComplexPoint = PRESET_META.custom.defaultCenter,
  searchSpan = PRESET_META.custom.defaultSpan,
  isRescan = false,
  customSeedMode: CustomSeedMode = "auto",
  customZ0Re = 0,
  customZ0Im = 0,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
): Bookmark[] {
  const scanW = 120;
  const scanH = 84;
  const scanIter = Math.max(64, Math.min(200, Math.floor(maxIter)));

  const scanOnce = (cx: number, cy: number, span: number, allowExteriorOnly: boolean): Bookmark[] => {
    const field = renderEscapeField(
      scanW,
      scanH,
      {
        preset: "custom",
        formula: compiledFormula.source,
        customSeedMode,
        customZ0Re,
        customZ0Im,
        paramA: formulaParams.a,
        paramB: formulaParams.b,
        paramP: formulaParams.p,
        juliaRe: 0,
        juliaIm: 0,
        maxIter: scanIter,
        bailoutRadius,
        outcolorMode: "smooth",
        flipIm,
        palette: "cobalt",
        view: {
          centerRe: cx,
          centerIm: cy,
          scale: span / scanW,
        },
      },
      compiledFormula,
      false,
    );

    const ySign = flipIm ? 1 : -1;
    const scale = span / scanW;
    const candidates: Array<{ re: number; im: number; score: number; uniq: number; hasBoundary: boolean }> = [];

    for (let y = 6; y < scanH - 6; y += 2) {
      for (let x = 6; x < scanW - 6; x += 2) {
        let minIt = scanIter;
        let maxIt = 0;
        let inside = 0;
        let outside = 0;
        const distinct = new Set<number>();

        for (let dy = -3; dy <= 3; dy++) {
          const row = (y + dy) * scanW;
          for (let dx = -3; dx <= 3; dx++) {
            const v = field.iter[row + x + dx];
            if (v < minIt) minIt = v;
            if (v > maxIt) maxIt = v;
            if (v >= scanIter) inside++;
            else outside++;
            distinct.add(v);
          }
        }

        const hasBoundary = inside >= 3 && outside >= 6;
        if (!hasBoundary && !(allowExteriorOnly && distinct.size >= 8 && maxIt - minIt >= 6)) {
          continue;
        }

        const score = distinct.size * 4 + (maxIt - minIt) * 1.2 + (hasBoundary ? 220 : 0);
        const re = cx + (x - scanW * 0.5) * scale;
        const im = cy + ySign * (y - scanH * 0.5) * scale;
        candidates.push({ re, im, score, uniq: distinct.size, hasBoundary });
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const picked: typeof candidates = [];
    const minSep = span * 0.16;

    for (const c of candidates) {
      if (picked.every((p) => Math.hypot(c.re - p.re, c.im - p.im) >= minSep)) {
        picked.push(c);
        if (picked.length === 6) break;
      }
    }

    const usedLabels = new Map<string, number>();
    return picked.map((p, idx) => {
      // Sharper iteration diversity gets a tighter zoom frame
      const zoomRatio = p.uniq >= 24 ? 0.16 : p.uniq >= 14 ? 0.22 : 0.28;
      const baseLabel = labelForRegion(p.re, p.im, cx, cy, span, flipIm, p.hasBoundary);
      const count = (usedLabels.get(baseLabel) ?? 0) + 1;
      usedLabels.set(baseLabel, count);
      const label = count > 1 ? `${baseLabel} ${count}` : baseLabel;

      return {
        id: `auto_${idx}_${p.re.toFixed(3)}_${p.im.toFixed(3)}`,
        label,
        preset: "custom",
        centerRe: p.re,
        centerIm: p.im,
        span: Math.max(1e-11, span * zoomRatio),
        flipIm,
        auto: true,
      };
    });
  };

  let results = scanOnce(searchCenter.re, searchCenter.im, searchSpan, false);
  // If an arbitrary expression has no sharp interior boundary in the default box, widen or accept exterior filaments
  if (results.length < 2 && !isRescan) {
    results = scanOnce(0, 0, searchSpan * 2.2, false);
  }
  if (results.length < 2) {
    results = scanOnce(searchCenter.re, searchCenter.im, searchSpan, true);
  }
  if (results.length === 0 && !isRescan) {
    results = scanOnce(0, 0, searchSpan * 2.2, true);
  }

  return results;
}

export function computeOrbitWeb(
  preset: RenderParams["preset"],
  z0: ComplexPoint,
  c: ComplexPoint,
  maxIter: number,
  bailoutRadius: number,
  compiledFormula: CompiledFormula | null,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
): OrbitResult {
  const limit = Math.max(1, Math.min(10000, Math.floor(maxIter)));
  const bailout = Number.isFinite(bailoutRadius) && bailoutRadius > 0 ? bailoutRadius : 2;
  const bailoutSq = bailout * bailout;

  const points: ComplexPoint[] = [{ re: z0.re, im: z0.im }];
  let zr = z0.re;
  let zi = z0.im;
  let prevR = z0.re;
  let prevI = z0.im;
  let escaped = false;
  let escapeIter: number | null = null;

  for (let iter = 0; iter < limit; iter++) {
    const [nextRe, nextIm] =
      preset === "custom" && compiledFormula
        ? compiledFormula.eval(zr, zi, c.re, c.im, formulaParams)
        : stepBuiltin(preset, zr, zi, c.re, c.im, prevR, prevI, formulaParams.p);

    prevR = zr;
    prevI = zi;
    zr = nextRe;
    zi = nextIm;
    points.push({ re: zr, im: zi });

    if (!Number.isFinite(zr) || !Number.isFinite(zi) || zr * zr + zi * zi > bailoutSq) {
      escaped = true;
      escapeIter = iter + 1;
      break;
    }
  }

  return {
    points,
    escaped,
    escapeIter,
    source: "web",
  };
}
