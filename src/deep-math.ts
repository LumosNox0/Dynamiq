import Decimal from "decimal.js";

export interface DeepView {
  centerRe: string;
  centerIm: string;
  scale: string; // complex units per rendered pixel, decimal string
  maxIter: number;
  digits: number;
}

// Bound input and worker resource usage; computations use configurable decimal
// precision rather than a fixed machine float. This is not an error bound.
export const MAX_DEEP_DIGITS = 100_000;
const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,6})?$/i;
function decimal(value: string): Decimal {
  if (typeof value !== "string" || value.length > MAX_DEEP_DIGITS + 32 || !literal.test(value)) throw new Error(`Enter a valid decimal number (up to ${MAX_DEEP_DIGITS + 32} characters).`);
  const result = new Decimal(value);
  if (!result.isFinite()) throw new Error("Coordinates must be finite.");
  return result;
}

/** Validate without converting a coordinate through binary64. */
export function normalizeDeepView(view: DeepView): DeepView {
  const re = decimal(view.centerRe), im = decimal(view.centerIm), scale = decimal(view.scale);
  if (re.abs().gt(100) || im.abs().gt(100)) throw new Error("Centers must be between -100 and 100.");
  if (scale.lte(0) || scale.gt(10)) throw new Error("Scale must be positive and no larger than 10.");
  if (!Number.isInteger(view.maxIter) || view.maxIter < 16 || view.maxIter > 2000) throw new Error("Iterations must be 16–2000.");
  if (!Number.isInteger(view.digits) || view.digits < 32 || view.digits > MAX_DEEP_DIGITS) throw new Error(`Precision must be 32–${MAX_DEEP_DIGITS} decimal digits.`);
  const magnitudeExponent = Math.max(0, re.isZero() ? 0 : re.e, im.isZero() ? 0 : im.e);
  const required = Math.max(32, magnitudeExponent - scale.e + 24);
  if (required > MAX_DEEP_DIGITS) throw new Error(`This scale needs more than ${MAX_DEEP_DIGITS} decimal digits.`);
  return { centerRe: re.toString(), centerIm: im.toString(), scale: scale.toString(), maxIter: view.maxIter, digits: Math.max(view.digits, required) };
}

/** Zoom around a rendered-pixel position, keeping its complex coordinate fixed. */
export function zoomDeep(view: DeepView, x: number, y: number, width: number, height: number, factor: string): DeepView {
  const v = normalizeDeepView(view);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error("Invalid viewport dimensions.");
  const D = Decimal.clone({ precision: Math.min(MAX_DEEP_DIGITS, v.digits + 12) });
  const old = new D(v.scale), next = old.mul(decimal(factor).toString());
  const offsetX = new D(x).minus(new D(width).div(2));
  const offsetY = new D(y).minus(new D(height).div(2));
  return normalizeDeepView({ ...v, scale: next.toString(), centerRe: new D(v.centerRe).plus(offsetX.mul(old.minus(next))).toString(),
    centerIm: new D(v.centerIm).minus(offsetY.mul(old.minus(next))).toString() });
}

/** Move the plane by an exact number of display pixels. */
export function panDeep(view: DeepView, dx: number, dy: number): DeepView {
  const v = normalizeDeepView(view);
  if (![dx, dy].every(Number.isFinite)) throw new Error("Invalid pan offset.");
  const D = Decimal.clone({ precision: Math.min(MAX_DEEP_DIGITS, v.digits + 12) });
  return normalizeDeepView({ ...v, centerRe: new D(v.centerRe).minus(new D(v.scale).mul(dx)).toString(),
    centerIm: new D(v.centerIm).plus(new D(v.scale).mul(dy)).toString() });
}

export interface DeepField { iter: Int32Array; mu: Float32Array; sign: Uint8Array; }

/** A cached grid may be reused only when both views have identical calculation
 * settings and the new grid is an exact whole-pixel translation of the old one. */
export function deepReuseOffset(previous: DeepView, current: DeepView, width: number, height: number): { x: number; y: number } | null {
  const a = normalizeDeepView(previous), b = normalizeDeepView(current);
  if (a.scale !== b.scale || a.digits !== b.digits || a.maxIter !== b.maxIter || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) return null;
  const values = [a.centerRe, a.centerIm, b.centerRe, b.centerIm, a.scale].map(value => new Decimal(value));
  // Include every input digit and the full distance from the largest coordinate
  // exponent to the scale exponent, so rounding cannot turn a fractional shift
  // into an integer and accidentally reuse a different sample.
  const maxExponent = Math.max(...values.slice(0, 4).map(n => n.isZero() ? 0 : n.e), 0);
  const exactPrecision = Math.max(a.digits, ...values.map(n => n.sd()), maxExponent - values[4].e + 32) + 8;
  const D = Decimal.clone({ precision: Math.min(1_000_000_000, exactPrecision) });
  const scale = new D(a.scale);
  const dx = new D(b.centerRe).minus(a.centerRe).div(scale);
  const dy = new D(a.centerIm).minus(b.centerIm).div(scale);
  if (!dx.isInteger() || !dy.isInteger() || dx.abs().gte(width) || dy.abs().gte(height)) return null;
  // Division can round a noninteger quotient to an integer; verify by exact
  // multiplication at a precision covering all original input digits.
  if (!new D(a.centerRe).plus(dx.mul(scale)).eq(b.centerRe) || !new D(a.centerIm).minus(dy.mul(scale)).eq(b.centerIm)) return null;
  return { x: dx.toNumber(), y: dy.toNumber() };
}

export interface DeepReuse { view: DeepView; field: DeepField; }

/** Direct arbitrary-precision quadratic iteration; intentionally no f64 reference orbit. */
export function renderDeepMandelbrot(view: DeepView, width: number, height: number, progress?: (rows: number) => void, reuse?: DeepReuse): DeepField {
  const v = normalizeDeepView(view);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 480 || height > 320) throw new Error("Invalid deep-render dimensions.");
  const D = Decimal.clone({ precision: v.digits });
  const re = new D(v.centerRe), im = new D(v.centerIm), scale = new D(v.scale);
  const halfW = new D(width).div(2), halfH = new D(height).div(2);
  const iter = new Int32Array(width * height), mu = new Float32Array(width * height), sign = new Uint8Array(width * height);
  const offset = reuse && reuse.field.iter.length === width * height && reuse.field.mu.length === width * height && reuse.field.sign.length === width * height
    ? deepReuseOffset(reuse.view, v, width, height) : null;
  const oldRe = offset && reuse ? new D(reuse.view.centerRe) : null;
  const oldIm = offset && reuse ? new D(reuse.view.centerIm) : null;
  let idx = 0;
  for (let y = 0; y < height; y++) {
    const ci = im.minus(scale.mul(new D(y).minus(halfH)));
    const oldY = offset ? y + offset.y : -1;
    const sameRow = oldIm !== null && oldY >= 0 && oldY < height && ci.eq(oldIm.minus(scale.mul(new D(oldY).minus(halfH))));
    for (let x = 0; x < width; x++, idx++) {
      const cr = re.plus(scale.mul(new D(x).minus(halfW)));
      if (offset && reuse && oldRe !== null && sameRow) {
        const oldX = x + offset.x;
        // Rounded coordinate construction is not generally associative. Verify
        // the actual coordinates at render precision before copying a sample.
        if (oldX >= 0 && oldX < width && cr.eq(oldRe.plus(scale.mul(new D(oldX).minus(halfW))))) {
          const oldIdx = oldY * width + oldX;
          iter[idx] = reuse.field.iter[oldIdx]; mu[idx] = reuse.field.mu[oldIdx]; sign[idx] = reuse.field.sign[oldIdx];
          continue;
        }
      }
      let zr = new D(0), zi = new D(0), mag = new D(0), n = 0;
      while (n < v.maxIter && mag.lte(16)) {
        const rr = zr.mul(zr), ii = zi.mul(zi);
        zi = zr.mul(zi).mul(2).plus(ci);
        zr = rr.minus(ii).plus(cr);
        mag = zr.mul(zr).plus(zi.mul(zi));
        n++;
      }
      iter[idx] = n; sign[idx] = zi.isNegative() ? 0 : 1;
      const m = mag.toNumber();
      mu[idx] = n >= v.maxIter ? n : Number.isFinite(m) && m > 1 ? n + 1 - Math.log(Math.max(1e-12, Math.log(m) * 0.5 / Math.log(4))) / Math.log(2) : n;
    }
    if (progress && (y % 8 === 0 || y === height - 1)) progress(y + 1);
  }
  return { iter, mu, sign };
}
