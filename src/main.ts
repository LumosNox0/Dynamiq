import { computeOrbit, fetchAppInfo } from "./bridge";
import { compileFormula, type CompiledFormula } from "./formula";
import {
  colorizeEscapeField,
  discoverCustomLandmarks,
  findAutopilotTarget,
  renderEscapeField,
  renderJuliaPreview,
  resolveCustomSeed,
  type EscapeField,
} from "./fractal";
import { PALETTES, paletteToCssGradient } from "./palettes";
import "./styles.css";
import {
  PRESET_BOOKMARKS,
  PRESET_META,
  type Bookmark,
  type ComplexPoint,
  type CustomSeedMode,
  type NavMode,
  type OrbitResult,
  type OutcolorMode,
  type PaletteId,
  type PresetId,
  type RenderParams,
  type ViewState,
} from "./types";

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing DOM element: #${id}`);
  return node as T;
}

const appRoot = el<HTMLDivElement>("app");
const viewport = document.querySelector<HTMLElement>(".viewport")!;
const fractalCanvas = el<HTMLCanvasElement>("fractal-canvas");
const orbitCanvas = el<HTMLCanvasElement>("orbit-canvas");
const fractalCtx = fractalCanvas.getContext("2d")!;
const orbitCtx = orbitCanvas.getContext("2d")!;

const hudFormula = el<HTMLSpanElement>("hud-formula");
const cursorCoord = el<HTMLSpanElement>("cursor-coord");
const zoomReadout = el<HTMLSpanElement>("zoom-readout");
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

const juliaPip = el<HTMLDivElement>("julia-pip");
const juliaPipCanvas = el<HTMLCanvasElement>("julia-pip-canvas");
const juliaPipCtx = juliaPipCanvas.getContext("2d")!;
const juliaPipCoord = el<HTMLSpanElement>("julia-pip-coord");
const juliaPipOpen = el<HTMLButtonElement>("julia-pip-open");
const juliaPipToggle = el<HTMLInputElement>("julia-pip-toggle");

const flipImToggle = el<HTMLInputElement>("flip-im-toggle");
const cycleSpeedRange = el<HTMLInputElement>("cycle-speed-range");
const cycleSpeedVal = el<HTMLSpanElement>("cycle-speed-val");
const landmarksLabel = el<HTMLSpanElement>("landmarks-label");
const rescanLandmarksBtn = el<HTMLButtonElement>("rescan-landmarks");
const landmarksHint = el<HTMLParagraphElement>("landmarks-hint");
const bookmarkGrid = el<HTMLDivElement>("bookmark-grid");

const presetButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-preset]"),
);
const outcolorButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-outcolor]"),
);
const customFormulaGroup = el<HTMLDivElement>("custom-formula-group");
const formulaInput = el<HTMLInputElement>("formula-input");
const applyFormulaBtn = el<HTMLButtonElement>("apply-formula");
const formulaError = el<HTMLParagraphElement>("formula-error");
const seedButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-seed]"),
);
const customZ0Group = el<HTMLDivElement>("custom-z0-group");
const customZ0ReInput = el<HTMLInputElement>("custom-z0-re");
const customZ0ImInput = el<HTMLInputElement>("custom-z0-im");
const seedNote = el<HTMLParagraphElement>("seed-note");

const juliaGroup = el<HTMLDivElement>("julia-group");
const juliaReInput = el<HTMLInputElement>("julia-re");
const juliaImInput = el<HTMLInputElement>("julia-im");

const maxIterRange = el<HTMLInputElement>("max-iter-range");
const maxIterNum = el<HTMLInputElement>("max-iter-num");
const bailoutRange = el<HTMLInputElement>("bailout-range");
const bailoutNum = el<HTMLInputElement>("bailout-num");
const paletteList = el<HTMLDivElement>("palette-list");

const orbitToggle = el<HTMLInputElement>("orbit-toggle");
const clearOrbitBtn = el<HTMLButtonElement>("clear-orbit");
const orbitHint = el<HTMLParagraphElement>("orbit-hint");
const orbitCard = el<HTMLDivElement>("orbit-card");
const orbitStart = el<HTMLElement>("orbit-start");
const orbitState = el<HTMLElement>("orbit-state");
const orbitSteps = el<HTMLElement>("orbit-steps");

const zoomInBtn = el<HTMLButtonElement>("zoom-in");
const zoomOutBtn = el<HTMLButtonElement>("zoom-out");
const resetViewBtn = el<HTMLButtonElement>("reset-view");
const exportPngBtn = el<HTMLButtonElement>("export-png");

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
  flipIm: false,
  palette: "cobalt",
  view: {
    centerRe: -0.5,
    centerIm: 0,
    scale: baseScale,
  },
};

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

let juliaPipEnabled = false;
let juliaPipTimer: number | null = null;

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
  const flipNote = state.flipIm ? " · −Im↑" : "";
  viewCoords.textContent = `center (${state.view.centerRe.toFixed(5)}, ${state.view.centerIm.toFixed(5)})${flipNote}`;
}

function updateJuliaPipVisibility(): void {
  const supported = state.preset !== "julia" && state.preset !== "custom";
  juliaPip.hidden = !(juliaPipEnabled && supported);
  if (juliaPipEnabled && supported) {
    drawJuliaPip();
  }
}

function drawJuliaPip(): void {
  if (juliaPip.hidden) return;
  const img = renderJuliaPreview(
    128,
    state.preset,
    cursorComplexPt.re,
    cursorComplexPt.im,
    state.palette,
    colorPhase,
    state.flipIm,
    84,
  );
  juliaPipCtx.putImageData(img, 0, 0);
  juliaPipCoord.textContent = formatComplex(cursorComplexPt.re, cursorComplexPt.im, 3);
}

function scheduleJuliaPip(): void {
  if (juliaPip.hidden || juliaPipTimer !== null) return;
  juliaPipTimer = window.setTimeout(() => {
    juliaPipTimer = null;
    drawJuliaPip();
  }, 24);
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

function paintField(field: EscapeField): void {
  const img = colorizeEscapeField(field, state.palette, state.outcolorMode, colorPhase);
  if (offscreen.width !== field.width || offscreen.height !== field.height) {
    offscreen.width = field.width;
    offscreen.height = field.height;
  }
  offscreenCtx.putImageData(img, 0, 0);
  fractalCtx.imageSmoothingEnabled = true;
  fractalCtx.clearRect(0, 0, fractalCanvas.width, fractalCanvas.height);
  fractalCtx.drawImage(offscreen, 0, 0, fractalCanvas.width, fractalCanvas.height);
}

function recolorOnly(): void {
  if (!cachedField) {
    scheduleRender(false);
    return;
  }
  paintField(cachedField);
  if (!juliaPip.hidden) {
    drawJuliaPip();
  }
}

function computeAndDraw(resolutionFactor: number): void {
  const w = Math.max(1, Math.floor(viewportWidth * resolutionFactor));
  const h = Math.max(1, Math.floor(viewportHeight * resolutionFactor));
  const scaledView: ViewState = {
    centerRe: state.view.centerRe,
    centerIm: state.view.centerIm,
    scale: state.view.scale / resolutionFactor,
  };

  cachedField = renderEscapeField(
    w,
    h,
    { ...state, view: scaledView },
    compiledFormula,
    true,
  );
  cachedDisplayView = { ...state.view };
  paintField(cachedField);
  if (lastOrbitResult && orbitEnabled) {
    drawOrbitOverlay(lastOrbitResult);
  }
}

function scheduleRender(interactive = false): void {
  syncHud();
  if (interactive) {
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
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const factor = previewOnly ? 0.36 : Math.min(1, dpr);
      computeAndDraw(factor);
    });
  }

  if (interactive) {
    renderTimer = window.setTimeout(() => {
      renderTimer = null;
      previewOnly = false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      computeAndDraw(Math.min(1, dpr));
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
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ctx.save();
  if (scaleDpr) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (ctx === orbitCtx) {
    ctx.clearRect(0, 0, width, height);
  }
  if (!orbit || orbit.points.length < 2) {
    ctx.restore();
    return;
  }

  const pts = orbit.points;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  ctx.beginPath();
  let started = false;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!Number.isFinite(p.re) || !Number.isFinite(p.im)) break;
    const [sx, sy] = complexToScreen(p);
    if (Math.abs(sx) > width * 20 || Math.abs(sy) > height * 20) break;
    if (!started) {
      ctx.moveTo(sx, sy);
      started = true;
    } else {
      ctx.lineTo(sx, sy);
    }
  }
  ctx.strokeStyle = "rgba(56, 189, 248, 0.25)";
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.strokeStyle = "rgba(248, 250, 252, 0.85)";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  const nodeLimit = Math.min(pts.length, 48);
  for (let i = 1; i < nodeLimit; i++) {
    const p = pts[i];
    if (!Number.isFinite(p.re) || !Number.isFinite(p.im)) break;
    const [sx, sy] = complexToScreen(p);
    if (sx < -20 || sx > width + 20 || sy < -20 || sy > height + 20) continue;
    ctx.beginPath();
    ctx.arc(sx, sy, i === pts.length - 1 ? 4 : 2.3, 0, Math.PI * 2);
    ctx.fillStyle = orbit.escaped ? "#fbbf24" : "#38bdf8";
    ctx.fill();
  }

  const [x0, y0] = complexToScreen(pts[0]);
  ctx.beginPath();
  ctx.arc(x0, y0, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = "#f8fafc";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#0ea5e9";
  ctx.stroke();

  ctx.restore();
}

async function updateOrbitAt(point: ComplexPoint): Promise<void> {
  lastOrbitPoint = point;
  if (!orbitEnabled) return;

  const token = ++orbitRequestToken;
  const isJulia = state.preset === "julia";
  let z0: ComplexPoint;
  if (isJulia) {
    z0 = point;
  } else if (state.preset === "custom" && compiledFormula) {
    const seed = resolveCustomSeed(
      compiledFormula,
      state.customSeedMode,
      state.customZ0Re,
      state.customZ0Im,
    );
    z0 = seed.useC ? point : { re: seed.z0Re, im: seed.z0Im };
  } else {
    z0 = { re: 0, im: 0 };
  }
  const c: ComplexPoint = isJulia ? { re: state.juliaRe, im: state.juliaIm } : point;

  const result = await computeOrbit(
    state.preset,
    z0,
    c,
    state.maxIter,
    state.bailoutRadius,
    compiledFormula,
  );
  if (token !== orbitRequestToken) return;

  lastOrbitResult = result;
  drawOrbitOverlay(result);

  orbitCard.hidden = false;
  orbitStart.textContent = formatComplex(point.re, point.im, 4);
  orbitState.textContent = result.escaped
    ? `Escaped (n = ${result.escapeIter})`
    : `Bounded (≤ ${state.maxIter})`;
  orbitSteps.textContent = `${result.points.length - 1} · ${result.source}`;
}

function clearOrbitDisplay(): void {
  orbitRequestToken++;
  lastOrbitResult = null;
  orbitCtx.clearRect(0, 0, orbitCanvas.width, orbitCanvas.height);
  if (!pinnedPoint) {
    orbitCard.hidden = true;
  }
}

function zoomAt(screenX: number, screenY: number, factor: number, interactive = true): void {
  const before = screenToComplex(screenX, screenY);
  const nextScale = Math.max(1e-14, Math.min(0.2, state.view.scale * factor));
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
    const nextScale = Math.max(1e-14, Math.min(0.2, state.view.scale * rate));
    state.view.scale = nextScale;
    state.view.centerRe = before.re - (cursorScreenX - viewportWidth * 0.5) * nextScale;
    state.view.centerIm =
      before.im - yAxisSign() * (cursorScreenY - viewportHeight * 0.5) * nextScale;
    needsRender = true;
  } else if (autopilotActive) {
    if (state.view.scale <= 2e-13) autopilotDir = -1;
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
    state.view.scale = Math.max(1e-13, Math.min(baseScale * 1.2, state.view.scale * factor));
    needsRender = true;
  }

  if (needsRender) {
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

function setNavMode(mode: NavMode): void {
  navMode = mode;
  navPanBtn.classList.toggle("active", mode === "pan");
  navZoomBtn.classList.toggle("active", mode === "zoom");
  viewport.classList.toggle("zoom-mode", mode === "zoom");
}

function resizeCanvases(): void {
  const rect = viewport.getBoundingClientRect();
  const prevWidth = viewportWidth;
  viewportWidth = Math.max(1, Math.floor(rect.width));
  viewportHeight = Math.max(1, Math.floor(rect.height));

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  fractalCanvas.width = Math.max(1, Math.floor(viewportWidth * dpr));
  fractalCanvas.height = Math.max(1, Math.floor(viewportHeight * dpr));
  orbitCanvas.width = fractalCanvas.width;
  orbitCanvas.height = fractalCanvas.height;

  if (prevWidth > 0) {
    const ratio = prevWidth / viewportWidth;
    baseScale *= ratio;
    state.view.scale *= ratio;
  }

  scheduleRender(false);
}

function setPreset(preset: PresetId, reset = true): void {
  state.preset = preset;
  for (const btn of presetButtons) {
    btn.classList.toggle("active", btn.dataset.preset === preset);
  }
  customFormulaGroup.hidden = preset !== "custom";
  juliaGroup.hidden = preset !== "julia";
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
  updateJuliaPipVisibility();
  scheduleRender(false);
  if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
    void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
  }
}

function setPalette(id: PaletteId): void {
  state.palette = id;
  for (const node of paletteList.querySelectorAll<HTMLButtonElement>(".palette-option")) {
    const active = node.dataset.palette === state.palette;
    node.classList.toggle("active", active);
    node.setAttribute("aria-checked", String(active));
  }
  recolorOnly();
}

function setOutcolorMode(mode: OutcolorMode): void {
  state.outcolorMode = mode;
  for (const btn of outcolorButtons) {
    btn.classList.toggle("active", btn.dataset.outcolor === mode);
  }
  recolorOnly();
}

function applyBookmark(bm: Bookmark): void {
  setAutopilot(false);
  state.preset = bm.preset;
  for (const btn of presetButtons) {
    btn.classList.toggle("active", btn.dataset.preset === bm.preset);
  }
  customFormulaGroup.hidden = bm.preset !== "custom";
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
    maxIterRange.value = String(Math.min(1024, bm.maxIter));
  }
  if (bm.palette) {
    state.palette = bm.palette;
    for (const node of paletteList.querySelectorAll<HTMLButtonElement>(".palette-option")) {
      const active = node.dataset.palette === state.palette;
      node.classList.toggle("active", active);
      node.setAttribute("aria-checked", String(active));
    }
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

  updateJuliaPipVisibility();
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
  const seed = resolveCustomSeed(
    compiledFormula,
    state.customSeedMode,
    state.customZ0Re,
    state.customZ0Im,
  );
  if (seed.autoFallback) {
    seedNote.hidden = false;
    seedNote.textContent = "Auto seed switched to z₀ = c (pole/singularity detected at z = 0).";
  } else if (state.customSeedMode === "zero") {
    const [re, im] = compiledFormula.eval(0, 0, 0.5, 0.2);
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
  paletteList.innerHTML = "";
  for (const pal of PALETTES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "palette-option";
    btn.dataset.palette = pal.id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(pal.id === state.palette));
    if (pal.id === state.palette) btn.classList.add("active");

    const swatch = document.createElement("span");
    swatch.className = "palette-swatch";
    swatch.style.background = paletteToCssGradient(pal);

    const label = document.createElement("span");
    label.textContent = pal.name;

    btn.append(swatch, label);
    btn.addEventListener("click", () => setPalette(pal.id));
    paletteList.append(btn);
  }
}

function exportHighDpiPng(): void {
  const scaleFactor = 2;
  const exportW = Math.min(3840, Math.max(1280, Math.floor(viewportWidth * scaleFactor)));
  const exportH = Math.floor((exportW * viewportHeight) / Math.max(viewportWidth, 1));
  const exportScale = state.view.scale * (viewportWidth / exportW);

  const exportField = renderEscapeField(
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
    true,
  );
  const img = colorizeEscapeField(exportField, state.palette, state.outcolorMode, colorPhase);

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
  const link = document.createElement("a");
  link.download = `dynamiq-${state.preset}-${stamp}.png`;
  link.href = exportCanvas.toDataURL("image/png");
  link.click();
}

function applyCustomFormula(): void {
  try {
    compiledFormula = compileFormula(formulaInput.value);
    state.formula = compiledFormula.source;
    formulaError.hidden = true;
    formulaError.textContent = "";
    syncSeedNote();
    resetViewForPreset("custom", false);
    runAutoLandmarks(false);
    scheduleRender(false);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  } catch (err) {
    formulaError.hidden = false;
    formulaError.textContent = err instanceof Error ? err.message : "Invalid formula.";
  }
}

function openJuliaAtCursor(): void {
  state.juliaRe = Number(cursorComplexPt.re.toFixed(6));
  state.juliaIm = Number(cursorComplexPt.im.toFixed(6));
  juliaReInput.value = String(state.juliaRe);
  juliaImInput.value = String(state.juliaIm);
  setPreset("julia", true);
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
      state.preset = "custom";
      for (const pBtn of presetButtons) {
        pBtn.classList.toggle("active", pBtn.dataset.preset === "custom");
      }
      customFormulaGroup.hidden = false;
      juliaGroup.hidden = true;
      setAutopilot(false);
      updateJuliaPipVisibility();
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
    if (!juliaPip.hidden) drawJuliaPip();
  });

  juliaPipToggle.addEventListener("change", () => {
    juliaPipEnabled = juliaPipToggle.checked;
    updateJuliaPipVisibility();
  });
  juliaPipCanvas.addEventListener("click", openJuliaAtCursor);
  juliaPipOpen.addEventListener("click", openJuliaAtCursor);

  for (const btn of presetButtons) {
    btn.addEventListener("click", () => {
      setAutopilot(false);
      setPreset(btn.dataset.preset as PresetId, true);
    });
  }

  for (const btn of outcolorButtons) {
    btn.addEventListener("click", () => {
      setOutcolorMode(btn.dataset.outcolor as OutcolorMode);
    });
  }

  applyFormulaBtn.addEventListener("click", applyCustomFormula);
  formulaInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") applyCustomFormula();
  });

  for (const btn of seedButtons) {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.seed as CustomSeedMode;
      state.customSeedMode = mode;
      for (const b of seedButtons) {
        b.classList.toggle("active", b.dataset.seed === mode);
      }
      customZ0Group.hidden = mode !== "custom";
      syncSeedNote();
      if (state.preset === "custom") {
        runAutoLandmarks(false);
        scheduleRender(false);
        if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
          void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
        }
      }
    });
  }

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
    scheduleRender(true);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  };
  juliaReInput.addEventListener("input", syncJulia);
  juliaImInput.addEventListener("input", syncJulia);

  const syncMaxIter = (value: number) => {
    const clamped = Math.max(16, Math.min(2000, Math.round(value)));
    state.maxIter = clamped;
    maxIterNum.value = String(clamped);
    maxIterRange.value = String(Math.min(1024, clamped));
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
    orbitHint.textContent = orbitEnabled
      ? "Hover to preview orbit; click to pin/unpin a point."
      : "Enable to hover over any point and trace its orbit; click to pin/unpin.";
    if (!orbitEnabled) {
      clearOrbitDisplay();
    } else if (pinnedPoint ?? lastOrbitPoint) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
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
  exportPngBtn.addEventListener("click", exportHighDpiPng);

  viewport.addEventListener("contextmenu", (e) => {
    if (navMode === "zoom") e.preventDefault();
  });

  viewport.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest(".hud-controls, .hud-top-right, .julia-pip, .panel-toggle")) return;
    const rect = viewport.getBoundingClientRect();
    cursorScreenX = e.clientX - rect.left;
    cursorScreenY = e.clientY - rect.top;
    cursorComplexPt = screenToComplex(cursorScreenX, cursorScreenY);

    if (autopilotActive) setAutopilot(false);

    if (navMode === "zoom" && !orbitEnabled) {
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

    scheduleJuliaPip();

    if (orbitEnabled && !pinnedPoint) {
      void updateOrbitAt(pt);
    }
  });

  const endPointer = (e: PointerEvent) => {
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
    if (orbitEnabled || navMode === "zoom") return;
    const rect = viewport.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, 0.5);
  });

  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (autopilotActive) setAutopilot(false);
      const rect = viewport.getBoundingClientRect();
      const factor = Math.exp(e.deltaY * 0.0014);
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
    },
    { passive: false },
  );

  window.addEventListener("keydown", (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    if (e.key === "?") {
      e.preventDefault();
      if (helpDialog.open) helpDialog.close();
      else openHelpDialog();
      return;
    }

    if (helpDialog.open) return;

    const k = e.key.toLowerCase();
    if (k === "r") {
      setAutopilot(false);
      resetViewForPreset(state.preset, true);
      scheduleRender(false);
    } else if (k === "o") {
      orbitToggle.checked = !orbitToggle.checked;
      orbitToggle.dispatchEvent(new Event("change"));
    } else if (k === "c") {
      setCycling(!cycling);
    } else if (k === "a") {
      setAutopilot(!autopilotActive);
    } else if (k === "j") {
      juliaPipToggle.checked = !juliaPipToggle.checked;
      juliaPipEnabled = juliaPipToggle.checked;
      updateJuliaPipVisibility();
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
      if (!juliaPip.hidden) drawJuliaPip();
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
  renderBookmarks();
  buildPaletteControls();
  wireEvents();

  const rect = viewport.getBoundingClientRect();
  viewportWidth = Math.max(1, Math.floor(rect.width));
  viewportHeight = Math.max(1, Math.floor(rect.height));
  resetViewForPreset(state.preset, true);
  resizeCanvases();

  const info = await fetchAppInfo();
  if (info) {
    backendBadge.textContent = `Rust (${info.arch}) · ${info.precision}`;
  } else {
    backendBadge.textContent = "Web Preview · f64";
  }
}

void init();
