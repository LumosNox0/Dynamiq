export type PresetId =
  | "mandelbrot"
  | "julia"
  | "burning_ship"
  | "tricorn"
  | "custom";

export type PaletteId = "cobalt" | "ember" | "glacier" | "viridis";

export interface ComplexPoint {
  re: number;
  im: number;
}

export interface ViewState {
  centerRe: number;
  centerIm: number;
  scale: number; // complex units per CSS pixel
}

export interface RenderParams {
  preset: PresetId;
  formula: string;
  juliaRe: number;
  juliaIm: number;
  maxIter: number;
  bailoutRadius: number;
  smooth: boolean;
  palette: PaletteId;
  view: ViewState;
}

export interface OrbitResult {
  points: ComplexPoint[];
  escaped: boolean;
  escapeIter: number | null;
  source: "rust" | "web";
}

export interface AppInfo {
  name: string;
  version: string;
  os: string;
  arch: string;
  precision: string;
}

export interface PresetMeta {
  id: PresetId;
  label: string;
  formulaDisplay: string;
  defaultCenter: ComplexPoint;
  defaultSpan: number; // approximate visible width in complex units
}

export const PRESET_META: Record<PresetId, PresetMeta> = {
  mandelbrot: {
    id: "mandelbrot",
    label: "Mandelbrot",
    formulaDisplay: "z² + c",
    defaultCenter: { re: -0.5, im: 0 },
    defaultSpan: 3.4,
  },
  julia: {
    id: "julia",
    label: "Julia",
    formulaDisplay: "z² + c₀",
    defaultCenter: { re: 0, im: 0 },
    defaultSpan: 3.2,
  },
  burning_ship: {
    id: "burning_ship",
    label: "Burning Ship",
    formulaDisplay: "(|Re z| + i|Im z|)² + c",
    defaultCenter: { re: -0.45, im: -0.5 },
    defaultSpan: 3.6,
  },
  tricorn: {
    id: "tricorn",
    label: "Tricorn",
    formulaDisplay: "z̄² + c",
    defaultCenter: { re: -0.3, im: 0 },
    defaultSpan: 4.0,
  },
  custom: {
    id: "custom",
    label: "Custom Expression",
    formulaDisplay: "z^2 + c",
    defaultCenter: { re: -0.25, im: 0 },
    defaultSpan: 3.8,
  },
};
