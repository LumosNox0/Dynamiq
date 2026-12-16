export type PresetId =
  | "mandelbrot"
  | "julia"
  | "burning_ship"
  | "tricorn"
  | "multibrot3"
  | "custom";

export type PaletteId = "cobalt" | "xaos" | "ember" | "glacier" | "viridis";

export type OutcolorMode = "smooth" | "bands" | "binary" | "trap";

export type NavMode = "pan" | "zoom";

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
  outcolorMode: OutcolorMode;
  flipIm: boolean;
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
  defaultFlipIm: boolean;
  degree: number;
}

export const PRESET_META: Record<PresetId, PresetMeta> = {
  mandelbrot: {
    id: "mandelbrot",
    label: "Mandelbrot",
    formulaDisplay: "z² + c",
    defaultCenter: { re: -0.5, im: 0 },
    defaultSpan: 3.4,
    defaultFlipIm: false,
    degree: 2,
  },
  julia: {
    id: "julia",
    label: "Julia",
    formulaDisplay: "z² + c₀",
    defaultCenter: { re: 0, im: 0 },
    defaultSpan: 3.2,
    defaultFlipIm: false,
    degree: 2,
  },
  burning_ship: {
    id: "burning_ship",
    label: "Burning Ship",
    formulaDisplay: "(|Re z| + i|Im z|)² + c",
    defaultCenter: { re: -0.42, im: -0.52 },
    defaultSpan: 3.45,
    // Flip imaginary axis so negative Im rises upward and the ship stands upright (XaoS/Wikipedia convention)
    defaultFlipIm: true,
    degree: 2,
  },
  tricorn: {
    id: "tricorn",
    label: "Tricorn",
    formulaDisplay: "z̄² + c",
    defaultCenter: { re: -0.3, im: 0 },
    defaultSpan: 4.0,
    defaultFlipIm: false,
    degree: 2,
  },
  multibrot3: {
    id: "multibrot3",
    label: "Multibrot z³",
    formulaDisplay: "z³ + c",
    defaultCenter: { re: 0, im: 0 },
    defaultSpan: 3.3,
    defaultFlipIm: false,
    degree: 3,
  },
  custom: {
    id: "custom",
    label: "Custom Expression",
    formulaDisplay: "z^2 + c",
    defaultCenter: { re: -0.25, im: 0 },
    defaultSpan: 3.8,
    defaultFlipIm: false,
    degree: 2,
  },
};

export interface Bookmark {
  id: string;
  label: string;
  preset: PresetId;
  centerRe: number;
  centerIm: number;
  span: number;
  flipIm?: boolean;
  juliaRe?: number;
  juliaIm?: number;
  palette?: PaletteId;
  maxIter?: number;
}

export const BOOKMARKS: Bookmark[] = [
  {
    id: "seahorse",
    label: "Seahorse Valley",
    preset: "mandelbrot",
    centerRe: -0.743643887037151,
    centerIm: 0.13182590420533,
    span: 0.02,
    palette: "xaos",
    maxIter: 420,
  },
  {
    id: "elephant",
    label: "Elephant Valley",
    preset: "mandelbrot",
    centerRe: 0.275,
    centerIm: 0.008,
    span: 0.09,
    palette: "cobalt",
    maxIter: 320,
  },
  {
    id: "mini_mandel",
    label: "Mini Mandelbrot",
    preset: "mandelbrot",
    centerRe: -1.749759,
    centerIm: 0.0,
    span: 0.03,
    palette: "ember",
    maxIter: 360,
  },
  {
    id: "ship_main",
    label: "Burning Ship",
    preset: "burning_ship",
    centerRe: -0.42,
    centerIm: -0.52,
    span: 3.45,
    flipIm: true,
    palette: "ember",
    maxIter: 256,
  },
  {
    id: "ship_mini",
    label: "Small Ship",
    preset: "burning_ship",
    centerRe: -1.755,
    centerIm: -0.028,
    span: 0.14,
    flipIm: true,
    palette: "ember",
    maxIter: 320,
  },
  {
    id: "julia_rabbit",
    label: "Douady Rabbit",
    preset: "julia",
    centerRe: 0,
    centerIm: 0,
    span: 3.1,
    juliaRe: -0.123,
    juliaIm: 0.745,
    palette: "viridis",
    maxIter: 256,
  },
];
