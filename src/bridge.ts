import { invoke } from "@tauri-apps/api/core";
import { DEFAULT_FORMULA_PARAMS, type CompiledFormula, type FormulaParams } from "./formula";
import { computeOrbitWeb } from "./fractal";
import type { AppInfo, ComplexPoint, OrbitResult, PresetId } from "./types";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function fetchAppInfo(): Promise<AppInfo | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<AppInfo>("get_app_info");
  } catch {
    return null;
  }
}

interface RustOrbitResponse {
  points: ComplexPoint[];
  escaped: boolean;
  escapeIter: number | null;
}

export async function computeOrbit(
  preset: PresetId,
  z0: ComplexPoint,
  c: ComplexPoint,
  maxIter: number,
  bailoutRadius: number,
  compiledFormula: CompiledFormula | null,
  formulaParams: FormulaParams = DEFAULT_FORMULA_PARAMS,
): Promise<OrbitResult> {
  const customPhoenixP = preset === "phoenix" && formulaParams.p !== 0.5;
  if (isTauriRuntime() && preset !== "custom" && !customPhoenixP) {
    try {
      const response = await invoke<RustOrbitResponse>("compute_orbit", {
        request: {
          preset,
          z0Re: z0.re,
          z0Im: z0.im,
          cRe: c.re,
          cIm: c.im,
          maxIter: Math.floor(maxIter),
          bailoutRadius,
        },
      });
      return {
        points: response.points,
        escaped: response.escaped,
        escapeIter: response.escapeIter,
        source: "rust",
      };
    } catch {
      // Fall back to local f64 evaluator if the native call fails
    }
  }

  return computeOrbitWeb(preset, z0, c, maxIter, bailoutRadius, compiledFormula, formulaParams);
}

interface NativeField {
  iter: number[];
  mu: number[];
  sign: number[];
}

let nativeRenderBusy = false;

/** The first native rendering phase supports standard escape-time maps and simple color modes. */
export async function renderNativeField(
  width: number,
  height: number,
  params: import("./types").RenderParams,
): Promise<import("./fractal").EscapeField | null> {
  if (
    nativeRenderBusy ||
    !isTauriRuntime() ||
    !["mandelbrot", "julia", "burning_ship", "tricorn", "multibrot3"].includes(params.preset) ||
    !["smooth", "bands", "binary"].includes(params.outcolorMode) ||
    (params.interiorMode && params.interiorMode !== "flat") ||
    params.reliefShading ||
    (params.supersample ?? 1) > 1 ||
    width * height > 1_500_000
  ) return null;
  nativeRenderBusy = true;
  try {
    const result = await invoke<NativeField>("render_escape_field", {
      request: { width, height, preset: params.preset, centerRe: params.view.centerRe, centerIm: params.view.centerIm,
        scale: params.view.scale, flipIm: params.flipIm, juliaRe: params.juliaRe, juliaIm: params.juliaIm,
        maxIter: params.maxIter, bailoutRadius: params.bailoutRadius },
    });
    const total = width * height;
    if (result.iter.length !== total || result.mu.length !== total || result.sign.length !== total) return null;
    return { width, height, maxIter: params.maxIter, view: { ...params.view }, flipIm: params.flipIm,
      iter: Int32Array.from(result.iter), mu: Float32Array.from(result.mu), sign: Uint8Array.from(result.sign),
      trapMin: new Float32Array(total), trapMax: new Float32Array(total), trapMean: new Float32Array(total),
      angle: new Float32Array(total), dist: new Float32Array(total) };
  } catch {
    return null;
  } finally {
    nativeRenderBusy = false;
  }
}

/** Decimal-string request for the experimental native Mandelbrot renderer.
 * Rendered orbit values are rounded fixed-point approximations, not proofs. */
export interface NativeDeepRequest {
  requestId: string;
  centerRe: string;
  centerIm: string;
  scale: string;
  digits: number;
  maxIter: number;
  width: number;
  height: number;
}
export interface NativeDeepField { iter: number[]; mu: number[]; sign: number[]; }
export async function renderNativeDeep(request: NativeDeepRequest): Promise<NativeDeepField> {
  if (!isTauriRuntime()) throw new Error("Native deep rendering requires the Tauri runtime.");
  return invoke<NativeDeepField>("render_deep_field", { request });
}
export async function cancelNativeDeep(requestId: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("cancel_deep_field", { requestId });
}
