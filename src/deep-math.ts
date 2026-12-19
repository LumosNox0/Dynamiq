import Decimal from "decimal.js";

export interface DeepView {
  centerRe: string;
  centerIm: string;
  scale: string; // complex units per rendered pixel, decimal string
  maxIter: number;
  digits: number;
}

const literal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,4})?$/i;
function decimal(value: string): Decimal {
  if (typeof value !== "string" || value.length > 640 || !literal.test(value)) throw new Error("Enter a valid decimal number (up to 640 characters).");
  const result = new Decimal(value);
  if (!result.isFinite()) throw new Error("Coordinates must be finite.");
  return result;
}

/** Validate without converting a coordinate through binary64. */
export function normalizeDeepView(view: DeepView): DeepView {
  const re = decimal(view.centerRe), im = decimal(view.centerIm), scale = decimal(view.scale);
  if (re.abs().gt(100) || im.abs().gt(100)) throw new Error("Centers must be between -100 and 100.");
  if (scale.lt("1e-300") || scale.gt(10)) throw new Error("Scale must be between 1e-300 and 10.");
  if (!Number.isInteger(view.maxIter) || view.maxIter < 16 || view.maxIter > 2000) throw new Error("Iterations must be 16–2000.");
  if (!Number.isInteger(view.digits) || view.digits < 32 || view.digits > 512) throw new Error("Precision must be 32–512 decimal digits.");
  const magnitudeExponent = Math.max(0, re.isZero() ? 0 : re.e, im.isZero() ? 0 : im.e);
  const required = Math.max(32, magnitudeExponent - scale.e + 24);
  if (required > 512) throw new Error("This scale needs more than 512 decimal digits.");
  return { centerRe: re.toString(), centerIm: im.toString(), scale: scale.toString(), maxIter: view.maxIter, digits: Math.max(view.digits, required) };
}

/** Zoom around a rendered-pixel position, keeping its complex coordinate fixed. */
export function zoomDeep(view: DeepView, x: number, y: number, width: number, height: number, factor: string): DeepView {
  const v = normalizeDeepView(view);
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error("Invalid viewport dimensions.");
  const D = Decimal.clone({ precision: Math.min(512, v.digits + 12) });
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
  const D = Decimal.clone({ precision: Math.min(512, v.digits + 12) });
  return normalizeDeepView({ ...v, centerRe: new D(v.centerRe).minus(new D(v.scale).mul(dx)).toString(),
    centerIm: new D(v.centerIm).plus(new D(v.scale).mul(dy)).toString() });
}

export interface DeepField { iter: Int32Array; mu: Float32Array; sign: Uint8Array; }

/** Direct arbitrary-precision quadratic iteration; intentionally no f64 reference orbit. */
export function renderDeepMandelbrot(view: DeepView, width: number, height: number, progress?: (rows: number) => void): DeepField {
  const v = normalizeDeepView(view);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 480 || height > 320) throw new Error("Invalid deep-render dimensions.");
  const D = Decimal.clone({ precision: v.digits });
  const re = new D(v.centerRe), im = new D(v.centerIm), scale = new D(v.scale);
  const halfW = new D(width).div(2), halfH = new D(height).div(2);
  const iter = new Int32Array(width * height), mu = new Float32Array(width * height), sign = new Uint8Array(width * height);
  let idx = 0;
  for (let y = 0; y < height; y++) {
    const ci = im.minus(scale.mul(new D(y).minus(halfH)));
    for (let x = 0; x < width; x++, idx++) {
      const cr = re.plus(scale.mul(new D(x).minus(halfW)));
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
