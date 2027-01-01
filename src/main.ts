import { detectPresetFormula, formulaForPreset } from "./preset-formulas";
import { analyzeOrbit, orbitToCsv } from "./analysis";
import { setupBuddhabrotMode } from "./buddhabrot";
import { setupDeepZoom } from "./deep-ui";
import {
  computeDualOrbit,
  detectCyclePeriod,
  drawDivergenceChart,
  findCriticalPoints,
} from "./dynamics-tools";
import { setupHeightfieldMode } from "./heightfield";
import { canvasToRecipePngBlob, extractRecipeFromPngBytes, makeSavedViewRecipe, triggerBlobDownload } from "./png-recipe";
import { OrbitSonifier } from "./sonification";
import { setupTimelineDialog } from "./timeline";
import { precisionLimited, scaleBy } from "./zoom";
import { renderGpuField, renderGpuToCanvas, invalidateGpuPaletteCache } from "./gpu";
import { renderOrbitOverlay } from "./orbit-overlay";
import { renderFieldOffthread, renderSupersampledOffthread } from "./render-client";
import {
  createSavedViewSnapshot,
  decodeHashIntoState,
  encodeRenderStateToHash,
  loadSavedViewsFromStorage,
  persistSavedViewsToStorage,
} from "./state-codec";
import { computeOrbit, fetchAppInfo, isTauriRuntime, renderNativeField } from "./bridge";
import { compileFormula, type CompiledFormula } from "./formula";
import {
  clearPaletteCache,
  colorizeEscapeField,
  createDefaultColorLayers,
  discoverCustomLandmarks,
  findAutopilotTarget,
  getFormulaParams,
  renderEscapeField,
  renderSupersampledImageData,
  resolveCustomSeed,
  type EscapeField,
} from "./fractal";
import { getAllPalettes, getCustomPalette, getPalette, paletteToCssGradient, randomizeCustomPalette, resetCustomPalette, setCustomPalette, validatePaletteJson } from "./palettes";
import "./styles.css";
import {
  JULIA_PRESETS,
  PRESET_BOOKMARKS,
  PRESET_META,
  type Bookmark,
  type ColorLayer,
  type ColorLayerBlend,
  type ColorLayerMode,
  type ComplexPoint,
  type CustomSeedMode,
  type InteriorMode,
  type NavMode,
  type OrbitResult,
  type OutcolorMode,
  type PaletteId,
  type PresetId,
  type RenderParams,
  type SavedView,
  type SupersampleLevel,
  type ViewState,
} from "./types";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element: #${id}`);
  return node as T;
}

const initialDeepHash = window.location.hash;
const appRoot = el<HTMLDivElement>("app");
const viewport = document.querySelector<HTMLElement>(".viewport")!;
const fractalCanvas = el<HTMLCanvasElement>("fractal-canvas");
const orbitCanvas = el<HTMLCanvasElement>("orbit-canvas");
const fractalCtx = fractalCanvas.getContext("2d")!;
const orbitCtx = orbitCanvas.getContext("2d")!;

const hudFormula = el<HTMLSpanElement>("hud-formula");
const cursorCoord = el<HTMLSpanElement>("cursor-coord");
const zoomReadout = el<HTMLSpanElement>("zoom-readout");
const precisionWarningA = el<HTMLElement>("precision-warning-a");
const precisionWarningB = el<HTMLElement>("precision-warning-b");
const backendBadge = el<HTMLSpanElement>("backend-badge");
const viewCoords = el<HTMLDivElement>("view-coords");
const helpBtn = el<HTMLButtonElement>("help-btn");
const fullscreenBtn = el<HTMLButtonElement>("fullscreen-btn");
const panelToggle = el<HTMLButtonElement>("panel-toggle");
const formulaHelpLink = el<HTMLButtonElement>("formula-help-link");

const helpDialog = el<HTMLDialogElement>("help-dialog");
const helpClose = el<HTMLButtonElement>("help-close");
const helpTabs = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-help-tab]"),
);
const helpPanes = Array.from(
  document.querySelectorAll<HTMLElement>("[data-help-pane]"),
);
const exampleButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-example]"),
);

const navPanBtn = el<HTMLButtonElement>("nav-pan");
const navZoomBtn = el<HTMLButtonElement>("nav-zoom");
const autopilotBtn = el<HTMLButtonElement>("autopilot-btn");
const cycleBtn = el<HTMLButtonElement>("cycle-btn");

const flipImToggle = el<HTMLInputElement>("flip-im-toggle");
const cycleSpeedRange = el<HTMLInputElement>("cycle-speed-range");
const cycleSpeedVal = el<HTMLSpanElement>("cycle-speed-val");
const landmarksLabel = el<HTMLSpanElement>("landmarks-label");
const rescanLandmarksBtn = el<HTMLButtonElement>("rescan-landmarks");
const landmarksHint = el<HTMLParagraphElement>("landmarks-hint");
const bookmarkGrid = el<HTMLDivElement>("bookmark-grid");

const presetSelect = el<HTMLSelectElement>("preset-select");
const outcolorSelect = el<HTMLSelectElement>("outcolor-select");
const interiorSelect = el<HTMLSelectElement>("interior-select");
const reliefToggle = el<HTMLInputElement>("relief-toggle");
const supersampleSelect = el<HTMLSelectElement>("supersample-select");
const renderBackend = el<HTMLSelectElement>("render-backend");
const benchmarkRender = el<HTMLButtonElement>("benchmark-render");
const benchmarkResult = el<HTMLParagraphElement>("benchmark-result");
const customSeedControls = el<HTMLDivElement>("custom-seed-controls");
const formulaInput = el<HTMLInputElement>("formula-input");
const applyFormulaBtn = el<HTMLButtonElement>("apply-formula");
const formulaError = el<HTMLParagraphElement>("formula-error");
const seedSelect = el<HTMLSelectElement>("seed-select");
const customZ0Group = el<HTMLDivElement>("custom-z0-group");
const customZ0ReInput = el<HTMLInputElement>("custom-z0-re");
const customZ0ImInput = el<HTMLInputElement>("custom-z0-im");
const seedNote = el<HTMLParagraphElement>("seed-note");

const juliaGroup = el<HTMLDivElement>("julia-group");
const juliaPresetSelect = el<HTMLSelectElement>("julia-preset-select");
const juliaReInput = el<HTMLInputElement>("julia-re");
const juliaImInput = el<HTMLInputElement>("julia-im");

const formulaParamsGroup = el<HTMLDivElement>("formula-params-group");
const paramPRow = el<HTMLDivElement>("param-p-row");
const paramARow = el<HTMLDivElement>("param-a-row");
const paramBRow = el<HTMLDivElement>("param-b-row");
const paramPRange = el<HTMLInputElement>("param-p-range");
const paramPNum = el<HTMLInputElement>("param-p-num");
const paramARange = el<HTMLInputElement>("param-a-range");
const paramANum = el<HTMLInputElement>("param-a-num");
const paramBRange = el<HTMLInputElement>("param-b-range");
const paramBNum = el<HTMLInputElement>("param-b-num");

const maxIterRange = el<HTMLInputElement>("max-iter-range");
const maxIterNum = el<HTMLInputElement>("max-iter-num");
const bailoutRange = el<HTMLInputElement>("bailout-range");
const bailoutNum = el<HTMLInputElement>("bailout-num");
const paletteSelect = el<HTMLSelectElement>("palette-select");
const palettePreview = el<HTMLDivElement>("palette-preview");
const paletteEditor = el<HTMLDivElement>("palette-editor");
const paletteNameInput = el<HTMLInputElement>("palette-name");
const paletteStopsEl = el<HTMLDivElement>("palette-stops");
const paletteAddStopBtn = el<HTMLButtonElement>("palette-add-stop");
const paletteRandomizeBtn = el<HTMLButtonElement>("palette-randomize");
const paletteResetBtn = el<HTMLButtonElement>("palette-reset");
const paletteExportBtn = el<HTMLButtonElement>("palette-export");
const paletteExportStatus = el<HTMLParagraphElement>("palette-export-status");
const paletteExportText = el<HTMLTextAreaElement>("palette-export-text");
const paletteImportBtn = el<HTMLButtonElement>("palette-import-btn");
const paletteImportText = el<HTMLTextAreaElement>("palette-import-text");
const paletteError = el<HTMLParagraphElement>("palette-error");

const copyLinkBtn = el<HTMLButtonElement>("copy-link");
const shareStatus = el<HTMLParagraphElement>("share-status");
const savedNameInput = el<HTMLInputElement>("saved-name");
const saveViewBtn = el<HTMLButtonElement>("save-view");
const savedListEl = el<HTMLDivElement>("saved-list");
const savedHint = el<HTMLParagraphElement>("saved-hint");

const compareToggle = el<HTMLInputElement>("compare-toggle");
const compareDivider = el<HTMLElement>("compare-divider");
const viewportPair = el<HTMLElement>("viewport-pair");
const inspector = el<HTMLElement>("inspector");
const activeViewLabel = el<HTMLElement>("active-view-label");
const compareSelectedLabel = el<HTMLElement>("compare-selected-label");
const compareViewport = el<HTMLElement>("compare-viewport");
const compareCanvas = el<HTMLCanvasElement>("compare-canvas");
const compareLink = el<HTMLInputElement>("compare-link");
const compareCopy = el<HTMLButtonElement>("compare-copy");
const bColorPhase = el<HTMLInputElement>("b-color-phase");

const orbitToggle = el<HTMLInputElement>("orbit-toggle");
const clearOrbitBtn = el<HTMLButtonElement>("clear-orbit");
const orbitHint = el<HTMLParagraphElement>("orbit-hint");
const orbitCard = el<HTMLDivElement>("orbit-card");
const orbitStart = el<HTMLElement>("orbit-start");
const orbitState = el<HTMLElement>("orbit-state");
const orbitSteps = el<HTMLElement>("orbit-steps");
const orbitFinal = el<HTMLElement>("orbit-final");
const orbitRange = el<HTMLElement>("orbit-range");
const orbitDelta = el<HTMLElement>("orbit-delta");
const orbitPattern = el<HTMLElement>("orbit-pattern");
const orbitTableBody = el<HTMLTableSectionElement>("orbit-table-body");
const orbitExport = el<HTMLButtonElement>("orbit-export");
const orbitExportText = el<HTMLTextAreaElement>("orbit-export-text");
const orbitExportStatus = el<HTMLParagraphElement>("orbit-export-status");

const zoomInBtn = el<HTMLButtonElement>("zoom-in");
const zoomOutBtn = el<HTMLButtonElement>("zoom-out");
const resetViewBtn = el<HTMLButtonElement>("reset-view");
const exportPngBtn = el<HTMLButtonElement>("export-png");
const exportResSelect = document.getElementById("export-res-select") as HTMLSelectElement | null;
function computeExportWidth(viewWidth: number): number {
  const mode = exportResSelect?.value ?? "auto";
  if (mode === "3840") return 3840;
  if (mode === "5120") return 5120;
  if (mode === "7680") return 7680;
  return Math.min(3840, Math.max(1280, Math.floor(viewWidth * 2)));
}

const soundBtn = document.getElementById("sound-btn") as HTMLButtonElement | null;
const dropOverlay = document.getElementById("drop-overlay") as HTMLElement | null;
const periodBadge = document.getElementById("period-badge") as HTMLElement | null;
const findCriticalBtn = document.getElementById("find-critical-btn") as HTMLButtonElement | null;
const criticalPointsList = document.getElementById("critical-points-list") as HTMLElement | null;
const compositorToggle = document.getElementById("compositor-toggle") as HTMLInputElement | null;
const compositorLayersEl = document.getElementById("compositor-layers") as HTMLElement | null;
const compositorResetBtn = document.getElementById("compositor-reset") as HTMLButtonElement | null;
const butterflyToggle = document.getElementById("butterfly-toggle") as HTMLInputElement | null;
const butterflyControls = document.getElementById("butterfly-controls") as HTMLElement | null;
const butterflyEpsSelect = document.getElementById("butterfly-eps") as HTMLSelectElement | null;
const sonifyToggle = document.getElementById("sonify-toggle") as HTMLInputElement | null;
const sonifyControls = document.getElementById("sonify-controls") as HTMLElement | null;
const sonifyVolume = document.getElementById("sonify-volume") as HTMLInputElement | null;
const sonifyVolVal = document.getElementById("sonify-vol-val") as HTMLElement | null;
const orbitLyapRow = document.getElementById("orbit-lyap-row") as HTMLElement | null;
const orbitLyapunov = document.getElementById("orbit-lyapunov") as HTMLElement | null;
const orbitDivRow = document.getElementById("orbit-div-row") as HTMLElement | null;
const orbitDiverge = document.getElementById("orbit-diverge") as HTMLElement | null;
const divergenceChart = document.getElementById("divergence-chart") as HTMLCanvasElement | null;
const importPngBtn = document.getElementById("import-png-btn") as HTMLButtonElement | null;
const importPngFile = document.getElementById("import-png-file") as HTMLInputElement | null;
const recipeStatus = document.getElementById("recipe-status") as HTMLElement | null;

const sonifier = new OrbitSonifier();
let deepZoomApi: { openDeepView: (v: import("./deep-math").DeepView) => void } | null = null;
let lastSecondaryOrbit: OrbitResult | null = null;
let butterflyEnabled = false;
let compositorEnabled = false;
let layerStack: ColorLayer[] = createDefaultColorLayers("smooth", "flat", false);

let viewportWidth = 800;
let viewportHeight = 600;
let baseScale = 3.4 / 800;

let compiledFormula: CompiledFormula | null = compileFormula("z^2 + c");

const state: RenderParams = {
  preset: "mandelbrot",
  formula: "z^2 + c",
  customSeedMode: "auto",
  customZ0Re: -1,
  customZ0Im: 0,
  juliaRe: -0.745,
  juliaIm: 0.186,
  maxIter: 256,
  bailoutRadius: 4,
  outcolorMode: "smooth",
  interiorMode: "flat",
  reliefShading: false,
  supersample: 1,
  paramA: 1,
  paramB: 0,
  paramP: 0.5,
  flipIm: false,
  palette: "cobalt",
  view: {
    centerRe: -0.5,
    centerIm: 0,
    scale: baseScale,
  },
};

function syncFormulaParamsUi(p: RenderParams): void {
  const showP = p.preset === "phoenix" || p.preset === "custom";
  const showAB = p.preset === "custom";
  formulaParamsGroup.hidden = !showP && !showAB;
  paramPRow.hidden = !showP;
  paramARow.hidden = !showAB;
  paramBRow.hidden = !showAB;
  const fp = getFormulaParams(p);
  paramPNum.value = String(fp.p);
  paramPRange.value = String(Math.max(-2, Math.min(2, fp.p)));
  paramANum.value = String(fp.a);
  paramARange.value = String(Math.max(-4, Math.min(4, fp.a)));
  paramBNum.value = String(fp.b);
  paramBRange.value = String(Math.max(-4, Math.min(4, fp.b)));
}

const LAYER_MODE_OPTIONS: Array<[ColorLayerMode, string]> = [
  ["smooth", "Smooth (mu)"],
  ["bands", "Bands"],
  ["binary", "Binary"],
  ["distance", "Distance Est."],
  ["angle", "Escape Angle"],
  ["root-basin", "Newton Roots"],
  ["domain", "Domain f(z)"],
  ["trap-min", "Trap Min"],
  ["trap-max", "Trap Max"],
  ["trap-mean", "Trap Mean"],
  ["interior-lyapunov", "Int: Lyapunov"],
  ["interior-curvature", "Int: Curvature"],
  ["interior-stripe", "Int: Stripe"],
  ["relief", "3D Relief"],
];
const LAYER_BLENDS: ColorLayerBlend[] = ["normal", "screen", "multiply", "overlay"];

function syncLayerStackToState(): void {
  state.layers = compositorEnabled ? layerStack.map((l) => ({ ...l })) : undefined;
  if (compositorToggle) compositorToggle.checked = compositorEnabled;
}

function renderCompositorUi(): void {
  if (!compositorLayersEl) return;
  compositorLayersEl.replaceChildren();
  layerStack.forEach((layer) => {
    const row = document.createElement("div");
    row.className = "layer-row";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = layer.enabled;
    cb.title = "Enable layer";
    cb.addEventListener("change", () => {
      layer.enabled = cb.checked;
      syncLayerStackToState();
      syncHash();
      scheduleRender(false);
    });
    const modeSel = document.createElement("select");
    for (const [val, label] of LAYER_MODE_OPTIONS) {
      modeSel.add(new Option(label, val, false, layer.mode === val));
    }
    modeSel.addEventListener("change", () => {
      layer.mode = modeSel.value as ColorLayerMode;
      syncLayerStackToState();
      syncHash();
      scheduleRender(false);
    });
    const blendSel = document.createElement("select");
    for (const b of LAYER_BLENDS) {
      blendSel.add(new Option(b, b, false, layer.blend === b));
    }
    blendSel.addEventListener("change", () => {
      layer.blend = blendSel.value as ColorLayerBlend;
      syncLayerStackToState();
      syncHash();
      recolorOnly();
    });
    const opRange = document.createElement("input");
    opRange.type = "range";
    opRange.className = "layer-opacity";
    opRange.min = "0";
    opRange.max = "1";
    opRange.step = "0.02";
    opRange.value = String(layer.opacity);
    opRange.addEventListener("input", () => {
      layer.opacity = Number(opRange.value);
      syncLayerStackToState();
      syncHash();
      recolorOnly();
    });
    row.append(cb, modeSel, blendSel, opRange);
    compositorLayersEl.append(row);
  });
}

let compareState: RenderParams | null = null;
let compareFormula: CompiledFormula | null = null;
let compareTimer: number | null = null;
let compareFrame: number | null = null;
let compareFromB = false;
let compareColorPhase = 0;
let dividerDragging = false;
let activeView: "A" | "B" = "A";
const compareOffscreen = document.createElement("canvas");
const compareOffscreenCtx = compareOffscreen.getContext("2d")!;

function renderComparison(interactive = false): void {
  if (!compareState || !compareToggle.checked) return;
  const rect = compareViewport.getBoundingClientRect();
  const fullWidth = Math.max(1, Math.floor(rect.width));
  const fullHeight = Math.max(1, Math.floor(rect.height));
  const factor = interactive ? 0.36 : 1;
  const w = Math.max(1, Math.floor(fullWidth * factor));
  const h = Math.max(1, Math.floor(fullHeight * factor));
  const params = { ...compareState, view: { ...compareState.view, scale: compareState.view.scale / factor } };
  const field = renderEscapeField(w, h, params, compareFormula, true);
  compareOffscreen.width = w; compareOffscreen.height = h;
  compareOffscreenCtx.putImageData(
    colorizeEscapeField(
      field,
      compareState.palette,
      compareState.outcolorMode,
      compareColorPhase,
      compareState.interiorMode ?? "flat",
      Boolean(compareState.reliefShading),
    ),
    0,
    0,
  );
  if (compareCanvas.width !== fullWidth || compareCanvas.height !== fullHeight) { compareCanvas.width = fullWidth; compareCanvas.height = fullHeight; }
  compareCanvas.getContext("2d")!.drawImage(compareOffscreen, 0, 0, fullWidth, fullHeight);
  if (activeView === "B") syncHud();

}
function scheduleComparison(interactive = false): void {
  if (!compareToggle.checked || !compareState) return;
  if (compareLink.checked && !compareFromB) compareState.view = { ...state.view };
  if (compareTimer !== null) window.clearTimeout(compareTimer);
  if (compareFrame !== null) cancelAnimationFrame(compareFrame);
  if (interactive) {
    compareFrame = requestAnimationFrame(() => { compareFrame = null; renderComparison(true); });
    compareTimer = window.setTimeout(() => { compareTimer = null; renderComparison(false); }, 180);
  } else {
    compareFrame = requestAnimationFrame(() => { compareFrame = null; renderComparison(false); });
  }
}
function copyToComparison(): void {
  compareState = { ...state, view: { ...state.view } };
  compareFormula = compiledFormula;
  compareColorPhase = colorPhase;
  scheduleComparison();
}

function syncSelectedInspector(): void {
  const p = activeView === "B" && compareState ? compareState : state;
  inspector.classList.toggle("editing-b", activeView === "B");
  activeViewLabel.textContent = `Editing view ${activeView}${activeView === "B" ? " · A-only tools hidden" : ""}`;
  compareSelectedLabel.textContent = activeView === "B" ? "View B selected" : "Click to select B";
  viewport.classList.toggle("selected-view", compareToggle.checked && activeView === "A");
  compareViewport.classList.toggle("selected-view", compareToggle.checked && activeView === "B");
  presetSelect.value = p.preset; customSeedControls.hidden = p.preset !== "custom"; juliaGroup.hidden = p.preset !== "julia";
  formulaInput.value = formulaForPreset(p.preset, p.formula); formulaError.hidden = true; formulaError.textContent = "";
  seedSelect.value = p.customSeedMode; customZ0Group.hidden = p.customSeedMode !== "custom";
  customZ0ReInput.value = String(p.customZ0Re); customZ0ImInput.value = String(p.customZ0Im);
  juliaReInput.value = String(p.juliaRe); juliaImInput.value = String(p.juliaIm);
  juliaPresetSelect.value = JULIA_PRESETS.find(j => j.re === p.juliaRe && j.im === p.juliaIm)?.id ?? "";
  maxIterNum.value = String(p.maxIter); maxIterRange.value = String(Math.min(2048, p.maxIter));
  bailoutNum.value = String(p.bailoutRadius); bailoutRange.value = String(Math.min(50, p.bailoutRadius));
  outcolorSelect.value = p.outcolorMode; paletteSelect.value = p.palette;
  interiorSelect.value = p.interiorMode ?? "flat";
  reliefToggle.checked = Boolean(p.reliefShading);
  supersampleSelect.value = String(p.supersample ?? 1);
  syncFormulaParamsUi(p);
  palettePreview.style.background = paletteToCssGradient(getPalette(p.palette));
  paletteEditor.hidden = p.palette !== "custom"; if (p.palette === "custom" && activeView === "A") renderPaletteEditor();
  flipImToggle.checked = p.flipIm; bColorPhase.value = String(compareColorPhase);
  if (activeView === "A") syncSeedNote();
  else { seedNote.hidden = true; seedNote.textContent = ""; }
  syncHud();
}
function selectView(view: "A" | "B"): void {
  if (view === "B" && (!compareToggle.checked || !compareState)) return;
  if (view === activeView) return;
  activeView = view;
  syncSelectedInspector();
}
function redrawSelectedB(interactive = false, syncView = false): void {
  if (!compareState) return;
  if (syncView && compareLink.checked) {
    state.view = { ...compareState.view };
    compareFromB = true; scheduleRender(interactive); compareFromB = false;
  }
  compareFromB = true; scheduleComparison(interactive); compareFromB = false;
}
function applyBFormula(): void {
  if (!compareState) return;
  try {
    const preset = detectPresetFormula(formulaInput.value);
    if (preset) {
      compareState.preset = preset;
    } else {
      const formula = compileFormula(formulaInput.value);
      compareFormula = formula; compareState.formula = formula.source; compareState.preset = "custom";
    }
    presetSelect.value = compareState.preset;
    customSeedControls.hidden = compareState.preset !== "custom";
    juliaGroup.hidden = compareState.preset !== "julia";
    formulaError.hidden = true; formulaError.textContent = "";
    redrawSelectedB(false);
  } catch (error) {
    formulaError.textContent = error instanceof Error ? error.message : "Invalid formula";
    formulaError.hidden = false;
  }
}
function wireSelectedInspector(): void {
  let formulaTimer: number | null = null;
  const handled = new Set(["preset-select", "outcolor-select", "interior-select", "relief-toggle", "supersample-select", "palette-select", "apply-formula", "formula-input", "seed-select", "custom-z0-re", "custom-z0-im", "julia-preset-select", "julia-re", "julia-im", "param-p-range", "param-p-num", "param-a-range", "param-a-num", "param-b-range", "param-b-num", "max-iter-range", "max-iter-num", "bailout-range", "bailout-num", "flip-im-toggle", "zoom-in", "zoom-out", "reset-view", "export-png"]);
  for (const type of ["input", "change", "click", "keydown"] as const) inspector.addEventListener(type, (event: Event) => {
    if (activeView !== "B" || !compareState) return;
    const target = event.target as HTMLInputElement;
    if (!handled.has(target.id)) return;
    // Do not swallow pointer clicks on editable controls or non-Enter keystrokes.
    if (type === "click" && !["apply-formula", "zoom-in", "zoom-out", "reset-view", "export-png"].includes(target.id)) return;
    if (type === "keydown" && !(target.id === "formula-input" && (event as KeyboardEvent).key === "Enter")) return;
    event.stopImmediatePropagation();
    const p = compareState;
    if (type === "click" && ["zoom-in", "zoom-out", "reset-view", "export-png"].includes(target.id)) {
      if (target.id === "export-png") {
        const width = computeExportWidth(compareViewport.clientWidth);
        const height = Math.max(1, Math.floor(width * compareViewport.clientHeight / Math.max(compareViewport.clientWidth, 1)));
        const params = { ...p, view: { ...p.view, scale: p.view.scale * compareViewport.clientWidth / width } };
        const img = renderSupersampledImageData(width, height, params, compareFormula, compareColorPhase, true);
        const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
        canvas.getContext("2d")!.putImageData(img, 0, 0);
        const link = document.createElement("a"); link.download = `dynamiq-view-b-${p.preset}.png`; link.href = canvas.toDataURL("image/png"); link.click();
      } else {
        if (target.id === "reset-view") {
          const meta = PRESET_META[p.preset]; p.view = { centerRe: meta.defaultCenter.re, centerIm: meta.defaultCenter.im, scale: meta.defaultSpan / Math.max(compareViewport.clientWidth, 1) }; p.flipIm = meta.defaultFlipIm; flipImToggle.checked = p.flipIm;
        } else p.view.scale = scaleBy(p.view.scale, target.id === "zoom-in" ? 0.5 : 2);
        redrawSelectedB(false, true);
      }
      return;
    }
    if (target.id === "formula-input") {
      if (type === "keydown") { event.preventDefault(); if (formulaTimer !== null) clearTimeout(formulaTimer); applyBFormula(); }
      else if (type === "input") { if (formulaTimer !== null) clearTimeout(formulaTimer); formulaTimer = window.setTimeout(() => { formulaTimer = null; if (activeView === "B") applyBFormula(); }, 300); }
      return;
    }
    if (target.id === "apply-formula" && type === "click") { if (formulaTimer !== null) clearTimeout(formulaTimer); applyBFormula(); return; }
    if (target.id === "preset-select" && type === "change") {
      p.preset = presetSelect.value as PresetId;
      syncSelectedInspector(); redrawSelectedB(false); return;
    }
    if (target.id === "outcolor-select" && type === "change") p.outcolorMode = outcolorSelect.value as OutcolorMode;
    else if (target.id === "interior-select" && type === "change") p.interiorMode = interiorSelect.value as InteriorMode;
    else if (target.id === "relief-toggle" && type === "change") p.reliefShading = reliefToggle.checked;
    else if (target.id === "supersample-select" && type === "change") p.supersample = Number(supersampleSelect.value) as SupersampleLevel;
    else if (target.id === "palette-select" && type === "change") { p.palette = paletteSelect.value as PaletteId; palettePreview.style.background = paletteToCssGradient(getPalette(p.palette)); }
    else if (target.id === "seed-select" && type === "change") { p.customSeedMode = seedSelect.value as CustomSeedMode; customZ0Group.hidden = p.customSeedMode !== "custom"; }
    else if ((target.id === "custom-z0-re" || target.id === "custom-z0-im") && (type === "input" || type === "change")) {
      if (!customZ0ReInput.value.trim() || !customZ0ImInput.value.trim()) return;
      const re = Number(customZ0ReInput.value), im = Number(customZ0ImInput.value); if (!Number.isFinite(re) || !Number.isFinite(im)) return; p.customZ0Re = re; p.customZ0Im = im;
    } else if (target.id === "julia-preset-select" && type === "change") {
      const j = JULIA_PRESETS.find(x => x.id === juliaPresetSelect.value); if (!j) return;
      p.juliaRe = j.re; p.juliaIm = j.im; juliaReInput.value = String(j.re); juliaImInput.value = String(j.im);
    } else if ((target.id === "julia-re" || target.id === "julia-im") && type === "input") {
      if (!juliaReInput.value.trim() || !juliaImInput.value.trim()) return;
      const re = Number(juliaReInput.value), im = Number(juliaImInput.value); if (!Number.isFinite(re) || !Number.isFinite(im)) return; p.juliaRe = re; p.juliaIm = im;
      juliaPresetSelect.value = JULIA_PRESETS.find(j => j.re === re && j.im === im)?.id ?? "";
    } else if ((target.id === "param-p-range" && type === "input") || (target.id === "param-p-num" && type === "change")) {
      const n = Number(target.value); if (!Number.isFinite(n)) return; p.paramP = Math.max(-4, Math.min(4, n)); syncFormulaParamsUi(p);
    } else if ((target.id === "param-a-range" && type === "input") || (target.id === "param-a-num" && type === "change")) {
      const n = Number(target.value); if (!Number.isFinite(n)) return; p.paramA = Math.max(-10, Math.min(10, n)); syncFormulaParamsUi(p);
    } else if ((target.id === "param-b-range" && type === "input") || (target.id === "param-b-num" && type === "change")) {
      const n = Number(target.value); if (!Number.isFinite(n)) return; p.paramB = Math.max(-10, Math.min(10, n)); syncFormulaParamsUi(p);
    } else if ((target.id === "max-iter-range" && type === "input") || (target.id === "max-iter-num" && type === "change")) {
      const n = Number(target.value); if (!Number.isFinite(n)) return; p.maxIter = Math.max(16, Math.min(10000, Math.round(n))); maxIterNum.value = String(p.maxIter); maxIterRange.value = String(Math.min(2048, p.maxIter));
    } else if ((target.id === "bailout-range" && type === "input") || (target.id === "bailout-num" && type === "change")) {
      const n = Number(target.value); if (!Number.isFinite(n)) return; p.bailoutRadius = Math.max(2, Math.min(100, n)); bailoutNum.value = String(p.bailoutRadius); bailoutRange.value = String(Math.min(50, p.bailoutRadius));
    } else if (target.id === "flip-im-toggle" && type === "change") p.flipIm = flipImToggle.checked;
    else return;
    redrawSelectedB(type === "input");
  }, true);
}

let navMode: NavMode = "pan";
let cycling = false;
let cycleSpeed = 0.12;
let colorPhase = 0;

let autopilotActive = false;
let autopilotTarget: ComplexPoint | null = null;
let autopilotDir = 1; // 1 = zoom in, -1 = zoom out when hitting f64 precision limit

let zoomHoldDir = 0; // 1 = zoom in, -1 = zoom out in XaoS Zoom mode
let cursorScreenX = 400;
let cursorScreenY = 300;
let cursorComplexPt: ComplexPoint = { re: -0.5, im: 0 };

let orbitEnabled = false;
let pinnedPoint: ComplexPoint | null = null;
let lastOrbitPoint: ComplexPoint | null = null;
let lastOrbitResult: OrbitResult | null = null;
let orbitRequestToken = 0;

let isDragging = false;
let dragMoved = false;
let dragLastX = 0;
let dragLastY = 0;

let cachedField: EscapeField | null = null;
let cachedDisplayView: ViewState | null = null;
let customLandmarks: Bookmark[] = [];
let lastScannedFormula: string | null = null;
let isFullscreenMode = false;
let panelCollapsedBeforeFullscreen = false;
let renderTimer: number | null = null;
let rafPending = false;
let previewOnly = false;
let animRaf: number | null = null;
let lastAnimTime = 0;

const offscreen = document.createElement("canvas");
const offscreenCtx = offscreen.getContext("2d")!;

let savedViews: SavedView[] = [];
let hashSyncTimer: number | null = null;

function loadSavedViews(): void {
  savedViews = loadSavedViewsFromStorage();
}

function persistSavedViews(): void {
  persistSavedViewsToStorage(savedViews);
}

function encodeStateToHash(): string {
  return encodeRenderStateToHash(state, viewportWidth, colorPhase);
}

function syncHash(): void {
  if (hashSyncTimer !== null) return;
  hashSyncTimer = window.setTimeout(() => {
    hashSyncTimer = null;
    try {
      history.replaceState(null, "", encodeStateToHash());
    } catch {
      // Ignore (e.g. file:// or sandboxed iframe)
    }
  }, 250);
}

function applyHashToState(): boolean {
  const decoded = decodeHashIntoState(window.location.hash, state, viewportWidth);
  if (!decoded.applied) return false;
  if (decoded.formula) {
    try {
      compiledFormula = compileFormula(decoded.formula);
      state.formula = compiledFormula.source;
      formulaInput.value = compiledFormula.source;
    } catch {
      // Keep default formula on invalid hash formula
    }
  }
  if (decoded.customPaletteUpdated) {
    clearPaletteCache();
    invalidateGpuPaletteCache();
  }
  if (decoded.colorPhase !== undefined) {
    colorPhase = decoded.colorPhase;
  }
  return true;
}

function snapshotCurrentView(name: string): SavedView {
  return createSavedViewSnapshot(name, state, viewportWidth, colorPhase);
}

function applySavedView(sv: SavedView): void {
  setAutopilot(false);
  state.preset = sv.preset;
  presetSelect.value = sv.preset;
  customSeedControls.hidden = sv.preset !== "custom";
  juliaGroup.hidden = sv.preset !== "julia";
  if (sv.preset === "custom") {
    try {
      compiledFormula = compileFormula(sv.formula);
      state.formula = compiledFormula.source;
      formulaInput.value = compiledFormula.source;
    } catch {
      // Keep current formula
    }
  }
  formulaInput.value = formulaForPreset(sv.preset, state.formula);
  state.customSeedMode = sv.customSeedMode;
  seedSelect.value = sv.customSeedMode;
  customZ0Group.hidden = sv.customSeedMode !== "custom";
  state.customZ0Re = sv.customZ0Re;
  state.customZ0Im = sv.customZ0Im;
  customZ0ReInput.value = String(sv.customZ0Re);
  customZ0ImInput.value = String(sv.customZ0Im);
  state.juliaRe = sv.juliaRe;
  state.juliaIm = sv.juliaIm;
  juliaReInput.value = String(sv.juliaRe);
  juliaImInput.value = String(sv.juliaIm);
  state.maxIter = sv.maxIter;
  maxIterNum.value = String(sv.maxIter);
  maxIterRange.value = String(Math.min(2048, sv.maxIter));
  state.bailoutRadius = sv.bailoutRadius;
  bailoutNum.value = String(sv.bailoutRadius);
  bailoutRange.value = String(Math.min(50, sv.bailoutRadius));
  colorPhase = Number.isFinite(sv.colorPhase) ? sv.colorPhase! : 0;
  state.outcolorMode = sv.outcolorMode;
  outcolorSelect.value = sv.outcolorMode;
  state.interiorMode = sv.interiorMode ?? "flat";
  interiorSelect.value = state.interiorMode;
  state.reliefShading = Boolean(sv.reliefShading);
  reliefToggle.checked = state.reliefShading;
  if (sv.layers && sv.layers.length > 0) {
    layerStack = sv.layers.map((l) => ({ ...l }));
    compositorEnabled = true;
    state.layers = layerStack.map((l) => ({ ...l }));
  } else {
    compositorEnabled = false;
    state.layers = undefined;
  }
  syncLayerStackToState();
  renderCompositorUi();
  state.supersample = sv.supersample ?? 1;
  supersampleSelect.value = String(state.supersample);
  state.paramA = sv.paramA ?? 1;
  state.paramB = sv.paramB ?? 0;
  state.paramP = sv.paramP ?? 0.5;
  syncFormulaParamsUi(state);
  state.flipIm = sv.flipIm;
  flipImToggle.checked = sv.flipIm;
  state.palette = sv.palette;
  if (sv.palette === "custom" && sv.customPalette) { try { setCustomPalette(validatePaletteJson(sv.customPalette)); clearPaletteCache(); buildPaletteControls(); } catch { /* invalid saved palette */ } }
  paletteSelect.value = sv.palette;
  palettePreview.style.background = paletteToCssGradient(getPalette(sv.palette));
  paletteEditor.hidden = sv.palette !== "custom";
  if (sv.palette === "custom") renderPaletteEditor();
  const meta = PRESET_META[sv.preset];
  baseScale =
    Math.max(
      meta.defaultSpan,
      ((meta.defaultSpan * viewportWidth) / Math.max(viewportHeight, 1)) * 0.72,
    ) / Math.max(viewportWidth, 1);
  state.view = {
    centerRe: sv.centerRe,
    centerIm: sv.centerIm,
    scale: sv.span / Math.max(viewportWidth, 1),
  };
  syncSeedNote();
  if (sv.preset === "custom") {
    runAutoLandmarks(false);
  } else {
    renderBookmarks();
  }
  syncHash();
  scheduleRender(false);
  if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
    void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
  }
}

function renderSavedViews(): void {
  savedListEl.innerHTML = "";
  if (savedViews.length === 0) {
    savedHint.hidden = false;
    savedHint.textContent = "No saved views yet. Name the current view and press Save.";
    return;
  }
  savedHint.hidden = true;
  savedHint.textContent = "";
  for (const sv of savedViews) {
    const row = document.createElement("div");
    row.className = "saved-item";
    const name = document.createElement("span");
    name.className = "saved-name";
    name.textContent = sv.name;
    name.title = `${PRESET_META[sv.preset].label} · ${formatComplex(sv.centerRe, sv.centerIm, 4)}`;
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "btn-secondary";
    jump.textContent = "Go";
    jump.addEventListener("click", () => applySavedView(sv));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-secondary";
    del.textContent = "✕";
    del.title = "Delete saved view";
    del.addEventListener("click", () => {
      savedViews = savedViews.filter((v) => v.id !== sv.id);
      persistSavedViews();
      renderSavedViews();
    });
    row.append(name, jump, del);
    savedListEl.append(row);
  }
}

function yAxisSign(): number {
  return state.flipIm ? 1 : -1;
}

function formatComplex(re: number, im: number, digits = 6): string {
  const sign = im >= 0 ? "+" : "-";
  return `${re.toFixed(digits)} ${sign} ${Math.abs(im).toFixed(digits)}i`;
}

function formatZoom(view: ViewState): string {
  const z = baseScale / view.scale;
  if (z >= 10000) return `${z.toExponential(2)}×`;
  if (z >= 100) return `${z.toFixed(0)}×`;
  return `${z.toFixed(2)}×`;
}

function screenToComplex(x: number, y: number): ComplexPoint {
  return {
    re: state.view.centerRe + (x - viewportWidth * 0.5) * state.view.scale,
    im: state.view.centerIm + yAxisSign() * (y - viewportHeight * 0.5) * state.view.scale,
  };
}

function complexToScreen(pt: ComplexPoint): [number, number] {
  return [
    viewportWidth * 0.5 + (pt.re - state.view.centerRe) / state.view.scale,
    viewportHeight * 0.5 + yAxisSign() * (pt.im - state.view.centerIm) / state.view.scale,
  ];
}

function resetViewForPreset(preset: PresetId, syncFlip = true): void {
  const meta = PRESET_META[preset];
  if (syncFlip) {
    state.flipIm = meta.defaultFlipIm;
    flipImToggle.checked = state.flipIm;
  }
  const aspectSpan = Math.max(
    meta.defaultSpan,
    ((meta.defaultSpan * viewportWidth) / Math.max(viewportHeight, 1)) * 0.72,
  );
  baseScale = aspectSpan / Math.max(viewportWidth, 1);
  state.view = {
    centerRe: meta.defaultCenter.re,
    centerIm: meta.defaultCenter.im,
    scale: baseScale,
  };
}

function syncHud(): void {
  const meta = PRESET_META[state.preset];
  hudFormula.textContent =
    state.preset === "custom" ? state.formula : meta.formulaDisplay;
  zoomReadout.textContent = formatZoom(state.view);
  precisionWarningA.hidden = !precisionLimited(state.view);
  precisionWarningB.hidden = !compareState || !precisionLimited(compareState.view);
  const flipNote = state.flipIm ? " · −Im↑" : "";
  if (activeView === "B" && compareState) {
    const b = compareState; viewCoords.textContent = `B center (${b.view.centerRe.toFixed(5)}, ${b.view.centerIm.toFixed(5)})${b.flipIm ? " · −Im↑" : ""}`;
  } else viewCoords.textContent = `center (${state.view.centerRe.toFixed(5)}, ${state.view.centerIm.toFixed(5)})${flipNote}`;
}

/**
 * XaoS-inspired instant frame reprojection: transforms the previous rendered buffer
 * onto the main canvas immediately so zoom/pan motion has zero blank frames before refinement.
 */
function reprojectPreviousFrame(): void {
  if (!cachedField || !cachedDisplayView || cachedField.flipIm !== state.flipIm) return;
  const prev = cachedDisplayView;
  const curr = state.view;
  const ySign = yAxisSign();
  const ratio = prev.scale / curr.scale;
  if (!Number.isFinite(ratio) || ratio < 0.05 || ratio > 20) return;

  const tlRe = prev.centerRe - viewportWidth * 0.5 * prev.scale;
  const tlIm = prev.centerIm - ySign * viewportHeight * 0.5 * prev.scale;
  const destX = viewportWidth * 0.5 + (tlRe - curr.centerRe) / curr.scale;
  const destY = viewportHeight * 0.5 + ySign * (tlIm - curr.centerIm) / curr.scale;
  const dprX = fractalCanvas.width / Math.max(viewportWidth, 1);
  const dprY = fractalCanvas.height / Math.max(viewportHeight, 1);

  fractalCtx.save();
  fractalCtx.fillStyle = "#080c14";
  fractalCtx.fillRect(0, 0, fractalCanvas.width, fractalCanvas.height);
  fractalCtx.imageSmoothingEnabled = true;
  fractalCtx.drawImage(
    offscreen,
    destX * dprX,
    destY * dprY,
    viewportWidth * ratio * dprX,
    viewportHeight * ratio * dprY,
  );
  fractalCtx.restore();
}

function paintImageData(img: ImageData): void {
  if (offscreen.width !== img.width || offscreen.height !== img.height) {
    offscreen.width = img.width;
    offscreen.height = img.height;
  }
  offscreenCtx.putImageData(img, 0, 0);
  fractalCtx.imageSmoothingEnabled = true;
  fractalCtx.clearRect(0, 0, fractalCanvas.width, fractalCanvas.height);
  fractalCtx.drawImage(offscreen, 0, 0, fractalCanvas.width, fractalCanvas.height);
}

function paintField(field: EscapeField): void {
  paintImageData(
    colorizeEscapeField(
      field,
      state.palette,
      state.outcolorMode,
      colorPhase,
      state.interiorMode ?? "flat",
      Boolean(state.reliefShading),
      state.layers,
    ),
  );
}

let cachedRenderedByGpu = false;

function recolorOnly(): void {
  if (cachedRenderedByGpu && renderBackend.value === "gpu" && !autopilotActive) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.floor(viewportWidth * dpr));
    const h = Math.max(1, Math.floor(viewportHeight * dpr));
    const scaledView: ViewState = {
      centerRe: state.view.centerRe,
      centerIm: state.view.centerIm,
      scale: state.view.scale / dpr,
    };
    if (renderGpuToCanvas(fractalCtx, fractalCanvas.width, fractalCanvas.height, w, h, { ...state, view: scaledView }, colorPhase)) {
      return;
    }
  }
  if (!cachedField) {
    scheduleRender(false);
    return;
  }
  paintField(cachedField);
}

let renderGeneration = 0;
let cachedFieldIsNative = false;
async function computeAndDraw(resolutionFactor: number): Promise<void> {
  const w = Math.max(1, Math.floor(viewportWidth * resolutionFactor));
  const h = Math.max(1, Math.floor(viewportHeight * resolutionFactor));
  const scaledView: ViewState = {
    centerRe: state.view.centerRe,
    centerIm: state.view.centerIm,
    scale: state.view.scale / resolutionFactor,
  };

  const generation = ++renderGeneration;
  const params = { ...state, view: scaledView };
  const displayView = { ...state.view };
  if (renderBackend.value === "gpu" && !autopilotActive) {
    if (renderGpuToCanvas(fractalCtx, fractalCanvas.width, fractalCanvas.height, w, h, params, colorPhase)) {
      cachedRenderedByGpu = true;
      cachedFieldIsNative = true;
      cachedDisplayView = displayView;
      backendBadge.textContent = "GPU · fp64-em";
      if (lastOrbitResult && orbitEnabled) {
        drawOrbitOverlay(lastOrbitResult);
      }
      return;
    }
  }
  cachedRenderedByGpu = false;
  const ss = params.supersample ?? 1;
  if (resolutionFactor >= 1 && ss > 1) {
    const img = await renderSupersampledOffthread(w, h, params, compiledFormula, colorPhase, true);
    if (generation !== renderGeneration) return;
    cachedFieldIsNative = false;
    cachedField = null;
    cachedDisplayView = displayView;
    backendBadge.textContent = `Web · ${ss}×${ss} AA`;
    paintImageData(img);
    if (lastOrbitResult && orbitEnabled) {
      drawOrbitOverlay(lastOrbitResult);
    }
    return;
  }
  const nativeSupported = isTauriRuntime() && resolutionFactor >= 1 &&
    ["mandelbrot", "julia", "burning_ship", "tricorn", "multibrot3"].includes(params.preset) &&
    ["smooth", "bands", "binary"].includes(params.outcolorMode) &&
    (!params.interiorMode || params.interiorMode === "flat") &&
    !params.reliefShading &&
    !(params.layers && params.layers.some((l) => l.enabled));
  const native = nativeSupported && renderBackend.value !== "web" ? await renderNativeField(w, h, params) : null;
  if (generation !== renderGeneration) return;
  let field: EscapeField;
  if (native) {
    field = native;
  } else if (resolutionFactor >= 1 && typeof Worker !== "undefined") {
    field = await renderFieldOffthread(w, h, params, compiledFormula, true);
    if (generation !== renderGeneration) return;
  } else {
    field = renderEscapeField(w, h, params, compiledFormula, true);
  }
  cachedFieldIsNative = native !== null;
  cachedField = field;
  cachedDisplayView = displayView;
  backendBadge.textContent = native ? "Rust render · f64" : "Web render · f64";
  paintField(cachedField);
  if (lastOrbitResult && orbitEnabled) {
    drawOrbitOverlay(lastOrbitResult);
  }
}

function scheduleRender(interactive = false): void {
  if (window.parent !== window) {
    const host = window.parent as Window & { workspaceNavigationChanged?: (id: string, view: ViewState) => void };
    const id = new URLSearchParams(window.location.search).get("workspace-area");
    if (id) host.workspaceNavigationChanged?.(id, { ...state.view });
  }
  renderGeneration++;
  scheduleComparison(interactive);
  syncHash();
  syncHud();
  if (interactive && !cachedRenderedByGpu) {
    reprojectPreviousFrame();
  }
  if (renderTimer !== null) {
    window.clearTimeout(renderTimer);
    renderTimer = null;
  }
  previewOnly = interactive;

  if (!rafPending) {
    rafPending = true;
    window.requestAnimationFrame(() => {
      rafPending = false;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const factor = previewOnly ? 0.36 : dpr;
      void computeAndDraw(factor);
    });
  }

  if (interactive) {
    renderTimer = window.setTimeout(() => {
      renderTimer = null;
      previewOnly = false;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      void computeAndDraw(dpr);
    }, 115);
  }
}

function drawOrbitOverlay(
  orbit: OrbitResult | null,
  ctx = orbitCtx,
  width = viewportWidth,
  height = viewportHeight,
  scaleDpr = true,
): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  renderOrbitOverlay({
    orbit,
    secondaryOrbit: butterflyEnabled ? lastSecondaryOrbit : null,
    ctx,
    isPrimaryCanvas: ctx === orbitCtx,
    width,
    height,
    dpr,
    scaleDpr,
    selectedPoint: lastOrbitPoint,
    complexToScreen,
  });
}

async function updateOrbitAt(point: ComplexPoint): Promise<void> {
  lastOrbitPoint = point;
  if (!orbitEnabled) return;

  const token = ++orbitRequestToken;
  const isJulia = state.preset === "julia";
  let z0: ComplexPoint;
  const fp = getFormulaParams(state);
  if (isJulia) {
    z0 = point;
  } else if (state.preset === "custom" && compiledFormula) {
    const seed = resolveCustomSeed(
      compiledFormula,
      state.customSeedMode,
      state.customZ0Re,
      state.customZ0Im,
      fp,
    );
    z0 = seed.useC ? point : { re: seed.z0Re, im: seed.z0Im };
  } else {
    z0 = state.preset === "newton" ? { re: 1, im: 0 } : { re: 0, im: 0 };
  }
  const c: ComplexPoint = isJulia ? { re: state.juliaRe, im: state.juliaIm } : point;

  const eps = Number(butterflyEpsSelect?.value ?? 1e-9);
  const dual = butterflyEnabled
    ? computeDualOrbit(
        state.preset,
        z0,
        c,
        eps,
        state.maxIter,
        state.bailoutRadius,
        compiledFormula,
        fp,
        isJulia,
      )
    : null;
  const result = dual ? dual.primary : await computeOrbit(
    state.preset,
    z0,
    c,
    state.maxIter,
    state.bailoutRadius,
    compiledFormula,
    fp,
  );
  if (token !== orbitRequestToken) return;

  lastOrbitResult = result;
  lastSecondaryOrbit = dual ? dual.perturbed : null;
  drawOrbitOverlay(result);

  orbitCard.hidden = false;
  orbitStart.textContent = formatComplex(point.re, point.im, 4);
  orbitState.textContent = result.escaped
    ? `Escaped (n = ${result.escapeIter})`
    : `Not escaped (≤ ${state.maxIter})`;
  orbitSteps.textContent = `${result.points.length - 1} · ${result.source}`;
  const stats = analyzeOrbit(result);
  const detectedPeriod =
    stats.apparentPeriod ??
    (!result.escaped
      ? detectCyclePeriod(state.preset, z0, c, state.maxIter, state.bailoutRadius, compiledFormula, fp)
      : null);
  if (periodBadge) {
    if (detectedPeriod !== null) {
      periodBadge.hidden = false;
      periodBadge.textContent = `p = ${detectedPeriod}`;
    } else {
      periodBadge.hidden = true;
    }
  }
  sonifier.updateFromOrbit(result, detectedPeriod);

  if (dual && orbitLyapRow && orbitLyapunov && orbitDivRow && orbitDiverge && divergenceChart) {
    orbitLyapRow.hidden = false;
    orbitDivRow.hidden = false;
    divergenceChart.hidden = false;
    orbitLyapunov.textContent = dual.lyapunovEstimate === null ? "—" : dual.lyapunovEstimate.toFixed(4);
    orbitDiverge.textContent = dual.divergenceIter === null ? "Coupled" : `step ${dual.divergenceIter}`;
    drawDivergenceChart(divergenceChart, dual);
  } else {
    if (orbitLyapRow) orbitLyapRow.hidden = true;
    if (orbitDivRow) orbitDivRow.hidden = true;
    if (divergenceChart) divergenceChart.hidden = true;
  }

  const format = (v: number | null) => v === null ? "—" : v.toPrecision(5);
  orbitFinal.textContent = format(stats.finalMagnitude);
  orbitRange.textContent = `${format(stats.minMagnitude)} / ${format(stats.maxMagnitude)}`;
  orbitDelta.textContent = format(stats.lastStep);
  orbitPattern.textContent = result.escaped ? "Escaped" : detectedPeriod === 1 ? "Possibly converging" : detectedPeriod ? `Possible period ${detectedPeriod}` : "No pattern detected";
  orbitTableBody.replaceChildren();
  for (const [i, p] of result.points.slice(0, 100).entries()) {
    const row = document.createElement("tr");
    for (const value of [String(i), format(Number.isFinite(p.re) ? p.re : null), format(Number.isFinite(p.im) ? p.im : null), format(Number.isFinite(p.re) && Number.isFinite(p.im) ? Math.hypot(p.re, p.im) : null)]) {
      const cell = document.createElement("td"); cell.textContent = value; row.append(cell);
    }
    orbitTableBody.append(row);
  }
  orbitExportText.hidden = true; orbitExportStatus.hidden = true;
}

function clearOrbitDisplay(): void {
  orbitRequestToken++;
  lastOrbitResult = null;
  lastSecondaryOrbit = null;
  if (periodBadge) periodBadge.hidden = true;
  orbitCtx.clearRect(0, 0, orbitCanvas.width, orbitCanvas.height);
  if (!pinnedPoint) {
    orbitCard.hidden = true;
  }
}

function zoomAt(screenX: number, screenY: number, factor: number, interactive = true): void {
  const before = screenToComplex(screenX, screenY);
  const nextScale = scaleBy(state.view.scale, factor);
  state.view.scale = nextScale;
  state.view.centerRe = before.re - (screenX - viewportWidth * 0.5) * nextScale;
  state.view.centerIm = before.im - yAxisSign() * (screenY - viewportHeight * 0.5) * nextScale;
  scheduleRender(interactive);
}

function ensureAnimationLoop(): void {
  if (animRaf !== null) return;
  if (!cycling && !autopilotActive && zoomHoldDir === 0) return;
  lastAnimTime = performance.now();
  animRaf = window.requestAnimationFrame(animationStep);
}

function animationStep(now: number): void {
  animRaf = null;
  const dt = Math.min(0.08, Math.max(0.001, (now - lastAnimTime) / 1000));
  lastAnimTime = now;

  let needsRender = false;
  let needsRecolor = false;

  if (cycling) {
    colorPhase = (((colorPhase + cycleSpeed * dt) % 1) + 1) % 1;
    needsRecolor = true;
  }

  if (zoomHoldDir !== 0) {
    const rate = zoomHoldDir > 0 ? Math.exp(-1.15 * dt) : Math.exp(1.15 * dt);
    const before = screenToComplex(cursorScreenX, cursorScreenY);
    const nextScale = scaleBy(state.view.scale, rate);
    state.view.scale = nextScale;
    state.view.centerRe = before.re - (cursorScreenX - viewportWidth * 0.5) * nextScale;
    state.view.centerIm =
      before.im - yAxisSign() * (cursorScreenY - viewportHeight * 0.5) * nextScale;
    needsRender = true;
  } else if (autopilotActive) {
    if (precisionLimited(state.view)) autopilotDir = -1;
    if (state.view.scale >= baseScale * 1.15) {
      autopilotDir = 1;
      autopilotTarget = null;
    }

    if (autopilotDir > 0 && cachedField) {
      if (!autopilotTarget) {
        autopilotTarget = findAutopilotTarget(cachedField);
      }
      if (autopilotTarget) {
        // Check if target is near the edge or drifted off-screen; if so, pick a fresh filament
        const [tx, ty] = complexToScreen(autopilotTarget);
        if (tx < viewportWidth * 0.08 || tx > viewportWidth * 0.92 || ty < viewportHeight * 0.08 || ty > viewportHeight * 0.92) {
          autopilotTarget = findAutopilotTarget(cachedField);
        }
      }
      if (autopilotTarget) {
        const pull = 1 - Math.exp(-1.4 * dt);
        state.view.centerRe += (autopilotTarget.re - state.view.centerRe) * pull;
        state.view.centerIm += (autopilotTarget.im - state.view.centerIm) * pull;
      }
    }

    const factor = autopilotDir > 0 ? Math.exp(-0.55 * dt) : Math.exp(0.75 * dt);
    state.view.scale = Math.min(baseScale * 1.2, scaleBy(state.view.scale, factor));
    needsRender = true;
  }

  if (needsRender) {
    scheduleComparison(true);
    syncHud();
    computeAndDraw(0.45);
  } else if (needsRecolor) {
    recolorOnly();
  }

  ensureAnimationLoop();
}

function setAutopilot(active: boolean): void {
  autopilotActive = active;
  autopilotTarget = null;
  if (active) autopilotDir = 1;
  autopilotBtn.classList.toggle("active", active);
  if (active) {
    ensureAnimationLoop();
  } else {
    scheduleRender(false);
  }
}

function setCycling(active: boolean): void {
  cycling = active;
  cycleBtn.classList.toggle("active", active);
  if (active) ensureAnimationLoop();
}

function syncOrbitHint(): void {
  orbitHint.textContent = !orbitEnabled
    ? "Enable to hover over any point and trace its orbit; click to pin/unpin."
    : navMode === "zoom"
      ? "Hover to trace; hold left/right to zoom. Shift-click to pin/unpin the orbit."
      : "Hover to trace; click to pin/unpin the orbit.";
}

function setNavMode(mode: NavMode): void {
  navMode = mode;
  syncOrbitHint();
  navPanBtn.classList.toggle("active", mode === "pan");
  navZoomBtn.classList.toggle("active", mode === "zoom");
  viewport.classList.toggle("zoom-mode", mode === "zoom");
}

function resizeCanvases(): void {
  const rect = viewport.getBoundingClientRect();
  const prevWidth = viewportWidth;
  viewportWidth = Math.max(1, Math.floor(rect.width));
  viewportHeight = Math.max(1, Math.floor(rect.height));

  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  fractalCanvas.width = Math.max(1, Math.floor(viewportWidth * dpr));
  fractalCanvas.height = Math.max(1, Math.floor(viewportHeight * dpr));
  orbitCanvas.width = fractalCanvas.width;
  orbitCanvas.height = fractalCanvas.height;

  if (prevWidth > 0) {
    const ratio = prevWidth / viewportWidth;
    baseScale *= ratio;
    state.view.scale *= ratio;
  }

  scheduleRender(dividerDragging);
}

function setPreset(preset: PresetId, reset = true): void {
  state.preset = preset;
  presetSelect.value = preset;
  formulaInput.value = formulaForPreset(preset, state.formula);
  formulaError.hidden = true; formulaError.textContent = "";
  customSeedControls.hidden = preset !== "custom";
  juliaGroup.hidden = preset !== "julia";
  syncFormulaParamsUi(state);
  if (reset) {
    resetViewForPreset(preset, true);
  }
  if (preset === "custom" && compiledFormula && lastScannedFormula !== compiledFormula.source) {
    syncSeedNote();
    runAutoLandmarks(false);
  } else {
    syncSeedNote();
    renderBookmarks();
  }
  scheduleRender(false);
  if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
    void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
  }
}

function setPalette(id: PaletteId): void {
  state.palette = id;
  paletteSelect.value = id;
  palettePreview.style.background = paletteToCssGradient(getPalette(id));
  paletteEditor.hidden = id !== "custom";
  if (id === "custom") renderPaletteEditor();
  syncHash();
  recolorOnly();
}

function setOutcolorMode(mode: OutcolorMode): void {
  renderGeneration++;
  state.outcolorMode = mode;
  outcolorSelect.value = mode;
  syncHash();
  const needsRerender =
    renderBackend.value === "gpu" ||
    isTauriRuntime() ||
    mode === "domain" ||
    mode === "root-basin" ||
    (mode === "distance" && state.preset === "custom") ||
    (cachedFieldIsNative && !["smooth", "bands", "binary"].includes(mode)) ||
    !cachedField;
  if (needsRerender) scheduleRender(false);
  else recolorOnly();
}

function applyBookmark(bm: Bookmark): void {
  setAutopilot(false);
  state.preset = bm.preset;
  presetSelect.value = bm.preset;
  formulaInput.value = formulaForPreset(bm.preset, state.formula);
  customSeedControls.hidden = bm.preset !== "custom";
  juliaGroup.hidden = bm.preset !== "julia";

  if (bm.juliaRe !== undefined && bm.juliaIm !== undefined) {
    state.juliaRe = bm.juliaRe;
    state.juliaIm = bm.juliaIm;
    juliaReInput.value = String(bm.juliaRe);
    juliaImInput.value = String(bm.juliaIm);
  }
  state.flipIm = bm.flipIm ?? PRESET_META[bm.preset].defaultFlipIm;
  flipImToggle.checked = state.flipIm;

  if (bm.maxIter !== undefined) {
    state.maxIter = bm.maxIter;
    maxIterNum.value = String(bm.maxIter);
    maxIterRange.value = String(Math.min(2048, bm.maxIter));
  }
  if (bm.palette) {
    state.palette = bm.palette;
    setPalette(bm.palette);
  }

  const meta = PRESET_META[bm.preset];
  baseScale =
    Math.max(
      meta.defaultSpan,
      ((meta.defaultSpan * viewportWidth) / Math.max(viewportHeight, 1)) * 0.72,
    ) / Math.max(viewportWidth, 1);

  state.view = {
    centerRe: bm.centerRe,
    centerIm: bm.centerIm,
    scale: bm.span / Math.max(viewportWidth, 1),
  };

  scheduleRender(false);
}

function runAutoLandmarks(scanCurrentViewport: boolean): void {
  if (!compiledFormula) return;
  const center = scanCurrentViewport
    ? { re: state.view.centerRe, im: state.view.centerIm }
    : PRESET_META.custom.defaultCenter;
  const span = scanCurrentViewport
    ? Math.max(1e-11, state.view.scale * viewportWidth)
    : PRESET_META.custom.defaultSpan;

  customLandmarks = discoverCustomLandmarks(
    compiledFormula,
    state.bailoutRadius,
    state.flipIm,
    Math.min(200, state.maxIter),
    center,
    span,
    scanCurrentViewport,
    state.customSeedMode,
    state.customZ0Re,
    state.customZ0Im,
    getFormulaParams(state),
  );
  lastScannedFormula = compiledFormula.source;
  renderBookmarks();
}

function syncSeedNote(): void {
  if (state.preset !== "custom" || !compiledFormula) {
    seedNote.hidden = true;
    seedNote.textContent = "";
    return;
  }
  const fp = getFormulaParams(state);
  const seed = resolveCustomSeed(
    compiledFormula,
    state.customSeedMode,
    state.customZ0Re,
    state.customZ0Im,
    fp,
  );
  if (seed.autoFallback) {
    seedNote.hidden = false;
    seedNote.textContent = "Auto seed switched to z₀ = c (pole/singularity detected at z = 0).";
  } else if (state.customSeedMode === "zero") {
    const [re, im] = compiledFormula.eval(0, 0, 0.5, 0.2, fp);
    if (!Number.isFinite(re) || !Number.isFinite(im)) {
      seedNote.hidden = false;
      seedNote.textContent = "Warning: z₀ = 0 hits NaN/Infinity for this formula. Switch to Auto, c, or Custom.";
    } else {
      seedNote.hidden = true;
      seedNote.textContent = "";
    }
  } else {
    seedNote.hidden = true;
    seedNote.textContent = "";
  }
}

function renderBookmarks(): void {
  const isCustom = state.preset === "custom";
  const items = state.preset === "custom" ? customLandmarks : PRESET_BOOKMARKS[state.preset];

  landmarksLabel.textContent = isCustom
    ? "Landmarks · Auto"
    : `Landmarks · ${PRESET_META[state.preset].label}`;
  rescanLandmarksBtn.hidden = !isCustom;

  bookmarkGrid.innerHTML = "";
  for (const bm of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = bm.auto ? "chip chip-bookmark chip-auto" : "chip chip-bookmark";
    btn.textContent = bm.label;
    const coordStr = formatComplex(bm.centerRe, bm.centerIm, 4);
    btn.title = bm.preset === "julia" && bm.juliaRe !== undefined && bm.juliaIm !== undefined
      ? `Julia c = ${formatComplex(bm.juliaRe, bm.juliaIm, 3)}`
      : `Jump to ${coordStr} (span ${bm.span.toPrecision(3)})`;
    btn.addEventListener("click", () => applyBookmark(bm));
    bookmarkGrid.append(btn);
  }

  if (isCustom && items.length === 0) {
    landmarksHint.hidden = false;
    landmarksHint.textContent = "No boundary features found in this region. Try another formula or zoom out and Rescan.";
  } else if (isCustom) {
    landmarksHint.hidden = false;
    landmarksHint.textContent = `Auto-discovered ${items.length} regions for "${state.formula}". Use Rescan view after zooming.`;
  } else {
    landmarksHint.hidden = true;
    landmarksHint.textContent = "";
  }
}

function buildPaletteControls(): void {
  paletteSelect.replaceChildren();
  for (const pal of getAllPalettes()) paletteSelect.add(new Option(pal.name, pal.id));
  paletteSelect.value = state.palette;
  palettePreview.style.background = paletteToCssGradient(getPalette(state.palette));
}

function renderPaletteEditor(): void {
  const p = getCustomPalette();
  paletteNameInput.value = p.name;
  paletteStopsEl.replaceChildren();
  p.stops.forEach((stop, index) => {
    const row = document.createElement("div"); row.className = "palette-stop-row";
    for (const key of ["t", "r", "g", "b"] as const) {
      const input = document.createElement("input"); input.type = "number"; input.className = "mono-input";
      input.min = "0"; input.max = key === "t" ? "1" : "255"; input.step = key === "t" ? "0.01" : "1"; input.value = String(stop[key]); input.setAttribute("aria-label", `Stop ${index + 1} ${key}`);
      input.addEventListener("change", () => { const next = getCustomPalette(); next.stops[index][key] = Number(input.value); updatePalette(next); }); row.append(input);
    }
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "btn-secondary stop-remove"; remove.textContent = "Remove"; remove.disabled = p.stops.length <= 2 || index === 0 || index === p.stops.length - 1;
    remove.addEventListener("click", () => { const next = getCustomPalette(); next.stops.splice(index, 1); updatePalette(next); }); row.append(remove); paletteStopsEl.append(row);
  });
}
function updatePalette(p: ReturnType<typeof getCustomPalette>): void {
  try {
    setCustomPalette(p);
    paletteError.hidden = true;
    clearPaletteCache();
    invalidateGpuPaletteCache();
    buildPaletteControls();
    renderPaletteEditor();
    recolorOnly();
    syncHash();
  } catch (err) {
    paletteError.textContent = err instanceof Error ? err.message : "Invalid palette";
    paletteError.hidden = false;
    renderPaletteEditor();
  }
}

async function exportHighDpiPng(): Promise<void> {
  const prevText = exportPngBtn.textContent;
  exportPngBtn.disabled = true;
  exportPngBtn.textContent = "Exporting PNG…";
  try {
    const exportW = computeExportWidth(viewportWidth);
    const exportH = Math.max(1, Math.floor((exportW * viewportHeight) / Math.max(viewportWidth, 1)));
    const exportScale = state.view.scale * (viewportWidth / exportW);

    const img = await renderSupersampledOffthread(
      exportW,
      exportH,
      {
        ...state,
        view: {
          centerRe: state.view.centerRe,
          centerIm: state.view.centerIm,
          scale: exportScale,
        },
      },
      compiledFormula,
      colorPhase,
      true,
    );

    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = exportW;
    exportCanvas.height = exportH;
    const ctx = exportCanvas.getContext("2d")!;
    ctx.putImageData(img, 0, 0);

    if (orbitEnabled && lastOrbitResult) {
      ctx.save();
      ctx.scale(exportW / viewportWidth, exportH / viewportHeight);
      drawOrbitOverlay(lastOrbitResult, ctx, viewportWidth, viewportHeight, false);
      ctx.restore();
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const filename = `dynamiq-${state.preset}-${stamp}.png`;
    try {
      const recipe = makeSavedViewRecipe(
        snapshotCurrentView(`Export ${state.preset}`),
        state.palette === "custom" ? getCustomPalette() : undefined,
      );
      const blob = await canvasToRecipePngBlob(exportCanvas, recipe);
      triggerBlobDownload(blob, filename);
      if (recipeStatus) {
        recipeStatus.hidden = false;
        recipeStatus.textContent = "PNG exported with embedded recipe metadata.";
      }
    } catch {
      const link = document.createElement("a");
      link.download = filename;
      link.href = exportCanvas.toDataURL("image/png");
      link.click();
    }
  } finally {
    exportPngBtn.disabled = false;
    exportPngBtn.textContent = prevText;
  }
}

async function importRecipeFile(file: File): Promise<void> {
  if (!recipeStatus) return;
  recipeStatus.hidden = false;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const recipe = extractRecipeFromPngBytes(bytes);
    if (!recipe) {
      recipeStatus.textContent = "No Dynamiq recipe found inside that PNG.";
      return;
    }
    if (recipe.deepView) {
      deepZoomApi?.openDeepView(recipe.deepView);
      recipeStatus.textContent = "Restored deep-zoom recipe from PNG.";
    } else if (recipe.savedView) {
      applySavedView(recipe.savedView);
      recipeStatus.textContent = `Restored "${recipe.savedView.name}" from PNG.`;
    }
  } catch {
    recipeStatus.textContent = "Could not read recipe from PNG.";
  }
}

function applyCustomFormula(): void {
  try {
    const preset = detectPresetFormula(formulaInput.value);
    if (preset) {
      setPreset(preset, false);
    } else {
      compiledFormula = compileFormula(formulaInput.value);
      state.formula = compiledFormula.source;
      setPreset("custom", false);
    }
    formulaError.hidden = true;
    formulaError.textContent = "";
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  } catch (err) {
    formulaError.hidden = false;
    formulaError.textContent = err instanceof Error ? err.message : "Invalid formula.";
  }
}

function setPanelCollapsed(collapsed: boolean): void {
  appRoot.classList.toggle("panel-collapsed", collapsed);
  panelToggle.setAttribute("aria-expanded", String(!collapsed));
  window.setTimeout(resizeCanvases, 10);
}

function applyFullscreenState(active: boolean): void {
  if (isFullscreenMode === active) return;
  isFullscreenMode = active;
  appRoot.classList.toggle("is-fullscreen", active);
  fullscreenBtn.classList.toggle("active", active);
  fullscreenBtn.setAttribute("aria-pressed", String(active));
  fullscreenBtn.textContent = active ? "Exit Full" : "Fullscreen";

  if (active) {
    panelCollapsedBeforeFullscreen = appRoot.classList.contains("panel-collapsed");
    setPanelCollapsed(true);
  } else {
    setPanelCollapsed(panelCollapsedBeforeFullscreen);
  }
}

async function toggleFullscreen(): Promise<void> {
  const entering = !isFullscreenMode;
  applyFullscreenState(entering);

  if (entering) {
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      try {
        await document.documentElement.requestFullscreen();
      } catch {
        // Keep CSS maximized-canvas fallback when browser/iframe blocks Fullscreen API
      }
    }
  } else if (document.fullscreenElement) {
    try {
      await document.exitFullscreen();
    } catch {
      // Ignore exit errors
    }
  }
}

function setHelpTab(tabId: string): void {
  for (const tab of helpTabs) {
    const active = tab.dataset.helpTab === tabId;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  }
  for (const pane of helpPanes) {
    pane.classList.toggle("active", pane.dataset.helpPane === tabId);
  }
}

function openHelpDialog(tabId?: string): void {
  if (tabId) setHelpTab(tabId);
  if (!helpDialog.open) {
    helpDialog.showModal();
  }
}

function wireEvents(): void {
  wireSelectedInspector();
  viewport.addEventListener("pointerdown", () => selectView("A"), true);
  viewport.addEventListener("wheel", () => selectView("A"), { capture: true, passive: true });
  compareViewport.addEventListener("pointerdown", () => selectView("B"), true);
  compareViewport.addEventListener("wheel", () => selectView("B"), { capture: true, passive: true });
  orbitExport.addEventListener("click", () => {
    if (!lastOrbitResult) return;
    const csv = orbitToCsv(lastOrbitResult); orbitExportText.value = csv; orbitExportText.hidden = false; orbitExportStatus.hidden = false;
    try {
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      const a = document.createElement("a"); a.href = url; a.download = "dynamiq-orbit.csv"; a.hidden = true; document.body.append(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      orbitExportStatus.textContent = "Download requested. If no file appears, copy the CSV below.";
    } catch { orbitExportStatus.textContent = "Download unavailable; copy the CSV below."; }
  });
  renderBackend.addEventListener("change", () => scheduleRender(false));
  benchmarkRender.addEventListener("click", async () => {
    benchmarkRender.disabled = true; benchmarkResult.hidden = false; benchmarkResult.textContent = "Running benchmark…";
    await new Promise<void>(resolve => window.setTimeout(resolve, 30));
    const w = 320, h = 180;
    const params = { ...state, view: { ...state.view, scale: state.view.scale * viewportWidth / w } };
    const results: string[] = [];
    try {
      let t = performance.now(); renderEscapeField(w, h, params, compiledFormula, false);
      results.push(`JavaScript: ${(performance.now() - t).toFixed(1)} ms`);
      t = performance.now(); const gpu = renderGpuField(w, h, params);
      results.push(gpu ? `GPU: ${(performance.now() - t).toFixed(1)} ms` : "GPU: unsupported");
      t = performance.now(); const native = await renderNativeField(w, h, params);
      results.push(native ? `Rust: ${(performance.now() - t).toFixed(1)} ms` : "Rust: unavailable or unsupported");
      benchmarkResult.textContent = `${results.join(" · ")} (320×180 field, one run, includes transfer; excludes colorization).`;
    } catch { benchmarkResult.textContent = "Benchmark could not complete for this view."; }
    finally { benchmarkRender.disabled = false; }
  });
  bColorPhase.addEventListener("input", () => { compareColorPhase = Number(bColorPhase.value); redrawSelectedB(true); });
  compareToggle.addEventListener("change", () => {
    compareViewport.hidden = !compareToggle.checked;
    compareDivider.hidden = !compareToggle.checked;
    viewportPair.classList.toggle("split-active", compareToggle.checked);
    if (compareToggle.checked) { copyToComparison(); syncSelectedInspector(); }
    else {
      if (compareTimer !== null) { window.clearTimeout(compareTimer); compareTimer = null; }
      if (compareFrame !== null) { cancelAnimationFrame(compareFrame); compareFrame = null; }
      activeView = "A"; syncSelectedInspector();
    }
  });
  compareCopy.addEventListener("click", () => { copyToComparison(); if (activeView === "B") syncSelectedInspector(); });
  compareLink.addEventListener("change", () => { if (compareLink.checked) scheduleComparison(); });
  const setSplit = (percent: number) => {
    const value = Math.max(15, Math.min(85, percent));
    viewportPair.style.setProperty("--split", `${value}%`);
    compareDivider.setAttribute("aria-valuenow", String(Math.round(value)));
  };
  compareDivider.addEventListener("pointerdown", e => { if (e.button !== 0) return; dividerDragging = true; compareDivider.setPointerCapture(e.pointerId); e.preventDefault(); });
  compareDivider.addEventListener("pointermove", e => {
    if (!dividerDragging || !compareDivider.hasPointerCapture(e.pointerId)) return;
    const r = viewportPair.getBoundingClientRect(); setSplit((e.clientX - r.left) / r.width * 100);
  });
  const finishDivider = (e: PointerEvent) => {
    if (!dividerDragging) return;
    dividerDragging = false;
    if (compareDivider.hasPointerCapture(e.pointerId)) compareDivider.releasePointerCapture(e.pointerId);
    scheduleRender(false);
  };
  compareDivider.addEventListener("pointerup", finishDivider);
  compareDivider.addEventListener("pointercancel", finishDivider);
  compareDivider.addEventListener("keydown", e => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault(); setSplit(Number(compareDivider.getAttribute("aria-valuenow")) + (e.key === "ArrowLeft" ? -2 : 2));
  });
  const updateAFromB = () => {
    if (!compareState || !compareLink.checked) return;
    state.view = { ...compareState.view }; compareFromB = true; scheduleRender(true); compareFromB = false;
  };
  compareViewport.addEventListener("wheel", e => {
    if ((e.target as HTMLElement).closest(".compare-controls") || !compareState) return;
    e.preventDefault();
    const rect = compareViewport.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2, y = e.clientY - rect.top - rect.height / 2;
    const sign = compareState.flipIm ? 1 : -1;
    const old = compareState.view.scale;
    const next = scaleBy(old, Math.exp(e.deltaY * .0014));
    compareState.view.centerRe += x * (old - next);
    compareState.view.centerIm += sign * y * (old - next);
    compareState.view.scale = next;
    updateAFromB(); compareFromB = true; scheduleComparison(true); compareFromB = false;
  }, { passive: false });
  const comparePointers = new Map<number, { x: number; y: number }>();
  const compareMetrics = () => {
    const p = [...comparePointers.values()];
    if (p.length < 2) return null;
    return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2, distance: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) };
  };
  compareViewport.addEventListener("pointerdown", e => {
    if ((e.target as HTMLElement).closest(".compare-controls") || e.button !== 0) return;
    comparePointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); compareViewport.setPointerCapture(e.pointerId);
  });
  compareViewport.addEventListener("pointermove", e => {
    const previous = comparePointers.get(e.pointerId);
    if (!previous || !compareState) return;
    const before = compareMetrics();
    comparePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = compareMetrics();
    const sign = compareState.flipIm ? 1 : -1;
    if (before && after && before.distance > 1 && after.distance > 1) {
      const rect = compareViewport.getBoundingClientRect();
      const old = compareState.view.scale;
      const next = scaleBy(old, before.distance / after.distance);
      compareState.view.centerRe += (before.x - rect.left - rect.width / 2) * old - (after.x - rect.left - rect.width / 2) * next;
      compareState.view.centerIm += sign * ((before.y - rect.top - rect.height / 2) * old - (after.y - rect.top - rect.height / 2) * next);
      compareState.view.scale = next;
    } else if (!after && comparePointers.size === 1) {
      compareState.view.centerRe -= (e.clientX - previous.x) * compareState.view.scale;
      compareState.view.centerIm -= sign * (e.clientY - previous.y) * compareState.view.scale;
    }
    updateAFromB(); compareFromB = true; scheduleComparison(true); compareFromB = false;
  });
  const endCompareDrag = (e: PointerEvent) => { comparePointers.delete(e.pointerId); };
  compareViewport.addEventListener("pointerup", endCompareDrag);
  compareViewport.addEventListener("pointercancel", endCompareDrag);
  new ResizeObserver(() => scheduleComparison(true)).observe(compareViewport);

  juliaPresetSelect.addEventListener("change", () => { const j = JULIA_PRESETS.find(x => x.id === juliaPresetSelect.value); if (!j) return; state.juliaRe = j.re; state.juliaIm = j.im; juliaReInput.value = String(j.re); juliaImInput.value = String(j.im); scheduleRender(false); });
  paletteNameInput.addEventListener("change", () => { const p = getCustomPalette(); p.name = paletteNameInput.value; updatePalette(p); });
  paletteAddStopBtn.addEventListener("click", () => { const p = getCustomPalette(); if (p.stops.length >= 16) return; let best = 0; for (let i=1;i<p.stops.length-1;i++) if (p.stops[i+1].t-p.stops[i].t > p.stops[best+1].t-p.stops[best].t) best=i; const a=p.stops[best], b=p.stops[best+1]; p.stops.push({t:(a.t+b.t)/2,r:Math.round((a.r+b.r)/2),g:Math.round((a.g+b.g)/2),b:Math.round((a.b+b.b)/2)}); updatePalette(p); });
  paletteRandomizeBtn.addEventListener("click", () => { randomizeCustomPalette(); updatePalette(getCustomPalette()); });
  paletteResetBtn.addEventListener("click", () => { resetCustomPalette(); updatePalette(getCustomPalette()); });
  paletteExportBtn.addEventListener("click", () => {
    const json = JSON.stringify(getCustomPalette(), null, 2);
    // Keep a selectable copy available even in webviews that block downloads.
    paletteExportText.value = json;
    paletteExportText.hidden = false;
    paletteExportStatus.hidden = false;
    try {
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "dynamiq-palette.json";
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      // The browser may not start consuming the URL until after this event handler.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      paletteExportStatus.textContent = "Download requested. If no file appears, copy the JSON below into a .json file.";
    } catch {
      paletteExportStatus.textContent = "Download unavailable. Copy the JSON below into a .json file.";
    }
  });
  paletteImportBtn.addEventListener("click", () => { if (paletteImportText.hidden) { paletteImportText.hidden=false; paletteImportText.focus(); return; } try { updatePalette(validatePaletteJson(JSON.parse(paletteImportText.value))); paletteImportText.hidden=true; } catch (err) { paletteError.textContent = err instanceof Error ? err.message : "Invalid JSON"; paletteError.hidden=false; } });
  copyLinkBtn.addEventListener("click", async () => { const url = new URL(window.location.href); url.searchParams.delete("workspace-area"); url.hash = encodeStateToHash(); try { await navigator.clipboard.writeText(url.toString()); shareStatus.textContent = "Link copied."; } catch { shareStatus.textContent = `Copy this link: ${url}`; } shareStatus.hidden = false; });
  saveViewBtn.addEventListener("click", () => { const name = savedNameInput.value.trim() || `${PRESET_META[state.preset].label} view`; savedViews.unshift(snapshotCurrentView(name)); persistSavedViews(); renderSavedViews(); savedNameInput.value=""; });

  helpBtn.addEventListener("click", () => openHelpDialog());
  formulaHelpLink.addEventListener("click", () => openHelpDialog("functions"));
  helpClose.addEventListener("click", () => helpDialog.close());
  fullscreenBtn.addEventListener("click", () => {
    void toggleFullscreen();
  });

  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement && isFullscreenMode) {
      applyFullscreenState(false);
    }
  });

  helpDialog.addEventListener("click", (e) => {
    // Close when clicking the backdrop outside the dialog box
    if (e.target === helpDialog) {
      helpDialog.close();
    }
  });

  for (const tab of helpTabs) {
    tab.addEventListener("click", () => {
      if (tab.dataset.helpTab) setHelpTab(tab.dataset.helpTab);
    });
  }

  for (const btn of exampleButtons) {
    btn.addEventListener("click", () => {
      const expr = btn.dataset.example;
      if (!expr) return;
      formulaInput.value = expr;
      if (activeView === "B" && compareState) { setAutopilot(false); compareState.preset = "custom"; syncSelectedInspector(); formulaInput.value = expr; applyBFormula(); helpDialog.close(); return; }
      state.preset = "custom";
      presetSelect.value = "custom";
      customSeedControls.hidden = false;
      juliaGroup.hidden = true;
      setAutopilot(false);
      applyCustomFormula();
      helpDialog.close();
    });
  }

  navPanBtn.addEventListener("click", () => setNavMode("pan"));
  navZoomBtn.addEventListener("click", () => setNavMode("zoom"));
  autopilotBtn.addEventListener("click", () => setAutopilot(!autopilotActive));
  cycleBtn.addEventListener("click", () => setCycling(!cycling));

  cycleSpeedRange.addEventListener("input", () => {
    cycleSpeed = Number(cycleSpeedRange.value);
    cycleSpeedVal.textContent = `${cycleSpeed.toFixed(2)}×`;
  });

  rescanLandmarksBtn.addEventListener("click", () => {
    if (state.preset === "custom") {
      runAutoLandmarks(true);
    }
  });

  flipImToggle.addEventListener("change", () => {
    state.flipIm = flipImToggle.checked;
    cachedField = null;
    cachedDisplayView = null;
    if (state.preset === "custom") {
      runAutoLandmarks(true);
    }
    scheduleRender(false);
  });

  presetSelect.addEventListener("change", () => { setAutopilot(false); setPreset(presetSelect.value as PresetId, false); });
  outcolorSelect.addEventListener("change", () => setOutcolorMode(outcolorSelect.value as OutcolorMode));
  interiorSelect.addEventListener("change", () => {
    state.interiorMode = interiorSelect.value as InteriorMode;
    syncHash();
    scheduleRender(false);
  });
  reliefToggle.addEventListener("change", () => {
    state.reliefShading = reliefToggle.checked;
    syncHash();
    if (!cachedField || renderBackend.value === "gpu" || (state.supersample ?? 1) > 1) scheduleRender(false);
    else recolorOnly();
  });
  supersampleSelect.addEventListener("change", () => {
    state.supersample = Number(supersampleSelect.value) as SupersampleLevel;
    syncHash();
    scheduleRender(false);
  });
  paletteSelect.addEventListener("change", () => setPalette(paletteSelect.value as PaletteId));

  const syncParam = (key: "paramP" | "paramA" | "paramB", raw: number, min: number, max: number) => {
    if (!Number.isFinite(raw)) return;
    state[key] = Math.max(min, Math.min(max, raw));
    syncFormulaParamsUi(state);
    scheduleRender(true);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  };
  paramPRange.addEventListener("input", () => syncParam("paramP", Number(paramPRange.value), -4, 4));
  paramPNum.addEventListener("change", () => syncParam("paramP", Number(paramPNum.value), -4, 4));
  paramARange.addEventListener("input", () => syncParam("paramA", Number(paramARange.value), -10, 10));
  paramANum.addEventListener("change", () => syncParam("paramA", Number(paramANum.value), -10, 10));
  paramBRange.addEventListener("input", () => syncParam("paramB", Number(paramBRange.value), -10, 10));
  paramBNum.addEventListener("change", () => syncParam("paramB", Number(paramBNum.value), -10, 10));

  let formulaTimerA: number | null = null;
  formulaInput.addEventListener("input", () => {
    if (formulaTimerA !== null) clearTimeout(formulaTimerA);
    formulaTimerA = window.setTimeout(() => { formulaTimerA = null; if (activeView === "A") applyCustomFormula(); }, 300);
  });
  applyFormulaBtn.addEventListener("click", () => { if (formulaTimerA !== null) clearTimeout(formulaTimerA); applyCustomFormula(); });
  formulaInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { if (formulaTimerA !== null) clearTimeout(formulaTimerA); applyCustomFormula(); }
  });

  seedSelect.addEventListener("change", () => {
    state.customSeedMode = seedSelect.value as CustomSeedMode;
    customZ0Group.hidden = state.customSeedMode !== "custom";
    syncSeedNote();
    if (state.preset === "custom") { runAutoLandmarks(false); scheduleRender(false); }
  });

  const syncCustomZ0 = (rescan: boolean) => {
    const re = Number(customZ0ReInput.value);
    const im = Number(customZ0ImInput.value);
    if (!Number.isFinite(re) || !Number.isFinite(im)) return;
    state.customZ0Re = re;
    state.customZ0Im = im;
    if (state.preset === "custom" && state.customSeedMode === "custom") {
      if (rescan) runAutoLandmarks(false);
      scheduleRender(!rescan);
      if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
        void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
      }
    }
  };
  customZ0ReInput.addEventListener("input", () => syncCustomZ0(false));
  customZ0ImInput.addEventListener("input", () => syncCustomZ0(false));
  customZ0ReInput.addEventListener("change", () => syncCustomZ0(true));
  customZ0ImInput.addEventListener("change", () => syncCustomZ0(true));

  const syncJulia = () => {
    const re = Number(juliaReInput.value);
    const im = Number(juliaImInput.value);
    if (!Number.isFinite(re) || !Number.isFinite(im)) return;
    state.juliaRe = re;
    state.juliaIm = im;
    juliaPresetSelect.value = JULIA_PRESETS.find(j => j.re === re && j.im === im)?.id ?? "";
    scheduleRender(true);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  };
  juliaReInput.addEventListener("input", syncJulia);
  juliaImInput.addEventListener("input", syncJulia);

  const syncMaxIter = (value: number) => {
    const clamped = Math.max(16, Math.min(10000, Math.round(value)));
    state.maxIter = clamped;
    maxIterNum.value = String(clamped);
    maxIterRange.value = String(Math.min(2048, clamped));
    scheduleRender(true);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  };
  maxIterRange.addEventListener("input", () => syncMaxIter(Number(maxIterRange.value)));
  maxIterNum.addEventListener("change", () => syncMaxIter(Number(maxIterNum.value)));

  const syncBailout = (value: number) => {
    const clamped = Math.max(2, Math.min(100, Number.isFinite(value) ? value : 4));
    state.bailoutRadius = clamped;
    bailoutNum.value = String(clamped);
    bailoutRange.value = String(Math.min(50, clamped));
    scheduleRender(true);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  };
  bailoutRange.addEventListener("input", () => syncBailout(Number(bailoutRange.value)));
  bailoutNum.addEventListener("change", () => syncBailout(Number(bailoutNum.value)));

  orbitToggle.addEventListener("change", () => {
    orbitEnabled = orbitToggle.checked;
    viewport.classList.toggle("orbit-mode", orbitEnabled);
    clearOrbitBtn.hidden = !pinnedPoint;
    syncOrbitHint();
    if (!orbitEnabled) {
      clearOrbitDisplay();
    } else {
      void updateOrbitAt(pinnedPoint ?? lastOrbitPoint ?? cursorComplexPt);
    }
  });

  clearOrbitBtn.addEventListener("click", () => {
    pinnedPoint = null;
    clearOrbitBtn.hidden = true;
    clearOrbitDisplay();
  });

  panelToggle.addEventListener("click", () => {
    setPanelCollapsed(!appRoot.classList.contains("panel-collapsed"));
  });

  zoomInBtn.addEventListener("click", () => zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 0.5));
  zoomOutBtn.addEventListener("click", () => zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 2));
  resetViewBtn.addEventListener("click", () => {
    setAutopilot(false);
    resetViewForPreset(state.preset, true);
    scheduleRender(false);
  });
  exportPngBtn.addEventListener("click", () => {
    void exportHighDpiPng();
  });

  // Round-trip PNG recipe import (file picker + drag-and-drop on viewport)
  importPngBtn?.addEventListener("click", () => importPngFile?.click());
  importPngFile?.addEventListener("change", () => {
    const file = importPngFile.files?.[0];
    if (file) void importRecipeFile(file);
    importPngFile.value = "";
  });
  viewport.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types.includes("Files")) {
      e.preventDefault();
      if (dropOverlay) dropOverlay.hidden = false;
    }
  });
  viewport.addEventListener("dragleave", (e) => {
    if (e.target === viewport && dropOverlay) dropOverlay.hidden = true;
  });
  viewport.addEventListener("drop", (e) => {
    if (dropOverlay) dropOverlay.hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (file && (file.type === "image/png" || file.name.toLowerCase().endsWith(".png"))) {
      e.preventDefault();
      void importRecipeFile(file);
    }
  });

  // Layer Compositor controls
  compositorToggle?.addEventListener("change", () => {
    compositorEnabled = compositorToggle.checked;
    syncLayerStackToState();
    syncHash();
    scheduleRender(false);
  });
  compositorResetBtn?.addEventListener("click", () => {
    layerStack = createDefaultColorLayers(state.outcolorMode, state.interiorMode ?? "flat", Boolean(state.reliefShading));
    syncLayerStackToState();
    renderCompositorUi();
    syncHash();
    scheduleRender(false);
  });

  // Butterfly Dual-Orbit controls
  butterflyToggle?.addEventListener("change", () => {
    butterflyEnabled = butterflyToggle.checked;
    if (butterflyControls) butterflyControls.hidden = !butterflyEnabled;
    if (butterflyEnabled && !orbitEnabled) {
      orbitToggle.checked = true;
      orbitToggle.dispatchEvent(new Event("change"));
    } else if (orbitEnabled) {
      void updateOrbitAt(pinnedPoint ?? lastOrbitPoint ?? cursorComplexPt);
    }
  });
  butterflyEpsSelect?.addEventListener("change", () => {
    if (orbitEnabled && butterflyEnabled) {
      void updateOrbitAt(pinnedPoint ?? lastOrbitPoint ?? cursorComplexPt);
    }
  });

  // Critical-point finder for custom formulas
  findCriticalBtn?.addEventListener("click", () => {
    if (!criticalPointsList || !compiledFormula) return;
    const roots = findCriticalPoints(
      compiledFormula,
      { re: state.view.centerRe, im: state.view.centerIm },
      getFormulaParams(state),
    );
    criticalPointsList.replaceChildren();
    if (roots.length === 0) {
      const msg = document.createElement("span");
      msg.className = "hint";
      msg.textContent = "No critical points found.";
      criticalPointsList.append(msg);
      return;
    }
    for (const root of roots) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip chip-bookmark";
      chip.textContent = `z₀ = ${formatComplex(root.re, root.im, 2)}`;
      chip.title = "Use this critical point as initial z₀ seed";
      chip.addEventListener("click", () => {
        state.customSeedMode = "custom";
        state.customZ0Re = root.re;
        state.customZ0Im = root.im;
        seedSelect.value = "custom";
        customZ0Group.hidden = false;
        customZ0ReInput.value = String(root.re);
        customZ0ImInput.value = String(root.im);
        syncSeedNote();
        runAutoLandmarks(false);
        scheduleRender(false);
      });
      criticalPointsList.append(chip);
    }
  });

  // Orbit Sonification toggle + volume
  const setSonifyActive = (active: boolean) => {
    if (active) {
      const started = sonifier.start();
      if (!started) active = false;
      if (active && !orbitEnabled) {
        orbitToggle.checked = true;
        orbitToggle.dispatchEvent(new Event("change"));
      }
    } else {
      sonifier.stop();
    }
    if (sonifyToggle) sonifyToggle.checked = active;
    if (sonifyControls) sonifyControls.hidden = !active;
    soundBtn?.classList.toggle("active", active);
  };
  sonifyToggle?.addEventListener("change", () => setSonifyActive(sonifyToggle.checked));
  soundBtn?.addEventListener("click", () => setSonifyActive(!sonifier.isEnabled()));
  sonifyVolume?.addEventListener("input", () => {
    const v = Number(sonifyVolume.value);
    sonifier.setVolume(v);
    if (sonifyVolVal) sonifyVolVal.textContent = `${Math.round(v * 100)}%`;
  });
  window.addEventListener("pagehide", () => sonifier.stop());

  viewport.addEventListener("contextmenu", (e) => {
    if ((e.target as HTMLElement | null)?.closest(".app-mode-view")) return;
    if (navMode === "zoom") e.preventDefault();
  });

  // Touch pointers are tracked separately from the mouse drag/hold-zoom state.
  const touches = new Map<number, { x: number; y: number }>();
  let touchMoved = false;
  let touchStart = { x: 0, y: 0 };
  let touchMulti = false;
  const touchMetrics = () => {
    const points = [...touches.values()];
    if (points.length < 2) return null;
    const [a, b] = points;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch") return;
    if ((e.target as HTMLElement).closest(".hud-controls, .hud-mode-switch, .hud-top-right, .panel-toggle, .app-mode-view")) return;
    if (autopilotActive) setAutopilot(false);
    if (touches.size === 0) { touchMoved = false; touchMulti = false; touchStart = { x: e.clientX, y: e.clientY }; }
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size > 1) touchMulti = true;
    viewport.setPointerCapture(e.pointerId);
  });
  viewport.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "touch" || !touches.has(e.pointerId)) return;
    const previous = touches.get(e.pointerId)!;
    const before = touchMetrics();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.hypot(e.clientX - touchStart.x, e.clientY - touchStart.y) > 5) touchMoved = true;
    const after = touchMetrics();
    if (before && after && before.distance > 1 && after.distance > 1) {
      const rect = viewport.getBoundingClientRect();
      const anchor = screenToComplex(before.x - rect.left, before.y - rect.top);
      state.view.scale = scaleBy(state.view.scale, before.distance / after.distance);
      state.view.centerRe = anchor.re - (after.x - rect.left - viewportWidth * 0.5) * state.view.scale;
      state.view.centerIm = anchor.im - yAxisSign() * (after.y - rect.top - viewportHeight * 0.5) * state.view.scale;
      touchMoved = true;
      scheduleRender(true);
    } else if (!after && touches.size === 1) {
      state.view.centerRe -= (e.clientX - previous.x) * state.view.scale;
      state.view.centerIm -= yAxisSign() * (e.clientY - previous.y) * state.view.scale;
      scheduleRender(true);
    }
  });
  const endTouch = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || !touches.has(e.pointerId)) return;
    touches.delete(e.pointerId);
    if (touches.size) return;
    if (e.type === "pointerup" && !touchMoved && !touchMulti && orbitEnabled) {
      const rect = viewport.getBoundingClientRect();
      const pt = screenToComplex(e.clientX - rect.left, e.clientY - rect.top);
      pinnedPoint = pinnedPoint ? null : pt;
      clearOrbitBtn.hidden = !pinnedPoint;
      void updateOrbitAt(pt);
    }
    scheduleRender(false);
  };
  viewport.addEventListener("pointerup", endTouch);
  viewport.addEventListener("pointercancel", endTouch);

  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    if ((e.target as HTMLElement).closest(".hud-controls, .hud-mode-switch, .hud-top-right, .panel-toggle, .app-mode-view")) return;
    const rect = viewport.getBoundingClientRect();
    cursorScreenX = e.clientX - rect.left;
    cursorScreenY = e.clientY - rect.top;
    cursorComplexPt = screenToComplex(cursorScreenX, cursorScreenY);

    if (autopilotActive) setAutopilot(false);

    if (navMode === "zoom" && !(orbitEnabled && e.shiftKey && e.button === 0)) {
      if (orbitEnabled && !pinnedPoint) void updateOrbitAt(cursorComplexPt);
      if (e.button === 0) zoomHoldDir = 1;
      else if (e.button === 2) zoomHoldDir = -1;
      else return;
      viewport.setPointerCapture(e.pointerId);
      ensureAnimationLoop();
      return;
    }

    if (e.button !== 0) return;
    isDragging = true;
    dragMoved = false;
    dragLastX = e.clientX;
    dragLastY = e.clientY;
    viewport.classList.add("dragging");
    viewport.setPointerCapture(e.pointerId);
  });

  viewport.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    if ((e.target as HTMLElement | null)?.closest(".app-mode-view")) return;
    const rect = viewport.getBoundingClientRect();
    cursorScreenX = e.clientX - rect.left;
    cursorScreenY = e.clientY - rect.top;
    const pt = screenToComplex(cursorScreenX, cursorScreenY);
    cursorComplexPt = pt;
    cursorCoord.textContent = formatComplex(pt.re, pt.im);

    if (isDragging) {
      const dx = e.clientX - dragLastX;
      const dy = e.clientY - dragLastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) dragMoved = true;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      state.view.centerRe -= dx * state.view.scale;
      state.view.centerIm -= yAxisSign() * dy * state.view.scale;
      scheduleRender(true);
      return;
    }

    if (orbitEnabled && !pinnedPoint) {
      void updateOrbitAt(pt);
    }
  });

  const endPointer = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    if (zoomHoldDir !== 0) {
      zoomHoldDir = 0;
      if (viewport.hasPointerCapture(e.pointerId)) {
        viewport.releasePointerCapture(e.pointerId);
      }
      scheduleRender(false);
      return;
    }

    if (!isDragging) return;
    isDragging = false;
    viewport.classList.remove("dragging");
    if (viewport.hasPointerCapture(e.pointerId)) {
      viewport.releasePointerCapture(e.pointerId);
    }

    if (!dragMoved && orbitEnabled) {
      const rect = viewport.getBoundingClientRect();
      const pt = screenToComplex(e.clientX - rect.left, e.clientY - rect.top);
      if (pinnedPoint) {
        pinnedPoint = null;
        clearOrbitBtn.hidden = true;
        void updateOrbitAt(pt);
      } else {
        pinnedPoint = pt;
        clearOrbitBtn.hidden = false;
        void updateOrbitAt(pt);
      }
    }
  };

  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);

  viewport.addEventListener("dblclick", (e) => {
    if ((e.target as HTMLElement | null)?.closest(".hud-controls, .hud-mode-switch, .hud-top-right, .panel-toggle, .app-mode-view")) return;
    if (orbitEnabled || navMode === "zoom") return;
    const rect = viewport.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, 0.5);
  });

  viewport.addEventListener(
    "wheel",
    (e) => {
      if ((e.target as HTMLElement | null)?.closest(".app-mode-view")) return;
      e.preventDefault();
      if (autopilotActive) setAutopilot(false);
      const rect = viewport.getBoundingClientRect();
      const factor = Math.exp(e.deltaY * 0.0014);
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
    },
    { passive: false },
  );

  window.addEventListener("keydown", (e) => {
    if (
      el<HTMLDialogElement>("deep-dialog").open ||
      (document.getElementById("timeline-dialog") as HTMLDialogElement | null)?.open
    ) {
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "1") { e.preventDefault(); (window as unknown as { __dynamiqSetMode?: (m: string) => void }).__dynamiqSetMode?.("2d"); return; }
      if (e.key === "2") { e.preventDefault(); (window as unknown as { __dynamiqSetMode?: (m: string) => void }).__dynamiqSetMode?.("3d"); return; }
      if (e.key === "3") { e.preventDefault(); (window as unknown as { __dynamiqSetMode?: (m: string) => void }).__dynamiqSetMode?.("buddhabrot"); return; }
    }

    if (document.getElementById("app")?.classList.contains("studio-mode-active")) {
      return;
    }

    if (e.key === "?") {
      e.preventDefault();
      if (helpDialog.open) helpDialog.close();
      else openHelpDialog();
      return;
    }

    if (helpDialog.open) return;

    const k = e.key.toLowerCase();
    if (activeView === "B" && compareState && !(k === "f" && e.shiftKey)) {
      if (k === "r") {
        const meta = PRESET_META[compareState.preset];
        compareState.view = { centerRe: meta.defaultCenter.re, centerIm: meta.defaultCenter.im, scale: meta.defaultSpan / Math.max(compareViewport.clientWidth, 1) };
        compareState.flipIm = meta.defaultFlipIm; syncSelectedInspector(); redrawSelectedB(false, true); return;
      }
      if (k === "f") { compareState.flipIm = !compareState.flipIm; syncSelectedInspector(); redrawSelectedB(); return; }
      if (e.key === "+" || e.key === "=" || e.key === "-") {
        compareState.view.scale = scaleBy(compareState.view.scale, e.key === "-" ? 2 : .5);
        redrawSelectedB(true, true); return;
      }
      if (["o", "a", "c"].includes(k)) return;
    }
    if (k === "r") {
      setAutopilot(false);
      resetViewForPreset(state.preset, true);
      scheduleRender(false);
    } else if (k === "o") {
      orbitToggle.checked = !orbitToggle.checked;
      orbitToggle.dispatchEvent(new Event("change"));
    } else if (k === "c") {
      setCycling(!cycling);
    } else if (k === "s") {
      soundBtn?.click();
    } else if (k === "a") {
      setAutopilot(!autopilotActive);
    } else if (k === "f" && e.shiftKey) {
      e.preventDefault();
      void toggleFullscreen();
    } else if (k === "f" && !e.shiftKey) {
      flipImToggle.checked = !flipImToggle.checked;
      state.flipIm = flipImToggle.checked;
      cachedField = null;
      cachedDisplayView = null;
      if (state.preset === "custom") {
        runAutoLandmarks(true);
      }
      scheduleRender(false);
    } else if (k === "h") {
      panelToggle.click();
    } else if (e.key === "+" || e.key === "=") {
      zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 0.5);
    } else if (e.key === "-") {
      zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 2);
    } else if (e.key === "Escape") {
      if (isFullscreenMode && !document.fullscreenElement) {
        applyFullscreenState(false);
      }
      if (autopilotActive) setAutopilot(false);
      if (pinnedPoint) {
        pinnedPoint = null;
        clearOrbitBtn.hidden = true;
        clearOrbitDisplay();
      }
    }
  });

  const ro = new ResizeObserver(resizeCanvases);
  ro.observe(viewport);
}

async function init(): Promise<void> {
  deepZoomApi = setupDeepZoom(
    initialDeepHash,
    () => {
      const selected = activeView === "B" && compareState ? compareState : state;
      return {
        re: selected.view.centerRe,
        im: selected.view.centerIm,
        scale: (selected.view.scale * (activeView === "B" ? compareViewport.clientWidth : viewportWidth)) / 240,
        preset: selected.preset,
        juliaRe: selected.juliaRe,
        juliaIm: selected.juliaIm,
      };
    },
    () => {
      const selected = activeView === "B" && compareState ? compareState : state;
      return {
        palette: selected.palette,
        outcolorMode: selected.outcolorMode,
        colorPhase: activeView === "B" ? compareColorPhase : colorPhase,
        reliefShading: Boolean(selected.reliefShading),
      };
    },
  );
  const mode3d = setupHeightfieldMode(() => ({
    params: activeView === "B" && compareState ? compareState : state,
    compiledFormula: activeView === "B" && compareState ? compareFormula : compiledFormula,
    colorPhase: activeView === "B" ? compareColorPhase : colorPhase,
    viewportWidth: activeView === "B" ? Math.max(1, compareViewport.clientWidth) : viewportWidth,
  }));
  const modeBb = setupBuddhabrotMode();

  const setAppMode = (mode: "2d" | "3d" | "buddhabrot") => {
    const appRoot = document.getElementById("app");
    if (appRoot) appRoot.classList.toggle("studio-mode-active", mode !== "2d");
    document.querySelectorAll<HTMLButtonElement>("[data-app-mode]").forEach((btn) => {
      const isActive = btn.dataset.appMode === mode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    });
    const areaId = new URLSearchParams(window.location.search).get("workspace-area");
    if (areaId && window.parent && window.parent !== window) {
      const host = window.parent as Window & { workspaceModeChanged?: (id: string, m: "2d" | "3d" | "buddhabrot") => void };
      host.workspaceModeChanged?.(areaId, mode);
    }
    if (mode === "3d") {
      modeBb.deactivate();
      mode3d.activate();
    } else if (mode === "buddhabrot") {
      mode3d.deactivate();
      modeBb.activate();
    } else {
      mode3d.deactivate();
      modeBb.deactivate();
      resizeCanvases();
      scheduleRender(false);
    }
  };
  (window as unknown as { __dynamiqSetMode?: (m: "2d" | "3d" | "buddhabrot") => void }).__dynamiqSetMode = setAppMode;

  document.querySelectorAll<HTMLButtonElement>("[data-app-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.appMode;
      if (m === "2d" || m === "3d" || m === "buddhabrot") setAppMode(m);
    });
  });
  document.getElementById("heightfield-open")?.addEventListener("click", () => setAppMode("3d"));
  document.getElementById("buddhabrot-open")?.addEventListener("click", () => setAppMode("buddhabrot"));
  setupTimelineDialog({
    captureState: () => ({ params: { ...state, view: { ...state.view } }, colorPhase }),
    applyFrame: (frame, interactive) => {
      state.view.centerRe = frame.centerRe;
      state.view.centerIm = frame.centerIm;
      state.view.scale = frame.scale;
      colorPhase = frame.colorPhase;
      state.juliaRe = frame.juliaRe;
      state.juliaIm = frame.juliaIm;
      state.paramA = frame.paramA;
      state.paramB = frame.paramB;
      state.paramP = frame.paramP;
      syncFormulaParamsUi(state);
      scheduleRender(interactive);
    },
    getCanvas: () => fractalCanvas,
  });
  buildPaletteControls();
  for (const j of JULIA_PRESETS) juliaPresetSelect.add(new Option(j.label, j.id));
  loadSavedViews(); renderSavedViews();
  wireEvents();

  const rect = viewport.getBoundingClientRect();
  viewportWidth = Math.max(1, Math.floor(rect.width));
  viewportHeight = Math.max(1, Math.floor(rect.height));
  resetViewForPreset(state.preset, true);
  applyHashToState();
  if (state.layers && state.layers.length > 0) {
    layerStack = state.layers.map((l) => ({ ...l }));
    compositorEnabled = true;
  } else {
    layerStack = createDefaultColorLayers(state.outcolorMode, state.interiorMode ?? "flat", Boolean(state.reliefShading));
    compositorEnabled = false;
  }
  syncLayerStackToState();
  renderCompositorUi();
  formulaInput.value = formulaForPreset(state.preset, state.formula);
  presetSelect.value = state.preset; customSeedControls.hidden = state.preset !== "custom"; juliaGroup.hidden = state.preset !== "julia";
  seedSelect.value = state.customSeedMode; customZ0Group.hidden = state.customSeedMode !== "custom";
  customZ0ReInput.value = String(state.customZ0Re); customZ0ImInput.value = String(state.customZ0Im);
  juliaReInput.value = String(state.juliaRe); juliaImInput.value = String(state.juliaIm);
  juliaPresetSelect.value = JULIA_PRESETS.find(j => j.re === state.juliaRe && j.im === state.juliaIm)?.id ?? "";
  maxIterNum.value = maxIterRange.value = String(state.maxIter); bailoutNum.value = bailoutRange.value = String(state.bailoutRadius);
  outcolorSelect.value = state.outcolorMode;
  interiorSelect.value = state.interiorMode ?? "flat";
  reliefToggle.checked = Boolean(state.reliefShading);
  supersampleSelect.value = String(state.supersample ?? 1);
  syncFormulaParamsUi(state);
  flipImToggle.checked = state.flipIm;
  buildPaletteControls(); paletteEditor.hidden = state.palette !== "custom"; if (state.palette === "custom") renderPaletteEditor();
  syncSeedNote(); renderBookmarks();
  resizeCanvases();

  const info = await fetchAppInfo();
  if (info) {
    backendBadge.textContent = `Rust (${info.arch}) · ${info.precision}`;
  } else {
    backendBadge.textContent = "Web Preview · f64";
  }
}

void init().then(() => {
  if (!new URLSearchParams(window.location.search).has("workspace-area")) return;
  const api = {
    inspector,
    hash: () => encodeStateToHash(),
    view: () => ({ ...state.view }),
    setView: (view: ViewState) => { state.view = { ...view }; scheduleRender(false); },
  };
  (window as Window & { workspaceEditor?: typeof api }).workspaceEditor = api;
  const host = window.parent as Window & { workspaceEditorReady?: (id: string) => void; workspaceSelect?: (id: string) => void };
  const id = new URLSearchParams(window.location.search).get("workspace-area")!;
  document.addEventListener("pointerdown", () => host.workspaceSelect?.(id), true);
  document.addEventListener("focusin", () => host.workspaceSelect?.(id), true);
  document.addEventListener("wheel", () => host.workspaceSelect?.(id), { capture: true, passive: true });
  host.workspaceEditorReady?.(id);
});
