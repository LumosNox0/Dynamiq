import { renderDeepFractal, type DeepView, type DeepReuse } from "./deep-math";

self.onmessage = (event: MessageEvent<{ jobId?: number; view: DeepView; width: number; height: number; reuse?: DeepReuse }>) => {
  const { jobId, view, width, height, reuse } = event.data;
  try {
    const result = renderDeepFractal(
      view,
      width,
      height,
      (rows) => self.postMessage({ type: "progress", jobId, rows, height }),
      reuse,
    );
    self.postMessage(
      { type: "complete", jobId, ...result },
      { transfer: [result.iter.buffer, result.mu.buffer, result.sign.buffer] },
    );
  } catch (error) {
    self.postMessage({
      type: "error",
      jobId,
      message: error instanceof Error ? error.message : "Deep render failed.",
    });
  }
};
