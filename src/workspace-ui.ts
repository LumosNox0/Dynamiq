import "./styles.css";
import { area, areas, closeArea, neighborAfterClose, setSplitRatio, splitArea, type WorkspaceNode } from "./workspace";
import type { ViewState } from "./types";
import "./workspace-ui.css";

type EditorApi = { inspector: HTMLElement; hash(): string; view(): ViewState; setView(view: ViewState): void };
type EditorWindow = Window & { workspaceEditor?: EditorApi };
type HostWindow = Window & {
  workspaceEditorReady?: (id: string) => void;
  workspaceSelect?: (id: string) => void;
  workspaceNavigationChanged?: (id: string, view: ViewState) => void;
  workspaceModeChanged?: (id: string, mode: "2d" | "3d" | "buddhabrot") => void;
};
type Cell = { element: HTMLElement; frame: HTMLIFrameElement; linked: HTMLInputElement };
type Rect = { x: number; y: number; w: number; h: number };

const app = document.getElementById("app")!;
app.replaceChildren();
app.className = "workspace-shell";
const surface = document.createElement("main"); surface.className = "workspace-surface";
const inspectorPanel = document.createElement("aside"); inspectorPanel.className = "workspace-inspector";
const heading = document.createElement("div"); heading.className = "workspace-inspector-heading"; heading.textContent = "Selected view";
const inspectorSlot = document.createElement("div"); inspectorSlot.className = "workspace-inspector-slot";
const controlsToggle = document.createElement("button"); controlsToggle.type = "button"; controlsToggle.className = "workspace-controls-toggle";
controlsToggle.textContent = "Controls"; controlsToggle.setAttribute("aria-expanded", "true"); controlsToggle.setAttribute("aria-label", "Toggle controls");
controlsToggle.addEventListener("click", () => {
  const collapsed = app.classList.toggle("controls-collapsed");
  controlsToggle.setAttribute("aria-expanded", String(!collapsed));
});
surface.append(controlsToggle);
inspectorPanel.append(heading, inspectorSlot); app.append(surface, inspectorPanel);
let tree: WorkspaceNode = area("view-1");
let selected = "view-1";
let sequence = 1;
let propagating = false;
const cells = new Map<string, Cell>();
const cellModes = new Map<string, "2d" | "3d" | "buddhabrot">();
const dividers = new Map<string, HTMLElement>();
const host = window as HostWindow;

function editor(id: string): EditorApi | undefined {
  return (cells.get(id)?.frame.contentWindow as EditorWindow | null)?.workspaceEditor;
}
function syncShellMode(): void {
  const activeMode = cellModes.get(selected) ?? "2d";
  app.classList.toggle("studio-shell-active", activeMode !== "2d");
}
function select(id: string): void {
  if (!cells.has(id)) return;
  selected = id;
  for (const [cellId, cell] of cells) cell.element.classList.toggle("selected", cellId === id);
  heading.textContent = `Selected view ${id.replace("view-", "")}`;
  const api = editor(id);
  inspectorSlot.replaceChildren(...(api ? [api.inspector] : []));
  syncShellMode();
}
function button(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.title = title; b.setAttribute("aria-label", title);
  b.addEventListener("click", event => { event.stopPropagation(); onClick(); }); return b;
}
function makeCell(id: string, hash: string): void {
  const element = document.createElement("section"); element.className = "workspace-cell"; element.setAttribute("aria-label", `Fractal ${id}`);
  const bar = document.createElement("div"); bar.className = "workspace-cell-bar";
  const title = document.createElement("span"); title.textContent = `View ${id.replace("view-", "")}`;
  const linked = document.createElement("input"); linked.type = "checkbox";
  const linkLabel = document.createElement("label"); linkLabel.title = "Link navigation with other linked views"; linkLabel.append(linked, " Link");
  bar.append(title, linkLabel,
    button("↔", "Split left and right", () => split(id, "horizontal")),
    button("↕", "Split top and bottom", () => split(id, "vertical")),
    button("×", "Close view", () => close(id)));
  const frame = document.createElement("iframe"); frame.title = `Fractal ${id}`; frame.allowFullscreen = true;
  const url = new URL(window.location.href); url.searchParams.set("workspace-area", id); url.hash = hash; frame.src = url.toString();
  element.addEventListener("pointerdown", () => select(id));
  frame.addEventListener("focus", () => select(id));
  element.append(bar, frame); surface.append(element);
  cells.set(id, { element, frame, linked });
}
function split(id: string, direction: "horizontal" | "vertical"): void {
  const api = editor(id); if (!api) return;
  const next = `view-${++sequence}`;
  tree = splitArea(tree, id, direction, next, `split-${sequence}`);
  makeCell(next, api.hash()); selected = next; select(next); layout();
}
function close(id: string): void {
  if (areas(tree).length === 1) return;
  const neighbor = neighborAfterClose(tree, id);
  tree = closeArea(tree, id);
  if (selected === id) { inspectorSlot.replaceChildren(); selected = neighbor ?? areas(tree)[0].id; }
  cells.get(id)?.element.remove(); cells.delete(id); cellModes.delete(id);
  select(selected); layout();
}
function position(el: HTMLElement, r: Rect): void {
  el.style.left = `${r.x}%`; el.style.top = `${r.y}%`; el.style.width = `${r.w}%`; el.style.height = `${r.h}%`;
}
function layout(): void {
  const used = new Set<string>();
  function visit(node: WorkspaceNode, r: Rect): void {
    if (node.kind === "area") { const cell = cells.get(node.id); if (cell) position(cell.element, r); return; }
    used.add(node.id);
    let divider = dividers.get(node.id);
    if (!divider) {
      divider = document.createElement("div"); divider.className = "workspace-divider"; divider.tabIndex = 0; divider.setAttribute("role", "separator");
      const id = node.id;
      divider.addEventListener("pointerdown", e => {
        if (e.button !== 0) return; e.preventDefault(); divider!.setPointerCapture(e.pointerId);
        const move = (event: PointerEvent) => {
          const box = surface.getBoundingClientRect();
          const current = divider!.dataset;
          const start = Number(current.start), length = Number(current.length);
          const point = current.axis === "x" ? (event.clientX - box.left) / box.width * 100 : (event.clientY - box.top) / box.height * 100;
          if (length > 0) { tree = setSplitRatio(tree, id, (point - start) / length); layout(); }
        };
        const end = () => { divider!.removeEventListener("pointermove", move); divider!.removeEventListener("pointerup", end); divider!.removeEventListener("pointercancel", end); };
        divider!.addEventListener("pointermove", move); divider!.addEventListener("pointerup", end); divider!.addEventListener("pointercancel", end);
      });
      divider.addEventListener("keydown", e => {
        const horizontal = divider!.dataset.axis === "x";
        if (!(horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]).includes(e.key)) return;
        e.preventDefault(); const delta = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -0.02 : 0.02;
        tree = setSplitRatio(tree, id, Number(divider!.dataset.ratio) + delta); layout();
      });
      surface.append(divider); dividers.set(node.id, divider);
    }
    const horizontal = node.direction === "horizontal";
    divider.dataset.axis = horizontal ? "x" : "y"; divider.dataset.start = String(horizontal ? r.x : r.y); divider.dataset.length = String(horizontal ? r.w : r.h); divider.dataset.ratio = String(node.ratio);
    divider.setAttribute("aria-orientation", horizontal ? "vertical" : "horizontal"); divider.setAttribute("aria-label", "Resize views");
    divider.classList.toggle("horizontal-split", horizontal);
    if (horizontal) {
      const size = r.w * node.ratio;
      position(divider, { x: r.x + size, y: r.y, w: 0, h: r.h });
      visit(node.first, { ...r, w: size }); visit(node.second, { ...r, x: r.x + size, w: r.w - size });
    } else {
      const size = r.h * node.ratio;
      position(divider, { x: r.x, y: r.y + size, w: r.w, h: 0 });
      visit(node.first, { ...r, h: size }); visit(node.second, { ...r, y: r.y + size, h: r.h - size });
    }
  }
  visit(tree, { x: 0, y: 0, w: 100, h: 100 });
  for (const [id, divider] of dividers) if (!used.has(id)) { divider.remove(); dividers.delete(id); }
}
host.workspaceSelect = select;
host.workspaceEditorReady = id => { if (id === selected) select(id); };
host.workspaceNavigationChanged = (id, view) => {
  if (propagating || !cells.get(id)?.linked.checked) return;
  propagating = true;
  try { for (const [otherId, cell] of cells) if (otherId !== id && cell.linked.checked) editor(otherId)?.setView(view); }
  finally { propagating = false; }
};
host.workspaceModeChanged = (id, mode) => {
  cellModes.set(id, mode);
  if (id === selected) syncShellMode();
};
makeCell(selected, window.location.hash); select(selected); layout();
