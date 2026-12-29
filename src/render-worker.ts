import { compileFormula, type CompiledFormula } from "./formula";
import { renderEscapeField, renderSupersampledImageData } from "./fractal";
import type { RenderParams } from "./types";

interface RenderRequest {
  id: number;
  kind?: "field" | "image";
  width: number;
  height: number;
  params: RenderParams;
  colorPhase?: number;
  enableSolidGuess: boolean;
}

let cachedFormulaSource: string | null = null;
let cachedCompiled: CompiledFormula | null = null;

self.onmessage = (event: MessageEvent<RenderRequest>) => {
  const { id, kind = "field", width, height, params, colorPhase = 0, enableSolidGuess } = event.data;
  try {
    let compiled: CompiledFormula | null = null;
    if (params.preset === "custom") {
      if (cachedFormulaSource !== params.formula || !cachedCompiled) {
        cachedCompiled = compileFormula(params.formula);
        cachedFormulaSource = params.formula;
      }
      compiled = cachedCompiled;
    }

    if (kind === "image") {
      const image = renderSupersampledImageData(width, height, params, compiled, colorPhase, enableSolidGuess);
      self.postMessage(
        { type: "image", id, width: image.width, height: image.height, data: image.data.buffer },
        { transfer: [image.data.buffer] },
      );
      return;
    }

    const field = renderEscapeField(width, height, params, compiled, enableSolidGuess);
    const transfer: Transferable[] = [
      field.iter.buffer,
      field.mu.buffer,
      field.trapMin.buffer,
      field.trapMax.buffer,
      field.trapMean.buffer,
      field.angle.buffer,
      field.dist.buffer,
      field.sign.buffer,
    ];
    if (field.root) transfer.push(field.root.buffer);
    if (field.lyapunov) transfer.push(field.lyapunov.buffer);
    if (field.curvature) transfer.push(field.curvature.buffer);
    if (field.stripe) transfer.push(field.stripe.buffer);
    if (field.domainPhase) transfer.push(field.domainPhase.buffer);
    if (field.domainMag) transfer.push(field.domainMag.buffer);

    self.postMessage({ type: "complete", id, field }, { transfer });
  } catch (error) {
    self.postMessage({
      type: "error",
      id,
      message: error instanceof Error ? error.message : "Render worker failed.",
    });
  }
};
