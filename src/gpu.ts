import type { EscapeField } from "./fractal";
import type { RenderParams } from "./types";

// Float32 GPU coordinates lose adjacent pixels at deep zooms: prefer f64 there.
export function supportsGpu(p: RenderParams): boolean {
  return (p.preset === "mandelbrot" || p.preset === "julia") &&
    ["smooth", "bands", "binary"].includes(p.outcolorMode) &&
    p.maxIter >= 1 && p.maxIter <= 2048 && p.view.scale >= Math.max(1e-6, Math.max(Math.abs(p.view.centerRe), Math.abs(p.view.centerIm)) * 1e-6) &&
    p.view.scale <= 1e10 && [p.view.centerRe, p.view.centerIm, p.juliaRe, p.juliaIm].every(v => Number.isFinite(v) && Math.abs(v) <= 1e12) &&
    Number.isFinite(p.bailoutRadius) && p.bailoutRadius >= 2;
}

const vertex = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0., 1.); }`;
const fragment = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size, center, julia;
uniform float scale, ysign, bailout;
uniform int maxIter, isJulia;
out vec4 result;
void main() {
  vec2 xy = gl_FragCoord.xy - vec2(.5);
  vec2 p = center + vec2((xy.x - size.x*.5)*scale, ysign*(xy.y - size.y*.5)*scale);
  vec2 c = isJulia == 1 ? julia : p;
  vec2 z = isJulia == 1 ? p : vec2(0.);
  float mag = dot(z,z);
  int it = 0;
  for (int k=0; k<2048; k++) {
    if (it >= maxIter || mag > bailout*bailout || isnan(mag)) break;
    z = vec2(z.x*z.x-z.y*z.y, 2.*z.x*z.y) + c;
    mag = dot(z,z); it++;
  }
  float mu = float(it);
  if (it < maxIter && !isinf(mag) && !isnan(mag) && mag > 1.)
    mu = float(it)+1.-log(max(1e-12, log(mag)*.5/log(bailout)))/log(2.);
  result = vec4(float(it), mu, z.y >= 0. ? 1. : 0., 1.);
}`;

let context: WebGL2RenderingContext | null | undefined;
let program: WebGLProgram | null = null;
function getContext(): WebGL2RenderingContext | null {
  if (context !== undefined) return context;
  try { context = document.createElement("canvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: false }); }
  catch { context = null; }
  const gl = context;
  if (!gl || !gl.getExtension("EXT_color_buffer_float")) return context = null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type); if (!shader) throw new Error("Shader allocation failed");
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || "Shader compile failed");
    return shader;
  };
  try {
    const vs = compile(gl.VERTEX_SHADER, vertex), fs = compile(gl.FRAGMENT_SHADER, fragment);
    program = gl.createProgram(); if (!program) throw new Error("Program allocation failed");
    gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "Shader link failed");
    const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "position"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    return gl;
  } catch { context = null; program = null; return null; }
}

/** Returns null when the GPU cannot safely render the requested field. */
export function renderGpuField(width: number, height: number, p: RenderParams): EscapeField | null {
  if (!supportsGpu(p) || width <= 0 || height <= 0 || width * height > 1_500_000) return null;
  const gl = getContext(); if (!gl || !program || gl.isContextLost()) return null;
  const texture = gl.createTexture(), framebuffer = gl.createFramebuffer();
  if (!texture || !framebuffer) return null;
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.useProgram(program); gl.viewport(0, 0, width, height);
    const loc = (name: string) => gl.getUniformLocation(program!, name);
    gl.uniform2f(loc("size"), width, height); gl.uniform2f(loc("center"), p.view.centerRe, p.view.centerIm);
    gl.uniform2f(loc("julia"), p.juliaRe, p.juliaIm); gl.uniform1f(loc("scale"), p.view.scale);
    gl.uniform1f(loc("ysign"), p.flipIm ? 1 : -1); gl.uniform1f(loc("bailout"), p.bailoutRadius);
    gl.uniform1i(loc("maxIter"), p.maxIter); gl.uniform1i(loc("isJulia"), p.preset === "julia" ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const raw = new Float32Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, raw);
    if (gl.getError() !== gl.NO_ERROR) return null;
    const n = width * height, iter = new Int32Array(n), mu = new Float32Array(n), sign = new Uint8Array(n);
    for (let i = 0; i < n; i++) { iter[i] = raw[i*4]; mu[i] = raw[i*4+1]; sign[i] = raw[i*4+2]; }
    return { width, height, maxIter: p.maxIter, view: { ...p.view }, flipIm: p.flipIm, iter, mu, sign,
      trapMin: new Float32Array(n), trapMax: new Float32Array(n), trapMean: new Float32Array(n), angle: new Float32Array(n), dist: new Float32Array(n) };
  } catch { return null; }
  finally { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(framebuffer); gl.deleteTexture(texture); }
}
