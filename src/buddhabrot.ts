import { compileFormula, type CompiledFormula, type FormulaParams } from "./formula";

export type BuddhabrotPreset = "mandelbrot" | "burning_ship" | "tricorn" | "multibrot3" | "custom";
export type BuddhabrotMode = "nebulabrot" | "buddhabrot" | "anti";
export type BuddhabrotPalette = "cosmic" | "classic" | "solar" | "ivory" | "jade";
export type BuddhabrotOrientation = "upright" | "horizontal";
export type BuddhabrotSampling = "metropolis" | "uniform";

export interface BuddhabrotOptions {
  preset: BuddhabrotPreset;
  mode: BuddhabrotMode;
  width: number;
  height: number;
  samples: number;
  maxIterR: number;
  maxIterG: number;
  maxIterB: number;
  minIter?: number;
  bailout?: number;
  exposure: number;
  gamma: number;
  blackLevel?: number;
  palette?: BuddhabrotPalette;
  orientation?: BuddhabrotOrientation;
  sampling?: BuddhabrotSampling;
  bloom?: boolean;
  // Deep view zoom & custom formula extensions
  centerRe?: number;
  centerIm?: number;
  zoom?: number;
  formula?: string;
  compiledFormula?: CompiledFormula | null;
  formulaParams?: FormulaParams;
  seedRe?: number;
  seedIm?: number;
  mirrorSym?: boolean;
}

export interface BuddhabrotHistogram {
  width: number;
  height: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  samplesDone: number;
  hits: number;
  mhActive?: boolean;
  mhCr?: number;
  mhCi?: number;
  mhScore?: number;
}

export function createBuddhabrotHistogram(width: number, height: number): BuddhabrotHistogram {
  const n = width * height;
  return {
    width,
    height,
    r: new Float32Array(n),
    g: new Float32Array(n),
    b: new Float32Array(n),
    samplesDone: 0,
    hits: 0,
  };
}

let scratchTrajR = new Float64Array(4096);
let scratchTrajI = new Float64Array(4096);
const customEvalBuf = new Float64Array(2);
let rngState = 0x9e3779b9;

function fastRand(): number {
  let x = rngState;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  rngState = x;
  return (x >>> 0) * 2.3283064365386963e-10;
}

function fastGauss(): number {
  return (fastRand() + fastRand() + fastRand() + fastRand() - 2.0) * 1.45;
}

function getSampleDomain(preset: BuddhabrotPreset) {
  if (preset === "multibrot3") return { minX: -1.65, maxX: 1.65, minY: -1.65, maxY: 1.65 };
  if (preset === "burning_ship") return { minX: -2.15, maxX: 1.25, minY: -1.95, maxY: 1.15 };
  if (preset === "custom") return { minX: -2.2, maxX: 2.2, minY: -2.2, maxY: 2.2 };
  return { minX: -2.08, maxX: 1.05, minY: -1.35, maxY: 1.35 };
}

function getViewBounds(opts: BuddhabrotOptions) {
  const preset = opts.preset;
  const upright = (opts.orientation ?? "horizontal") === "upright" && preset !== "burning_ship";
  const zoom = Math.max(0.25, opts.zoom ?? 1);
  const aspect = opts.width / Math.max(1, opts.height);

  let baseCx = -0.525;
  let baseCy = 0;
  let baseHalfV = 1.525;
  if (preset === "multibrot3") { baseCx = 0; baseCy = 0; baseHalfV = 1.55; }
  else if (preset === "burning_ship") { baseCx = -0.42; baseCy = -0.45; baseHalfV = 1.45; }
  else if (preset === "custom") { baseCx = 0; baseCy = 0; baseHalfV = 1.95; }
  else if (!upright) { baseCx = -0.525; baseCy = 0; baseHalfV = 1.28; }

  const cx = opts.centerRe ?? baseCx;
  const cy = opts.centerIm ?? baseCy;
  if (upright) {
    // Screen X = Im(z), Screen Y = Re(z)
    const halfV = baseHalfV / zoom;
    const halfU = halfV * aspect;
    return {
      upright: true,
      viewMinU: cy - halfU, viewMaxU: cy + halfU,
      viewMinV: cx - halfV, viewMaxV: cx + halfV,
      cx, cy, halfU, halfV,
    };
  }
  const halfV = baseHalfV / zoom;
  const halfU = halfV * aspect;
  return {
    upright: false,
    viewMinU: cx - halfU, viewMaxU: cx + halfU,
    viewMinV: cy - halfV, viewMaxV: cy + halfV,
    cx, cy, halfU, halfV,
  };
}

function insideMandelbrotCore(cr: number, ci: number): boolean {
  const xm = cr - 0.25;
  const ci2 = ci * ci;
  const q = xm * xm + ci2;
  if (q * (q + xm) <= 0.25 * ci2) return true;
  if ((cr + 1) * (cr + 1) + ci2 <= 0.0625) return true;
  return false;
}

function traceOrbit(
  cr: number,
  ci: number,
  preset: BuddhabrotPreset,
  maxIter: number,
  bailoutSq: number,
  wantAnti: boolean,
  compiled: CompiledFormula | null,
  fParams: FormulaParams | undefined,
  seedRe: number,
  seedIm: number,
): { len: number; escaped: boolean } {
  const trajR = scratchTrajR;
  const trajI = scratchTrajI;
  let zr = seedRe;
  let zi = seedIm;
  let r2 = zr * zr;
  let i2 = zi * zi;
  let len = 0;
  let escaped = false;

  const checkPeriod = wantAnti;
  let br = zr, bi = zi, power = 8, periodLen = 0;

  if (preset === "custom" && compiled) {
    while (len < maxIter) {
      compiled.evalInto(zr, zi, cr, ci, customEvalBuf, fParams);
      zr = customEvalBuf[0];
      zi = customEvalBuf[1];
      r2 = zr * zr;
      i2 = zi * zi;
      trajR[len] = zr;
      trajI[len] = zi;
      len++;
      if (!(r2 + i2 <= bailoutSq)) { escaped = true; break; }
      if (checkPeriod) {
        const dr = zr - br, di = zi - bi;
        if (dr * dr + di * di < 1e-22) break;
        if (++periodLen === power) { br = zr; bi = zi; power <<= 1; periodLen = 0; }
      }
    }
  } else if (preset === "mandelbrot") {
    while (len < maxIter) {
      zi = 2 * zr * zi + ci;
      zr = r2 - i2 + cr;
      r2 = zr * zr;
      i2 = zi * zi;
      trajR[len] = zr;
      trajI[len] = zi;
      len++;
      if (!(r2 + i2 <= bailoutSq)) { escaped = true; break; }
      if (checkPeriod) {
        const dr = zr - br, di = zi - bi;
        if (dr * dr + di * di < 1e-24) break;
        if (++periodLen === power) { br = zr; bi = zi; power <<= 1; periodLen = 0; }
      }
    }
  } else if (preset === "tricorn") {
    while (len < maxIter) {
      zi = -2 * zr * zi + ci;
      zr = r2 - i2 + cr;
      r2 = zr * zr;
      i2 = zi * zi;
      trajR[len] = zr;
      trajI[len] = zi;
      len++;
      if (!(r2 + i2 <= bailoutSq)) { escaped = true; break; }
      if (checkPeriod) {
        const dr = zr - br, di = zi - bi;
        if (dr * dr + di * di < 1e-24) break;
        if (++periodLen === power) { br = zr; bi = zi; power <<= 1; periodLen = 0; }
      }
    }
  } else if (preset === "burning_ship") {
    while (len < maxIter) {
      const ax = zr < 0 ? -zr : zr;
      const ay = zi < 0 ? -zi : zi;
      zr = r2 - i2 + cr;
      zi = 2 * ax * ay + ci;
      r2 = zr * zr;
      i2 = zi * zi;
      trajR[len] = zr;
      trajI[len] = zi;
      len++;
      if (!(r2 + i2 <= bailoutSq)) { escaped = true; break; }
    }
  } else {
    while (len < maxIter) {
      const nr = zr * (r2 - 3 * i2) + cr;
      zi = zi * (3 * r2 - i2) + ci;
      zr = nr;
      r2 = zr * zr;
      i2 = zi * zi;
      trajR[len] = zr;
      trajI[len] = zi;
      len++;
      if (!(r2 + i2 <= bailoutSq)) { escaped = true; break; }
    }
  }

  return { len, escaped };
}

function splatBilinear(arr: Float32Array, width: number, height: number, fx: number, fy: number, w: number): void {
  const x0 = fx | 0;
  const y0 = fy | 0;
  if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return;
  const tx = fx - x0;
  const ty = fy - y0;
  const itx = 1 - tx;
  const ity = 1 - ty;
  const idx = y0 * width + x0;
  arr[idx] += w * itx * ity;
  arr[idx + 1] += w * tx * ity;
  arr[idx + width] += w * itx * ty;
  arr[idx + width + 1] += w * tx * ty;
}

export function accumulateBuddhabrotBatch(
  hist: BuddhabrotHistogram,
  opts: BuddhabrotOptions,
  batchSize: number,
): void {
  const { width, height, r, g, b } = hist;
  const maxIterR = opts.maxIterR;
  const maxIterG = opts.maxIterG;
  const maxIterB = opts.maxIterB;
  const maxIter = Math.max(maxIterR, maxIterG, maxIterB, 16);
  if (scratchTrajR.length < maxIter) {
    scratchTrajR = new Float64Array(maxIter + 512);
    scratchTrajI = new Float64Array(maxIter + 512);
  }
  const trajR = scratchTrajR;
  const trajI = scratchTrajI;

  const preset = opts.preset;
  const wantAnti = opts.mode === "anti";
  const compiled = opts.compiledFormula ?? null;
  const fParams = opts.formulaParams;
  const seedRe = opts.seedRe ?? 0;
  const seedIm = opts.seedIm ?? 0;
  const bailout = Math.max(2, opts.bailout ?? 2);
  const bailoutSq = bailout * bailout;
  const useMH = (opts.sampling ?? "uniform") === "metropolis" && !wantAnti;
  const minIter = wantAnti ? 0 : Math.max(0, opts.minIter ?? 0);

  const dom = getSampleDomain(preset);
  const { minX, maxX, minY, maxY } = dom;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const view = getViewBounds(opts);
  const { upright, viewMinU, viewMaxU, viewMinV, viewMaxV } = view;
  const invSpanU = (width - 1) / (viewMaxU - viewMinU);
  const invSpanV = (height - 1) / (viewMaxV - viewMinV);
  const mirror = opts.mirrorSym !== undefined
    ? opts.mirrorSym
    : (preset !== "burning_ship" && preset !== "custom");
  const canCoreReject = preset === "mandelbrot" && seedRe === 0 && seedIm === 0 && !wantAnti;

  const hiBand = Math.max(maxIterR, maxIterG, maxIterB);
  const classicOrder = maxIterR >= maxIterG && maxIterG >= maxIterB;

  const splatTrajectory = (len: number, weight: number): number => {
    let localHits = 0;
    const startK = wantAnti ? 0 : 1;
    let toR = true, toG = true, toB = true;
    if (!wantAnti) {
      if (classicOrder) {
        const bMin = Math.max(4, minIter * 0.5);
        const rMin = Math.max(minIter, maxIterG * 0.48);
        const gMin = Math.max(minIter, maxIterB * 0.52);
        toR = len >= rMin && len <= maxIterR;
        toG = len >= gMin && len <= maxIterG;
        toB = len >= bMin && len <= maxIterB;
      } else {
        toR = len <= maxIterR;
        toG = len <= maxIterG;
        toB = len <= maxIterB;
      }
      if (!toR && !toG && !toB) return 0;
    }

    for (let k = startK; k < len; k++) {
      const tr = trajR[k];
      const ti = trajI[k];
      if (!Number.isFinite(tr) || !Number.isFinite(ti)) continue;
      if (upright) {
        const fx = (ti - viewMinU) * invSpanU;
        const fy = (tr - viewMinV) * invSpanV;
        if (fy >= 0 && fy < height - 1) {
          if (fx >= 0 && fx < width - 1) {
            if (toR) splatBilinear(r, width, height, fx, fy, weight);
            if (toG) splatBilinear(g, width, height, fx, fy, weight);
            if (toB) splatBilinear(b, width, height, fx, fy, weight);
            localHits++;
          }
          if (mirror) {
            const fxm = (-ti - viewMinU) * invSpanU;
            if (fxm >= 0 && fxm < width - 1) {
              if (toR) splatBilinear(r, width, height, fxm, fy, weight);
              if (toG) splatBilinear(g, width, height, fxm, fy, weight);
              if (toB) splatBilinear(b, width, height, fxm, fy, weight);
              localHits++;
            }
          }
        }
      } else {
        const fx = (tr - viewMinU) * invSpanU;
        const fy = (ti - viewMinV) * invSpanV;
        if (fx >= 0 && fx < width - 1) {
          if (fy >= 0 && fy < height - 1) {
            if (toR) splatBilinear(r, width, height, fx, fy, weight);
            if (toG) splatBilinear(g, width, height, fx, fy, weight);
            if (toB) splatBilinear(b, width, height, fx, fy, weight);
            localHits++;
          }
          if (mirror) {
            const fym = (-ti - viewMinV) * invSpanV;
            if (fym >= 0 && fym < height - 1) {
              if (toR) splatBilinear(r, width, height, fx, fym, weight);
              if (toG) splatBilinear(g, width, height, fx, fym, weight);
              if (toB) splatBilinear(b, width, height, fx, fym, weight);
              localHits++;
            }
          }
        }
      }
    }
    return localHits;
  };

  let hits = 0;

  if (useMH) {
    let cr = hist.mhCr ?? 0;
    let ci = hist.mhCi ?? 0;
    let score = hist.mhScore ?? 0;

    const contribOf = (len: number): number => {
      if (len <= minIter) return 0;
      let inside = 0;
      const step = len > 180 ? 2 : 1;
      for (let k = 1; k < len; k += step) {
        const tr = trajR[k], ti = trajI[k];
        const u = upright ? ti : tr;
        const v = upright ? tr : ti;
        if (u >= viewMinU && u <= viewMaxU && v >= viewMinV && v <= viewMaxV) inside++;
      }
      const bonus = Math.min(3.0, Math.log1p(len * 0.04) * 0.72);
      return inside > 0 ? inside * bonus : 0;
    };

    if (!hist.mhActive || score <= 0) {
      for (let attempt = 0; attempt < 2400; attempt++) {
        const tCr = minX + fastRand() * spanX;
        const tCi = minY + fastRand() * spanY;
        if (canCoreReject && insideMandelbrotCore(tCr, tCi)) continue;
        const res = traceOrbit(tCr, tCi, preset, maxIter, bailoutSq, false, compiled, fParams, seedRe, seedIm);
        if (res.escaped && res.len >= Math.max(6, minIter)) {
          const sc = contribOf(res.len);
          if (sc > 0) { cr = tCr; ci = tCi; score = sc; hist.mhActive = true; break; }
        }
      }
    }

    const effectiveMin = Math.max(4, minIter);
    for (let s = 0; s < batchSize; s++) {
      let nCr: number, nCi: number;
      const roll = fastRand();
      if (roll < 0.08 || score <= 0) {
        nCr = minX + fastRand() * spanX;
        nCi = minY + fastRand() * spanY;
      } else {
        const radius = roll < 0.28
          ? 0.12 + fastRand() * 0.24
          : Math.exp(-9.4 + fastRand() * 6.5);
        nCr = cr + fastGauss() * radius;
        nCi = ci + fastGauss() * radius;
      }

      if (nCr < minX || nCr > maxX || nCi < minY || nCi > maxY) continue;
      if (canCoreReject && insideMandelbrotCore(nCr, nCi)) continue;

      const res = traceOrbit(nCr, nCi, preset, maxIter, bailoutSq, false, compiled, fParams, seedRe, seedIm);
      if (!res.escaped || res.len < effectiveMin) continue;

      const nScore = contribOf(res.len);
      if (nScore <= 0) continue;

      const ratio = score > 0 ? (nScore / score) * Math.min(1, hiBand / Math.max(16, res.len) + 0.35) : 1;
      if (ratio >= 1 || fastRand() < ratio) {
        cr = nCr; ci = nCi; score = nScore;
        const w = 1.0 / Math.max(0.55, Math.sqrt(nScore * 0.08));
        hits += splatTrajectory(res.len, w);
      }
    }
    hist.mhCr = cr;
    hist.mhCi = ci;
    hist.mhScore = score;
  } else {
    for (let s = 0; s < batchSize; s++) {
      const cr = minX + fastRand() * spanX;
      const ci = minY + fastRand() * spanY;
      if (canCoreReject && insideMandelbrotCore(cr, ci)) continue;
      const res = traceOrbit(cr, ci, preset, maxIter, bailoutSq, wantAnti, compiled, fParams, seedRe, seedIm);
      if (wantAnti ? res.escaped : (!res.escaped || res.len < minIter)) continue;
      hits += splatTrajectory(res.len, 1.0);
    }
  }

  hist.hits += hits;
  hist.samplesDone += batchSize;
}

function estimateChannelScale(arr: Float32Array, fallback = 1): number {
  const n = arr.length;
  let maxVal = 0;
  for (let i = 0; i < n; i++) {
    const v = arr[i];
    if (v > maxVal) maxVal = v;
  }
  if (maxVal <= 1e-6) return Math.max(fallback * 1e-4, 1);
  const stride = Math.max(1, (n / 4000) | 0);
  const samples: number[] = [];
  for (let i = 0; i < n; i += stride) {
    const v = arr[i];
    if (v > maxVal * 0.004) samples.push(v);
  }
  if (samples.length < 16) return maxVal * 0.7;
  samples.sort((a, b) => a - b);
  const p99 = samples[Math.min(samples.length - 1, (samples.length * 0.992) | 0)];
  return Math.max(1e-4, p99 * 0.58 + maxVal * 0.34);
}

function applyMicroBloom(rgb: Float32Array, width: number, height: number, strength: number): void {
  const tmp = new Float32Array(rgb.length);
  for (let y = 0; y < height; y++) {
    const row = y * width * 3;
    for (let x = 1; x < width - 1; x++) {
      const o = row + x * 3;
      tmp[o] = rgb[o - 3] * 0.25 + rgb[o] * 0.5 + rgb[o + 3] * 0.25;
      tmp[o + 1] = rgb[o - 2] * 0.25 + rgb[o + 1] * 0.5 + rgb[o + 4] * 0.25;
      tmp[o + 2] = rgb[o - 1] * 0.25 + rgb[o + 2] * 0.5 + rgb[o + 5] * 0.25;
    }
  }
  const stride = width * 3;
  for (let y = 1; y < height - 1; y++) {
    const row = y * stride;
    for (let x = 1; x < width - 1; x++) {
      const o = row + x * 3;
      const br = tmp[o - stride] * 0.25 + tmp[o] * 0.5 + tmp[o + stride] * 0.25;
      const bg = tmp[o + 1 - stride] * 0.25 + tmp[o + 1] * 0.5 + tmp[o + 1 + stride] * 0.25;
      const bb = tmp[o + 2 - stride] * 0.25 + tmp[o + 2] * 0.5 + tmp[o + 2 + stride] * 0.25;
      const lum = br * 0.299 + bg * 0.587 + bb * 0.114;
      if (lum > 0.42) {
        const amt = strength * Math.min(1, (lum - 0.42) * 1.4);
        rgb[o] += br * amt;
        rgb[o + 1] += bg * amt;
        rgb[o + 2] += bb * amt;
      }
    }
  }
}

export function renderBuddhabrotImageData(
  hist: BuddhabrotHistogram,
  opts: BuddhabrotOptions,
  skipBloom = false,
): ImageData {
  const { width, height, r, g, b } = hist;
  const n = width * height;
  const data = new Uint8ClampedArray(n * 4);

  const scaleR = estimateChannelScale(r);
  const scaleG = estimateChannelScale(g);
  const scaleB = estimateChannelScale(b);
  const invR = 1 / scaleR, invG = 1 / scaleG, invB = 1 / scaleB;

  const exposure = Math.max(0.2, opts.exposure);
  const gamma = Math.max(0.4, Math.min(3.5, opts.gamma));
  const blackLevel = Math.max(0, Math.min(0.45, opts.blackLevel ?? (opts.mode === "anti" ? 0.02 : 0.03)));
  const invBlackSpan = 1 / Math.max(0.05, 1 - blackLevel);
  const palette: BuddhabrotPalette = opts.palette ?? (opts.mode === "buddhabrot" ? "ivory" : "cosmic");
  const isMono = opts.mode === "buddhabrot" || palette === "ivory";

  const stretchK = 1.6 + exposure * 1.5;
  const invAsinhK = 1 / Math.asinh(stretchK);

  const stretch = (raw: number): number => {
    const nVal = Math.max(0, raw * exposure * 0.72);
    const s = Math.asinh(nVal * stretchK) * invAsinhK;
    const lifted = (s - blackLevel) * invBlackSpan;
    if (lifted <= 0) return 0;
    return Math.pow(lifted >= 1 ? 1 : lifted, gamma);
  };

  const wantBloom = Boolean(opts.bloom) && !skipBloom && n >= 2000 && n <= 9_000_000;
  const hdr = wantBloom ? new Float32Array(n * 3) : null;

  let ho = 0, off = 0;
  for (let i = 0; i < n; i++, off += 4, ho += 3) {
    const rv = r[i];
    const gv = g[i];
    const bv = b[i];
    if (rv === 0 && gv === 0 && bv === 0) {
      if (!hdr) {
        data[off] = 2;
        data[off + 1] = 4;
        data[off + 2] = 9;
        data[off + 3] = 255;
      }
      continue;
    }
    const sr = rv > 0 ? stretch(rv * invR) : 0;
    const sg = gv > 0 ? stretch(gv * invG) : 0;
    const sb = bv > 0 ? stretch(bv * invB) : 0;

    let cr: number, cg: number, cb: number;
    if (isMono) {
      const m = sr * 0.42 + sg * 0.38 + sb * 0.20;
      cr = m * (m * 0.86 + 0.14);
      cg = m * (m * 0.90 + 0.10);
      cb = Math.min(1, Math.pow(m, 0.82) * 1.05);
    } else if (palette === "classic") {
      cr = sr; cg = sg; cb = sb;
    } else if (palette === "solar") {
      const lum = sr * 0.55 + sg * 0.30 + sb * 0.15;
      cr = Math.min(1, lum * 1.25 + sr * 0.25);
      cg = Math.min(1, Math.pow(lum, 1.35) * 1.15 + sg * 0.12);
      cb = Math.min(1, Math.pow(lum, 2.3) * 1.05 + sb * 0.08);
    } else if (palette === "jade") {
      const lum = sr * 0.45 + sg * 0.35 + sb * 0.20;
      cr = Math.min(1, Math.pow(lum, 1.9) * 0.85 + sb * 0.15);
      cg = Math.min(1, sg * 0.72 + sr * 0.48 + lum * 0.15);
      cb = Math.min(1, sb * 0.85 + sr * 0.30);
    } else {
      const core = Math.pow(Math.max(0, sr), 1.08);
      cr = Math.min(1, core * 1.08 + sg * 0.18 + sb * 0.10);
      cg = Math.min(1, core * 0.62 + sg * 0.82 + sb * 0.24);
      cb = Math.min(1, core * 0.34 + sg * 0.78 + sb * 1.05);
    }

    if (hdr) {
      hdr[ho] = cr; hdr[ho + 1] = cg; hdr[ho + 2] = cb;
    } else {
      data[off] = Math.min(255, (cr * 255 + 2 + 0.5) | 0);
      data[off + 1] = Math.min(255, (cg * 255 + 4 + 0.5) | 0);
      data[off + 2] = Math.min(255, (cb * 255 + 9 + 0.5) | 0);
      data[off + 3] = 255;
    }
  }

  if (hdr) {
    applyMicroBloom(hdr, width, height, 0.24);
    off = 0; ho = 0;
    for (let i = 0; i < n; i++, off += 4, ho += 3) {
      const rr = hdr[ho] / (1 + hdr[ho] * 0.28);
      const gg = hdr[ho + 1] / (1 + hdr[ho + 1] * 0.28);
      const bb = hdr[ho + 2] / (1 + hdr[ho + 2] * 0.28);
      data[off] = Math.min(255, (rr * 255 + 2 + 0.5) | 0);
      data[off + 1] = Math.min(255, (gg * 255 + 4 + 0.5) | 0);
      data[off + 2] = Math.min(255, (bb * 255 + 9 + 0.5) | 0);
      data[off + 3] = 255;
    }
  }

  return new ImageData(data, width, height);
}

const DEPTH_PRESETS: Record<string, { minIter: number; maxIterR: number; maxIterG: number; maxIterB: number }> = {
  aura: { minIter: 8, maxIterR: 400, maxIterG: 140, maxIterB: 45 },
  balanced: { minIter: 20, maxIterR: 900, maxIterG: 260, maxIterB: 68 },
  deep: { minIter: 28, maxIterR: 2500, maxIterG: 620, maxIterB: 130 },
  extreme: { minIter: 40, maxIterR: 6000, maxIterG: 1400, maxIterB: 260 },
  abyssal: { minIter: 60, maxIterR: 12000, maxIterG: 3000, maxIterB: 520 },
};

export interface BuddhabrotModeController {
  activate: () => void;
  deactivate: () => void;
  setCustomFormula?: (expr: string) => void;
}

export function setupBuddhabrotMode(): BuddhabrotModeController {
  const root = document.getElementById("mode-buddhabrot") as HTMLElement | null;
  const canvas = document.getElementById("buddhabrot-canvas") as HTMLCanvasElement | null;
  if (!root || !canvas) return { activate: () => {}, deactivate: () => {} };

  const presetEl = document.getElementById("bb-preset") as HTMLSelectElement | null;
  const formulaEl = document.getElementById("bb-formula") as HTMLInputElement | null;
  const formulaApplyBtn = document.getElementById("bb-formula-apply") as HTMLButtonElement | null;
  const formulaErrEl = document.getElementById("bb-formula-error") as HTMLElement | null;
  const paramAEl = document.getElementById("bb-param-a") as HTMLInputElement | null;
  const paramBEl = document.getElementById("bb-param-b") as HTMLInputElement | null;
  const paramPEl = document.getElementById("bb-param-p") as HTMLInputElement | null;
  const seedReEl = document.getElementById("bb-seed-re") as HTMLInputElement | null;
  const seedImEl = document.getElementById("bb-seed-im") as HTMLInputElement | null;
  const bailoutEl = document.getElementById("bb-bailout") as HTMLInputElement | null;
  const modeEl = document.getElementById("bb-mode") as HTMLSelectElement | null;
  const paletteEl = document.getElementById("bb-palette") as HTMLSelectElement | null;
  const depthEl = document.getElementById("bb-depth") as HTMLSelectElement | null;
  const minIterEl = document.getElementById("bb-min-iter") as HTMLInputElement | null;
  const iterREl = document.getElementById("bb-iter-r") as HTMLInputElement | null;
  const iterGEl = document.getElementById("bb-iter-g") as HTMLInputElement | null;
  const iterBEl = document.getElementById("bb-iter-b") as HTMLInputElement | null;
  const samplingEl = document.getElementById("bb-sampling") as HTMLSelectElement | null;
  const orientEl = document.getElementById("bb-orientation") as HTMLSelectElement | null;
  const mirrorEl = document.getElementById("bb-mirror") as HTMLInputElement | null;
  const resEl = document.getElementById("bb-res") as HTMLSelectElement | null;
  const samplesEl = document.getElementById("bb-samples") as HTMLSelectElement | null;
  const exposureEl = document.getElementById("bb-exposure") as HTMLInputElement | null;
  const exposureValEl = document.getElementById("bb-exposure-val") as HTMLElement | null;
  const gammaEl = document.getElementById("bb-gamma") as HTMLInputElement | null;
  const gammaValEl = document.getElementById("bb-gamma-val") as HTMLElement | null;
  const blackEl = document.getElementById("bb-black") as HTMLInputElement | null;
  const blackValEl = document.getElementById("bb-black-val") as HTMLElement | null;
  const bloomEl = document.getElementById("bb-bloom") as HTMLInputElement | null;
  const renderBtn = document.getElementById("bb-render") as HTMLButtonElement | null;
  const refineBtn = document.getElementById("bb-refine") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("bb-stop") as HTMLButtonElement | null;
  const resetViewBtn = document.getElementById("bb-reset-view") as HTMLButtonElement | null;
  const exportBtn = document.getElementById("bb-export") as HTMLButtonElement | null;
  const statusEl = document.getElementById("bb-status") as HTMLElement | null;
  const panelToggleBtn = document.getElementById("bb-panel-toggle") as HTMLButtonElement | null;

  let active = false;
  let rafId: number | null = null;
  let running = false;
  let hist: BuddhabrotHistogram | null = null;
  let targetSamples = 0;
  let runStartMs = 0;
  let lastPaintMs = 0;
  let compiledCustom: CompiledFormula | null = null;

  // Interactive zoom/pan state
  let centerRe: number | undefined = undefined;
  let centerIm: number | undefined = undefined;
  let zoom = 1;
  let dragging: { x: number; y: number } | null = null;

  const parseRes = (): [number, number] => {
    const raw = resEl?.value || "960x780";
    const [w, h] = raw.split("x").map(Number);
    return [Math.max(320, w || 960), Math.max(240, h || 780)];
  };

  const applyDepthPresetToInputs = () => {
    const d = DEPTH_PRESETS[depthEl?.value || "balanced"] ?? DEPTH_PRESETS.balanced;
    if (minIterEl) minIterEl.value = String(d.minIter);
    if (iterREl) iterREl.value = String(d.maxIterR);
    if (iterGEl) iterGEl.value = String(d.maxIterG);
    if (iterBEl) iterBEl.value = String(d.maxIterB);
  };

  const compileCurrentFormula = (expr: string): boolean => {
    const trimmed = expr.trim();
    if (!trimmed) return false;
    try {
      compiledCustom = compileFormula(trimmed);
      if (formulaErrEl) { formulaErrEl.hidden = true; formulaErrEl.textContent = ""; }
      return true;
    } catch (err) {
      if (formulaErrEl) {
        formulaErrEl.textContent = err instanceof Error ? err.message : "Invalid formula";
        formulaErrEl.hidden = false;
      }
      return false;
    }
  };

  const readOpts = (): BuddhabrotOptions => {
    const preset = (presetEl?.value as BuddhabrotPreset) || "mandelbrot";
    if (preset === "custom" && !compiledCustom) {
      compileCurrentFormula(formulaEl?.value || "z^3 + c");
    }
    return {
      preset,
      mode: (modeEl?.value as BuddhabrotMode) || "nebulabrot",
      palette: (paletteEl?.value as BuddhabrotPalette) || "cosmic",
      orientation: (orientEl?.value as BuddhabrotOrientation) || "upright",
      sampling: (samplingEl?.value as BuddhabrotSampling) || "metropolis",
      width: canvas.width,
      height: canvas.height,
      samples: Number(samplesEl?.value ?? 350000),
      minIter: Math.max(0, Number(minIterEl?.value ?? 20)),
      maxIterR: Math.max(16, Math.min(50000, Number(iterREl?.value ?? 900))),
      maxIterG: Math.max(12, Math.min(25000, Number(iterGEl?.value ?? 260))),
      maxIterB: Math.max(8, Math.min(10000, Number(iterBEl?.value ?? 68))),
      bailout: Math.max(2, Math.min(64, Number(bailoutEl?.value ?? 2))),
      exposure: Number(exposureEl?.value ?? 1.1),
      gamma: Number(gammaEl?.value ?? 1.15),
      blackLevel: Number(blackEl?.value ?? 0.05),
      bloom: Boolean(bloomEl?.checked ?? true),
      centerRe,
      centerIm,
      zoom,
      formula: formulaEl?.value,
      compiledFormula: preset === "custom" ? compiledCustom : null,
      formulaParams: {
        a: Number(paramAEl?.value ?? 0),
        b: Number(paramBEl?.value ?? 0),
        p: Number(paramPEl?.value ?? 0.5),
      },
      seedRe: Number(seedReEl?.value ?? 0),
      seedIm: Number(seedImEl?.value ?? 0),
      mirrorSym: mirrorEl ? mirrorEl.checked : undefined,
    };
  };

  const updateLabels = () => {
    if (exposureValEl) exposureValEl.textContent = `${Number(exposureEl?.value ?? 1.1).toFixed(2)}×`;
    if (gammaValEl) gammaValEl.textContent = `${Number(gammaEl?.value ?? 1.15).toFixed(2)}`;
    if (blackValEl) blackValEl.textContent = `${Math.round(Number(blackEl?.value ?? 0.05) * 100)}%`;
  };

  const paint = (isLivePreview = false) => {
    if (!hist) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    updateLabels();
    const skipBloom = isLivePreview && hist.width * hist.height > 1_500_000;
    ctx.putImageData(renderBuddhabrotImageData(hist, readOpts(), skipBloom), 0, 0);
  };

  const stop = () => {
    running = false;
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  };

  const runLoop = (resetHistogram: boolean) => {
    if (!active) return;
    stop();
    const [rw, rh] = parseRes();
    if (resetHistogram || !hist || hist.width !== rw || hist.height !== rh) {
      canvas.width = rw;
      canvas.height = rh;
      hist = createBuddhabrotHistogram(rw, rh);
      targetSamples = Number(samplesEl?.value ?? 350000);
    } else {
      targetSamples = hist.samplesDone + Number(samplesEl?.value ?? 350000);
    }

    const opts = readOpts();
    running = true;
    runStartMs = performance.now();
    lastPaintMs = runStartMs;
    let lastPaintCostMs = 0;
    let chunk = opts.sampling === "metropolis" ? 8000 : 14000;

    const tick = () => {
      if (!running || !active || !hist) return;
      const remain = targetSamples - hist.samplesDone;
      if (remain <= 0) {
        running = false;
        paint(false);
        if (statusEl) {
          const secs = Math.max(0.01, (performance.now() - runStartMs) / 1000);
          statusEl.textContent = `Done · ${hist.samplesDone.toLocaleString()} orbits · ${hist.hits.toLocaleString()} splats · ${zoom.toFixed(2)}× · ${secs.toFixed(1)}s`;
        }
        return;
      }

      const t0 = performance.now();
      const thisChunk = Math.min(chunk, remain);
      accumulateBuddhabrotBatch(hist, opts, thisChunk);
      const dt = performance.now() - t0;
      if (dt > 0.5) chunk = Math.max(1200, Math.min(45000, Math.round((thisChunk * 14) / dt)));

      const now = performance.now();
      const px = hist.width * hist.height;
      const baseIntervalMs = px > 4_000_000 ? 1500 : px > 1_500_000 ? 450 : 130;
      const paintIntervalMs = Math.max(baseIntervalMs, lastPaintCostMs * 3);
      if (hist.samplesDone >= targetSamples) {
        paint(false);
        lastPaintMs = now;
      } else if (now - lastPaintMs > paintIntervalMs) {
        const pt0 = performance.now();
        paint(true);
        lastPaintCostMs = performance.now() - pt0;
        lastPaintMs = performance.now();
      }
      if (statusEl) {
        const pct = Math.min(100, Math.round((hist.samplesDone / targetSamples) * 100));
        const rate = Math.round(hist.samplesDone / Math.max(0.05, (now - runStartMs) / 1000));
        statusEl.textContent = `${pct}% · ${hist.samplesDone.toLocaleString()} / ${targetSamples.toLocaleString()} orbits · ${hist.hits.toLocaleString()} splats · ${zoom.toFixed(2)}× · ${(rate / 1000).toFixed(0)}k/s`;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  };

  const resetView = () => {
    centerRe = undefined;
    centerIm = undefined;
    zoom = 1;
    runLoop(true);
  };

  const applyCustomFormula = (expr: string) => {
    if (!compileCurrentFormula(expr)) return;
    if (formulaEl) formulaEl.value = expr.trim();
    if (presetEl) presetEl.value = "custom";
    if (mirrorEl) mirrorEl.checked = false;
    centerRe = undefined;
    centerIm = undefined;
    zoom = 1;
    runLoop(true);
  };

  const activate = () => {
    active = true;
    root.hidden = false;
    if (!hist) runLoop(true);
    else paint();
  };

  const deactivate = () => {
    active = false;
    stop();
    root.hidden = true;
  };

  // Controls wiring
  panelToggleBtn?.addEventListener("click", () => {
    const collapsed = root.classList.toggle("panel-collapsed");
    panelToggleBtn.setAttribute("aria-expanded", String(!collapsed));
  });

  renderBtn?.addEventListener("click", () => runLoop(true));
  refineBtn?.addEventListener("click", () => runLoop(false));
  stopBtn?.addEventListener("click", () => {
    stop(); paint();
    if (statusEl && hist) statusEl.textContent = `Paused · ${hist.samplesDone.toLocaleString()} orbits · ${hist.hits.toLocaleString()} splats · ${zoom.toFixed(2)}×`;
  });
  resetViewBtn?.addEventListener("click", resetView);

  formulaApplyBtn?.addEventListener("click", () => applyCustomFormula(formulaEl?.value || ""));
  formulaEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); applyCustomFormula(formulaEl.value); }
  });
  root.querySelectorAll<HTMLButtonElement>("[data-bb-formula]").forEach((btn) => {
    btn.addEventListener("click", () => applyCustomFormula(btn.dataset.bbFormula || "z^3 + c"));
  });

  // Instant re-tonemapping
  exposureEl?.addEventListener("input", () => paint(false));
  gammaEl?.addEventListener("input", () => paint(false));
  blackEl?.addEventListener("input", () => paint(false));
  paletteEl?.addEventListener("change", () => paint(false));
  bloomEl?.addEventListener("change", () => paint(false));

  // Structural restarts
  presetEl?.addEventListener("change", () => {
    if (presetEl.value === "custom") {
      applyCustomFormula(formulaEl?.value || "z^3 + c");
      return;
    }
    if (mirrorEl) mirrorEl.checked = presetEl.value !== "burning_ship";
    centerRe = undefined; centerIm = undefined; zoom = 1;
    runLoop(true);
  });
  modeEl?.addEventListener("change", () => {
    if (modeEl.value === "buddhabrot" && paletteEl) paletteEl.value = "ivory";
    else if (modeEl.value === "nebulabrot" && paletteEl?.value === "ivory") paletteEl.value = "cosmic";
    runLoop(true);
  });
  depthEl?.addEventListener("change", () => { applyDepthPresetToInputs(); runLoop(true); });
  for (const el of [minIterEl, iterREl, iterGEl, iterBEl, bailoutEl, paramAEl, paramBEl, paramPEl, seedReEl, seedImEl, mirrorEl, orientEl, samplingEl, resEl]) {
    el?.addEventListener("change", () => runLoop(true));
  }

  // Interactive Pan & Zoom directly on the Buddhabrot canvas!
  canvas.addEventListener("dblclick", resetView);
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragging = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragging.x;
    const dy = e.clientY - dragging.y;
    dragging = { x: e.clientX, y: e.clientY };
    const rect = canvas.getBoundingClientRect();
    const view = getViewBounds(readOpts());
    if (view.upright) {
      centerIm = (centerIm ?? view.cy) - (dx / Math.max(1, rect.width)) * (view.halfU * 2);
      centerRe = (centerRe ?? view.cx) - (dy / Math.max(1, rect.height)) * (view.halfV * 2);
    } else {
      centerRe = (centerRe ?? view.cx) - (dx / Math.max(1, rect.width)) * (view.halfU * 2);
      centerIm = (centerIm ?? view.cy) - (dy / Math.max(1, rect.height)) * (view.halfV * 2);
    }
  });
  const endDrag = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = null;
    if (e.type === "pointerup") runLoop(true);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0014);
    const rect = canvas.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    const view = getViewBounds(readOpts());
    const curRe = centerRe ?? view.cx;
    const curIm = centerIm ?? view.cy;
    const targetRe = view.upright ? curRe + ny * view.halfV * 2 : curRe + nx * view.halfU * 2;
    const targetIm = view.upright ? curIm + nx * view.halfU * 2 : curIm + ny * view.halfV * 2;
    zoom = Math.max(0.35, Math.min(200, zoom * factor));
    const mix = 1 - 1 / factor;
    centerRe = curRe + (targetRe - curRe) * mix;
    centerIm = curIm + (targetIm - curIm) * mix;
    runLoop(true);
  }, { passive: false });

  exportBtn?.addEventListener("click", () => {
    paint(false);
    const filename = `dynamiq-${presetEl?.value ?? "mandelbrot"}-${modeEl?.value ?? "nebulabrot"}-${paletteEl?.value ?? "cosmic"}.png`;
    canvas.toBlob((blob) => {
      if (!blob) {
        if (statusEl) statusEl.textContent = "PNG export failed.";
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = filename;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      if (statusEl) statusEl.textContent = `Exported ${filename}`;
    }, "image/png");
  });

  return { activate, deactivate, setCustomFormula: applyCustomFormula };
}

export function setupBuddhabrotDialog(): { open: () => void } {
  const ctrl = setupBuddhabrotMode();
  return { open: ctrl.activate };
}
