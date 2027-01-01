import type { EscapeField } from "./fractal";
import { buildPaletteLut, getPalette } from "./palettes";
import { PRESET_META, type PresetId, type RenderParams } from "./types";

const GPU_PRESET_ID: Partial<Record<PresetId, number>> = {
  mandelbrot: 0,
  julia: 1,
  burning_ship: 2,
  tricorn: 3,
  multibrot3: 4,
  celtic: 5,
};

function splitDs(value: number): [number, number] {
  const hi = Math.fround(value);
  const lo = Math.fround(value - hi);
  return [hi, lo];
}

// Emulated double-single (vec2 hi/lo) GPU precision reaches ~1e-13 before falling back to CPU f64.
export function supportsGpu(p: RenderParams): boolean {
  return GPU_PRESET_ID[p.preset] !== undefined &&
    ["smooth", "bands", "binary"].includes(p.outcolorMode) &&
    (!p.interiorMode || p.interiorMode === "flat") &&
    !p.reliefShading &&
    !(p.layers && p.layers.some((l) => l.enabled)) &&
    (p.supersample ?? 1) <= 1 &&
    p.maxIter >= 1 && p.maxIter <= 2048 &&
    p.view.scale >= Math.max(1e-13, Math.max(Math.abs(p.view.centerRe), Math.abs(p.view.centerIm)) * 1e-13) &&
    p.view.scale <= 1e10 &&
    [p.view.centerRe, p.view.centerIm, p.juliaRe, p.juliaIm].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e12) &&
    Number.isFinite(p.bailoutRadius) && p.bailoutRadius >= 2;
}

const vertex = `#version 300 es
in vec2 position;
void main() { gl_Position = vec4(position, 0., 1.); }`;

const dsLib = `
vec2 ds_quick_two_sum(float a, float b) {
  float s = a + b;
  float e = b - (s - a);
  return vec2(s, e);
}
vec2 ds_two_sum(float a, float b) {
  float s = a + b;
  float v = s - a;
  float e = (a - (s - v)) + (b - v);
  return vec2(s, e);
}
vec2 ds_add(vec2 a, vec2 b) {
  vec2 s = ds_two_sum(a.x, b.x);
  vec2 t = ds_two_sum(a.y, b.y);
  s.y += t.x;
  s = ds_quick_two_sum(s.x, s.y);
  s.y += t.y;
  return ds_quick_two_sum(s.x, s.y);
}
vec2 ds_sub(vec2 a, vec2 b) {
  return ds_add(a, vec2(-b.x, -b.y));
}
vec2 ds_mul(vec2 a, vec2 b) {
  const float SPLIT = 4097.0;
  float c1 = SPLIT * a.x;
  float a_hi = c1 - (c1 - a.x);
  float a_lo = a.x - a_hi;
  float c2 = SPLIT * b.x;
  float b_hi = c2 - (c2 - b.x);
  float b_lo = b.x - b_hi;
  float p = a.x * b.x;
  float e = ((a_hi * b_hi - p) + a_hi * b_lo + a_lo * b_hi) + a_lo * b_lo;
  e += a.x * b.y + a.y * b.x;
  return ds_quick_two_sum(p, e);
}
vec2 ds_abs(vec2 a) {
  return (a.x < 0.0 || (a.x == 0.0 && a.y < 0.0)) ? vec2(-a.x, -a.y) : a;
}
void step_ds(int presetId, inout vec2 zx, inout vec2 zy, vec2 cx, vec2 cy) {
  if (presetId == 2) {
    // Burning Ship
    vec2 ax = ds_abs(zx);
    vec2 ay = ds_abs(zy);
    vec2 nx = ds_add(ds_sub(ds_mul(ax, ax), ds_mul(ay, ay)), cx);
    vec2 ny = ds_add(ds_mul(ax, ay) * 2.0, cy);
    zx = nx;
    zy = ny;
  } else if (presetId == 3) {
    // Tricorn
    vec2 nx = ds_add(ds_sub(ds_mul(zx, zx), ds_mul(zy, zy)), cx);
    vec2 ny = ds_add(ds_mul(zx, zy) * -2.0, cy);
    zx = nx;
    zy = ny;
  } else if (presetId == 4) {
    // Multibrot z^3 + c
    vec2 r2 = ds_mul(zx, zx);
    vec2 i2 = ds_mul(zy, zy);
    vec2 nx = ds_add(ds_mul(zx, ds_sub(r2, ds_mul(i2, vec2(3.0, 0.0)))), cx);
    vec2 ny = ds_add(ds_mul(zy, ds_sub(ds_mul(r2, vec2(3.0, 0.0)), i2)), cy);
    zx = nx;
    zy = ny;
  } else if (presetId == 5) {
    // Celtic
    vec2 nx = ds_add(ds_abs(ds_sub(ds_mul(zx, zx), ds_mul(zy, zy))), cx);
    vec2 ny = ds_add(ds_mul(zx, zy) * 2.0, cy);
    zx = nx;
    zy = ny;
  } else {
    // Mandelbrot / Julia
    vec2 nx = ds_add(ds_sub(ds_mul(zx, zx), ds_mul(zy, zy)), cx);
    vec2 ny = ds_add(ds_mul(zx, zy) * 2.0, cy);
    zx = nx;
    zy = ny;
  }
}
`;

const fragmentField = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size, centerReDs, centerImDs, juliaReDs, juliaImDs, scaleDs;
uniform float ysign, bailout, logDegree;
uniform int maxIter, presetId;
out vec4 result;
${dsLib}
void main() {
  vec2 xy = gl_FragCoord.xy - vec2(0.5);
  vec2 dx = ds_mul(vec2(xy.x - size.x * 0.5, 0.0), scaleDs);
  vec2 dy = ds_mul(vec2(ysign * (xy.y - size.y * 0.5), 0.0), scaleDs);
  vec2 px = ds_add(centerReDs, dx);
  vec2 py = ds_add(centerImDs, dy);
  bool isJulia = presetId == 1;
  vec2 cx = isJulia ? juliaReDs : px;
  vec2 cy = isJulia ? juliaImDs : py;
  vec2 zx = isJulia ? px : vec2(0.0);
  vec2 zy = isJulia ? py : vec2(0.0);
  float bailSq = bailout * bailout;
  float mag = zx.x * zx.x + zy.x * zy.x;
  int it = 0;
  for (int k = 0; k < 2048; k++) {
    if (it >= maxIter || !(mag <= bailSq)) break;
    step_ds(presetId, zx, zy, cx, cy);
    mag = zx.x * zx.x + zy.x * zy.x;
    it++;
  }
  float mu = float(it);
  if (it < maxIter && !isinf(mag) && !isnan(mag) && mag > 1.0)
    mu = float(it) + 1.0 - log(max(1e-12, log(mag) * 0.5 / log(bailout))) / logDegree;
  result = vec4(float(it), mu, zy.x >= 0.0 ? 1.0 : 0.0, 1.0);
}`;

const fragmentColor = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size, centerReDs, centerImDs, juliaReDs, juliaImDs, scaleDs;
uniform float ysign, bailout, logDegree, phase;
uniform int maxIter, presetId, colorMode;
uniform vec3 interior;
uniform sampler2D paletteTex;
out vec4 result;
${dsLib}
void main() {
  vec2 xy = vec2(gl_FragCoord.x - 0.5, size.y - gl_FragCoord.y + 0.5);
  vec2 dx = ds_mul(vec2(xy.x - size.x * 0.5, 0.0), scaleDs);
  vec2 dy = ds_mul(vec2(ysign * (xy.y - size.y * 0.5), 0.0), scaleDs);
  vec2 px = ds_add(centerReDs, dx);
  vec2 py = ds_add(centerImDs, dy);
  bool isJulia = presetId == 1;
  vec2 cx = isJulia ? juliaReDs : px;
  vec2 cy = isJulia ? juliaImDs : py;
  vec2 zx = isJulia ? px : vec2(0.0);
  vec2 zy = isJulia ? py : vec2(0.0);
  float bailSq = bailout * bailout;
  float mag = zx.x * zx.x + zy.x * zy.x;
  int it = 0;
  for (int k = 0; k < 2048; k++) {
    if (it >= maxIter || !(mag <= bailSq)) break;
    step_ds(presetId, zx, zy, cx, cy);
    mag = zx.x * zx.x + zy.x * zy.x;
    it++;
  }
  if (it >= maxIter) {
    result = vec4(interior, 1.0);
    return;
  }
  float mu = float(it);
  if (!isinf(mag) && !isnan(mag) && mag > 1.0)
    mu = float(it) + 1.0 - log(max(1e-12, log(mag) * 0.5 / log(bailout))) / logDegree;
  float val = mu * 0.032 + phase;
  float shade = 1.0;
  if (colorMode == 1) {
    val = float(it) * 0.04 + phase;
  } else if (colorMode == 2) {
    val = mu * 0.025 + phase;
    shade = zy.x >= 0.0 ? 1.0 : 0.42;
  }
  float u = fract(fract(val) + 1.0);
  vec3 rgb = texture(paletteTex, vec2(u, 0.5)).rgb;
  result = vec4(rgb * shade, 1.0);
}`;

interface GpuResources {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  fieldProgram: WebGLProgram;
  colorProgram: WebGLProgram;
  fbo: WebGLFramebuffer;
  fboTex: WebGLTexture;
  fboW: number;
  fboH: number;
  readBuffer: Float32Array | null;
  paletteTex: WebGLTexture;
  paletteKey: string;
  fieldLocs: Record<string, WebGLUniformLocation | null>;
  colorLocs: Record<string, WebGLUniformLocation | null>;
}

let gpuRes: GpuResources | null | undefined;
const PALETTE_TEX_SIZE = 1024;
const paletteRgbaScratch = new Uint8Array(PALETTE_TEX_SIZE * 4);

function buildProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Shader allocation failed");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) || "Shader compile failed");
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Program allocation failed");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, "position");
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) || "Shader link failed");
  }
  return prog;
}

function disposeResources(res: GpuResources): void {
  const { gl } = res;
  try {
    gl.deleteFramebuffer(res.fbo);
    gl.deleteTexture(res.fboTex);
    gl.deleteTexture(res.paletteTex);
    gl.deleteProgram(res.fieldProgram);
    gl.deleteProgram(res.colorProgram);
  } catch {
    // Ignore errors when context is already lost
  }
}

function getResources(): GpuResources | null {
  if (gpuRes === null) return null;
  if (gpuRes && !gpuRes.gl.isContextLost()) return gpuRes;
  if (gpuRes) {
    disposeResources(gpuRes);
    gpuRes = undefined;
  }
  if (typeof document === "undefined") return (gpuRes = null);
  try {
    const canvas = document.createElement("canvas");
    canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      if (gpuRes?.canvas === canvas) {
        gpuRes = undefined;
      }
    });
    const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: false });
    if (!gl || !gl.getExtension("EXT_color_buffer_float")) return (gpuRes = null);
    const fieldProgram = buildProgram(gl, vertex, fragmentField);
    const colorProgram = buildProgram(gl, vertex, fragmentColor);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const fieldPos = gl.getAttribLocation(fieldProgram, "position");
    gl.enableVertexAttribArray(fieldPos);
    gl.vertexAttribPointer(fieldPos, 2, gl.FLOAT, false, 0, 0);
    const colorPos = gl.getAttribLocation(colorProgram, "position");
    gl.enableVertexAttribArray(colorPos);
    gl.vertexAttribPointer(colorPos, 2, gl.FLOAT, false, 0, 0);

    const fbo = gl.createFramebuffer();
    const fboTex = gl.createTexture();
    const paletteTex = gl.createTexture();
    if (!fbo || !fboTex || !paletteTex) return (gpuRes = null);

    gl.bindTexture(gl.TEXTURE_2D, paletteTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const locMap = (prog: WebGLProgram, names: string[]) =>
      Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(prog, n)]));

    gpuRes = {
      gl,
      canvas,
      fieldProgram,
      colorProgram,
      fbo,
      fboTex,
      fboW: 0,
      fboH: 0,
      readBuffer: null,
      paletteTex,
      paletteKey: "",
      fieldLocs: locMap(fieldProgram, [
        "size",
        "centerReDs",
        "centerImDs",
        "juliaReDs",
        "juliaImDs",
        "scaleDs",
        "ysign",
        "bailout",
        "logDegree",
        "maxIter",
        "presetId",
      ]),
      colorLocs: locMap(colorProgram, [
        "size",
        "centerReDs",
        "centerImDs",
        "juliaReDs",
        "juliaImDs",
        "scaleDs",
        "ysign",
        "bailout",
        "logDegree",
        "phase",
        "maxIter",
        "presetId",
        "colorMode",
        "interior",
        "paletteTex",
      ]),
    };
    return gpuRes;
  } catch {
    gpuRes = null;
    return null;
  }
}

export function invalidateGpuPaletteCache(): void {
  if (gpuRes) gpuRes.paletteKey = "";
}

/** Ensures the reusable offscreen RGBA32F texture/framebuffer matches dimensions. */
function ensureFbo(res: GpuResources, width: number, height: number): boolean {
  const { gl } = res;
  gl.bindFramebuffer(gl.FRAMEBUFFER, res.fbo);
  if (res.fboW === width && res.fboH === height) return true;
  gl.bindTexture(gl.TEXTURE_2D, res.fboTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, height, 0, gl.RGBA, gl.FLOAT, null);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.fboTex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    res.fboW = 0;
    res.fboH = 0;
    return false;
  }
  res.fboW = width;
  res.fboH = height;
  res.readBuffer = new Float32Array(width * height * 4);
  return true;
}

function ensurePaletteTexture(res: GpuResources, paletteId: RenderParams["palette"]): void {
  const def = getPalette(paletteId);
  const key = paletteId === "custom" ? JSON.stringify(def) : paletteId;
  if (res.paletteKey === key) return;
  const lut = buildPaletteLut(paletteId, PALETTE_TEX_SIZE);
  for (let i = 0; i < PALETTE_TEX_SIZE; i++) {
    paletteRgbaScratch[i * 4] = lut[i * 3];
    paletteRgbaScratch[i * 4 + 1] = lut[i * 3 + 1];
    paletteRgbaScratch[i * 4 + 2] = lut[i * 3 + 2];
    paletteRgbaScratch[i * 4 + 3] = 255;
  }
  const { gl } = res;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, res.paletteTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, PALETTE_TEX_SIZE, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, paletteRgbaScratch);
  res.paletteKey = key;
}

function uploadDsUniforms(
  gl: WebGL2RenderingContext,
  locs: Record<string, WebGLUniformLocation | null>,
  width: number,
  height: number,
  p: RenderParams,
): void {
  const [cReHi, cReLo] = splitDs(p.view.centerRe);
  const [cImHi, cImLo] = splitDs(p.view.centerIm);
  const [jReHi, jReLo] = splitDs(p.juliaRe);
  const [jImHi, jImLo] = splitDs(p.juliaIm);
  const [sHi, sLo] = splitDs(p.view.scale);
  gl.uniform2f(locs.size, width, height);
  gl.uniform2f(locs.centerReDs, cReHi, cReLo);
  gl.uniform2f(locs.centerImDs, cImHi, cImLo);
  gl.uniform2f(locs.juliaReDs, jReHi, jReLo);
  gl.uniform2f(locs.juliaImDs, jImHi, jImLo);
  gl.uniform2f(locs.scaleDs, sHi, sLo);
  gl.uniform1f(locs.ysign, p.flipIm ? 1 : -1);
  gl.uniform1f(locs.bailout, p.bailoutRadius);
  gl.uniform1f(locs.logDegree, Math.log(PRESET_META[p.preset].degree));
  gl.uniform1i(locs.maxIter, p.maxIter);
  gl.uniform1i(locs.presetId, GPU_PRESET_ID[p.preset] ?? 0);
}

/** Fast GPU path: renders and colorizes directly in WebGL2 using emulated fp64 + 1D palette texture. */
export function renderGpuToCanvas(
  targetCtx: CanvasRenderingContext2D,
  targetWidth: number,
  targetHeight: number,
  width: number,
  height: number,
  p: RenderParams,
  colorPhase = 0,
): boolean {
  if (!supportsGpu(p) || width <= 0 || height <= 0 || width * height > 1_500_000) return false;
  const res = getResources();
  if (!res) return false;
  const { gl, canvas, colorProgram, colorLocs } = res;
  try {
    const resized = canvas.width !== width || canvas.height !== height;
    if (resized) {
      canvas.width = width;
      canvas.height = height;
    }
    ensurePaletteTexture(res, p.palette);
    const interior = getPalette(p.palette).interior;
    const mode = p.outcolorMode === "bands" ? 1 : p.outcolorMode === "binary" ? 2 : 0;
    const phase = ((colorPhase % 1) + 1) % 1;

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(colorProgram);
    gl.viewport(0, 0, width, height);
    uploadDsUniforms(gl, colorLocs, width, height, p);
    gl.uniform1f(colorLocs.phase, phase);
    gl.uniform1i(colorLocs.colorMode, mode);
    gl.uniform3f(colorLocs.interior, interior[0] / 255, interior[1] / 255, interior[2] / 255);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, res.paletteTex);
    gl.uniform1i(colorLocs.paletteTex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Avoid synchronous gl.getError() pipeline stalls on every interactive pan/zoom frame
    if (resized && gl.getError() !== gl.NO_ERROR) return false;
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.clearRect(0, 0, targetWidth, targetHeight);
    targetCtx.drawImage(canvas, 0, 0, targetWidth, targetHeight);
    return true;
  } catch {
    return false;
  }
}

/** Returns null when the GPU cannot safely render the requested field. Reuses FBO/texture/buffer. */
export function renderGpuField(width: number, height: number, p: RenderParams): EscapeField | null {
  if (!supportsGpu(p) || width <= 0 || height <= 0 || width * height > 1_500_000) return null;
  const res = getResources();
  if (!res) return null;
  const { gl, fieldProgram, fieldLocs } = res;
  try {
    if (!ensureFbo(res, width, height) || !res.readBuffer) return null;
    gl.useProgram(fieldProgram);
    gl.viewport(0, 0, width, height);
    uploadDsUniforms(gl, fieldLocs, width, height, p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, res.readBuffer);
    if (gl.getError() !== gl.NO_ERROR) return null;
    const raw = res.readBuffer;
    const n = width * height;
    const iter = new Int32Array(n);
    const mu = new Float32Array(n);
    const sign = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      iter[i] = raw[i * 4];
      mu[i] = raw[i * 4 + 1];
      sign[i] = raw[i * 4 + 2];
    }
    return {
      width,
      height,
      maxIter: p.maxIter,
      view: { ...p.view },
      flipIm: p.flipIm,
      iter,
      mu,
      sign,
      trapMin: new Float32Array(n),
      trapMax: new Float32Array(n),
      trapMean: new Float32Array(n),
      angle: new Float32Array(n),
      dist: new Float32Array(n),
    };
  } catch {
    return null;
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
