import { computeOrbit, fetchAppInfo } from "./bridge";
import { compileFormula, type CompiledFormula } from "./formula";
import { renderFractalToImageData } from "./fractal";
import { PALETTES, paletteToCssGradient } from "./palettes";
import "./styles.css";
import {
  PRESET_META,
  type ComplexPoint,
  type OrbitResult,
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
const panelToggle = el<HTMLButtonElement>("panel-toggle");

const presetButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-preset]"),
);
const customFormulaGroup = el<HTMLDivElement>("custom-formula-group");
const formulaInput = el<HTMLInputElement>("formula-input");
const applyFormulaBtn = el<HTMLButtonElement>("apply-formula");
const formulaError = el<HTMLParagraphElement>("formula-error");

const juliaGroup = el<HTMLDivElement>("julia-group");
const juliaReInput = el<HTMLInputElement>("julia-re");
const juliaImInput = el<HTMLInputElement>("julia-im");
const juliaMiniButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>("[data-julia]"),
);

const maxIterRange = el<HTMLInputElement>("max-iter-range");
const maxIterNum = el<HTMLInputElement>("max-iter-num");
const bailoutRange = el<HTMLInputElement>("bailout-range");
const bailoutNum = el<HTMLInputElement>("bailout-num");
const smoothToggle = el<HTMLInputElement>("smooth-toggle");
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
  juliaRe: -0.745,
  juliaIm: 0.186,
  maxIter: 256,
  bailoutRadius: 4,
  smooth: true,
  palette: "cobalt",
  view: {
    centerRe: -0.5,
    centerIm: 0,
    scale: baseScale,
  },
};

let orbitEnabled = false;
let pinnedPoint: ComplexPoint | null = null;
let lastOrbitPoint: ComplexPoint | null = null;
let lastOrbitResult: OrbitResult | null = null;
let orbitRequestToken = 0;

let isDragging = false;
let dragMoved = false;
let dragLastX = 0;
let dragLastY = 0;

let renderTimer: number | null = null;
let rafPending = false;
let previewOnly = false;

const offscreen = document.createElement("canvas");
const offscreenCtx = offscreen.getContext("2d")!;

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
    im: state.view.centerIm - (y - viewportHeight * 0.5) * state.view.scale,
  };
}

function complexToScreen(pt: ComplexPoint): [number, number] {
  return [
    viewportWidth * 0.5 + (pt.re - state.view.centerRe) / state.view.scale,
    viewportHeight * 0.5 - (pt.im - state.view.centerIm) / state.view.scale,
  ];
}

function resetViewForPreset(preset: PresetId): void {
  const meta = PRESET_META[preset];
  const aspectSpan = Math.max(meta.defaultSpan, (meta.defaultSpan * viewportWidth) / Math.max(viewportHeight, 1) * 0.72);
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
  viewCoords.textContent = `center (${state.view.centerRe.toFixed(5)}, ${state.view.centerIm.toFixed(5)})`;
}

function drawFractal(resolutionFactor: number): void {
  const w = Math.max(1, Math.floor(viewportWidth * resolutionFactor));
  const h = Math.max(1, Math.floor(viewportHeight * resolutionFactor));
  const scaledView: ViewState = {
    centerRe: state.view.centerRe,
    centerIm: state.view.centerIm,
    scale: state.view.scale / resolutionFactor,
  };

  const img = renderFractalToImageData(
    w,
    h,
    { ...state, view: scaledView },
    compiledFormula,
  );

  if (offscreen.width !== w || offscreen.height !== h) {
    offscreen.width = w;
    offscreen.height = h;
  }
  offscreenCtx.putImageData(img, 0, 0);

  fractalCtx.imageSmoothingEnabled = true;
  fractalCtx.clearRect(0, 0, fractalCanvas.width, fractalCanvas.height);
  fractalCtx.drawImage(offscreen, 0, 0, fractalCanvas.width, fractalCanvas.height);
}

function scheduleRender(interactive = false): void {
  syncHud();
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
      const factor = previewOnly ? 0.42 : Math.min(1, dpr);
      drawFractal(factor);
      if (lastOrbitResult && orbitEnabled) {
        drawOrbitOverlay(lastOrbitResult);
      }
    });
  }

  if (interactive) {
    renderTimer = window.setTimeout(() => {
      renderTimer = null;
      previewOnly = false;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      drawFractal(Math.min(1, dpr));
      if (lastOrbitResult && orbitEnabled) {
        drawOrbitOverlay(lastOrbitResult);
      }
    }, 110);
  }
}

function drawOrbitOverlay(orbit: OrbitResult | null, ctx = orbitCtx, width = viewportWidth, height = viewportHeight, scaleDpr = true): void {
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

  // Subtle glow stroke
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

  // Intermediate nodes (capped for clarity)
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

  // Starting point highlight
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
  const z0: ComplexPoint = isJulia ? point : { re: 0, im: 0 };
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

function zoomAt(screenX: number, screenY: number, factor: number): void {
  const before = screenToComplex(screenX, screenY);
  const nextScale = Math.max(1e-15, Math.min(0.2, state.view.scale * factor));
  state.view.scale = nextScale;
  state.view.centerRe = before.re - (screenX - viewportWidth * 0.5) * nextScale;
  state.view.centerIm = before.im + (screenY - viewportHeight * 0.5) * nextScale;
  scheduleRender(true);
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

function setPreset(preset: PresetId): void {
  state.preset = preset;
  for (const btn of presetButtons) {
    btn.classList.toggle("active", btn.dataset.preset === preset);
  }
  customFormulaGroup.hidden = preset !== "custom";
  juliaGroup.hidden = preset !== "julia";
  resetViewForPreset(preset);
  scheduleRender(false);
  if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
    void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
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
    btn.addEventListener("click", () => {
      state.palette = pal.id as PaletteId;
      for (const node of paletteList.querySelectorAll<HTMLButtonElement>(".palette-option")) {
        const active = node.dataset.palette === state.palette;
        node.classList.toggle("active", active);
        node.setAttribute("aria-checked", String(active));
      }
      scheduleRender(false);
    });
    paletteList.append(btn);
  }
}

function exportHighDpiPng(): void {
  const scaleFactor = 2;
  const exportW = Math.min(3840, Math.max(1280, Math.floor(viewportWidth * scaleFactor)));
  const exportH = Math.floor((exportW * viewportHeight) / Math.max(viewportWidth, 1));
  const exportScale = state.view.scale * (viewportWidth / exportW);

  const img = renderFractalToImageData(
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
    scheduleRender(false);
    if (orbitEnabled && (pinnedPoint ?? lastOrbitPoint)) {
      void updateOrbitAt((pinnedPoint ?? lastOrbitPoint)!);
    }
  } catch (err) {
    formulaError.hidden = false;
    formulaError.textContent = err instanceof Error ? err.message : "Invalid formula.";
  }
}

function wireEvents(): void {
  for (const btn of presetButtons) {
    btn.addEventListener("click", () => {
      const preset = btn.dataset.preset as PresetId;
      setPreset(preset);
    });
  }

  applyFormulaBtn.addEventListener("click", applyCustomFormula);
  formulaInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") applyCustomFormula();
  });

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

  for (const btn of juliaMiniButtons) {
    btn.addEventListener("click", () => {
      const [reStr, imStr] = (btn.dataset.julia ?? "0,0").split(",");
      juliaReInput.value = reStr;
      juliaImInput.value = imStr;
      syncJulia();
    });
  }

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

  smoothToggle.addEventListener("change", () => {
    state.smooth = smoothToggle.checked;
    scheduleRender(false);
  });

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
    const collapsed = appRoot.classList.toggle("panel-collapsed");
    panelToggle.setAttribute("aria-expanded", String(!collapsed));
    window.setTimeout(resizeCanvases, 10);
  });

  zoomInBtn.addEventListener("click", () => zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 0.5));
  zoomOutBtn.addEventListener("click", () => zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 2));
  resetViewBtn.addEventListener("click", () => {
    resetViewForPreset(state.preset);
    scheduleRender(false);
  });
  exportPngBtn.addEventListener("click", exportHighDpiPng);

  viewport.addEventListener("pointerdown", (e) => {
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
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const pt = screenToComplex(x, y);
    cursorCoord.textContent = formatComplex(pt.re, pt.im);

    if (isDragging) {
      const dx = e.clientX - dragLastX;
      const dy = e.clientY - dragLastY;
      if (Math.abs(dx) + Math.abs(dy) > 2) dragMoved = true;
      dragLastX = e.clientX;
      dragLastY = e.clientY;
      state.view.centerRe -= dx * state.view.scale;
      state.view.centerIm += dy * state.view.scale;
      scheduleRender(true);
      return;
    }

    if (orbitEnabled && !pinnedPoint) {
      void updateOrbitAt(pt);
    }
  });

  const endDrag = (e: PointerEvent) => {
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

  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);

  viewport.addEventListener("dblclick", (e) => {
    if (orbitEnabled) return;
    const rect = viewport.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, 0.5);
  });

  viewport.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const factor = Math.exp(e.deltaY * 0.0014);
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, factor);
    },
    { passive: false },
  );

  window.addEventListener("keydown", (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    if (e.key === "r" || e.key === "R") {
      resetViewForPreset(state.preset);
      scheduleRender(false);
    } else if (e.key === "o" || e.key === "O") {
      orbitToggle.checked = !orbitToggle.checked;
      orbitToggle.dispatchEvent(new Event("change"));
    } else if (e.key === "+" || e.key === "=") {
      zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 0.5);
    } else if (e.key === "-") {
      zoomAt(viewportWidth * 0.5, viewportHeight * 0.5, 2);
    } else if (e.key === "Escape" && pinnedPoint) {
      pinnedPoint = null;
      clearOrbitBtn.hidden = true;
      clearOrbitDisplay();
    }
  });

  const ro = new ResizeObserver(resizeCanvases);
  ro.observe(viewport);
}

async function init(): Promise<void> {
  buildPaletteControls();
  wireEvents();

  const rect = viewport.getBoundingClientRect();
  viewportWidth = Math.max(1, Math.floor(rect.width));
  viewportHeight = Math.max(1, Math.floor(rect.height));
  resetViewForPreset(state.preset);
  resizeCanvases();

  const info = await fetchAppInfo();
  if (info) {
    backendBadge.textContent = `Rust (${info.arch}) · ${info.precision}`;
  } else {
    backendBadge.textContent = "Web Preview · f64";
  }
}

void init();
