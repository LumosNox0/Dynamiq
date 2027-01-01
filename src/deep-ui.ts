import { colorizeEscapeField, type EscapeField } from "./fractal";
import {
  deepReuseOffset,
  MAX_DEEP_HEIGHT,
  MAX_DEEP_WIDTH,
  normalizeDeepView,
  panDeep,
  zoomDeep,
  type DeepField,
  type DeepPreset,
  type DeepView,
} from "./deep-math";
import { canvasToRecipePngBlob, triggerBlobDownload } from "./png-recipe";
import type { OutcolorMode, PaletteId } from "./types";

const STORAGE_KEY = "dynamiq.deepViews.v1";
type SavedDeep = { id: string; name: string; view: DeepView };

export interface DeepColorConfig {
  palette: PaletteId;
  outcolorMode: OutcolorMode;
  colorPhase: number;
  reliefShading?: boolean;
}

/** Independent experimental viewport; it does not mutate the ordinary f64 views. */
export function setupDeepZoom(
  initialHash: string,
  currentView: () => { re: number; im: number; scale: number; preset?: string; juliaRe?: number; juliaIm?: number },
  getColorConfig?: () => DeepColorConfig,
): { openDeepView: (deepView: DeepView) => void } {
  const get = <T extends HTMLElement>(id: string): T => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing #${id}`);
    return element as T;
  };
  const dialog = get<HTMLDialogElement>("deep-dialog");
  const open = get<HTMLButtonElement>("deep-open");
  const close = get<HTMLButtonElement>("deep-close");
  const canvas = get<HTMLCanvasElement>("deep-canvas");
  const status = get<HTMLElement>("deep-status");
  const presetSelect = document.getElementById("deep-preset") as HTMLSelectElement | null;
  const juliaGroup = document.getElementById("deep-julia-group") as HTMLElement | null;
  const juliaReInput = document.getElementById("deep-julia-re") as HTMLInputElement | null;
  const juliaImInput = document.getElementById("deep-julia-im") as HTMLInputElement | null;
  const re = get<HTMLInputElement>("deep-re");
  const im = get<HTMLInputElement>("deep-im");
  const scale = get<HTMLInputElement>("deep-scale");
  const digits = get<HTMLInputElement>("deep-digits");
  const iter = get<HTMLInputElement>("deep-iter");
  const resolutionSelect = document.getElementById("deep-resolution") as HTMLSelectElement | null;
  const exportBtn = document.getElementById("deep-export-png") as HTMLButtonElement | null;
  const saved = get<HTMLSelectElement>("deep-saved");
  const name = get<HTMLInputElement>("deep-name");
  const linkText = get<HTMLTextAreaElement>("deep-link");

  let viewWidth = 240;
  let viewHeight = 160;
  let view: DeepView | null = null;
  let worker: Worker | null = null;
  let workerBusy = false;
  let generation = 0;
  let lastField: { view: DeepView; width: number; height: number; field: DeepField } | null = null;
  let views: SavedDeep[] = [];
  let dragging: { id: number; x: number; y: number; moved: boolean } | null = null;

  const parseResolution = (): [number, number] => {
    if (!resolutionSelect) return [240, 160];
    const [w, h] = resolutionSelect.value.split("x").map(Number);
    if (
      Number.isInteger(w) &&
      Number.isInteger(h) &&
      w >= 120 &&
      w <= MAX_DEEP_WIDTH &&
      h >= 80 &&
      h <= MAX_DEEP_HEIGHT
    ) {
      return [w, h];
    }
    return [240, 160];
  };

  const syncJuliaVisibility = () => {
    if (!juliaGroup) return;
    juliaGroup.hidden = (presetSelect?.value ?? "mandelbrot") !== "julia";
  };

  const paintDeepField = (v: DeepView, width: number, height: number, fieldData: DeepField) => {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const n = width * height;
    const field: EscapeField = {
      width,
      height,
      maxIter: v.maxIter,
      view: { centerRe: 0, centerIm: 0, scale: 1 },
      flipIm: false,
      iter: fieldData.iter,
      mu: fieldData.mu,
      sign: fieldData.sign,
      trapMin: new Float32Array(n),
      trapMax: new Float32Array(n),
      trapMean: new Float32Array(n),
      angle: new Float32Array(n),
      dist: new Float32Array(n),
    };
    const cfg = getColorConfig?.() ?? { palette: "cobalt", outcolorMode: "smooth", colorPhase: 0, reliefShading: false };
    const mode: OutcolorMode = ["smooth", "bands", "binary"].includes(cfg.outcolorMode) ? cfg.outcolorMode : "smooth";
    canvas.getContext("2d")!.putImageData(
      colorizeEscapeField(field, cfg.palette, mode, cfg.colorPhase, "flat", Boolean(cfg.reliefShading)),
      0,
      0,
    );
  };

  const showView = (v: DeepView) => {
    const preset: DeepPreset = v.preset ?? "mandelbrot";
    if (presetSelect) presetSelect.value = preset;
    if (juliaReInput) juliaReInput.value = v.juliaRe ?? "-0.75";
    if (juliaImInput) juliaImInput.value = v.juliaIm ?? "0.11";
    syncJuliaVisibility();
    re.value = v.centerRe;
    im.value = v.centerIm;
    scale.value = v.scale;
    digits.value = String(v.digits);
    iter.value = String(v.maxIter);
  };

  const readView = (): DeepView => {
    const preset = (presetSelect?.value as DeepPreset) || "mandelbrot";
    return normalizeDeepView({
      preset,
      juliaRe: preset === "julia" ? (juliaReInput?.value.trim() || "-0.75") : undefined,
      juliaIm: preset === "julia" ? (juliaImInput?.value.trim() || "0.11") : undefined,
      centerRe: re.value.trim(),
      centerIm: im.value.trim(),
      scale: scale.value.trim(),
      digits: Number(digits.value),
      maxIter: Number(iter.value),
    });
  };

  const destroyWorker = () => {
    worker?.terminate();
    worker = null;
    workerBusy = false;
  };

  const stop = (forceTerminate = true) => {
    generation++;
    if (forceTerminate && workerBusy) {
      destroyWorker();
    } else if (!workerBusy) {
      // Keep warm worker alive for next render
    } else {
      destroyWorker();
    }
  };

  const ensureWorker = (): Worker => {
    if (worker) return worker;
    const newWorker = new Worker(new URL("./deep-worker.ts", import.meta.url), { type: "module" });
    newWorker.onerror = () => {
      if (worker === newWorker) {
        status.textContent = "Deep renderer failed to start.";
        destroyWorker();
      }
    };
    newWorker.onmessage = (
      event: MessageEvent<{
        type: string;
        jobId?: number;
        rows?: number;
        height?: number;
        message?: string;
        iter?: Int32Array;
        mu?: Float32Array;
        sign?: Uint8Array;
        mode?: "perturbation" | "direct";
        fallbackPixels?: number;
        rebasedCount?: number;
      }>,
    ) => {
      const data = event.data;
      if (data.jobId !== undefined && data.jobId !== generation) return;
      if (!view) return;
      if (data.type === "progress") {
        status.textContent = `Rendering ${data.rows}/${data.height} rows · ${view.digits} digits`;
        return;
      }
      workerBusy = false;
      if (data.type === "error") {
        status.textContent = data.message || "Deep render failed.";
        return;
      }
      const expected = viewWidth * viewHeight;
      if (
        data.type !== "complete" ||
        !data.iter ||
        !data.mu ||
        !data.sign ||
        data.iter.length !== expected ||
        data.mu.length !== expected ||
        data.sign.length !== expected
      ) {
        return;
      }
      const deepField: DeepField = {
        iter: data.iter,
        mu: data.mu,
        sign: data.sign,
        mode: data.mode,
        fallbackPixels: data.fallbackPixels,
        rebasedCount: data.rebasedCount,
      };
      paintDeepField(view, viewWidth, viewHeight, deepField);
      lastField = { view: { ...view }, width: viewWidth, height: viewHeight, field: deepField };
      const notes: string[] = [];
      if (data.mode === "perturbation") {
        const extras: string[] = [];
        if (data.rebasedCount) extras.push(`${data.rebasedCount} rebased`);
        if (data.fallbackPixels) extras.push(`${data.fallbackPixels} fallback`);
        notes.push(extras.length ? `perturbation (${extras.join(", ")})` : "perturbation");
      } else if (data.mode === "direct") {
        notes.push("direct");
      }
      const modeNote = notes.length ? ` · ${notes.join(" · ")}` : "";
      status.textContent = `Rendered ${viewWidth}×${viewHeight} · ${view.digits} decimal digits · ${view.maxIter} iterations${modeNote}`;
    };
    worker = newWorker;
    return newWorker;
  };

  const fail = (error: unknown) => {
    stop(true);
    status.textContent = error instanceof Error ? error.message : "Deep zoom failed.";
  };

  const render = (v: DeepView) => {
    if (workerBusy) destroyWorker();
    const [nextW, nextH] = parseResolution();
    viewWidth = nextW;
    viewHeight = nextH;
    const jobId = ++generation;
    view = normalizeDeepView(v);
    showView(view);
    status.textContent = `Rendering with ${view.digits} decimal digits…`;
    if (typeof Worker === "undefined") {
      status.textContent = "Web Workers are unavailable; deep rendering cannot start.";
      return;
    }
    try {
      const activeWorker = ensureWorker();
      workerBusy = true;
      const reusable =
        lastField &&
        lastField.width === viewWidth &&
        lastField.height === viewHeight &&
        deepReuseOffset(lastField.view, view, viewWidth, viewHeight)
          ? { view: lastField.view, field: lastField.field }
          : undefined;
      activeWorker.postMessage({ jobId, view, width: viewWidth, height: viewHeight, reuse: reusable });
    } catch (error) {
      destroyWorker();
      fail(error);
    }
  };

  const renderFields = () => {
    try {
      render(readView());
    } catch (error) {
      fail(error);
    }
  };

  const getPoint = (event: MouseEvent | PointerEvent | WheelEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) throw new Error("Viewport is not visible.");
    return {
      x: ((event.clientX - rect.left) * viewWidth) / rect.width,
      y: ((event.clientY - rect.top) * viewHeight) / rect.height,
    };
  };

  const zoom = (x: number, y: number, factor: string) => {
    try {
      render(zoomDeep(readView(), x, y, viewWidth, viewHeight, factor));
    } catch (error) {
      fail(error);
    }
  };

  const exportDeepPng = async () => {
    if (!lastField) {
      status.textContent = "Render a deep view before exporting PNG.";
      return;
    }
    const { view: fv, width, height, field } = lastField;
    // Upscale cleanly to 2x high-DPI PNG (min 1200px wide) from the computed deep field
    const scaleFactor = Math.max(2, Math.ceil(1200 / width));
    const outCanvas = document.createElement("canvas");
    outCanvas.width = width * scaleFactor;
    outCanvas.height = height * scaleFactor;
    const outCtx = outCanvas.getContext("2d");
    if (!outCtx) return;
    outCtx.imageSmoothingEnabled = true;
    paintDeepField(fv, width, height, field);
    outCtx.drawImage(canvas, 0, 0, outCanvas.width, outCanvas.height);
    const filename = `dynamiq-deep-${fv.preset ?? "mandelbrot"}-${outCanvas.width}x${outCanvas.height}.png`;
    try {
      const blob = await canvasToRecipePngBlob(outCanvas, { version: 1, deepView: fv });
      triggerBlobDownload(blob, filename);
      status.textContent = `Exported ${outCanvas.width}×${outCanvas.height} PNG with embedded recipe.`;
    } catch {
      const link = document.createElement("a");
      link.download = filename;
      link.href = outCanvas.toDataURL("image/png");
      link.click();
      status.textContent = `Exported ${outCanvas.width}×${outCanvas.height} PNG.`;
    }
  };

  const updateList = () => {
    saved.replaceChildren(new Option("Select saved view…", ""));
    for (const item of views) saved.add(new Option(item.name, item.id));
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      views = parsed.slice(0, 50).flatMap((entry: SavedDeep) => {
        try {
          return typeof entry.id === "string" && typeof entry.name === "string"
            ? [{ id: entry.id, name: entry.name.slice(0, 48), view: normalizeDeepView(entry.view) }]
            : [];
        } catch {
          return [];
        }
      });
    }
  } catch {
    views = [];
  }
  updateList();

  const persist = (): boolean => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(views));
      return true;
    } catch {
      return false;
    }
  };

  open.addEventListener("click", () => {
    if (!dialog.open) dialog.showModal();
    try {
      const [w] = parseResolution();
      if (!view) {
        const current = currentView();
        const presetCandidate = current.preset;
        const preset: DeepPreset =
          presetCandidate === "julia" ||
          presetCandidate === "multibrot3" ||
          presetCandidate === "burning_ship"
            ? presetCandidate
            : "mandelbrot";
        view = normalizeDeepView({
          preset,
          juliaRe: preset === "julia" ? String(current.juliaRe ?? -0.75) : undefined,
          juliaIm: preset === "julia" ? String(current.juliaIm ?? 0.11) : undefined,
          centerRe: String(current.re),
          centerIm: String(current.im),
          scale: String((current.scale * 240) / w),
          digits: 64,
          maxIter: 128,
        });
      }
      showView(view);
      render(view);
    } catch {
      view = { centerRe: "-0.5", centerIm: "0", scale: "0.0125", digits: 64, maxIter: 128 };
      showView(view);
      status.textContent = "The current view is outside the supported range. Enter coordinates and press Render.";
    }
  });

  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    stop(true);
    destroyWorker();
  });
  presetSelect?.addEventListener("change", () => {
    syncJuliaVisibility();
    if (dialog.open) renderFields();
  });
  resolutionSelect?.addEventListener("change", () => {
    if (view && dialog.open) renderFields();
  });
  exportBtn?.addEventListener("click", () => void exportDeepPng());
  get<HTMLButtonElement>("deep-render").addEventListener("click", renderFields);
  get<HTMLButtonElement>("deep-cancel").addEventListener("click", () => {
    stop(true);
    status.textContent = "Render cancelled.";
  });
  get<HTMLButtonElement>("deep-zoom-in").addEventListener("click", () => zoom(viewWidth / 2, viewHeight / 2, "0.5"));
  get<HTMLButtonElement>("deep-zoom-out").addEventListener("click", () => zoom(viewWidth / 2, viewHeight / 2, "2"));

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      try {
        const p = getPoint(e);
        zoom(p.x, p.y, e.deltaY < 0 ? "0.5" : "2");
      } catch (error) {
        fail(error);
      }
    },
    { passive: false },
  );
  canvas.addEventListener("dblclick", (e) => {
    try {
      const p = getPoint(e);
      zoom(p.x, p.y, "0.5");
    } catch (error) {
      fail(error);
    }
  });
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (dragging?.id === e.pointerId && Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) > 3) {
      dragging.moved = true;
    }
  });
  const endDrag = (e: PointerEvent) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const start = dragging;
    dragging = null;
    if (e.type !== "pointerup" || !start.moved) return;
    try {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      render(
        panDeep(
          readView(),
          ((e.clientX - start.x) * viewWidth) / r.width,
          ((e.clientY - start.y) * viewHeight) / r.height,
        ),
      );
    } catch (error) {
      fail(error);
    }
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

  get<HTMLButtonElement>("deep-save").addEventListener("click", () => {
    try {
      const v = readView();
      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name: name.value.trim().slice(0, 48) || `Deep ${v.preset ?? "Mandelbrot"}`,
        view: v,
      };
      views = [entry, ...views].slice(0, 50);
      if (!persist()) {
        views.shift();
        throw new Error("Could not save: local storage is unavailable.");
      }
      view = v;
      updateList();
      saved.value = entry.id;
      status.textContent = "Deep view saved locally.";
    } catch (error) {
      fail(error);
    }
  });
  saved.addEventListener("change", () => {
    const item = views.find((v) => v.id === saved.value);
    if (item) render(item.view);
  });
  get<HTMLButtonElement>("deep-delete").addEventListener("click", () => {
    const id = saved.value;
    if (!id) return;
    const old = views;
    views = views.filter((v) => v.id !== id);
    if (!persist()) {
      views = old;
      status.textContent = "Could not delete: local storage is unavailable.";
      return;
    }
    updateList();
    status.textContent = "Saved view deleted.";
  });
  get<HTMLButtonElement>("deep-share").addEventListener("click", async () => {
    try {
      const v = readView();
      const url = new URL(window.location.href);
      const params = new URLSearchParams(url.hash.slice(1));
      url.searchParams.delete("workspace-area");
      params.set("dz", JSON.stringify(v));
      url.hash = params.toString();
      linkText.value = url.toString();
      linkText.hidden = false;
      try {
        await navigator.clipboard.writeText(url.toString());
        status.textContent = "Deep-view link copied.";
      } catch {
        status.textContent = "Copy the deep-view link below.";
      }
    } catch (error) {
      fail(error);
    }
  });

  try {
    const encoded = new URLSearchParams(initialHash.slice(1)).get("dz");
    if (encoded && encoded.length <= 300_000) {
      view = normalizeDeepView(JSON.parse(encoded) as DeepView);
      showView(view);
      dialog.showModal();
      render(view);
    }
  } catch {
    status.textContent = "The deep-view link is invalid.";
  }

  return {
    openDeepView: (deepView: DeepView) => {
      view = normalizeDeepView(deepView);
      showView(view);
      if (!dialog.open) dialog.showModal();
      render(view);
    },
  };
}
