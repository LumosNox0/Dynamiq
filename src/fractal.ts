import type { CompiledFormula } from "./formula";
import { buildPaletteLut, getPalette } from "./palettes";
import {
  PRESET_META,
  type Bookmark,
  type ComplexPoint,
  type CustomSeedMode,
  type OrbitResult,
  type RenderParams,
  type ViewState,
} from "./types";

const LN2 = Math.log(2);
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
    case "phoenix": return [zr*zr-zi*zi+cr+0.5*prevR, 2*zr*zi+ci+0.5*prevI];
    case "magnet": { const ur=zr*zr-zi*zi+cr, ui=2*zr*zi+ci, vr=ur*ur-ui*ui+cr, vi=2*ur*ui+ci, wr=2*zr+cr, wi=2*zi+ci, d=wr*wr+wi*wi; return [(vr*wr+vi*wi)/d,(vi*wr-vr*wi)/d]; }
    case "newton": { const ar=zr*zr-zi*zi, ai=2*zr*zi, nr=2*(ar*zr-ai*zi)+cr, ni=2*(ar*zi+ai*zr)+ci, dr=3*ar, di=3*ai, d=dr*dr+di*di; return [(nr*dr+ni*di)/d,(ni*dr-nr*di)/d]; }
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
    const [re, im] = compiledFormula.eval(0, 0, cr, ci);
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
  const computed = enableSolidGuess ? new Uint8Array(total) : null;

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

    let iter = 0;
    let magSq = zr * zr + zi * zi;
    let minMag = Infinity;
    let maxMag = 0;
    let sumMag = 0;
    let magCount = 0;
    // Derivative d = dz_n/dc (Mandelbrot-like) or dz_n/dz0 (Julia-like) for distance estimation
    let derivR = isJulia || (customSeed?.useC ?? false) ? 1 : 0;
    let derivI = 0;
    let prevR = zr;
    let prevI = zi;
    let prevDerivR = derivR;
    let prevDerivI = derivI;
    let converged = false;

    const trackMag = () => {
      const m = Math.sqrt(magSq);
      if (Number.isFinite(m)) {
        if (m < minMag) minMag = m;
        if (m > maxMag) maxMag = m;
        sumMag += m;
        magCount++;
      }
    };

    if (preset === "mandelbrot" || preset === "julia") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const nextRe = zr * zr - zi * zi + cr;
        zi = 2 * zr * zi + ci;
        zr = nextRe;
        // d' = 2z*d (+ 1 for Mandelbrot-like where c varies)
        derivR = 2 * oldR * oldDR - 2 * oldI * oldDI + (isJulia ? 0 : 1);
        derivI = 2 * oldR * oldDI + 2 * oldI * oldDR;
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "burning_ship") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const ax = zr < 0 ? -zr : zr;
        const ay = zi < 0 ? -zi : zi;
        const oldDR = derivR;
        const oldDI = derivI;
        zr = ax * ax - ay * ay + cr;
        zi = 2 * ax * ay + ci;
        // Approximate holomorphic derivative f' ≈ 2w with w = |Re z| + i|Im z|
        derivR = 2 * ax * oldDR - 2 * ay * oldDI + 1;
        derivI = 2 * ax * oldDI + 2 * ay * oldDR;
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "tricorn") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const nextRe = zr * zr - zi * zi + cr;
        zi = -2 * zr * zi + ci;
        zr = nextRe;
        // d' = 2*conj(z)*conj(d) + 1 (anti-holomorphic chain rule)
        derivR = 2 * (oldR * oldDR - oldI * oldDI) + 1;
        derivI = -2 * (oldR * oldDI + oldI * oldDR);
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "multibrot3") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const r2 = zr * zr;
        const i2 = zi * zi;
        const nextRe = zr * (r2 - 3 * i2) + cr;
        zi = zi * (3 * r2 - i2) + ci;
        zr = nextRe;
        // f' = 3z^2
        const z2r = r2 - i2;
        const z2i = 2 * oldR * oldI;
        derivR = 3 * (z2r * oldDR - z2i * oldDI) + 1;
        derivI = 3 * (z2r * oldDI + z2i * oldDR);
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "celtic") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        zr = Math.abs(oldR * oldR - oldI * oldI) + cr;
        zi = 2 * oldR * oldI + ci;
        // Approximate derivative for a non-holomorphic map.
        derivR = 2 * (oldR * oldDR - oldI * oldDI) + 1;
        derivI = 2 * (oldR * oldDI + oldI * oldDR);
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "magnet") {
      while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const ur = zr * zr - zi * zi + cr;
        const ui = 2 * zr * zi + ci;
        const vr = ur * ur - ui * ui + cr;
        const vi = 2 * ur * ui + ci;
        const wr = 2 * zr + cr;
        const wi = 2 * zi + ci;
        const denom = wr * wr + wi * wi;
        if (denom === 0) break;
        zr = (vr * wr + vi * wi) / denom;
        zi = (vi * wr - vr * wi) / denom;
        // fz = (vz*w - v*wz)/w^2, fc = (vc*w - v*wc)/w^2 with vz = 4u*z, wz = 2, vc = 2u+1, wc = 1
        const vzr = 4 * (ur * oldR - ui * oldI);
        const vzi = 4 * (ur * oldI + ui * oldR);
        const vcr = 2 * ur + 1;
        const vci = 2 * ui;
        const fzr = (vzr * wr - vr * 2 + vzi * wi) / denom;
        const fzi = (vzi * wr - vi * 2 - vzr * wi) / denom;
        const fcr = (vcr * wr - vr + vci * wi) / denom;
        const fci = (vci * wr - vi - vcr * wi) / denom;
        derivR = fzr * oldDR - fzi * oldDI + fcr;
        derivI = fzr * oldDI + fzi * oldDR + fci;
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "phoenix") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const oldPrevDR = prevDerivR;
        const oldPrevDI = prevDerivI;
        const nextRe = zr * zr - zi * zi + cr + 0.5 * prevR;
        zi = 2 * zr * zi + ci + 0.5 * prevI;
        zr = nextRe;
        // d' = 2z*d + 1 + 0.5*prevD
        derivR = 2 * oldR * oldDR - 2 * oldI * oldDI + 1 + 0.5 * oldPrevDR;
        derivI = 2 * oldR * oldDI + 2 * oldI * oldDR + 0.5 * oldPrevDI;
        prevR = oldR;
        prevI = oldI;
        prevDerivR = oldDR;
        prevDerivI = oldDI;
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    } else if (preset === "newton") {
      while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
        const oldR = zr;
        const oldI = zi;
        const oldDR = derivR;
        const oldDI = derivI;
        const z2r = zr * zr - zi * zi;
        const z2i = 2 * zr * zi;
        const z3r = z2r * zr - z2i * zi;
        const z3i = z2r * zi + z2i * zr;
        const nr = 2 * z3r + cr;
        const ni = 2 * z3i + ci;
        const dr = 3 * z2r;
        const di = 3 * z2i;
        const denom = dr * dr + di * di;
        if (denom === 0) break;
        zr = (nr * dr + ni * di) / denom;
        zi = (ni * dr - nr * di) / denom;
        // fz = (2/3)(1 - c/z^3), fc = 1/(3z^2)
        const z3Denom = z3r * z3r + z3i * z3i;
        let fzr = 0;
        let fzi = 0;
        let fcr = 0;
        let fci = 0;
        if (z3Denom > 0) {
          const cOverZ3r = (cr * z3r + ci * z3i) / z3Denom;
          const cOverZ3i = (ci * z3r - cr * z3i) / z3Denom;
          fzr = (2 / 3) * (1 - cOverZ3r);
          fzi = -(2 / 3) * cOverZ3i;
        }
        const z2Denom = z2r * z2r + z2i * z2i;
        if (z2Denom > 0) {
          fcr = (3 * z2r) / (9 * z2Denom);
          fci = (-3 * z2i) / (9 * z2Denom);
        }
        derivR = fzr * oldDR - fzi * oldDI + fcr;
        derivI = fzr * oldDI + fzi * oldDR + fci;
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
        // Convergence to a root counts as escape with iteration = steps to converge
        const fR = zr * zr * zr - 3 * zr * zi * zi - cr;
        const fI = 3 * zr * zr * zi - zi * zi * zi - ci;
        const deltaR = zr - oldR;
        const deltaI = zi - oldI;
        if (fR * fR + fI * fI < 1e-12 || deltaR * deltaR + deltaI * deltaI < 1e-14) {
          converged = true;
          break;
        }
      }
    } else if (isCustom && compiledFormula) {
      while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
        const oldDR = derivR;
        const oldDI = derivI;
        const value = compiledFormula.eval(zr, zi, cr, ci);
        if (params.outcolorMode === "distance") {
          const { dz, dc } = compiledFormula.evalWithDerivatives(zr, zi, cr, ci);
          derivR = dz[0] * oldDR - dz[1] * oldDI + dc[0];
          derivI = dz[0] * oldDI + dz[1] * oldDR + dc[1];
        }
        zr = value[0];
        zi = value[1];
        magSq = zr * zr + zi * zi;
        trackMag();
        iter++;
      }
    }

    iterBuf[idx] = iter;
    trapMinBuf[idx] = Number.isFinite(minMag) ? minMag : 0;
    trapMaxBuf[idx] = maxMag;
    trapMeanBuf[idx] = magCount > 0 ? sumMag / magCount : 0;
    signBuf[idx] = zi >= 0 ? 1 : 0;

    if (iter < maxIter && Number.isFinite(zr) && Number.isFinite(zi)) {
      angleBuf[idx] = ((Math.atan2(zi, zr) / (Math.PI * 2)) % 1 + 1) % 1;
    } else {
      angleBuf[idx] = 0;
    }

    if (iter < maxIter && !converged && Number.isFinite(magSq) && magSq > 1) {
      const derivMag = Math.hypot(derivR, derivI);
      if (Number.isFinite(derivMag) && derivMag > 0) {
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
    } else if (Number.isFinite(magSq) && magSq > 1) {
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
  if (enableSolidGuess && !isCustom && safeW >= SOLID_TILE * 2 && safeH >= SOLID_TILE * 2) {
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
  };
}

export function colorizeEscapeField(
  field: EscapeField,
  paletteId: RenderParams["palette"],
  outcolorMode: RenderParams["outcolorMode"],
  colorPhase = 0,
): ImageData {
  const { width, height, maxIter, iter, mu, trapMin, trapMax, trapMean, angle, dist, sign } = field;
  const total = width * height;
  const data = new Uint8ClampedArray(total * 4);
  const lut = getLut(paletteId);
  const interior = getPalette(paletteId).interior;
  const phase = ((colorPhase % 1) + 1) % 1;

  const trapValue = (i: number): number => {
    if (outcolorMode === "trap-max") return trapMax[i];
    if (outcolorMode === "trap-mean") return trapMean[i];
    return trapMin[i];
  };
  const isTrapMode =
    outcolorMode === "trap-min" || outcolorMode === "trap-max" || outcolorMode === "trap-mean";

  let offset = 0;
  for (let i = 0; i < total; i++) {
    const it = iter[i];
    if (it >= maxIter) {
      if (isTrapMode) {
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
    } else if (outcolorMode === "angle") {
      val = angle[i] + mu[i] * 0.004 + phase;
    } else {
      val = Math.log1p(trapValue(i) * 12) * 0.36 + mu[i] * 0.008 + phase;
    }

    const wrapped = ((val % 1) + 1) % 1;
    const idx = Math.floor(wrapped * (LUT_SIZE - 1)) * 3;
    data[offset] = lut[idx];
    data[offset + 1] = lut[idx + 1];
    data[offset + 2] = lut[idx + 2];
    data[offset + 3] = 255;
    offset += 4;
  }

  return new ImageData(data, width, height);
}

export function renderJuliaPreview(
  size: number,
  sourcePreset: RenderParams["preset"],
  cRe: number,
  cIm: number,
  paletteId: RenderParams["palette"],
  colorPhase: number,
  flipIm: boolean,
  maxIter = 96,
): ImageData {
  const data = new Uint8ClampedArray(size * size * 4);
  const lut = getLut(paletteId);
  const interior = getPalette(paletteId).interior;
  const span = 3.2;
  const scale = span / size;
  const half = size * 0.5;
  const ySign = flipIm ? 1 : -1;
  const phase = ((colorPhase % 1) + 1) % 1;
  const bailoutSq = 16;

  let offset = 0;
  for (let py = 0; py < size; py++) {
    const startIm = ySign * (py - half) * scale;
    for (let px = 0; px < size; px++) {
      let zr = (px - half) * scale;
      let zi = startIm;
      let iter = 0;
      let magSq = zr * zr + zi * zi;

      if (sourcePreset === "burning_ship") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const ax = zr < 0 ? -zr : zr;
          const ay = zi < 0 ? -zi : zi;
          zr = ax * ax - ay * ay + cRe;
          zi = 2 * ax * ay + cIm;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "tricorn") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const nr = zr * zr - zi * zi + cRe;
          zi = -2 * zr * zi + cIm;
          zr = nr;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "multibrot3") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const r2 = zr * zr;
          const i2 = zi * zi;
          const nr = zr * (r2 - 3 * i2) + cRe;
          zi = zi * (3 * r2 - i2) + cIm;
          zr = nr;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "celtic") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr, oldI = zi;
          zr = Math.abs(oldR * oldR - oldI * oldI) + cRe;
          zi = 2 * oldR * oldI + cIm;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "magnet") {
        while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
          const ur = zr * zr - zi * zi + cRe;
          const ui = 2 * zr * zi + cIm;
          const vr = ur * ur - ui * ui + cRe;
          const vi = 2 * ur * ui + cIm;
          const wr = 2 * zr + cRe;
          const wi = 2 * zi + cIm;
          const denom = wr * wr + wi * wi;
          if (denom === 0) break;
          zr = (vr * wr + vi * wi) / denom;
          zi = (vi * wr - vr * wi) / denom;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "phoenix") {
        let prevR = zr;
        let prevI = zi;
        while (iter < maxIter && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          const nr = zr * zr - zi * zi + cRe + 0.5 * prevR;
          zi = 2 * zr * zi + cIm + 0.5 * prevI;
          zr = nr;
          prevR = oldR;
          prevI = oldI;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (sourcePreset === "newton") {
        while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
          const oldR = zr;
          const oldI = zi;
          const z2r = zr * zr - zi * zi;
          const z2i = 2 * zr * zi;
          const z3r = z2r * zr - z2i * zi;
          const z3i = z2r * zi + z2i * zr;
          const nr = 2 * z3r + cRe;
          const ni = 2 * z3i + cIm;
          const dr = 3 * z2r;
          const di = 3 * z2i;
          const denom = dr * dr + di * di;
          if (denom === 0) break;
          zr = (nr * dr + ni * di) / denom;
          zi = (ni * dr - nr * di) / denom;
          magSq = zr * zr + zi * zi;
          iter++;
          const fR = zr * zr * zr - 3 * zr * zi * zi - cRe;
          const fI = 3 * zr * zr * zi - zi * zi * zi - cIm;
          const deltaR = zr - oldR;
          const deltaI = zi - oldI;
          if (fR * fR + fI * fI < 1e-12 || deltaR * deltaR + deltaI * deltaI < 1e-14) break;
        }
      } else {
        while (iter < maxIter && magSq <= bailoutSq) {
          const nr = zr * zr - zi * zi + cRe;
          zi = 2 * zr * zi + cIm;
          zr = nr;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      }

      if (iter >= maxIter) {
        data[offset] = interior[0];
        data[offset + 1] = interior[1];
        data[offset + 2] = interior[2];
      } else {
        const logZn = Math.log(Math.max(magSq, 1.0001)) * 0.5;
        const nu = Math.log(Math.max(1e-9, logZn / LN2)) / LN2;
        const mu = iter + 1 - nu;
        const t = (((mu * 0.04 + phase) % 1) + 1) % 1;
        const idx = Math.floor(t * (LUT_SIZE - 1)) * 3;
        data[offset] = lut[idx];
        data[offset + 1] = lut[idx + 1];
        data[offset + 2] = lut[idx + 2];
      }
      data[offset + 3] = 255;
      offset += 4;
    }
  }

  return new ImageData(data, size, size);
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
        ? compiledFormula.eval(zr, zi, c.re, c.im)
        : stepBuiltin(preset, zr, zi, c.re, c.im, prevR, prevI);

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
