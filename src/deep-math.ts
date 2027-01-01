import Decimal from "decimal.js";

export type DeepPreset = "mandelbrot" | "julia" | "multibrot3" | "burning_ship";

export interface DeepView {
  preset?: DeepPreset;
  juliaRe?: string;
  juliaIm?: string;
  centerRe: string;
  centerIm: string;
  scale: string; // complex units per rendered pixel, decimal string
  maxIter: number;
  digits: number;
}

// Bound input and worker resource usage; computations use configurable decimal
// precision rather than a fixed machine float. This is not an error bound.
export const MAX_DEEP_DIGITS = 100_000;
export const MAX_DEEP_WIDTH = 3840;
export const MAX_DEEP_HEIGHT = 2560;

const VALID_PRESETS = new Set<DeepPreset>(["mandelbrot", "julia", "multibrot3", "burning_ship"]);
const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,6})?$/i;

function decimal(value: string): Decimal {
  if (typeof value !== "string" || value.length > MAX_DEEP_DIGITS + 32 || !literal.test(value)) {
    throw new Error(`Enter a valid decimal number (up to ${MAX_DEEP_DIGITS + 32} characters).`);
  }
  const result = new Decimal(value);
  if (!result.isFinite()) throw new Error("Coordinates must be finite.");
  return result;
}

function normalizePreset(value: unknown): DeepPreset {
  if (typeof value === "string" && VALID_PRESETS.has(value as DeepPreset)) return value as DeepPreset;
  return "mandelbrot";
}

/** Validate without converting a coordinate through binary64. */
export function normalizeDeepView(view: DeepView): DeepView {
  const preset = normalizePreset(view.preset);
  const re = decimal(view.centerRe);
  const im = decimal(view.centerIm);
  const scale = decimal(view.scale);
  if (re.abs().gt(100) || im.abs().gt(100)) throw new Error("Centers must be between -100 and 100.");
  if (scale.lte(0) || scale.gt(10)) throw new Error("Scale must be positive and no larger than 10.");
  if (!Number.isInteger(view.maxIter) || view.maxIter < 16 || view.maxIter > 10000) {
    throw new Error("Iterations must be 16–10000.");
  }
  if (!Number.isInteger(view.digits) || view.digits < 32 || view.digits > MAX_DEEP_DIGITS) {
    throw new Error(`Precision must be 32–${MAX_DEEP_DIGITS} decimal digits.`);
  }
  let juliaRe: string | undefined;
  let juliaIm: string | undefined;
  let maxExp = Math.max(0, re.isZero() ? 0 : re.e, im.isZero() ? 0 : im.e);
  if (preset === "julia") {
    const jRe = decimal(view.juliaRe ?? "-0.75");
    const jIm = decimal(view.juliaIm ?? "0.11");
    if (jRe.abs().gt(100) || jIm.abs().gt(100)) throw new Error("Julia constants must be between -100 and 100.");
    juliaRe = jRe.toString();
    juliaIm = jIm.toString();
    maxExp = Math.max(maxExp, jRe.isZero() ? 0 : jRe.e, jIm.isZero() ? 0 : jIm.e);
  }
  const required = Math.max(32, maxExp - scale.e + 24);
  if (required > MAX_DEEP_DIGITS) throw new Error(`This scale needs more than ${MAX_DEEP_DIGITS} decimal digits.`);
  const out: DeepView = {
    centerRe: re.toString(),
    centerIm: im.toString(),
    scale: scale.toString(),
    maxIter: view.maxIter,
    digits: Math.max(view.digits, required),
  };
  if (preset !== "mandelbrot") out.preset = preset;
  if (preset === "julia") {
    out.juliaRe = juliaRe;
    out.juliaIm = juliaIm;
  }
  return out;
}

/** Zoom around a rendered-pixel position, keeping its complex coordinate fixed. */
export function zoomDeep(view: DeepView, x: number, y: number, width: number, height: number, factor: string): DeepView {
  const v = normalizeDeepView(view);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new Error("Invalid viewport dimensions.");
  }
  const D = Decimal.clone({ precision: Math.min(MAX_DEEP_DIGITS, v.digits + 12) });
  const old = new D(v.scale);
  const next = old.mul(decimal(factor).toString());
  const offsetX = new D(x).minus(new D(width).div(2));
  const offsetY = new D(y).minus(new D(height).div(2));
  return normalizeDeepView({
    ...v,
    scale: next.toString(),
    centerRe: new D(v.centerRe).plus(offsetX.mul(old.minus(next))).toString(),
    centerIm: new D(v.centerIm).minus(offsetY.mul(old.minus(next))).toString(),
  });
}

/** Move the plane by an exact number of display pixels. */
export function panDeep(view: DeepView, dx: number, dy: number): DeepView {
  const v = normalizeDeepView(view);
  if (![dx, dy].every(Number.isFinite)) throw new Error("Invalid pan offset.");
  const D = Decimal.clone({ precision: Math.min(MAX_DEEP_DIGITS, v.digits + 12) });
  return normalizeDeepView({
    ...v,
    centerRe: new D(v.centerRe).minus(new D(v.scale).mul(dx)).toString(),
    centerIm: new D(v.centerIm).plus(new D(v.scale).mul(dy)).toString(),
  });
}

export interface DeepField {
  iter: Int32Array;
  mu: Float32Array;
  sign: Uint8Array;
  mode?: "perturbation" | "direct";
  fallbackPixels?: number;
  rebasedCount?: number;
}

/** A cached grid may be reused only when both views have identical calculation
 * settings and the new grid is an exact whole-pixel translation of the old one. */
export function deepReuseOffset(previous: DeepView, current: DeepView, width: number, height: number): { x: number; y: number } | null {
  const a = normalizeDeepView(previous);
  const b = normalizeDeepView(current);
  const presetA = a.preset ?? "mandelbrot";
  const presetB = b.preset ?? "mandelbrot";
  if (
    presetA !== presetB ||
    (presetA === "julia" && (a.juliaRe !== b.juliaRe || a.juliaIm !== b.juliaIm)) ||
    a.scale !== b.scale ||
    a.digits !== b.digits ||
    a.maxIter !== b.maxIter ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    return null;
  }
  const values = [a.centerRe, a.centerIm, b.centerRe, b.centerIm, a.scale].map((value) => new Decimal(value));
  const maxExponent = Math.max(...values.slice(0, 4).map((n) => (n.isZero() ? 0 : n.e)), 0);
  const exactPrecision = Math.max(a.digits, ...values.map((n) => n.sd()), maxExponent - values[4].e + 32) + 8;
  const D = Decimal.clone({ precision: Math.min(1_000_000_000, exactPrecision) });
  const scale = new D(a.scale);
  const dx = new D(b.centerRe).minus(a.centerRe).div(scale);
  const dy = new D(b.centerIm).minus(a.centerIm).div(scale);
  if (!dx.isInteger() || !dy.isInteger() || dx.abs().gte(width) || dy.abs().gte(height)) return null;
  if (!new D(a.centerRe).plus(dx.mul(scale)).eq(b.centerRe) || !new D(a.centerIm).minus(dy.mul(scale)).eq(b.centerIm)) {
    return null;
  }
  return { x: dx.toNumber(), y: dy.toNumber() };
}

export interface DeepReuse {
  view: DeepView;
  field: DeepField;
}

// =========================================================================
// Extended-exponent floating point (Floatexp: value = m * 2^e)
// Eliminates the ~1e-280 f64 underflow floor for 1e-10000+ perturbation!
// =========================================================================
const fxBuf = new ArrayBuffer(8);
const fxF64 = new Float64Array(fxBuf);
const fxU32 = new Uint32Array(fxBuf);
fxF64[0] = 1;
const FX_HI = fxU32[1] === 0x3ff00000 ? 1 : 0;

const POW2_NEG = new Float64Array(64);
for (let i = 0; i < 64; i++) POW2_NEG[i] = Math.pow(2, -i);

let _m = 0;
let _e = 0;

function fxNorm(m: number, e: number): void {
  if (m === 0 || !Number.isFinite(m)) {
    _m = 0;
    _e = 0;
    return;
  }
  fxF64[0] = m;
  const hi = fxU32[FX_HI];
  const biased = (hi >>> 20) & 0x7ff;
  if (biased === 0) {
    fxF64[0] = m * 18014398509481984; // 2^54
    const hi2 = fxU32[FX_HI];
    const exp2 = ((hi2 >>> 20) & 0x7ff) - 1022 - 54;
    fxU32[FX_HI] = (hi2 & 0x800fffff) | 0x3fe00000;
    _m = fxF64[0];
    _e = e + exp2;
    return;
  }
  const exp = biased - 1022;
  fxU32[FX_HI] = (hi & 0x800fffff) | 0x3fe00000;
  _m = fxF64[0];
  _e = e + exp;
}

function fxAdd(am: number, ae: number, bm: number, be: number): void {
  if (am === 0) { _m = bm; _e = be; return; }
  if (bm === 0) { _m = am; _e = ae; return; }
  const diff = ae - be;
  if (diff >= 0) {
    if (diff > 60) { _m = am; _e = ae; return; }
    fxNorm(am + bm * POW2_NEG[diff], ae);
  } else {
    const nd = -diff;
    if (nd > 60) { _m = bm; _e = be; return; }
    fxNorm(bm + am * POW2_NEG[nd], be);
  }
}

function fxSub(am: number, ae: number, bm: number, be: number): void {
  fxAdd(am, ae, -bm, be);
}

function fxMul(am: number, ae: number, bm: number, be: number): void {
  if (am === 0 || bm === 0) { _m = 0; _e = 0; return; }
  fxNorm(am * bm, ae + be);
}

function fxGt(am: number, ae: number, bm: number, be: number): boolean {
  if (am === 0 && bm === 0) return false;
  if (am === 0) return bm < 0;
  if (bm === 0) return am > 0;
  if (am > 0 && bm < 0) return true;
  if (am < 0 && bm > 0) return false;
  if (ae !== be) return am > 0 ? ae > be : ae < be;
  return am > bm;
}

const POW2_TABLE = new Float64Array(2049);
for (let i = 0; i <= 2048; i++) POW2_TABLE[i] = Math.pow(2, i - 1024);

function fxToNumber(m: number, e: number): number {
  if (m === 0) return 0;
  if (e > 1020) return m > 0 ? Infinity : -Infinity;
  if (e < -1070) return 0;
  if (e < -1020) return m * POW2_TABLE[4] * POW2_TABLE[e + 2044];
  return m * POW2_TABLE[e + 1024];
}

const LOG2_10 = Math.log2(10);

function fxFromDecimal(d: Decimal, D: typeof Decimal): [number, number] {
  if (d.isZero() || !d.isFinite()) return [0, 0];
  const e2 = Math.floor(d.e * LOG2_10);
  const scaled = new D(d).div(new D(2).pow(e2)).toNumber();
  fxNorm(scaled, e2);
  return [_m, _e];
}

function fxDiffAbs(Xm: number, Xe: number, xm: number, xe: number): void {
  // Computes |X + x| - |X| accurately without losing small x against large X
  fxAdd(Xm, Xe, xm, xe);
  const sm = _m;
  if (Xm >= 0) {
    if (sm >= 0) {
      _m = xm;
      _e = xe;
    } else {
      fxAdd(Xm, Xe + 1, xm, xe);
      _m = -_m;
    }
  } else {
    if (sm <= 0) {
      _m = -xm;
      _e = xe;
    } else {
      fxAdd(Xm, Xe + 1, xm, xe);
    }
  }
}

const GLITCH_RATIO_SQ = 1e-6;
const LOG_2 = Math.log(2);
const LOG_3 = Math.log(3);
const LOG_4 = Math.log(4);

function smoothMu(n: number, maxIter: number, magSq: number, preset: DeepPreset): number {
  if (n >= maxIter) return n;
  if (!Number.isFinite(magSq) || magSq <= 1) return n;
  const logDeg = preset === "multibrot3" ? LOG_3 : LOG_2;
  return n + 1 - Math.log(Math.max(1e-12, (Math.log(magSq) * 0.5) / LOG_4)) / logDeg;
}

/** High-precision fractal renderer using extended-exponent (Floatexp) perturbation
 * with Zhuoran rebasing for Mandelbrot, Multibrot z³, and Burning Ship, plus Julia
 * perturbation and exact decimal.js fallback per pixel when needed. */
export function renderDeepFractal(
  view: DeepView,
  width: number,
  height: number,
  progress?: (rows: number) => void,
  reuse?: DeepReuse,
): DeepField {
  const v = normalizeDeepView(view);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_DEEP_WIDTH ||
    height > MAX_DEEP_HEIGHT
  ) {
    throw new Error(`Invalid deep-render dimensions (max ${MAX_DEEP_WIDTH}×${MAX_DEEP_HEIGHT}).`);
  }
  const preset: DeepPreset = v.preset ?? "mandelbrot";
  const isJulia = preset === "julia";
  const D = Decimal.clone({ precision: v.digits });
  const re = new D(v.centerRe);
  const im = new D(v.centerIm);
  const scale = new D(v.scale);
  const jCr = isJulia ? new D(v.juliaRe ?? "-0.75") : re;
  const jCi = isJulia ? new D(v.juliaIm ?? "0.11") : im;
  const halfW = new D(width).div(2);
  const halfH = new D(height).div(2);
  const iter = new Int32Array(width * height);
  const mu = new Float32Array(width * height);
  const sign = new Uint8Array(width * height);

  const offset =
    reuse &&
    reuse.field.iter.length === width * height &&
    reuse.field.mu.length === width * height &&
    reuse.field.sign.length === width * height
      ? deepReuseOffset(reuse.view, v, width, height)
      : null;
  const oldRe = offset && reuse ? new D(reuse.view.centerRe) : null;
  const oldIm = offset && reuse ? new D(reuse.view.centerIm) : null;

  // Extended-exponent perturbation works down to 1e-10000+ (no f64 underflow floor!)
  const canPerturb = scale.lte(1e-6);
  const [scaleM, scaleE] = fxFromDecimal(scale, D);
  const refLenCap = v.maxIter + 1;
  let refRm: Float64Array | null = null;
  let refReArr: Int32Array | null = null;
  let refIm: Float64Array | null = null;
  let refIeArr: Int32Array | null = null;
  let refMagSq: Float64Array | null = null;
  let refLen = 0;

  if (canPerturb) {
    refRm = new Float64Array(refLenCap);
    refReArr = new Int32Array(refLenCap);
    refIm = new Float64Array(refLenCap);
    refIeArr = new Int32Array(refLenCap);
    refMagSq = new Float64Array(refLenCap);
    let zr = isJulia ? new D(re) : new D(0);
    let zi = isJulia ? new D(im) : new D(0);
    let mag = zr.mul(zr).plus(zi.mul(zi));
    for (let n = 0; n <= v.maxIter; n++) {
      const [rm, rexp] = fxFromDecimal(zr, D);
      const [imM, imExp] = fxFromDecimal(zi, D);
      refRm[n] = rm;
      refReArr[n] = rexp;
      refIm[n] = imM;
      refIeArr[n] = imExp;
      const rrNum = zr.toNumber();
      const riNum = zi.toNumber();
      refMagSq[n] = rrNum * rrNum + riNum * riNum;
      refLen = n + 1;
      if (mag.gt(16)) break;
      if (n < v.maxIter) {
        if (preset === "multibrot3") {
          const r2 = zr.mul(zr);
          const i2 = zi.mul(zi);
          const nr = zr.mul(r2.minus(i2.mul(3))).plus(jCr);
          zi = zi.mul(r2.mul(3).minus(i2)).plus(jCi);
          zr = nr;
        } else if (preset === "burning_ship") {
          const ax = zr.abs();
          const ay = zi.abs();
          const nr = ax.mul(ax).minus(ay.mul(ay)).plus(jCr);
          zi = ax.mul(ay).mul(2).plus(jCi);
          zr = nr;
        } else {
          const rr = zr.mul(zr);
          const ii = zi.mul(zi);
          zi = zr.mul(zi).mul(2).plus(jCi);
          zr = rr.minus(ii).plus(jCr);
        }
        mag = zr.mul(zr).plus(zi.mul(zi));
      }
    }
  }

  let fallbackPixels = 0;
  let rebasedCount = 0;
  const startCr = re.minus(scale.mul(halfW));
  let ci = im.plus(scale.mul(halfH));
  const oldStartCr = oldRe ? oldRe.minus(scale.mul(halfW)) : null;
  let idx = 0;

  for (let y = 0; y < height; y++) {
    const oldY = offset ? y + offset.y : -1;
    const sameRow =
      oldIm !== null &&
      oldY >= 0 &&
      oldY < height &&
      ci.eq(oldIm.minus(scale.mul(new D(oldY).minus(halfH))));

    fxNorm(-(y - height * 0.5), 0);
    fxMul(_m, _e, scaleM, scaleE);
    const dcIm = _m;
    const dcIe = _e;

    let cr = startCr;
    let oldCr = oldStartCr;

    for (let x = 0; x < width; x++, idx++) {
      if (offset && reuse && oldRe !== null && oldCr !== null && sameRow) {
        const oldX = x + offset.x;
        if (oldX >= 0 && oldX < width) {
          const checkOldCr = oldRe.plus(scale.mul(new D(oldX).minus(halfW)));
          if (cr.eq(checkOldCr)) {
            const oldIdx = oldY * width + oldX;
            iter[idx] = reuse.field.iter[oldIdx];
            mu[idx] = reuse.field.mu[oldIdx];
            sign[idx] = reuse.field.sign[oldIdx];
            cr = cr.plus(scale);
            oldCr = oldCr.plus(scale);
            continue;
          }
        }
      }

      let solved = false;
      if (canPerturb && refRm && refReArr && refIm && refIeArr && refMagSq) {
        fxNorm(x - width * 0.5, 0);
        fxMul(_m, _e, scaleM, scaleE);
        const dcRm = _m;
        const dcRe = _e;

        let drM = isJulia ? dcRm : 0;
        let drE = isJulia ? dcRe : 0;
        let diM = isJulia ? dcIm : 0;
        let diE = isJulia ? dcIe : 0;
        let refIdx = 0;
        let n = 0;
        let glitched = false;
        let lastMagSq = 0;
        let lastZi = 0;
        let pixelRebased = false;

        while (n < v.maxIter) {
          if (refIdx >= refLen) {
            // Only reached for Julia (non-Julia rebases at refIdx === refLen - 1 below).
            glitched = true;
            break;
          }

          const Zrm = refRm[refIdx];
          const Zre = refReArr[refIdx];
          const Zim = refIm[refIdx];
          const Zie = refIeArr[refIdx];

          // z = Z_refIdx + delta (in Floatexp)
          fxAdd(Zrm, Zre, drM, drE);
          const zrm = _m, zre = _e;
          fxAdd(Zim, Zie, diM, diE);
          const zim = _m, zie = _e;

          const zrNum = fxToNumber(zrm, zre);
          const ziNum = fxToNumber(zim, zie);
          lastZi = ziNum;
          lastMagSq = zrNum * zrNum + ziNum * ziNum;

          if (!Number.isFinite(lastMagSq)) {
            glitched = true;
            break;
          }
          if (lastMagSq > 16) {
            break;
          }

          if (isJulia) {
            if (refIdx > 0 && lastMagSq < refMagSq[refIdx] * GLITCH_RATIO_SQ) {
              glitched = true;
              break;
            }
          } else {
            // Zhuoran single-reference rebasing: if |z| < |delta| or we reached the last
            // stored reference iterate (Z_{refLen-1} escaped), reset refIdx = 0 & delta = z.
            if (refIdx > 0) {
              if (refIdx >= refLen - 1) {
                drM = zrm; drE = zre;
                diM = zim; diE = zie;
                refIdx = 0;
                pixelRebased = true;
              } else if (drM !== 0 || diM !== 0) {
                // Fast exact exponent guard: normalized mantissas satisfy |m| in [0.5, 1),
                // so zMaxE > dMaxE + 2 strictly guarantees |z| > |delta| without 4 fxMuls!
                const zMaxE = zrm !== 0 ? (zim !== 0 ? (zre > zie ? zre : zie) : zre) : (zim !== 0 ? zie : -0x3fffffff);
                const dMaxE = drM !== 0 ? (diM !== 0 ? (drE > diE ? drE : diE) : drE) : diE;
                if (zMaxE <= dMaxE + 2) {
                  fxMul(zrm, zre, zrm, zre);
                  const zR2m = _m, zR2e = _e;
                  fxMul(zim, zie, zim, zie);
                  fxAdd(zR2m, zR2e, _m, _e);
                  const zMag2m = _m, zMag2e = _e;

                  fxMul(drM, drE, drM, drE);
                  const dR2m = _m, dR2e = _e;
                  fxMul(diM, diE, diM, diE);
                  fxAdd(dR2m, dR2e, _m, _e);

                  if (fxGt(_m, _e, zMag2m, zMag2e)) {
                    drM = zrm; drE = zre;
                    diM = zim; diE = zie;
                    refIdx = 0;
                    pixelRebased = true;
                  }
                }
              }
            }
          }

          const cRm = refRm[refIdx];
          const cRe = refReArr[refIdx];
          const cIm = refIm[refIdx];
          const cIe = refIeArr[refIdx];

          if (preset === "multibrot3") {
            // delta' = delta * (3 Z^2 + 3 Z delta + delta^2) + dc
            fxMul(cRm, cRe, cRm, cRe);
            const Z2rrM = _m, Z2rrE = _e;
            fxMul(cIm, cIe, cIm, cIe);
            fxSub(Z2rrM, Z2rrE, _m, _e);
            const Z2rM = _m, Z2rE = _e;
            fxMul(cRm, cRe, cIm, cIe);
            const Z2iM = _m, Z2iE = _e + 1;

            fxMul(cRm, cRe, drM, drE);
            const Zdr1M = _m, Zdr1E = _e;
            fxMul(cIm, cIe, diM, diE);
            fxSub(Zdr1M, Zdr1E, _m, _e);
            const ZdrM = _m, ZdrE = _e;
            fxMul(cRm, cRe, diM, diE);
            const Zdi1M = _m, Zdi1E = _e;
            fxMul(cIm, cIe, drM, drE);
            fxAdd(Zdi1M, Zdi1E, _m, _e);
            const ZdiM = _m, ZdiE = _e;

            fxMul(drM, drE, drM, drE);
            const d2r1M = _m, d2r1E = _e;
            fxMul(diM, diE, diM, diE);
            fxSub(d2r1M, d2r1E, _m, _e);
            const d2rM = _m, d2rE = _e;
            fxMul(drM, drE, diM, diE);
            const d2iM = _m, d2iE = _e + 1;

            // sum = 3*(Z^2 + Z*delta) + delta^2
            fxAdd(Z2rM, Z2rE, ZdrM, ZdrE);
            fxMul(_m, _e, 0.75, 2); // * 3
            fxAdd(_m, _e, d2rM, d2rE);
            const sumRM = _m, sumRE = _e;

            fxAdd(Z2iM, Z2iE, ZdiM, ZdiE);
            fxMul(_m, _e, 0.75, 2); // * 3
            fxAdd(_m, _e, d2iM, d2iE);
            const sumIM = _m, sumIE = _e;

            // nextD = delta * sum + dc
            fxMul(drM, drE, sumRM, sumRE);
            const nr1M = _m, nr1E = _e;
            fxMul(diM, diE, sumIM, sumIE);
            fxSub(nr1M, nr1E, _m, _e);
            fxAdd(_m, _e, dcRm, dcRe);
            const nextDrM = _m, nextDrE = _e;

            fxMul(drM, drE, sumIM, sumIE);
            const ni1M = _m, ni1E = _e;
            fxMul(diM, diE, sumRM, sumRE);
            fxAdd(ni1M, ni1E, _m, _e);
            fxAdd(_m, _e, dcIm, dcIe);
            drM = nextDrM; drE = nextDrE;
            diM = _m; diE = _e;
          } else if (preset === "burning_ship") {
            const axM = cRm < 0 ? -cRm : cRm;
            const ayM = cIm < 0 ? -cIm : cIm;
            fxDiffAbs(cRm, cRe, drM, drE);
            const aM = _m, aE = _e;
            fxDiffAbs(cIm, cIe, diM, diE);
            const bM = _m, bE = _e;

            // nr = (2*|Zr|*a + a^2) - (2*|Zi|*b + b^2) + dcR
            fxMul(axM, cRe + 1, aM, aE);
            const t1M = _m, t1E = _e;
            fxMul(aM, aE, aM, aE);
            fxAdd(t1M, t1E, _m, _e);
            const xTermM = _m, xTermE = _e;

            fxMul(ayM, cIe + 1, bM, bE);
            const t2M = _m, t2E = _e;
            fxMul(bM, bE, bM, bE);
            fxAdd(t2M, t2E, _m, _e);
            fxSub(xTermM, xTermE, _m, _e);
            fxAdd(_m, _e, dcRm, dcRe);
            const nextDrM = _m, nextDrE = _e;

            // ni = 2*(|Zr|*b + |Zi|*a + a*b) + dcI
            fxMul(axM, cRe, bM, bE);
            const i1M = _m, i1E = _e;
            fxMul(ayM, cIe, aM, aE);
            fxAdd(i1M, i1E, _m, _e);
            const i2M = _m, i2E = _e;
            fxMul(aM, aE, bM, bE);
            fxAdd(i2M, i2E, _m, _e);
            fxAdd(_m, _e + 1, dcIm, dcIe);
            drM = nextDrM; drE = nextDrE;
            diM = _m; diE = _e;
          } else {
            // Mandelbrot / Julia: delta' = (2*Z + delta) * delta + dc
            fxAdd(cRm, cRe + 1, drM, drE);
            const wrM = _m, wrE = _e;
            fxAdd(cIm, cIe + 1, diM, diE);
            const wiM = _m, wiE = _e;

            fxMul(wrM, wrE, drM, drE);
            const p1M = _m, p1E = _e;
            fxMul(wiM, wiE, diM, diE);
            fxSub(p1M, p1E, _m, _e);
            const nextDr1M = _m, nextDr1E = _e;

            fxMul(wrM, wrE, diM, diE);
            const q1M = _m, q1E = _e;
            fxMul(wiM, wiE, drM, drE);
            fxAdd(q1M, q1E, _m, _e);
            const nextDi1M = _m, nextDi1E = _e;

            if (isJulia) {
              drM = nextDr1M; drE = nextDr1E;
              diM = nextDi1M; diE = nextDi1E;
            } else {
              fxAdd(nextDr1M, nextDr1E, dcRm, dcRe);
              drM = _m; drE = _e;
              fxAdd(nextDi1M, nextDi1E, dcIm, dcIe);
              diM = _m; diE = _e;
            }
          }

          refIdx++;
          n++;
        }

        if (!glitched && n <= v.maxIter && (n === v.maxIter || (Number.isFinite(lastMagSq) && lastMagSq > 16.0001))) {
          iter[idx] = n;
          sign[idx] = lastZi < 0 ? 0 : 1;
          mu[idx] = smoothMu(n, v.maxIter, lastMagSq, preset);
          if (pixelRebased) rebasedCount++;
          solved = true;
        }
      }

      if (!solved) {
        if (canPerturb) fallbackPixels++;
        let zr = isJulia ? new D(cr) : new D(0);
        let zi = isJulia ? new D(ci) : new D(0);
        const pCr = isJulia ? jCr : cr;
        const pCi = isJulia ? jCi : ci;
        let mag = zr.mul(zr).plus(zi.mul(zi));
        let n = 0;
        while (n < v.maxIter && mag.lte(16)) {
          if (preset === "multibrot3") {
            const r2 = zr.mul(zr);
            const i2 = zi.mul(zi);
            const nr = zr.mul(r2.minus(i2.mul(3))).plus(pCr);
            zi = zi.mul(r2.mul(3).minus(i2)).plus(pCi);
            zr = nr;
          } else if (preset === "burning_ship") {
            const ax = zr.abs();
            const ay = zi.abs();
            const nr = ax.mul(ax).minus(ay.mul(ay)).plus(pCr);
            zi = ax.mul(ay).mul(2).plus(pCi);
            zr = nr;
          } else {
            const rr = zr.mul(zr);
            const ii = zi.mul(zi);
            zi = zr.mul(zi).mul(2).plus(pCi);
            zr = rr.minus(ii).plus(pCr);
          }
          mag = zr.mul(zr).plus(zi.mul(zi));
          n++;
        }
        iter[idx] = n;
        sign[idx] = zi.isNegative() ? 0 : 1;
        mu[idx] = smoothMu(n, v.maxIter, mag.toNumber(), preset);
      }

      cr = cr.plus(scale);
      if (oldCr) oldCr = oldCr.plus(scale);
    }
    ci = ci.minus(scale);
    if (progress && (y % 8 === 0 || y === height - 1)) progress(y + 1);
  }

  return {
    iter,
    mu,
    sign,
    mode: canPerturb ? "perturbation" : "direct",
    fallbackPixels,
    rebasedCount,
  };
}

/** Backwards-compatible wrapper used by existing Mandelbrot deep tests. */
export function renderDeepMandelbrot(
  view: DeepView,
  width: number,
  height: number,
  progress?: (rows: number) => void,
  reuse?: DeepReuse,
): DeepField {
  return renderDeepFractal(view, width, height, progress, reuse);
}
