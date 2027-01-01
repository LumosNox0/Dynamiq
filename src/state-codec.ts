import { getAllPalettes, getCustomPalette, setCustomPalette, validatePaletteJson } from "./palettes";
import {
  PRESET_META,
  type ColorLayer,
  type ColorLayerBlend,
  type ColorLayerMode,
  type CustomSeedMode,
  type InteriorMode,
  type OutcolorMode,
  type PaletteId,
  type PresetId,
  type RenderParams,
  type SavedView,
  type SupersampleLevel,
} from "./types";

export const SAVED_VIEWS_KEY = "dynamiq.savedViews.v1";

const VALID_PRESETS: PresetId[] = [
  "mandelbrot",
  "julia",
  "burning_ship",
  "tricorn",
  "multibrot3",
  "celtic",
  "magnet",
  "phoenix",
  "newton",
  "custom",
];

const VALID_PALETTES: PaletteId[] = ["cobalt", "xaos", "ember", "glacier", "viridis", "custom"];

const VALID_OUTCOLOR: OutcolorMode[] = [
  "smooth",
  "bands",
  "binary",
  "distance",
  "angle",
  "trap-min",
  "trap-max",
  "trap-mean",
  "root-basin",
  "domain",
];

const VALID_INTERIOR: InteriorMode[] = ["flat", "lyapunov", "curvature", "stripe"];
const VALID_SEEDS: CustomSeedMode[] = ["auto", "zero", "c", "custom"];
const VALID_BLENDS: ColorLayerBlend[] = ["normal", "screen", "multiply", "overlay"];
const VALID_LAYER_MODES: ColorLayerMode[] = [
  ...VALID_OUTCOLOR,
  "interior-lyapunov",
  "interior-curvature",
  "interior-stripe",
  "relief",
];

export function sanitizeColorLayers(raw: unknown): ColorLayer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ColorLayer[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<ColorLayer>;
    if (!obj.mode || !VALID_LAYER_MODES.includes(obj.mode)) continue;
    const blend: ColorLayerBlend = obj.blend && VALID_BLENDS.includes(obj.blend) ? obj.blend : "normal";
    const opacity = typeof obj.opacity === "number" && Number.isFinite(obj.opacity)
      ? Math.max(0, Math.min(1, obj.opacity))
      : 1;
    out.push({
      id: typeof obj.id === "string" && obj.id.length <= 32 ? obj.id : `ly_${out.length}`,
      mode: obj.mode,
      enabled: Boolean(obj.enabled),
      opacity,
      blend,
    });
  }
  return out.length > 0 ? out : undefined;
}

export function loadSavedViewsFromStorage(): SavedView[] {
  try {
    const raw = localStorage.getItem(SAVED_VIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (v): v is SavedView =>
          !!v &&
          typeof v === "object" &&
          typeof v.id === "string" &&
          typeof v.name === "string" &&
          Object.prototype.hasOwnProperty.call(PRESET_META, v.preset) &&
          typeof v.centerRe === "number" &&
          Number.isFinite(v.centerRe) &&
          typeof v.centerIm === "number" &&
          Number.isFinite(v.centerIm) &&
          typeof v.span === "number" &&
          Number.isFinite(v.span) &&
          v.span > 0 &&
          getAllPalettes().some((p) => p.id === v.palette) &&
          VALID_OUTCOLOR.includes(v.outcolorMode) &&
          typeof v.formula === "string" &&
          VALID_SEEDS.includes(v.customSeedMode) &&
          [v.customZ0Re, v.customZ0Im, v.juliaRe, v.juliaIm, v.maxIter, v.bailoutRadius].every(Number.isFinite) &&
          v.maxIter >= 1 &&
          v.maxIter <= 2000 &&
          v.bailoutRadius >= 2 &&
          v.bailoutRadius <= 100 &&
          typeof v.flipIm === "boolean",
      )
      .slice(0, 100);
  } catch {
    return [];
  }
}

export function persistSavedViewsToStorage(views: SavedView[]): void {
  try {
    localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views));
  } catch {
    // Ignore storage failures
  }
}

export function encodeRenderStateToHash(state: RenderParams, viewportWidth: number, colorPhase: number): string {
  const params = new URLSearchParams();
  params.set("p", state.preset);
  if (state.preset === "custom") params.set("f", state.formula);
  if (state.preset === "julia") {
    params.set("jr", String(state.juliaRe));
    params.set("ji", String(state.juliaIm));
  }
  params.set("cr", String(state.view.centerRe));
  params.set("ci", String(state.view.centerIm));
  params.set("s", String(state.view.scale * viewportWidth));
  if (state.palette === "custom") params.set("palette", JSON.stringify(getCustomPalette()));
  params.set("pal", state.palette);
  params.set("oc", state.outcolorMode);
  if (state.interiorMode && state.interiorMode !== "flat") params.set("in", state.interiorMode);
  if (state.reliefShading) params.set("rel", "1");
  if (state.layers && state.layers.length > 0) params.set("ly", JSON.stringify(state.layers));
  if (state.supersample && state.supersample > 1) params.set("aa", String(state.supersample));
  if (state.paramP !== undefined && state.paramP !== 0.5) params.set("pp", String(state.paramP));
  if (state.paramA !== undefined && state.paramA !== 1) params.set("pa", String(state.paramA));
  if (state.paramB !== undefined && state.paramB !== 0) params.set("pb", String(state.paramB));
  params.set("phase", String(colorPhase));
  params.set("mi", String(state.maxIter));
  params.set("bo", String(state.bailoutRadius));
  params.set("fl", state.flipIm ? "1" : "0");
  params.set("seed", state.customSeedMode);
  params.set("z0r", String(state.customZ0Re));
  params.set("z0i", String(state.customZ0Im));
  return `#${params.toString()}`;
}

export interface DecodedHashResult {
  applied: boolean;
  formula?: string;
  colorPhase?: number;
  customPaletteUpdated?: boolean;
}

export function decodeHashIntoState(hash: string, state: RenderParams, viewportWidth: number): DecodedHashResult {
  if (!hash || hash.length < 2) return { applied: false };
  try {
    const params = new URLSearchParams(hash.slice(1));
    const preset = params.get("p") as PresetId | null;
    if (preset && VALID_PRESETS.includes(preset)) {
      state.preset = preset;
    }
    const formula = params.get("f") ?? undefined;
    const num = (key: string): number | null => {
      const raw = params.get(key);
      if (raw === null) return null;
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    };
    const jr = num("jr");
    const ji = num("ji");
    if (jr !== null) state.juliaRe = jr;
    if (ji !== null) state.juliaIm = ji;
    const cr = num("cr");
    const ci = num("ci");
    const s = num("s");
    if (cr !== null) state.view.centerRe = cr;
    if (ci !== null) state.view.centerIm = ci;
    if (s !== null && s > 0) state.view.scale = s / Math.max(viewportWidth, 1);
    const pal = params.get("pal") as PaletteId | null;
    if (pal && VALID_PALETTES.includes(pal)) state.palette = pal;
    let customPaletteUpdated = false;
    const paletteJson = params.get("palette");
    if (pal === "custom" && paletteJson) {
      try {
        setCustomPalette(validatePaletteJson(JSON.parse(paletteJson)));
        customPaletteUpdated = true;
      } catch {
        // Ignore invalid palette payload
      }
    }
    const ocRaw = params.get("oc");
    const oc = ocRaw === "trap" ? "trap-min" : (ocRaw as OutcolorMode | null);
    if (oc && VALID_OUTCOLOR.includes(oc)) state.outcolorMode = oc;
    const imRaw = params.get("in") as InteriorMode | null;
    if (imRaw && VALID_INTERIOR.includes(imRaw)) state.interiorMode = imRaw;
    const rel = params.get("rel");
    if (rel !== null) state.reliefShading = rel === "1";
    const lyRaw = params.get("ly");
    if (lyRaw) {
      try {
        const cleaned = sanitizeColorLayers(JSON.parse(lyRaw));
        if (cleaned) state.layers = cleaned;
      } catch {
        // Ignore invalid layer JSON
      }
    }
    const aa = num("aa");
    if (aa === 1 || aa === 2 || aa === 4) state.supersample = aa as SupersampleLevel;
    const pp = num("pp");
    const pa = num("pa");
    const pb = num("pb");
    if (pp !== null) state.paramP = Math.max(-2, Math.min(2, pp));
    if (pa !== null) state.paramA = Math.max(-5, Math.min(5, pa));
    if (pb !== null) state.paramB = Math.max(-5, Math.min(5, pb));
    const phase = num("phase");
    const colorPhase = phase !== null ? ((phase % 1) + 1) % 1 : undefined;
    const mi = num("mi");
    if (mi !== null) state.maxIter = Math.max(16, Math.min(10000, Math.round(mi)));
    const bo = num("bo");
    if (bo !== null) state.bailoutRadius = Math.max(2, Math.min(100, bo));
    const fl = params.get("fl");
    if (fl !== null) state.flipIm = fl === "1";
    const seed = params.get("seed") as CustomSeedMode | null;
    if (seed && VALID_SEEDS.includes(seed)) state.customSeedMode = seed;
    const z0r = num("z0r");
    const z0i = num("z0i");
    if (z0r !== null) state.customZ0Re = z0r;
    if (z0i !== null) state.customZ0Im = z0i;
    return { applied: true, formula, colorPhase, customPaletteUpdated };
  } catch {
    return { applied: false };
  }
}

export function createSavedViewSnapshot(
  name: string,
  state: RenderParams,
  viewportWidth: number,
  colorPhase: number,
): SavedView {
  return {
    id: `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    createdAt: Date.now(),
    preset: state.preset,
    formula: state.formula,
    customSeedMode: state.customSeedMode,
    customZ0Re: state.customZ0Re,
    customZ0Im: state.customZ0Im,
    juliaRe: state.juliaRe,
    juliaIm: state.juliaIm,
    maxIter: state.maxIter,
    bailoutRadius: state.bailoutRadius,
    outcolorMode: state.outcolorMode,
    interiorMode: state.interiorMode,
    reliefShading: state.reliefShading,
    layers: state.layers ? state.layers.map((l) => ({ ...l })) : undefined,
    supersample: state.supersample,
    paramP: state.paramP,
    paramA: state.paramA,
    paramB: state.paramB,
    flipIm: state.flipIm,
    palette: state.palette,
    centerRe: state.view.centerRe,
    centerIm: state.view.centerIm,
    span: state.view.scale * viewportWidth,
    customPalette: state.palette === "custom" ? getCustomPalette() : undefined,
    colorPhase,
  };
}
