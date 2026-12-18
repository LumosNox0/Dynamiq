import type { PaletteId } from "./types";

interface ColorStop {
  t: number;
  r: number;
  g: number;
  b: number;
}

export interface PaletteDef {
  id: PaletteId;
  name: string;
  stops: ColorStop[];
  interior: [number, number, number];
}

export const PALETTES: PaletteDef[] = [
  {
    id: "cobalt",
    name: "Deep Cobalt",
    interior: [6, 9, 16],
    stops: [
      { t: 0.0, r: 9, g: 16, b: 36 },
      { t: 0.22, r: 22, g: 58, b: 138 },
      { t: 0.45, r: 34, g: 174, b: 224 },
      { t: 0.72, r: 241, g: 245, b: 249 },
      { t: 0.88, r: 245, g: 174, b: 74 },
      { t: 1.0, r: 9, g: 16, b: 36 },
    ],
  },
  {
    id: "xaos",
    name: "XaoS Spectrum",
    interior: [4, 6, 12],
    stops: [
      { t: 0.0, r: 10, g: 18, b: 72 },
      { t: 0.16, r: 24, g: 122, b: 235 },
      { t: 0.34, r: 44, g: 228, b: 212 },
      { t: 0.52, r: 246, g: 246, b: 122 },
      { t: 0.68, r: 242, g: 128, b: 38 },
      { t: 0.84, r: 186, g: 36, b: 118 },
      { t: 1.0, r: 10, g: 18, b: 72 },
    ],
  },
  {
    id: "ember",
    name: "Solar Ember",
    interior: [10, 6, 8],
    stops: [
      { t: 0.0, r: 20, g: 8, b: 24 },
      { t: 0.2, r: 109, g: 23, b: 56 },
      { t: 0.48, r: 221, g: 84, b: 36 },
      { t: 0.74, r: 251, g: 199, b: 86 },
      { t: 0.9, r: 255, g: 247, b: 214 },
      { t: 1.0, r: 20, g: 8, b: 24 },
    ],
  },
  {
    id: "glacier",
    name: "Glacier Mono",
    interior: [5, 8, 12],
    stops: [
      { t: 0.0, r: 14, g: 22, b: 34 },
      { t: 0.35, r: 74, g: 108, b: 138 },
      { t: 0.68, r: 186, g: 218, b: 238 },
      { t: 0.88, r: 245, g: 250, b: 255 },
      { t: 1.0, r: 14, g: 22, b: 34 },
    ],
  },
  {
    id: "viridis",
    name: "Spectral Viridis",
    interior: [7, 8, 18],
    stops: [
      { t: 0.0, r: 68, g: 1, b: 84 },
      { t: 0.25, r: 59, g: 82, b: 139 },
      { t: 0.5, r: 33, g: 145, b: 140 },
      { t: 0.75, r: 94, g: 201, b: 98 },
      { t: 0.92, r: 253, g: 231, b: 37 },
      { t: 1.0, r: 68, g: 1, b: 84 },
    ],
  },
];

const STORAGE_KEY = "dynamiq.customPalette.v1";
function defaultCustom(): PaletteDef { return { ...PALETTES[0], id: "custom", name: "Custom", stops: PALETTES[0].stops.map(s => ({...s})), interior: [...PALETTES[0].interior] }; }
export function validatePaletteJson(value: unknown): PaletteDef {
  if (!value || typeof value !== "object") throw new Error("Expected a palette object.");
  const p = value as PaletteDef;
  if (!Array.isArray(p.stops) || p.stops.length < 2 || p.stops.length > 16 || !Array.isArray(p.interior) || p.interior.length !== 3) throw new Error("A palette needs 2–16 stops and three interior color values.");
  const channel = (n: number) => { if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 255) throw new Error("Color channels must be between 0 and 255."); return Math.round(n); };
  const stops = p.stops.map(s => { if (!s || typeof s.t !== "number" || !Number.isFinite(s.t) || s.t < 0 || s.t > 1) throw new Error("Stop positions must be between 0 and 1."); return {t:s.t,r:channel(s.r),g:channel(s.g),b:channel(s.b)}; }).sort((a,b)=>a.t-b.t);
  if (stops[0].t !== 0 || stops[stops.length-1].t !== 1 || stops.some((s,i)=>i>0 && s.t === stops[i-1].t)) throw new Error("Stops must have unique positions including 0 and 1.");
  return {id:"custom", name: typeof p.name === "string" ? p.name.slice(0,40) : "Custom", stops, interior: [channel(p.interior[0]),channel(p.interior[1]),channel(p.interior[2])]};
}
let customPalette = defaultCustom();
try { const raw = localStorage.getItem(STORAGE_KEY); if (raw) customPalette = validatePaletteJson(JSON.parse(raw)); } catch { /* unavailable or invalid */ }
export function getCustomPalette(): PaletteDef { return structuredClone(customPalette); }
export function setCustomPalette(p: PaletteDef): void { customPalette = validatePaletteJson(p); try { localStorage.setItem(STORAGE_KEY, JSON.stringify(customPalette)); } catch { /* unavailable */ } }
export function resetCustomPalette(): void { setCustomPalette(defaultCustom()); }
export function randomizeCustomPalette(): void { const p=defaultCustom(); p.name="Random palette"; p.stops=p.stops.map(s=>({...s,r:Math.floor(Math.random()*256),g:Math.floor(Math.random()*256),b:Math.floor(Math.random()*256)})); setCustomPalette(p); }
export function getAllPalettes(): PaletteDef[] { return [...PALETTES, customPalette]; }

const PALETTE_MAP: Record<Exclude<PaletteId, "custom">, PaletteDef> =
  Object.fromEntries(PALETTES.map((p) => [p.id, p])) as Record<
    Exclude<PaletteId, "custom">,
    PaletteDef
  >;

export function getPalette(id: PaletteId): PaletteDef {
  if (id === "custom") return customPalette;
  return PALETTE_MAP[id];
}

export function paletteToCssGradient(def: PaletteDef): string {
  const parts = def.stops.map(
    (s) => `rgb(${s.r}, ${s.g}, ${s.b}) ${(s.t * 100).toFixed(0)}%`,
  );
  return `linear-gradient(90deg, ${parts.join(", ")})`;
}

export function buildPaletteLut(id: PaletteId, size = 1024): Uint8ClampedArray {
  const def = getPalette(id);
  const lut = new Uint8ClampedArray(size * 3);
  const stops = def.stops;

  for (let i = 0; i < size; i++) {
    const t = i / size;
    let left = stops[0];
    let right = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (t >= stops[s].t && t <= stops[s + 1].t) {
        left = stops[s];
        right = stops[s + 1];
        break;
      }
    }
    const span = right.t - left.t || 1;
    const f = (t - left.t) / span;
    const mu = (1 - Math.cos(f * Math.PI)) * 0.5;
    lut[i * 3] = Math.round(left.r + (right.r - left.r) * mu);
    lut[i * 3 + 1] = Math.round(left.g + (right.g - left.g) * mu);
    lut[i * 3 + 2] = Math.round(left.b + (right.b - left.b) * mu);
  }

  return lut;
}
