import { colorizeEscapeField, type EscapeField } from "./fractal";
import { deepReuseOffset, normalizeDeepView, panDeep, zoomDeep, type DeepField, type DeepView } from "./deep-math";

const WIDTH = 240, HEIGHT = 160;
const STORAGE_KEY = "dynamiq.deepViews.v1";
type SavedDeep = { id: string; name: string; view: DeepView };

/** Independent experimental viewport; it does not mutate the ordinary f64 views. */
export function setupDeepZoom(initialHash: string, currentView: () => { re: number; im: number; scale: number }): void {
  const get = <T extends HTMLElement>(id: string): T => {
    const element = document.getElementById(id); if (!element) throw new Error(`Missing #${id}`); return element as T;
  };
  const dialog = get<HTMLDialogElement>("deep-dialog"), open = get<HTMLButtonElement>("deep-open"), close = get<HTMLButtonElement>("deep-close");
  const canvas = get<HTMLCanvasElement>("deep-canvas"), status = get<HTMLElement>("deep-status");
  const re = get<HTMLInputElement>("deep-re"), im = get<HTMLInputElement>("deep-im"), scale = get<HTMLInputElement>("deep-scale");
  const digits = get<HTMLInputElement>("deep-digits"), iter = get<HTMLInputElement>("deep-iter");
  const saved = get<HTMLSelectElement>("deep-saved"), name = get<HTMLInputElement>("deep-name"), linkText = get<HTMLTextAreaElement>("deep-link");
  let view: DeepView | null = null;
  let worker: Worker | null = null;
  let generation = 0;
  let lastField: { view: DeepView; field: DeepField } | null = null;
  let views: SavedDeep[] = [];
  let dragging: { id: number; x: number; y: number; moved: boolean } | null = null;

  const showView = (v: DeepView) => {
    re.value = v.centerRe; im.value = v.centerIm; scale.value = v.scale;
    digits.value = String(v.digits); iter.value = String(v.maxIter);
  };
  const readView = (): DeepView => normalizeDeepView({ centerRe: re.value.trim(), centerIm: im.value.trim(), scale: scale.value.trim(), digits: Number(digits.value), maxIter: Number(iter.value) });
  const stop = () => { generation++; worker?.terminate(); worker = null; };
  const fail = (error: unknown) => { stop(); status.textContent = error instanceof Error ? error.message : "Deep zoom failed."; };
  const render = (v: DeepView) => {
    stop();
    view = normalizeDeepView(v); showView(view);
    status.textContent = `Rendering with ${view.digits} decimal digits…`;
    if (typeof Worker === "undefined") { status.textContent = "Web Workers are unavailable; deep rendering cannot start."; return; }
    try {
      const current = generation;
      const newWorker = new Worker(new URL("./deep-worker.ts", import.meta.url), { type: "module" });
      worker = newWorker;
      newWorker.onerror = () => { if (current === generation) { status.textContent = "Deep renderer failed to start."; stop(); } };
      newWorker.onmessage = (event: MessageEvent<{ type: string; rows?: number; height?: number; message?: string; iter?: Int32Array; mu?: Float32Array; sign?: Uint8Array }>) => {
        if (current !== generation || !view) return;
        const data = event.data;
        if (data.type === "progress") { status.textContent = `Rendering ${data.rows}/${data.height} rows · ${view.digits} digits`; return; }
        if (data.type === "error") { status.textContent = data.message || "Deep render failed."; stop(); return; }
        if (data.type !== "complete" || !data.iter || !data.mu || !data.sign || data.iter.length !== WIDTH * HEIGHT || data.mu.length !== WIDTH * HEIGHT || data.sign.length !== WIDTH * HEIGHT) return;
        const n = WIDTH * HEIGHT;
        const field: EscapeField = { width: WIDTH, height: HEIGHT, maxIter: view.maxIter, view: { centerRe: 0, centerIm: 0, scale: 1 }, flipIm: false,
          iter: data.iter, mu: data.mu, sign: data.sign, trapMin: new Float32Array(n), trapMax: new Float32Array(n), trapMean: new Float32Array(n), angle: new Float32Array(n), dist: new Float32Array(n) };
        canvas.getContext("2d")!.putImageData(colorizeEscapeField(field, "cobalt", "smooth"), 0, 0);
        lastField = { view: { ...view }, field: { iter: data.iter, mu: data.mu, sign: data.sign } };
        status.textContent = `Rendered ${WIDTH}×${HEIGHT} · ${view.digits} decimal digits · ${view.maxIter} iterations`;
        worker = null; newWorker.terminate();
      };
      const reusable = lastField && deepReuseOffset(lastField.view, view, WIDTH, HEIGHT) ? lastField : null;
      // Structured cloning preserves the displayed cache if a render is cancelled.
      newWorker.postMessage({ view, width: WIDTH, height: HEIGHT, reuse: reusable ?? undefined });
    } catch (error) { stop(); fail(error); }
  };
  const renderFields = () => { try { render(readView()); } catch (error) { fail(error); } };
  const getPoint = (event: MouseEvent | PointerEvent | WheelEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) throw new Error("Viewport is not visible.");
    return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
  };
  const zoom = (x: number, y: number, factor: string) => { try { render(zoomDeep(readView(), x, y, WIDTH, HEIGHT, factor)); } catch (error) { fail(error); } };
  const updateList = () => {
    saved.replaceChildren(new Option("Select saved view…", ""));
    for (const item of views) saved.add(new Option(item.name, item.id));
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) views = parsed.slice(0, 50).flatMap((entry: SavedDeep) => {
      try { return typeof entry.id === "string" && typeof entry.name === "string" ? [{ id: entry.id, name: entry.name.slice(0, 48), view: normalizeDeepView(entry.view) }] : []; } catch { return []; }
    });
  } catch { views = []; }
  updateList();
  const persist = (): boolean => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(views)); return true; } catch { return false; } };
  open.addEventListener("click", () => {
    if (!dialog.open) dialog.showModal();
    try {
      if (!view) { const current = currentView(); view = normalizeDeepView({ centerRe: String(current.re), centerIm: String(current.im), scale: String(current.scale), digits: 64, maxIter: 128 }); }
      showView(view); render(view);
    } catch {
      view = { centerRe: "-0.5", centerIm: "0", scale: "0.0125", digits: 64, maxIter: 128 };
      showView(view); status.textContent = "The current view is outside the supported range. Enter coordinates and press Render.";
    }
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", stop);
  get<HTMLButtonElement>("deep-render").addEventListener("click", renderFields);
  get<HTMLButtonElement>("deep-cancel").addEventListener("click", () => { stop(); status.textContent = "Render cancelled."; });
  get<HTMLButtonElement>("deep-zoom-in").addEventListener("click", () => zoom(WIDTH / 2, HEIGHT / 2, "0.5"));
  get<HTMLButtonElement>("deep-zoom-out").addEventListener("click", () => zoom(WIDTH / 2, HEIGHT / 2, "2"));
  canvas.addEventListener("wheel", e => { e.preventDefault(); try { const p = getPoint(e); zoom(p.x, p.y, e.deltaY < 0 ? "0.5" : "2"); } catch (error) { fail(error); } }, { passive: false });
  canvas.addEventListener("dblclick", e => { try { const p = getPoint(e); zoom(p.x, p.y, "0.5"); } catch (error) { fail(error); } });
  canvas.addEventListener("pointerdown", e => { if (e.button !== 0) return; dragging = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", e => { if (dragging?.id === e.pointerId && Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) > 3) dragging.moved = true; });
  const endDrag = (e: PointerEvent) => {
    if (!dragging || dragging.id !== e.pointerId) return;
    const start = dragging; dragging = null;
    if (e.type !== "pointerup" || !start.moved) return;
    try { const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return; render(panDeep(readView(), (e.clientX - start.x) * WIDTH / r.width, (e.clientY - start.y) * HEIGHT / r.height)); } catch (error) { fail(error); }
  };
  canvas.addEventListener("pointerup", endDrag); canvas.addEventListener("pointercancel", endDrag);
  get<HTMLButtonElement>("deep-save").addEventListener("click", () => {
    try {
      const v = readView(), entry = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: name.value.trim().slice(0, 48) || "Deep Mandelbrot", view: v };
      views = [entry, ...views].slice(0, 50); if (!persist()) { views.shift(); throw new Error("Could not save: local storage is unavailable."); }
      view = v; updateList(); saved.value = entry.id; status.textContent = "Deep view saved locally.";
    } catch (error) { fail(error); }
  });
  saved.addEventListener("change", () => { const item = views.find(v => v.id === saved.value); if (item) render(item.view); });
  get<HTMLButtonElement>("deep-delete").addEventListener("click", () => { const id = saved.value; if (!id) return; const old = views; views = views.filter(v => v.id !== id); if (!persist()) { views = old; status.textContent = "Could not delete: local storage is unavailable."; return; } updateList(); status.textContent = "Saved view deleted."; });
  get<HTMLButtonElement>("deep-share").addEventListener("click", async () => {
    try {
      const v = readView(), url = new URL(window.location.href), params = new URLSearchParams(url.hash.slice(1));
      url.searchParams.delete("workspace-area"); params.set("dz", JSON.stringify(v)); url.hash = params.toString(); linkText.value = url.toString(); linkText.hidden = false;
      try { await navigator.clipboard.writeText(url.toString()); status.textContent = "Deep-view link copied."; }
      catch { status.textContent = "Copy the deep-view link below."; }
    } catch (error) { fail(error); }
  });
  try {
    const encoded = new URLSearchParams(initialHash.slice(1)).get("dz");
    if (encoded && encoded.length <= 300_000) { view = normalizeDeepView(JSON.parse(encoded) as DeepView); showView(view); dialog.showModal(); render(view); }
  } catch { status.textContent = "The deep-view link is invalid."; }
}
