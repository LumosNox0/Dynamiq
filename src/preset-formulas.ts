import type { PresetId } from "./types";

/** Canonical editable representations of the built-in iteration rules.
 * c0 and z_prev are built-in-only symbols, for Julia and Phoenix respectively. */
export const PRESET_FORMULAS: Record<Exclude<PresetId, "custom">, string> = {
  mandelbrot: "z^2 + c",
  julia: "z^2 + c0",
  burning_ship: "(abs(re(z)) + i * abs(im(z)))^2 + c",
  tricorn: "conj(z)^2 + c",
  multibrot3: "z^3 + c",
  celtic: "abs(re(z^2)) + i * im(z^2) + c",
  magnet: "((z^2 + c)^2 + c) / (2 * z + c)",
  phoenix: "z^2 + c + p * z_prev",
  newton: "z - (z^3 - c) / (3 * z^2)",
};

export function formulaForPreset(preset: PresetId, custom: string): string {
  return preset === "custom" ? custom : PRESET_FORMULAS[preset];
}

/** Recognize canonical forms independent of whitespace and case, not algebraic equivalence. */
export function detectPresetFormula(formula: string): Exclude<PresetId, "custom"> | null {
  const normalized = formula.replace(/\s+/g, "").toLowerCase();
  if (normalized === "z^2+c+0.5*z_prev") return "phoenix";
  for (const [id, expression] of Object.entries(PRESET_FORMULAS)) {
    if (expression.replace(/\s+/g, "").toLowerCase() === normalized) return id as Exclude<PresetId, "custom">;
  }
  return null;
}
