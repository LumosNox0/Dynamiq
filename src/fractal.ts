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
  trap: Float32Array;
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

function stepBuiltin(
  preset: RenderParams["preset"],
  zr: number,
  zi: number,
  cr: number,
  ci: number,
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
  const trapBuf = new Float32Array(total);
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
    } else {
      zr = 0;
      zi = 0;
    }
    const cr = isJulia ? juliaRe : planeRe;
    const ci = isJulia ? juliaIm : planeIm;

    let iter = 0;
    let magSq = zr * zr + zi * zi;
    let minTrapSq = Infinity;

    if (preset === "mandelbrot" || preset === "julia") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const nextRe = zr * zr - zi * zi + cr;
        zi = 2 * zr * zi + ci;
        zr = nextRe;
        magSq = zr * zr + zi * zi;
        if (magSq < minTrapSq) minTrapSq = magSq;
        iter++;
      }
    } else if (preset === "burning_ship") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const ax = zr < 0 ? -zr : zr;
        const ay = zi < 0 ? -zi : zi;
        zr = ax * ax - ay * ay + cr;
        zi = 2 * ax * ay + ci;
        magSq = zr * zr + zi * zi;
        if (magSq < minTrapSq) minTrapSq = magSq;
        iter++;
      }
    } else if (preset === "tricorn") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const nextRe = zr * zr - zi * zi + cr;
        zi = -2 * zr * zi + ci;
        zr = nextRe;
        magSq = zr * zr + zi * zi;
        if (magSq < minTrapSq) minTrapSq = magSq;
        iter++;
      }
    } else if (preset === "multibrot3") {
      while (iter < maxIter && magSq <= bailoutSq) {
        const r2 = zr * zr;
        const i2 = zi * zi;
        const nextRe = zr * (r2 - 3 * i2) + cr;
        zi = zi * (3 * r2 - i2) + ci;
        zr = nextRe;
        magSq = zr * zr + zi * zi;
        if (magSq < minTrapSq) minTrapSq = magSq;
        iter++;
      }
    } else if (isCustom) {
      while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
        const [nextRe, nextIm] = compiledFormula.eval(zr, zi, cr, ci);
        zr = nextRe;
        zi = nextIm;
        magSq = zr * zr + zi * zi;
        if (magSq < minTrapSq) minTrapSq = magSq;
        iter++;
      }
    }

    iterBuf[idx] = iter;
    trapBuf[idx] = Number.isFinite(minTrapSq) ? Math.sqrt(minTrapSq) : 0;
    signBuf[idx] = zi >= 0 ? 1 : 0;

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
            const centerTrap = trapBuf[midY * safeW + midX];
            for (let py = ty + 1; py < yEnd; py++) {
              let rowOff = py * safeW + tx + 1;
              for (let px = tx + 1; px < xEnd; px++, rowOff++) {
                if (computed && computed[rowOff] === 1) continue;
                iterBuf[rowOff] = maxIter;
                muBuf[rowOff] = maxIter;
                trapBuf[rowOff] = centerTrap;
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
    trap: trapBuf,
    sign: signBuf,
  };
}

export function colorizeEscapeField(
  field: EscapeField,
  paletteId: RenderParams["palette"],
  outcolorMode: RenderParams["outcolorMode"],
  colorPhase = 0,
): ImageData {
  const { width, height, maxIter, iter, mu, trap, sign } = field;
  const total = width * height;
  const data = new Uint8ClampedArray(total * 4);
  const lut = getLut(paletteId);
  const interior = getPalette(paletteId).interior;
  const phase = ((colorPhase % 1) + 1) % 1;

  let offset = 0;
  for (let i = 0; i < total; i++) {
    const it = iter[i];
    if (it >= maxIter) {
      if (outcolorMode === "trap") {
        // Reveal subtle internal orbit-trap contours inside bounded basins
        const tVal = (Math.log1p(trap[i] * 8) * 0.45 + phase) % 1;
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
    } else {
      val = Math.log1p(trap[i] * 12) * 0.36 + mu[i] * 0.008 + phase;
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
  let escaped = false;
  let escapeIter: number | null = null;

  for (let iter = 0; iter < limit; iter++) {
    const [nextRe, nextIm] =
      preset === "custom" && compiledFormula
        ? compiledFormula.eval(zr, zi, c.re, c.im)
        : stepBuiltin(preset, zr, zi, c.re, c.im);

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
