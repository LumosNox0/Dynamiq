import type { CompiledFormula } from "./formula";
import { renderEscapeField, renderSupersampledImageData, type EscapeField } from "./fractal";
import type { RenderParams } from "./types";

interface WorkerMessage {
  type: "complete" | "image" | "error";
  id: number;
  field?: EscapeField;
  width?: number;
  height?: number;
  data?: ArrayBuffer;
  message?: string;
}

let renderWorker: Worker | null | undefined;
let nextJobId = 1;
const pending = new Map<number, (msg: WorkerMessage | null) => void>();

function getWorker(): Worker | null {
  if (renderWorker === null) return null;
  if (renderWorker) return renderWorker;
  if (typeof Worker === "undefined") return (renderWorker = null);
  try {
    const worker = new Worker(new URL("./render-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<WorkerMessage>) => {
      const data = event.data;
      const resolve = pending.get(data.id);
      if (!resolve) return;
      pending.delete(data.id);
      resolve(data);
    };
    worker.onerror = () => {
      for (const resolve of pending.values()) resolve(null);
      pending.clear();
      worker.terminate();
      renderWorker = null;
    };
    renderWorker = worker;
    return worker;
  } catch {
    renderWorker = null;
    return null;
  }
}

/** Runs escape-field rendering in a persistent Web Worker when available,
 * falling back cleanly to synchronous rendering on environments without Workers. */
export async function renderFieldOffthread(
  width: number,
  height: number,
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
  enableSolidGuess = true,
): Promise<EscapeField> {
  const worker = getWorker();
  if (!worker) {
    return renderEscapeField(width, height, params, compiledFormula, enableSolidGuess);
  }
  const id = nextJobId++;
  const msg = await new Promise<WorkerMessage | null>((resolve) => {
    pending.set(id, resolve);
    try {
      worker.postMessage({ id, kind: "field", width, height, params, enableSolidGuess });
    } catch {
      pending.delete(id);
      resolve(null);
    }
  });
  return msg?.type === "complete" && msg.field
    ? msg.field
    : renderEscapeField(width, height, params, compiledFormula, enableSolidGuess);
}

/** Renders a supersampled anti-aliased ImageData off-thread (or synchronously without Workers). */
export async function renderSupersampledOffthread(
  width: number,
  height: number,
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
  colorPhase = 0,
  enableSolidGuess = true,
): Promise<ImageData> {
  const worker = getWorker();
  if (!worker) {
    return renderSupersampledImageData(width, height, params, compiledFormula, colorPhase, enableSolidGuess);
  }
  const id = nextJobId++;
  const msg = await new Promise<WorkerMessage | null>((resolve) => {
    pending.set(id, resolve);
    try {
      worker.postMessage({ id, kind: "image", width, height, params, colorPhase, enableSolidGuess });
    } catch {
      pending.delete(id);
      resolve(null);
    }
  });
  if (msg?.type === "image" && msg.data && msg.width && msg.height) {
    return new ImageData(new Uint8ClampedArray(msg.data), msg.width, msg.height);
  }
  return renderSupersampledImageData(width, height, params, compiledFormula, colorPhase, enableSolidGuess);
}
