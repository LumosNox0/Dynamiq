import type { RenderParams } from "./types";

export type TimelineEasing = "linear" | "easeInOut" | "cubic";

export interface TimelineKeyframe {
  id: string;
  label: string;
  centerRe: number;
  centerIm: number;
  scale: number;
  colorPhase: number;
  juliaRe: number;
  juliaIm: number;
  paramA: number;
  paramB: number;
  paramP: number;
  easing: TimelineEasing;
}

export interface InterpolatedFrame {
  centerRe: number;
  centerIm: number;
  scale: number;
  colorPhase: number;
  juliaRe: number;
  juliaIm: number;
  paramA: number;
  paramB: number;
  paramP: number;
}

export function applyEasing(t: number, easing: TimelineEasing): number {
  const c = Math.max(0, Math.min(1, t));
  if (easing === "easeInOut") return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
  if (easing === "cubic") return c * c * (3 - 2 * c);
  return c;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Interpolates between keyframes using log-space scaling so zoom velocity feels uniform.
 */
export function sampleTimeline(keyframes: TimelineKeyframe[], progress: number): InterpolatedFrame | null {
  if (keyframes.length === 0) return null;
  if (keyframes.length === 1) {
    const k = keyframes[0];
    return {
      centerRe: k.centerRe,
      centerIm: k.centerIm,
      scale: k.scale,
      colorPhase: k.colorPhase,
      juliaRe: k.juliaRe,
      juliaIm: k.juliaIm,
      paramA: k.paramA,
      paramB: k.paramB,
      paramP: k.paramP,
    };
  }
  const p = Math.max(0, Math.min(1, progress));
  const segCount = keyframes.length - 1;
  const scaled = p * segCount;
  const segIdx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = applyEasing(scaled - segIdx, keyframes[segIdx].easing);
  const a = keyframes[segIdx];
  const b = keyframes[segIdx + 1];

  const logScale = lerp(Math.log(Math.max(1e-16, a.scale)), Math.log(Math.max(1e-16, b.scale)), localT);
  return {
    centerRe: lerp(a.centerRe, b.centerRe, localT),
    centerIm: lerp(a.centerIm, b.centerIm, localT),
    scale: Math.exp(logScale),
    colorPhase: ((lerp(a.colorPhase, b.colorPhase, localT) % 1) + 1) % 1,
    juliaRe: lerp(a.juliaRe, b.juliaRe, localT),
    juliaIm: lerp(a.juliaIm, b.juliaIm, localT),
    paramA: lerp(a.paramA, b.paramA, localT),
    paramB: lerp(a.paramB, b.paramB, localT),
    paramP: lerp(a.paramP, b.paramP, localT),
  };
}

export function setupTimelineDialog(hooks: {
  captureState: () => { params: RenderParams; colorPhase: number };
  applyFrame: (frame: InterpolatedFrame, interactive: boolean) => void;
  getCanvas: () => HTMLCanvasElement;
}): { open: () => void } {
  const dialog = document.getElementById("timeline-dialog") as HTMLDialogElement | null;
  const openBtn = document.getElementById("timeline-open") as HTMLButtonElement | null;
  const closeBtn = document.getElementById("timeline-close") as HTMLButtonElement | null;
  const listEl = document.getElementById("tl-keyframes") as HTMLElement | null;
  const addBtn = document.getElementById("tl-add") as HTMLButtonElement | null;
  const clearBtn = document.getElementById("tl-clear") as HTMLButtonElement | null;
  const playBtn = document.getElementById("tl-play") as HTMLButtonElement | null;
  const stopBtn = document.getElementById("tl-stop") as HTMLButtonElement | null;
  const exportBtn = document.getElementById("tl-export-webm") as HTMLButtonElement | null;
  const scrubEl = document.getElementById("tl-scrub") as HTMLInputElement | null;
  const durationEl = document.getElementById("tl-duration") as HTMLInputElement | null;
  const easingEl = document.getElementById("tl-easing") as HTMLSelectElement | null;
  const statusEl = document.getElementById("tl-status") as HTMLElement | null;

  if (!dialog) return { open: () => {} };

  let keyframes: TimelineKeyframe[] = [];
  let playing = false;
  let rafId: number | null = null;
  let playStart = 0;

  const setStatus = (msg: string) => {
    if (statusEl) statusEl.textContent = msg;
  };

  const renderList = () => {
    if (!listEl) return;
    listEl.replaceChildren();
    if (keyframes.length === 0) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "Add at least 2 keyframes (move/zoom the main viewport between captures).";
      listEl.append(p);
      return;
    }
    keyframes.forEach((kf, idx) => {
      const row = document.createElement("div");
      row.className = "tl-row";
      const label = document.createElement("span");
      label.className = "saved-name";
      label.textContent = `#${idx + 1} · (${kf.centerRe.toFixed(4)}, ${kf.centerIm.toFixed(4)}) · s=${kf.scale.toExponential(1)}`;
      const go = document.createElement("button");
      go.type = "button";
      go.className = "btn-secondary";
      go.textContent = "Go";
      go.addEventListener("click", () => hooks.applyFrame(kf, false));
      const del = document.createElement("button");
      del.type = "button";
      del.className = "btn-secondary";
      del.textContent = "×";
      del.addEventListener("click", () => {
        keyframes.splice(idx, 1);
        renderList();
      });
      row.append(label, go, del);
      listEl.append(row);
    });
  };

  const stop = () => {
    playing = false;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const addKeyframe = () => {
    const snap = hooks.captureState();
    keyframes.push({
      id: `kf_${Date.now().toString(36)}_${keyframes.length}`,
      label: `Frame ${keyframes.length + 1}`,
      centerRe: snap.params.view.centerRe,
      centerIm: snap.params.view.centerIm,
      scale: snap.params.view.scale,
      colorPhase: snap.colorPhase,
      juliaRe: snap.params.juliaRe,
      juliaIm: snap.params.juliaIm,
      paramA: snap.params.paramA ?? 1,
      paramB: snap.params.paramB ?? 0,
      paramP: snap.params.paramP ?? 0.5,
      easing: (easingEl?.value as TimelineEasing) || "easeInOut",
    });
    renderList();
    setStatus(`Captured keyframe #${keyframes.length}.`);
  };

  const play = (onDone?: () => void) => {
    if (keyframes.length < 2) {
      setStatus("Need at least 2 keyframes to animate.");
      return;
    }
    stop();
    playing = true;
    const durationMs = Math.max(1000, Number(durationEl?.value ?? 6) * 1000);
    playStart = performance.now();
    const tick = (now: number) => {
      if (!playing) return;
      const p = Math.min(1, (now - playStart) / durationMs);
      if (scrubEl) scrubEl.value = String(p);
      const frame = sampleTimeline(keyframes, p);
      if (frame) hooks.applyFrame(frame, p < 1);
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        playing = false;
        setStatus("Playback complete.");
        onDone?.();
      }
    };
    rafId = requestAnimationFrame(tick);
  };

  const exportWebm = async () => {
    if (keyframes.length < 2) {
      setStatus("Add at least 2 keyframes before exporting video.");
      return;
    }
    const canvas = hooks.getCanvas();
    const hasCapture = typeof canvas.captureStream === "function" && typeof MediaRecorder !== "undefined";
    if (!hasCapture) {
      // Fallback: download midpoint PNG frame when MediaRecorder is unavailable
      const mid = sampleTimeline(keyframes, 0.5);
      if (mid) hooks.applyFrame(mid, false);
      setStatus("WebM MediaRecorder is unavailable in this browser; previewed midpoint frame instead.");
      return;
    }

    try {
      const stream = canvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
        ? "video/webm;codecs=vp9"
        : "video/webm";
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `dynamiq-animation-${Date.now()}.webm`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        setStatus("Exported WebM animation.");
      };
      recorder.start();
      setStatus("Recording WebM animation on the main canvas…");
      play(() => {
        if (recorder.state !== "inactive") recorder.stop();
      });
    } catch {
      setStatus("Could not start WebM recording in this browser context.");
    }
  };

  const open = () => {
    renderList();
    if (!dialog.open) dialog.showModal();
  };

  openBtn?.addEventListener("click", open);
  closeBtn?.addEventListener("click", () => {
    stop();
    dialog.close();
  });
  dialog.addEventListener("close", stop);
  addBtn?.addEventListener("click", addKeyframe);
  clearBtn?.addEventListener("click", () => {
    stop();
    keyframes = [];
    renderList();
    setStatus("Timeline cleared.");
  });
  playBtn?.addEventListener("click", () => play());
  stopBtn?.addEventListener("click", () => {
    stop();
    setStatus("Playback paused.");
  });
  exportBtn?.addEventListener("click", () => void exportWebm());
  scrubEl?.addEventListener("input", () => {
    stop();
    const frame = sampleTimeline(keyframes, Number(scrubEl.value));
    if (frame) hooks.applyFrame(frame, true);
  });

  return { open };
}
