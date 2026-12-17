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

export type CustomSeedMode = "auto" | "zero" | "c" | "custom";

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
  customSeedMode: CustomSeedMode;
  customZ0Re: number;
  customZ0Im: number;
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
  auto?: boolean;
}

export const PRESET_BOOKMARKS: Record<Exclude<PresetId, "custom">, Bookmark[]> = {
  mandelbrot: [
    {
      id: "m_seahorse",
      label: "Seahorse Valley",
      preset: "mandelbrot",
      centerRe: -0.743643887037151,
      centerIm: 0.13182590420533,
      span: 0.02,
      palette: "xaos",
      maxIter: 420,
    },
    {
      id: "m_elephant",
      label: "Elephant Valley",
      preset: "mandelbrot",
      centerRe: 0.275,
      centerIm: 0.008,
      span: 0.09,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "m_spiral",
      label: "Triple Spiral",
      preset: "mandelbrot",
      centerRe: -0.088,
      centerIm: 0.654,
      span: 0.045,
      palette: "viridis",
      maxIter: 360,
    },
    {
      id: "m_mini",
      label: "Mini Mandelbrot",
      preset: "mandelbrot",
      centerRe: -1.749759,
      centerIm: 0.0,
      span: 0.03,
      palette: "ember",
      maxIter: 360,
    },
    {
      id: "m_scepter",
      label: "Scepter Valley",
      preset: "mandelbrot",
      centerRe: -1.25066,
      centerIm: 0.02012,
      span: 0.004,
      palette: "xaos",
      maxIter: 420,
    },
    {
      id: "m_bulb",
      label: "Period-2 Ridge",
      preset: "mandelbrot",
      centerRe: -0.4771,
      centerIm: 0.6171,
      span: 0.45,
      palette: "cobalt",
      maxIter: 300,
    },
  ],
  julia: [
    {
      id: "j_spiral",
      label: "Spiral",
      preset: "julia",
      centerRe: 0,
      centerIm: 0,
      span: 3.2,
      juliaRe: -0.745,
      juliaIm: 0.186,
      palette: "cobalt",
      maxIter: 256,
    },
    {
      id: "j_rabbit",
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
    {
      id: "j_dendrite",
      label: "Dendrite",
      preset: "julia",
      centerRe: 0,
      centerIm: 0,
      span: 3.2,
      juliaRe: 0.0,
      juliaIm: 1.0,
      palette: "glacier",
      maxIter: 256,
    },
    {
      id: "j_seahorse",
      label: "Seahorse",
      preset: "julia",
      centerRe: 0,
      centerIm: 0,
      span: 3.1,
      juliaRe: -0.8,
      juliaIm: 0.156,
      palette: "xaos",
      maxIter: 280,
    },
    {
      id: "j_san_marco",
      label: "San Marco",
      preset: "julia",
      centerRe: 0,
      centerIm: 0,
      span: 3.1,
      juliaRe: -0.75,
      juliaIm: 0.0,
      palette: "ember",
      maxIter: 256,
    },
    {
      id: "j_spiral_core",
      label: "Spiral Core",
      preset: "julia",
      centerRe: 0.0,
      centerIm: 0.0,
      span: 0.45,
      juliaRe: -0.745,
      juliaIm: 0.186,
      palette: "xaos",
      maxIter: 360,
    },
  ],
  burning_ship: [
    {
      id: "bs_main",
      label: "Main Ship",
      preset: "burning_ship",
      centerRe: -0.42,
      centerIm: -0.52,
      span: 3.45,
      flipIm: true,
      palette: "ember",
      maxIter: 256,
    },
    {
      id: "bs_small",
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
      id: "bs_rigging",
      label: "Upper Rigging",
      preset: "burning_ship",
      centerRe: -0.6443,
      centerIm: -0.8843,
      span: 0.48,
      flipIm: true,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "bs_mast",
      label: "Main Mast",
      preset: "burning_ship",
      centerRe: -0.15,
      centerIm: -0.95,
      span: 0.85,
      flipIm: true,
      palette: "ember",
      maxIter: 280,
    },
    {
      id: "bs_flame",
      label: "Mast Flame",
      preset: "burning_ship",
      centerRe: 0.6671,
      centerIm: -1.2486,
      span: 0.55,
      flipIm: true,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "bs_armada",
      label: "Armada",
      preset: "burning_ship",
      centerRe: -1.625,
      centerIm: -0.025,
      span: 0.16,
      flipIm: true,
      palette: "ember",
      maxIter: 320,
    },
  ],
  tricorn: [
    {
      id: "t_full",
      label: "Full Tricorn",
      preset: "tricorn",
      centerRe: -0.3,
      centerIm: 0.0,
      span: 4.0,
      palette: "cobalt",
      maxIter: 256,
    },
    {
      id: "t_east_cusp",
      label: "East Cusp",
      preset: "tricorn",
      centerRe: 0.48,
      centerIm: 0.0,
      span: 0.65,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "t_west_tip",
      label: "West Tip",
      preset: "tricorn",
      centerRe: -1.74,
      centerIm: 0.0,
      span: 0.55,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "t_ne_horn",
      label: "NE Horn",
      preset: "tricorn",
      centerRe: 0.6229,
      centerIm: 1.14,
      span: 0.42,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "t_inner_cusp",
      label: "Inner Cusp",
      preset: "tricorn",
      centerRe: 0.2971,
      centerIm: 0.4071,
      span: 0.38,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "t_west_ridge",
      label: "West Ridge",
      preset: "tricorn",
      centerRe: -1.0871,
      centerIm: -0.1629,
      span: 0.36,
      palette: "glacier",
      maxIter: 320,
    },
  ],
  multibrot3: [
    {
      id: "mb3_full",
      label: "Full z³ + c",
      preset: "multibrot3",
      centerRe: 0.0,
      centerIm: 0.0,
      span: 3.3,
      palette: "viridis",
      maxIter: 256,
    },
    {
      id: "mb3_east_cusp",
      label: "East Cusp",
      preset: "multibrot3",
      centerRe: 0.58,
      centerIm: 0.0,
      span: 0.45,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "mb3_ne_valley",
      label: "NE Symmetry",
      preset: "multibrot3",
      centerRe: 0.5714,
      centerIm: 0.5486,
      span: 0.34,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "mb3_nw_valley",
      label: "NW Valley",
      preset: "multibrot3",
      centerRe: -0.5943,
      centerIm: 0.5486,
      span: 0.34,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "mb3_north_crown",
      label: "North Crown",
      preset: "multibrot3",
      centerRe: -0.2514,
      centerIm: 0.96,
      span: 0.36,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "mb3_diag_valley",
      label: "Diagonal Valley",
      preset: "multibrot3",
      centerRe: -0.54,
      centerIm: 0.54,
      span: 0.35,
      palette: "glacier",
      maxIter: 320,
    },
  ],
};
