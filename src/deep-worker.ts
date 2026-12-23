import { renderDeepMandelbrot, type DeepView, type DeepReuse } from "./deep-math";

self.onmessage = (event: MessageEvent<{ view: DeepView; width: number; height: number; reuse?: DeepReuse }>) => {
  try {
    const { view, width, height, reuse } = event.data;
    const result = renderDeepMandelbrot(view, width, height, rows => self.postMessage({ type: "progress", rows, height }), reuse);
    self.postMessage({ type: "complete", ...result }, { transfer: [result.iter.buffer, result.mu.buffer, result.sign.buffer] });
  } catch (error) {
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : "Deep render failed." });
  }
};
