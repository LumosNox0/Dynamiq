import { invoke } from "@tauri-apps/api/core";
import type { CompiledFormula } from "./formula";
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
): Promise<OrbitResult> {
  if (isTauriRuntime() && preset !== "custom") {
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

  return computeOrbitWeb(preset, z0, c, maxIter, bailoutRadius, compiledFormula);
}
