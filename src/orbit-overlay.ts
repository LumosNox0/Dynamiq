import { clipSegment } from "./geometry";
import type { ComplexPoint, OrbitResult } from "./types";

export interface OrbitOverlayOptions {
  orbit: OrbitResult | null;
  secondaryOrbit?: OrbitResult | null;
  ctx: CanvasRenderingContext2D;
  isPrimaryCanvas: boolean;
  width: number;
  height: number;
  dpr: number;
  scaleDpr: boolean;
  selectedPoint: ComplexPoint | null;
  complexToScreen: (pt: ComplexPoint) => [number, number];
}

function strokeOrbitPath(
  orbit: OrbitResult,
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  complexToScreen: (pt: ComplexPoint) => [number, number],
  glowColor: string,
  lineColor: string,
  nodeColor: string,
  dashed = false,
): void {
  const pts = orbit.points;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (dashed && typeof ctx.setLineDash === "function") ctx.setLineDash([5, 4]);

  ctx.beginPath();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (![a.re, a.im, b.re, b.im].every(Number.isFinite)) continue;
    const [x0, y0] = complexToScreen(a);
    const [x1, y1] = complexToScreen(b);
    const segment = clipSegment(x0, y0, x1, y1, width, height);
    if (!segment) continue;
    ctx.moveTo(segment[0], segment[1]);
    ctx.lineTo(segment[2], segment[3]);
  }
  ctx.strokeStyle = glowColor;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.strokeStyle = lineColor;
  ctx.lineWidth = dashed ? 1.5 : 1.25;
  ctx.stroke();
  if (typeof ctx.setLineDash === "function") ctx.setLineDash([]);

  let visibleNodes = 0;
  for (let i = 1; i < pts.length && visibleNodes < 48; i++) {
    const p = pts[i];
    if (!Number.isFinite(p.re) || !Number.isFinite(p.im)) break;
    const [sx, sy] = complexToScreen(p);
    if (sx < -20 || sx > width + 20 || sy < -20 || sy > height + 20) continue;
    visibleNodes++;
    ctx.beginPath();
    ctx.arc(sx, sy, i === pts.length - 1 ? 4 : 2.3, 0, Math.PI * 2);
    ctx.fillStyle = nodeColor;
    ctx.fill();
  }
  ctx.restore();
}

export function renderOrbitOverlay(opts: OrbitOverlayOptions): void {
  const {
    orbit,
    secondaryOrbit,
    ctx,
    isPrimaryCanvas,
    width,
    height,
    dpr,
    scaleDpr,
    selectedPoint,
    complexToScreen,
  } = opts;
  ctx.save();
  if (scaleDpr) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (isPrimaryCanvas) {
    ctx.clearRect(0, 0, width, height);
  }
  if (!orbit || orbit.points.length === 0) {
    ctx.restore();
    return;
  }

  strokeOrbitPath(
    orbit,
    ctx,
    width,
    height,
    complexToScreen,
    "rgba(56, 189, 248, 0.25)",
    "rgba(248, 250, 252, 0.85)",
    orbit.escaped ? "#fbbf24" : "#38bdf8",
    false,
  );

  if (secondaryOrbit && secondaryOrbit.points.length > 0) {
    strokeOrbitPath(
      secondaryOrbit,
      ctx,
      width,
      height,
      complexToScreen,
      "rgba(244, 114, 182, 0.28)",
      "rgba(244, 114, 182, 0.92)",
      secondaryOrbit.escaped ? "#fb7185" : "#f472b6",
      true,
    );
  }

  const start = orbit.points[0];
  if (Number.isFinite(start.re) && Number.isFinite(start.im)) {
    const [x0, y0] = complexToScreen(start);
    if (x0 >= 0 && x0 <= width && y0 >= 0 && y0 <= height) {
      ctx.beginPath();
      ctx.arc(x0, y0, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = "#f8fafc";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#0ea5e9";
      ctx.stroke();
    }
  }

  // The selected parameter c may be on-screen even when its orbit is far away.
  if (selectedPoint && Number.isFinite(selectedPoint.re) && Number.isFinite(selectedPoint.im)) {
    const [x, y] = complexToScreen(selectedPoint);
    if (x >= 0 && x <= width && y >= 0 && y <= height) {
      ctx.beginPath();
      ctx.moveTo(x - 6, y);
      ctx.lineTo(x + 6, y);
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x, y + 6);
      ctx.strokeStyle = "#fbbf24";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  ctx.restore();
}
