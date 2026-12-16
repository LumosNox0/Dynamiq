import type { CompiledFormula } from "./formula";
import { buildPaletteLut, getPalette } from "./palettes";
import type { ComplexPoint, OrbitResult, RenderParams } from "./types";

const LN2 = Math.log(2);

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
    case "custom":
      return [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
  }
}

export function renderFractalToImageData(
  width: number,
  height: number,
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
): ImageData {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const data = new Uint8ClampedArray(safeW * safeH * 4);
  const lut = buildPaletteLut(params.palette, 1024);
  const lutLen = 1024;
  const interior = getPalette(params.palette).interior;

  const { centerRe, centerIm, scale } = params.view;
  const halfW = safeW * 0.5;
  const halfH = safeH * 0.5;
  const maxIter = Math.max(1, Math.floor(params.maxIter));
  const bailout = Math.max(2, params.bailoutRadius);
  const bailoutSq = bailout * bailout;
  const smooth = params.smooth;
  const isJulia = params.preset === "julia";
  const isCustom = params.preset === "custom" && compiledFormula !== null;
  const juliaRe = params.juliaRe;
  const juliaIm = params.juliaIm;

  let offset = 0;

  for (let py = 0; py < safeH; py++) {
    const planeIm = centerIm - (py - halfH) * scale;

    for (let px = 0; px < safeW; px++) {
      const planeRe = centerRe + (px - halfW) * scale;

      let zr = isJulia ? planeRe : 0;
      let zi = isJulia ? planeIm : 0;
      const cr = isJulia ? juliaRe : planeRe;
      const ci = isJulia ? juliaIm : planeIm;

      let iter = 0;
      let magSq = zr * zr + zi * zi;

      if (params.preset === "mandelbrot" || params.preset === "julia") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const nextRe = zr * zr - zi * zi + cr;
          zi = 2 * zr * zi + ci;
          zr = nextRe;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (params.preset === "burning_ship") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const ax = zr < 0 ? -zr : zr;
          const ay = zi < 0 ? -zi : zi;
          zr = ax * ax - ay * ay + cr;
          zi = 2 * ax * ay + ci;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (params.preset === "tricorn") {
        while (iter < maxIter && magSq <= bailoutSq) {
          const nextRe = zr * zr - zi * zi + cr;
          zi = -2 * zr * zi + ci;
          zr = nextRe;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      } else if (isCustom) {
        while (iter < maxIter && Number.isFinite(magSq) && magSq <= bailoutSq) {
          const [nextRe, nextIm] = compiledFormula.eval(zr, zi, cr, ci);
          zr = nextRe;
          zi = nextIm;
          magSq = zr * zr + zi * zi;
          iter++;
        }
      }

      if (iter >= maxIter) {
        data[offset] = interior[0];
        data[offset + 1] = interior[1];
        data[offset + 2] = interior[2];
        data[offset + 3] = 255;
      } else {
        let mu = iter;
        if (smooth && Number.isFinite(magSq) && magSq > 1) {
          const logZn = Math.log(magSq) * 0.5;
          const nu = Math.log(Math.max(1e-12, logZn / LN2)) / LN2;
          mu = iter + 1 - nu;
        }
        const normalized = (((mu * 0.032) % 1) + 1) % 1;
        const idx = Math.floor(normalized * (lutLen - 1)) * 3;
        data[offset] = lut[idx];
        data[offset + 1] = lut[idx + 1];
        data[offset + 2] = lut[idx + 2];
        data[offset + 3] = 255;
      }

      offset += 4;
    }
  }

  return new ImageData(data, safeW, safeH);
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
