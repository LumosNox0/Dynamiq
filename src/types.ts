export type PresetId =
  | "mandelbrot"
  | "julia"
  | "burning_ship"
  | "tricorn"
  | "multibrot3"
  | "celtic" | "magnet" | "phoenix" | "newton"
  | "custom";

export type PaletteId = "cobalt" | "xaos" | "ember" | "glacier" | "viridis" | "custom";

export type OutcolorMode =
  | "smooth"
  | "bands"
  | "binary"
  | "trap-min"
  | "trap-max"
  | "trap-mean"
  | "distance"
  | "angle"
  | "root-basin"
  | "domain";

export type InteriorMode = "flat" | "lyapunov" | "curvature" | "stripe";

export type ColorLayerBlend = "normal" | "screen" | "multiply" | "overlay";

export type ColorLayerMode =
  | OutcolorMode
  | "interior-lyapunov"
  | "interior-curvature"
  | "interior-stripe"
  | "relief";

export interface ColorLayer {
  id: string;
  mode: ColorLayerMode;
  enabled: boolean;
  opacity: number; // 0..1
  blend: ColorLayerBlend;
}

export type SupersampleLevel = 1 | 2 | 4;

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
  interiorMode?: InteriorMode;
  reliefShading?: boolean;
  layers?: ColorLayer[];
  supersample?: SupersampleLevel;
  paramP?: number;
  paramA?: number;
  paramB?: number;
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
  celtic: {
    id: "celtic",
    label: "Celtic",
    formulaDisplay: "|Re(z²)| + i·Im(z²) + c",
    defaultCenter: { re: -0.25, im: 0 },
    defaultSpan: 3.8,
    defaultFlipIm: false,
    degree: 2,
  },
  magnet: {
    id: "magnet",
    label: "Magnet-like",
    formulaDisplay: "((z²+c)²+c)/(2z+c)",
    defaultCenter: { re: -0.5, im: 0 },
    defaultSpan: 3.4,
    defaultFlipIm: false,
    degree: 4,
  },
  phoenix: {
    id: "phoenix",
    label: "Phoenix",
    formulaDisplay: "z² + c + p·zₙ₋₁",
    defaultCenter: { re: -0.25, im: 0 },
    defaultSpan: 3.8,
    defaultFlipIm: false,
    degree: 2,
  },
  newton: {
    id: "newton",
    label: "Newton",
    formulaDisplay: "z − (z³−c)/(3z²)",
    defaultCenter: { re: 0, im: 0 },
    defaultSpan: 3.2,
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
  celtic: [
    {
      id: "ce_full",
      label: "Full Celtic",
      preset: "celtic",
      centerRe: -0.25,
      centerIm: 0.0,
      span: 3.8,
      palette: "cobalt",
      maxIter: 256,
    },
    {
      id: "ce_east_cusp",
      label: "East Cusp",
      preset: "celtic",
      centerRe: 0.45,
      centerIm: 0.0,
      span: 0.6,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "ce_west_tip",
      label: "West Tip",
      preset: "celtic",
      centerRe: -1.7,
      centerIm: 0.0,
      span: 0.5,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "ce_ne_horn",
      label: "NE Horn",
      preset: "celtic",
      centerRe: 0.6,
      centerIm: 1.1,
      span: 0.4,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "ce_inner_cusp",
      label: "Inner Cusp",
      preset: "celtic",
      centerRe: 0.28,
      centerIm: 0.4,
      span: 0.35,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "ce_west_ridge",
      label: "West Ridge",
      preset: "celtic",
      centerRe: -1.05,
      centerIm: -0.15,
      span: 0.35,
      palette: "glacier",
      maxIter: 320,
    },
  ],
  magnet: [
    {
      id: "mg_full",
      label: "Full Magnet",
      preset: "magnet",
      centerRe: -0.5,
      centerIm: 0.0,
      span: 3.4,
      palette: "cobalt",
      maxIter: 256,
    },
    {
      id: "mg_east_cusp",
      label: "East Cusp",
      preset: "magnet",
      centerRe: 0.45,
      centerIm: 0.0,
      span: 0.6,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "mg_west_tip",
      label: "West Tip",
      preset: "magnet",
      centerRe: -1.7,
      centerIm: 0.0,
      span: 0.5,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "mg_ne",
      label: "NE Filament",
      preset: "magnet",
      centerRe: 0.6,
      centerIm: 1.0,
      span: 0.4,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "mg_sw",
      label: "SW Filament",
      preset: "magnet",
      centerRe: -0.6,
      centerIm: -1.0,
      span: 0.4,
      palette: "glacier",
      maxIter: 320,
    },
    {
      id: "mg_center",
      label: "Center",
      preset: "magnet",
      centerRe: -0.5,
      centerIm: 0.0,
      span: 0.5,
      palette: "xaos",
      maxIter: 320,
    },
  ],
  phoenix: [
    {
      id: "px_full",
      label: "Full Phoenix",
      preset: "phoenix",
      centerRe: -0.25,
      centerIm: 0.0,
      span: 3.8,
      palette: "ember",
      maxIter: 256,
    },
    {
      id: "px_flame",
      label: "Flame",
      preset: "phoenix",
      centerRe: -0.5,
      centerIm: 0.3,
      span: 0.5,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "px_wing",
      label: "Wing",
      preset: "phoenix",
      centerRe: 0.4,
      centerIm: 0.5,
      span: 0.45,
      palette: "xaos",
      maxIter: 320,
    },
    {
      id: "px_core",
      label: "Core",
      preset: "phoenix",
      centerRe: -0.25,
      centerIm: 0.0,
      span: 0.4,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "px_edge",
      label: "Edge",
      preset: "phoenix",
      centerRe: -1.2,
      centerIm: -0.3,
      span: 0.5,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "px_tail",
      label: "Tail",
      preset: "phoenix",
      centerRe: 0.2,
      centerIm: -0.8,
      span: 0.5,
      palette: "glacier",
      maxIter: 320,
    },
  ],
  newton: [
    {
      id: "nw_full",
      label: "Full Newton",
      preset: "newton",
      centerRe: 0.0,
      centerIm: 0.0,
      span: 3.2,
      palette: "xaos",
      maxIter: 256,
    },
    {
      id: "nw_c1",
      label: "c = 1 Fixed",
      preset: "newton",
      centerRe: 1.0,
      centerIm: 0.0,
      span: 0.45,
      palette: "cobalt",
      maxIter: 320,
    },
    {
      id: "nw_cm1",
      label: "c = −1 Antipodal",
      preset: "newton",
      centerRe: -1.0,
      centerIm: 0.0,
      span: 0.55,
      palette: "ember",
      maxIter: 320,
    },
    {
      id: "nw_upper",
      label: "Upper Cusp",
      preset: "newton",
      centerRe: -0.5,
      centerIm: 0.866,
      span: 0.55,
      palette: "viridis",
      maxIter: 320,
    },
    {
      id: "nw_lower",
      label: "Lower Cusp",
      preset: "newton",
      centerRe: -0.5,
      centerIm: -0.866,
      span: 0.55,
      palette: "glacier",
      maxIter: 320,
    },
    {
      id: "nw_origin",
      label: "Near Origin",
      preset: "newton",
      centerRe: 0.0,
      centerIm: 0.0,
      span: 0.5,
      palette: "xaos",
      maxIter: 360,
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

export interface JuliaPreset {
  id: string;
  label: string;
  re: number;
  im: number;
}

export const JULIA_PRESETS: JuliaPreset[] = [
  { id: "spiral", label: "Spiral", re: -0.745, im: 0.186 },
  { id: "rabbit", label: "Douady Rabbit", re: -0.123, im: 0.745 },
  { id: "dragon", label: "Dragon", re: -0.8, im: 0.156 },
  { id: "siegel", label: "Siegel Disk", re: -0.390541, im: -0.586788 },
  { id: "san_marco", label: "San Marco", re: -0.75, im: 0 },
  { id: "dendrite", label: "Dendrite", re: 0, im: 1 },
  { id: "galaxy", label: "Galaxy", re: -0.7269, im: 0.1889 },
  { id: "feather", label: "Feather", re: -0.4, im: 0.6 },
  { id: "airplane", label: "Airplane", re: -1.754877666, im: 0 },
];

export interface SavedView {
  id: string;
  name: string;
  createdAt: number;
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
  interiorMode?: InteriorMode;
  reliefShading?: boolean;
  layers?: ColorLayer[];
  supersample?: SupersampleLevel;
  paramP?: number;
  paramA?: number;
  paramB?: number;
  flipIm: boolean;
  palette: PaletteId;
  centerRe: number;
  centerIm: number;
  span: number;
  customPalette?: import("./palettes").PaletteDef;
  colorPhase?: number;
}
