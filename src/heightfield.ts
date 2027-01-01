import { colorizeEscapeField, renderEscapeField, type EscapeField } from "./fractal";
import { compileFormula, type CompiledFormula } from "./formula";
import { exportHeightfieldMesh, type MeshExportFormat } from "./mesh-export";
import type { PresetId, RenderParams } from "./types";

export type HeightSource = "composite" | "potential" | "distance" | "domain" | "angle";
export type HeightMaterial = "fractal" | "topographic" | "obsidian" | "clay" | "verdigris" | "arctic";

export interface HeightfieldSettings {
  source: HeightSource;
  material?: HeightMaterial;
  heightScale: number; // 0.1..3.0
  smoothing?: number; // 0..6 passes
  contourDensity?: number; // 4..40
  aoStrength?: number; // 0..1.5
  yaw: number; // radians
  pitch: number; // radians (0.12..1.48)
  zoom: number; // 0.45..3.5
  lightAngle: number; // radians
  lightElevation?: number; // radians (0.18..1.48)
  wireframe: boolean;
  contours?: boolean;
  invert?: boolean;
  showPlinth?: boolean;
  autoOrbit?: boolean;
  resolution: number; // grid width (e.g. 128, 192, 256, 384)
}

interface ProcessedHeightfield {
  gx: number;
  gy: number;
  heights: Float32Array;
  ao: Float32Array;
  colors: Uint8Array;
  aspect: number;
}

const BASE_SKIRT_Y = -0.14;

const DEFAULT_HF_FORMULAS: Partial<Record<PresetId, string>> = {
  mandelbrot: "z^2 + c",
  julia: "z^2 + c0",
  burning_ship: "(abs(re(z)) + i*abs(im(z)))^2 + c",
  tricorn: "conj(z)^2 + c",
  multibrot3: "z^3 + c",
  celtic: "abs(re(z^2)) + i*im(z^2) + c",
  magnet: "((z^2 + c - 1)/(2*z + c - 2))^2",
  phoenix: "z^2 + c + p*z_prev",
  newton: "z - (z^3 - 1)/(3*z^2)",
};

function buildProcessedHeightfield(
  field: EscapeField,
  colorImg: ImageData,
  settings: HeightfieldSettings,
): ProcessedHeightfield {
  const fw = field.width;
  const fh = field.height;
  const gx = Math.max(24, Math.min(fw, Math.round(settings.resolution)));
  const gy = Math.max(18, Math.min(fh, Math.round((gx * fh) / fw)));
  const count = gx * gy;

  const raw = new Float32Array(count);
  const insideMask = new Uint8Array(count);
  const colors = new Uint8Array(count * 4);

  const srcIter = field.iter;
  const srcMu = field.mu;
  const srcDist = field.dist;
  const srcDom = field.domainMag;
  const srcAng = field.angle;
  const srcCurv = field.curvature;
  const srcLyap = field.lyapunov;
  const srcStripe = field.stripe;
  const srcData = colorImg.data;
  const maxIter = field.maxIter;

  const source = settings.source;
  const isDomain = source === "domain" && !!srcDom;
  const isDist = source === "distance";
  const isAngle = source === "angle";
  const isComposite = source === "composite";
  const invert = Boolean(settings.invert);

  let maxExtVal = 0;
  for (let j = 0; j < gy; j++) {
    const sy = Math.min(fh - 1, Math.round((j * (fh - 1)) / (gy - 1)));
    const rowOff = sy * fw;
    for (let i = 0; i < gx; i++) {
      const sx = Math.min(fw - 1, Math.round((i * (fw - 1)) / (gx - 1)));
      const fi = rowOff + sx;
      const gi = j * gx + i;
      const ci = fi * 4;
      const co = gi * 4;
      colors[co] = srcData[ci];
      colors[co + 1] = srcData[ci + 1];
      colors[co + 2] = srcData[ci + 2];
      colors[co + 3] = 255;

      const isIn = srcIter[fi] >= maxIter;
      insideMask[gi] = isIn ? 1 : 0;

      if (isDomain) {
        const dv = srcDom![fi];
        const clamped = dv < -6 ? -6 : dv > 6 ? 6 : dv;
        raw[gi] = Math.tanh(clamped * 0.42) * 0.5 + 0.5;
      } else if (isAngle) {
        if (isIn) {
          raw[gi] = -1;
        } else {
          const ang = srcAng[fi];
          const mu = srcMu[fi] > 0 ? srcMu[fi] : 0;
          const pot = Math.log1p(mu * 0.45) * 0.35;
          raw[gi] = Math.max(0, pot + (Math.sin(ang * 2) * 0.5 + 0.5) * 0.65);
          if (raw[gi] > maxExtVal) maxExtVal = raw[gi];
        }
      } else if (isDist) {
        const d = srcDist[fi];
        if (!isIn && d > 0 && Number.isFinite(d)) {
          const v = -Math.log(Math.max(1e-6, Math.min(2.5, d)));
          raw[gi] = Math.max(0, v);
          if (raw[gi] > maxExtVal) maxExtVal = raw[gi];
        } else {
          raw[gi] = -1;
        }
      } else if (isComposite) {
        if (isIn) {
          raw[gi] = -1;
        } else {
          const mu = srcMu[fi] > 0 ? srcMu[fi] : 0;
          const pot = Math.log1p(mu * 0.72);
          const d = srcDist[fi];
          const ridge = d > 0 && Number.isFinite(d)
            ? Math.max(0, -Math.log(Math.max(1.5e-4, Math.min(1.5, d)))) * 0.24
            : 0;
          const v = pot + ridge;
          raw[gi] = v;
          if (v > maxExtVal) maxExtVal = v;
        }
      } else {
        if (isIn) {
          raw[gi] = -1;
        } else {
          const mu = srcMu[fi] > 0 ? srcMu[fi] : 0;
          const v = Math.log1p(mu * 0.65);
          raw[gi] = v;
          if (v > maxExtVal) maxExtVal = v;
        }
      }
    }
  }

  // Soft percentile normalization keeps exterior sweeping in terraced slopes
  const sampleBuf: number[] = [];
  const stride = Math.max(1, (count / 2400) | 0);
  for (let i = 0; i < count; i += stride) {
    if (raw[i] >= 0) sampleBuf.push(raw[i]);
  }
  sampleBuf.sort((a, b) => a - b);
  const pLow = sampleBuf.length > 10 ? sampleBuf[(sampleBuf.length * 0.02) | 0] : 0;
  const pHigh = sampleBuf.length > 10 ? sampleBuf[(sampleBuf.length * 0.985) | 0] : Math.max(1e-4, maxExtVal);
  const invRange = 1 / Math.max(1e-4, pHigh - pLow);

  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    if (isDomain) {
      heights[i] = raw[i];
    } else if (raw[i] >= 0) {
      const t = Math.max(0, (raw[i] - pLow) * invRange);
      heights[i] = t <= 1 ? Math.pow(t, 0.78) * 0.74 : 0.74 + Math.tanh((t - 1) * 1.1) * 0.08;
    } else {
      heights[i] = 0.80;
    }
  }

  // Beveled interior dome using Lyapunov / curvature / stripe detail
  if (!isDomain) {
    const bevel = new Float32Array(count);
    for (let i = 0; i < count; i++) bevel[i] = insideMask[i] ? 1 : 0;
    const tmp = new Float32Array(count);
    const bevelPasses = gx >= 256 ? 8 : 6;
    for (let pass = 0; pass < bevelPasses; pass++) {
      for (let j = 0; j < gy; j++) {
        const row = j * gx;
        for (let i = 0; i < gx; i++) {
          const l = i > 0 ? bevel[row + i - 1] : 0;
          const r = i < gx - 1 ? bevel[row + i + 1] : 0;
          const u = j > 0 ? bevel[row - gx + i] : 0;
          const d = j < gy - 1 ? bevel[row + gx + i] : 0;
          tmp[row + i] = bevel[row + i] * 0.36 + (l + r + u + d) * 0.16;
        }
      }
      bevel.set(tmp);
    }

    for (let j = 0; j < gy; j++) {
      const sy = Math.min(fh - 1, Math.round((j * (fh - 1)) / (gy - 1)));
      const rowOff = sy * fw;
      for (let i = 0; i < gx; i++) {
        const gi = j * gx + i;
        if (!insideMask[gi]) continue;
        const sx = Math.min(fw - 1, Math.round((i * (fw - 1)) / (gx - 1)));
        const fi = rowOff + sx;
        const dome = Math.pow(Math.min(1, bevel[gi] * 1.2), 0.72);
        let detail = 0;
        if (srcLyap && Number.isFinite(srcLyap[fi])) {
          detail += Math.tanh(srcLyap[fi] * 0.8 + 0.5) * 0.045;
        } else if (srcCurv && Number.isFinite(srcCurv[fi])) {
          detail += (Math.min(1, Math.max(0, srcCurv[fi])) - 0.5) * 0.055;
        } else if (srcStripe && Number.isFinite(srcStripe[fi])) {
          detail += (srcStripe[fi] - 0.5) * 0.045;
        }
        heights[gi] = 0.74 + dome * 0.22 + detail * dome;

        const co = gi * 4;
        if (colors[co] + colors[co + 1] + colors[co + 2] < 36) {
          colors[co] = Math.round(28 + dome * 28);
          colors[co + 1] = Math.round(38 + dome * 42);
          colors[co + 2] = Math.round(58 + dome * 64);
        }
      }
    }
  }

  // Separable smoothing passes remove single-pixel needle spikes
  const smoothPasses = Math.max(0, Math.min(6, Math.round(settings.smoothing ?? 2)));
  if (smoothPasses > 0) {
    const tmp = new Float32Array(count);
    for (let pass = 0; pass < smoothPasses; pass++) {
      for (let j = 0; j < gy; j++) {
        const row = j * gx;
        tmp[row] = heights[row];
        tmp[row + gx - 1] = heights[row + gx - 1];
        for (let i = 1; i < gx - 1; i++) {
          tmp[row + i] = heights[row + i - 1] * 0.22 + heights[row + i] * 0.56 + heights[row + i + 1] * 0.22;
        }
      }
      for (let i = 0; i < gx; i++) {
        heights[i] = tmp[i];
        heights[(gy - 1) * gx + i] = tmp[(gy - 1) * gx + i];
      }
      for (let j = 1; j < gy - 1; j++) {
        const row = j * gx;
        for (let i = 0; i < gx; i++) {
          heights[row + i] = tmp[row - gx + i] * 0.22 + tmp[row + i] * 0.56 + tmp[row + gx + i] * 0.22;
        }
      }
    }
  }

  if (invert) {
    for (let i = 0; i < count; i++) heights[i] = 1 - heights[i];
  }

  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < count; i++) {
    const h = heights[i];
    if (h < minH) minH = h;
    if (h > maxH) maxH = h;
  }
  const invSpan = 1 / Math.max(1e-5, maxH - minH);
  for (let i = 0; i < count; i++) heights[i] = (heights[i] - minH) * invSpan;

  // Multi-radius heightfield ambient occlusion
  const ao = new Float32Array(count);
  const aoScale = gx >= 256 ? 1.5 : 1;
  const r1 = Math.max(2, Math.round(2 * aoScale));
  const r2 = Math.max(5, Math.round(5 * aoScale));
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      const h0 = heights[j * gx + i];
      let occ = 0;
      for (let idx = 0; idx < 2; idx++) {
        const rad = idx === 0 ? r1 : r2;
        const w = idx === 0 ? 0.65 : 0.35;
        const i0 = Math.max(0, i - rad);
        const i1 = Math.min(gx - 1, i + rad);
        const j0 = Math.max(0, j - rad);
        const j1 = Math.min(gy - 1, j + rad);
        const avg = (heights[j * gx + i0] + heights[j * gx + i1] + heights[j0 * gx + i] + heights[j1 * gx + i]) * 0.25;
        const diff = avg - h0;
        if (diff > 0) occ += Math.min(1, diff * (idx === 0 ? 5.2 : 3.2)) * w;
      }
      ao[j * gx + i] = Math.max(0.24, 1 - occ * 0.76);
    }
  }

  return { gx, gy, heights, ao, colors, aspect: fw / fh };
}

// ---------- WebGL2 High-Fidelity Sculptural Terrain Renderer ----------

const HF_VERT = `#version 300 es
precision highp float;

in vec3 aPos;
in vec2 aUv;
in float aIsSkirt;

uniform mat4 uMvp;
uniform float uHeightScale;
uniform float uBaseY;
uniform sampler2D uHeightTex;
uniform vec2 uTexStep;
uniform vec2 uPlaneSpan;

out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
out float vHeight;
out float vAo;
out float vIsSkirt;

void main() {
  vUv = aUv;
  vIsSkirt = aIsSkirt > 0.5 ? 1.0 : 0.0;

  vec2 hSample = texture(uHeightTex, aUv).rg;
  float h = hSample.r;
  float ao = hSample.g;
  vHeight = h;
  vAo = mix(ao, 0.62, vIsSkirt);

  float y = aIsSkirt > 1.5 ? uBaseY : h * uHeightScale;
  vec3 worldPos = vec3(aPos.x, y, aPos.z);
  vWorldPos = worldPos;

  if (aIsSkirt > 0.5) {
    vec2 edge = aPos.xz / max(uPlaneSpan, vec2(1e-4));
    vec3 sn = abs(edge.x) > abs(edge.y)
      ? vec3(sign(edge.x), -0.05, 0.0)
      : vec3(0.0, -0.05, sign(edge.y));
    vNormal = normalize(sn);
  } else {
    float hL = texture(uHeightTex, aUv - vec2(uTexStep.x, 0.0)).r * uHeightScale;
    float hR = texture(uHeightTex, aUv + vec2(uTexStep.x, 0.0)).r * uHeightScale;
    float hD = texture(uHeightTex, aUv - vec2(0.0, uTexStep.y)).r * uHeightScale;
    float hU = texture(uHeightTex, aUv + vec2(0.0, uTexStep.y)).r * uHeightScale;
    float dx = max(1e-4, 4.0 * uTexStep.x * uPlaneSpan.x);
    float dz = max(1e-4, 4.0 * uTexStep.y * uPlaneSpan.y);
    vec3 tX = vec3(dx, hR - hL, 0.0);
    vec3 tZ = vec3(0.0, hU - hD, dz);
    vNormal = normalize(cross(tZ, tX));
  }

  gl_Position = uMvp * vec4(worldPos, 1.0);
}
`;

const HF_FRAG = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
in float vHeight;
in float vAo;
in float vIsSkirt;

uniform sampler2D uColorTex;
uniform vec3 uLightDir;
uniform vec3 uEyePos;
uniform int uMaterial;   // 0=fractal, 1=topographic, 2=obsidian, 3=clay, 4=verdigris, 5=arctic
uniform float uContours;
uniform float uContourDensity;
uniform float uAoStrength;
uniform float uWireframe;
uniform vec2 uGridSize;

out vec4 fragColor;

vec3 topoRamp(float h) {
  vec3 c0 = vec3(0.035, 0.075, 0.165);
  vec3 c1 = vec3(0.055, 0.255, 0.390);
  vec3 c2 = vec3(0.180, 0.520, 0.540);
  vec3 c3 = vec3(0.580, 0.650, 0.580);
  vec3 c4 = vec3(0.840, 0.720, 0.540);
  vec3 c5 = vec3(0.960, 0.940, 0.910);
  if (h < 0.2) return mix(c0, c1, h / 0.2);
  if (h < 0.42) return mix(c1, c2, (h - 0.2) / 0.22);
  if (h < 0.64) return mix(c2, c3, (h - 0.42) / 0.22);
  if (h < 0.84) return mix(c3, c4, (h - 0.64) / 0.20);
  return mix(c4, c5, clamp((h - 0.84) / 0.16, 0.0, 1.0));
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  float NdotL = max(dot(N, L), 0.0);
  float wrapDiff = max((dot(N, L) + 0.22) / 1.22, 0.0);
  float slope = clamp(1.0 - N.y, 0.0, 1.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);

  vec3 baseCol;
  float specStr = 0.28;
  float shininess = 38.0;
  vec3 specTint = vec3(1.0, 0.97, 0.92);

  if (vIsSkirt > 0.5) {
    float band = smoothstep(-0.15, 0.35, vWorldPos.y);
    baseCol = mix(vec3(0.035, 0.045, 0.068), vec3(0.095, 0.118, 0.160), band);
    specStr = 0.22;
    shininess = 28.0;
  } else if (uMaterial == 1) {
    baseCol = topoRamp(vHeight);
    specStr = 0.22;
    shininess = 28.0;
  } else if (uMaterial == 2) {
    vec3 basalt = mix(vec3(0.03, 0.04, 0.06), vec3(0.11, 0.11, 0.13), vHeight);
    vec3 gold = vec3(0.95, 0.67, 0.24);
    float ridge = smoothstep(0.18, 0.72, slope) * smoothstep(0.15, 0.85, vHeight);
    baseCol = mix(basalt, gold * 0.75, ridge * 0.86);
    specStr = mix(0.45, 1.15, ridge);
    shininess = mix(42.0, 82.0, ridge);
    specTint = mix(vec3(0.68, 0.82, 1.0), vec3(1.0, 0.82, 0.48), ridge);
  } else if (uMaterial == 3) {
    baseCol = mix(vec3(0.56, 0.58, 0.62), vec3(0.92, 0.90, 0.86), vHeight * 0.85 + 0.1);
    specStr = 0.18;
    shininess = 22.0;
  } else if (uMaterial == 4) {
    // Copper Verdigris — oxidized turquoise valleys + brushed bronze ridges
    vec3 patina = mix(vec3(0.04, 0.16, 0.18), vec3(0.16, 0.56, 0.52), vHeight);
    vec3 bronze = vec3(0.86, 0.54, 0.30);
    float wear = smoothstep(0.15, 0.7, slope * 0.8 + vHeight * 0.45);
    baseCol = mix(patina, bronze, wear * 0.78);
    specStr = mix(0.24, 0.92, wear);
    shininess = mix(24.0, 68.0, wear);
    specTint = mix(vec3(0.55, 0.95, 0.90), vec3(1.0, 0.76, 0.52), wear);
  } else if (uMaterial == 5) {
    // Arctic Glass — deep glacial trench to crisp frosty alabaster peaks
    vec3 deep = vec3(0.04, 0.14, 0.28);
    vec3 mid = vec3(0.22, 0.62, 0.86);
    vec3 peak = vec3(0.92, 0.97, 1.0);
    baseCol = vHeight < 0.55 ? mix(deep, mid, vHeight / 0.55) : mix(mid, peak, (vHeight - 0.55) / 0.45);
    baseCol += fresnel * vec3(0.32, 0.68, 0.95) * 0.35;
    specStr = 0.95;
    shininess = 96.0;
    specTint = vec3(0.88, 0.96, 1.0);
  } else {
    vec3 raw = texture(uColorTex, vUv).rgb;
    baseCol = pow(max(raw, vec3(0.0)), vec3(0.94));
    baseCol = mix(baseCol, baseCol + vec3(0.06, 0.09, 0.14), smoothstep(0.72, 1.0, vHeight) * 0.4);
    specStr = 0.36;
    shininess = 46.0;
  }

  if (vIsSkirt < 0.5 && uContours > 0.5) {
    float cMinor = vHeight * uContourDensity;
    float fMinor = abs(fract(cMinor - 0.5) - 0.5) / max(fwidth(cMinor), 1e-4);
    float minorLine = 1.0 - min(fMinor, 1.0);

    float cMajor = vHeight * (uContourDensity / 3.0);
    float fMajor = abs(fract(cMajor - 0.5) - 0.5) / max(fwidth(cMajor), 1e-4);
    float majorLine = 1.0 - min(fMajor, 1.0);

    float edgeFade = smoothstep(0.03, 0.09, vHeight);
    float lineAmt = clamp(minorLine * 0.22 + majorLine * 0.44, 0.0, 0.62) * edgeFade;
    vec3 contourCol = (uMaterial == 3 || uMaterial == 5) ? vec3(0.18, 0.24, 0.32) : vec3(0.96, 0.98, 1.0);
    baseCol = mix(baseCol, contourCol, lineAmt);
  }

  if (vIsSkirt < 0.5 && uWireframe > 0.5) {
    vec2 g = vUv * uGridSize * 0.5;
    vec2 gf = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-4));
    float wire = 1.0 - min(min(gf.x, gf.y), 1.0);
    baseCol = mix(baseCol, vec3(0.78, 0.90, 1.0), wire * 0.42);
  }

  float aoMod = mix(1.0, vAo, clamp(uAoStrength, 0.0, 1.5));
  vec3 hemi = mix(vec3(0.06, 0.08, 0.12), vec3(0.22, 0.28, 0.38), N.y * 0.5 + 0.5);
  vec3 keyLight = vec3(1.04, 0.98, 0.90) * wrapDiff * 0.92;
  vec3 rimDir = normalize(vec3(-L.x, 0.35, -L.z));
  float rim = pow(max(dot(N, rimDir), 0.0), 2.5) * fresnel * 0.55;
  vec3 rimCol = (uMaterial == 2 || uMaterial == 4) ? vec3(0.95, 0.65, 0.28) : vec3(0.45, 0.72, 1.0);

  float spec = pow(max(dot(N, H), 0.0), shininess) * specStr * (0.25 + 0.75 * NdotL);
  vec3 color = baseCol * (hemi + keyLight) * aoMod + specTint * spec + rimCol * rim;

  float dist = length(uEyePos - vWorldPos);
  float fog = smoothstep(3.8, 7.2, dist);
  color = mix(color, vec3(0.025, 0.036, 0.062), fog * 0.62);

  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;

const BG_VERT = `#version 300 es
precision highp float;
in vec2 aQuad;
out vec2 vUv;
void main() {
  vUv = aQuad * 0.5 + 0.5;
  gl_Position = vec4(aQuad, 0.999, 1.0);
}
`;

const BG_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec2 d = (vUv - vec2(0.5, 0.52)) * vec2(1.15, 1.0);
  float r = length(d);
  vec3 top = vec3(0.045, 0.072, 0.125);
  vec3 mid = vec3(0.018, 0.028, 0.052);
  vec3 bot = vec3(0.008, 0.012, 0.024);
  vec3 grad = mix(top, mid, smoothstep(0.0, 0.62, r));
  grad = mix(grad, bot, smoothstep(0.35, 1.15, r));
  float horizon = exp(-pow((vUv.y - 0.34) * 5.2, 2.0)) * 0.048;
  grad += vec3(0.18, 0.38, 0.68) * horizon;
  fragColor = vec4(grad, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type);
  if (!s) throw new Error("Failed to create shader");
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(s) || "Shader compile error";
    gl.deleteShader(s);
    throw new Error(info);
  }
  return s;
}

function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram();
  if (!p) throw new Error("Failed to create program");
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(p) || "Program link error";
    gl.deleteProgram(p);
    throw new Error(info);
  }
  return p;
}

function perspective(fovRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function lookAt(eye: [number, number, number], target: [number, number, number], up: [number, number, number]): Float32Array {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len; zy /= len; zz /= len;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len; xy /= len; xz /= len;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

class HeightfieldWebGLRenderer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private bgProg: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private bgVao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  private ibo: WebGLBuffer;
  private heightTex: WebGLTexture;
  private colorTex: WebGLTexture;
  private indexCount = 0;
  private topIndexCount = 0;
  private meshKey = "";
  private gx = 0;
  private gy = 0;
  private aspect = 1;
  private uLoc: Record<string, WebGLUniformLocation | null>;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.prog = linkProgram(gl, HF_VERT, HF_FRAG);
    this.bgProg = linkProgram(gl, BG_VERT, BG_FRAG);

    this.uLoc = {
      uMvp: gl.getUniformLocation(this.prog, "uMvp"),
      uHeightScale: gl.getUniformLocation(this.prog, "uHeightScale"),
      uBaseY: gl.getUniformLocation(this.prog, "uBaseY"),
      uHeightTex: gl.getUniformLocation(this.prog, "uHeightTex"),
      uColorTex: gl.getUniformLocation(this.prog, "uColorTex"),
      uTexStep: gl.getUniformLocation(this.prog, "uTexStep"),
      uPlaneSpan: gl.getUniformLocation(this.prog, "uPlaneSpan"),
      uLightDir: gl.getUniformLocation(this.prog, "uLightDir"),
      uEyePos: gl.getUniformLocation(this.prog, "uEyePos"),
      uMaterial: gl.getUniformLocation(this.prog, "uMaterial"),
      uContours: gl.getUniformLocation(this.prog, "uContours"),
      uContourDensity: gl.getUniformLocation(this.prog, "uContourDensity"),
      uAoStrength: gl.getUniformLocation(this.prog, "uAoStrength"),
      uWireframe: gl.getUniformLocation(this.prog, "uWireframe"),
      uGridSize: gl.getUniformLocation(this.prog, "uGridSize"),
    };

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !ibo) throw new Error("WebGL buffer init failed");
    this.vao = vao;
    this.vbo = vbo;
    this.ibo = ibo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    const stride = 6 * 4;
    const locPos = gl.getAttribLocation(this.prog, "aPos");
    const locUv = gl.getAttribLocation(this.prog, "aUv");
    const locSkirt = gl.getAttribLocation(this.prog, "aIsSkirt");
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locUv);
    gl.vertexAttribPointer(locUv, 2, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(locSkirt);
    gl.vertexAttribPointer(locSkirt, 1, gl.FLOAT, false, stride, 5 * 4);

    const bgVao = gl.createVertexArray();
    const bgBuf = gl.createBuffer();
    if (!bgVao || !bgBuf) throw new Error("WebGL bg buffer init failed");
    this.bgVao = bgVao;
    gl.bindVertexArray(bgVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const bgPos = gl.getAttribLocation(this.bgProg, "aQuad");
    gl.enableVertexAttribArray(bgPos);
    gl.vertexAttribPointer(bgPos, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const heightTex = gl.createTexture();
    const colorTex = gl.createTexture();
    if (!heightTex || !colorTex) throw new Error("WebGL texture init failed");
    this.heightTex = heightTex;
    this.colorTex = colorTex;
    for (const tex of [heightTex, colorTex]) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
  }

  upload(data: ProcessedHeightfield): void {
    const gl = this.gl;
    const { gx, gy, heights, ao, colors, aspect } = data;
    this.gx = gx;
    this.gy = gy;
    this.aspect = aspect;

    const hRgba = new Uint8Array(gx * gy * 4);
    for (let i = 0; i < gx * gy; i++) {
      const o = i * 4;
      hRgba[o] = Math.max(0, Math.min(255, (heights[i] * 255 + 0.5) | 0));
      hRgba[o + 1] = Math.max(0, Math.min(255, (ao[i] * 255 + 0.5) | 0));
      hRgba[o + 2] = 0;
      hRgba[o + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gx, gy, 0, gl.RGBA, gl.UNSIGNED_BYTE, hRgba);

    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gx, gy, 0, gl.RGBA, gl.UNSIGNED_BYTE, colors);

    const key = `${gx}x${gy}x${aspect.toFixed(3)}`;
    if (this.meshKey === key) return;
    this.meshKey = key;

    const xSpan = aspect >= 1 ? 1.0 : aspect;
    const zSpan = aspect >= 1 ? 1.0 / aspect : 1.0;

    const topVerts = gx * gy;
    const skirtVerts = 2 * (gx * 2 + gy * 2);
    const verts = new Float32Array((topVerts + skirtVerts) * 6);
    let vp = 0;

    for (let j = 0; j < gy; j++) {
      const v = j / (gy - 1);
      const z = (v * 2 - 1) * zSpan;
      for (let i = 0; i < gx; i++) {
        const u = i / (gx - 1);
        const x = (u * 2 - 1) * xSpan;
        verts[vp++] = x; verts[vp++] = 0; verts[vp++] = z;
        verts[vp++] = u; verts[vp++] = v; verts[vp++] = 0;
      }
    }

    const pushSkirtVert = (x: number, z: number, u: number, v: number, isBot: number) => {
      verts[vp++] = x; verts[vp++] = 0; verts[vp++] = z;
      verts[vp++] = u; verts[vp++] = v; verts[vp++] = isBot ? 2 : 1;
    };

    const indices: number[] = [];
    for (let j = 0; j < gy - 1; j++) {
      for (let i = 0; i < gx - 1; i++) {
        const a = j * gx + i, b = a + 1, d = a + gx, c = d + 1;
        indices.push(a, d, b, b, d, c);
      }
    }
    this.topIndexCount = indices.length;

    const addEdgeSkirt = (len: number, sample: (k: number) => [number, number, number, number]) => {
      const base = vp / 6;
      for (let k = 0; k < len; k++) {
        const [x, z, u, v] = sample(k);
        pushSkirtVert(x, z, u, v, 0);
        pushSkirtVert(x, z, u, v, 1);
      }
      for (let k = 0; k < len - 1; k++) {
        const t0 = base + k * 2, b0 = t0 + 1, t1 = t0 + 2, b1 = t0 + 3;
        indices.push(t0, b0, t1, t1, b0, b1);
      }
    };

    addEdgeSkirt(gx, (i) => { const u = i / (gx - 1); return [(u * 2 - 1) * xSpan, -zSpan, u, 0]; });
    addEdgeSkirt(gx, (i) => { const u = (gx - 1 - i) / (gx - 1); return [(u * 2 - 1) * xSpan, zSpan, u, 1]; });
    addEdgeSkirt(gy, (j) => { const v = (gy - 1 - j) / (gy - 1); return [-xSpan, (v * 2 - 1) * zSpan, 0, v]; });
    addEdgeSkirt(gy, (j) => { const v = j / (gy - 1); return [xSpan, (v * 2 - 1) * zSpan, 1, v]; });

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.indexCount = indices.length;
  }

  draw(width: number, height: number, settings: HeightfieldSettings): void {
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.bgProg);
    gl.bindVertexArray(this.bgVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);

    const hScale = settings.heightScale * 0.48;
    const targetY = hScale * 0.30;
    const dist = 3.0 / Math.max(0.42, Math.min(3.4, settings.zoom));
    const cp = Math.cos(settings.pitch), sp = Math.sin(settings.pitch);
    const cy = Math.cos(settings.yaw), sy = Math.sin(settings.yaw);
    const eye: [number, number, number] = [sy * cp * dist, targetY + sp * dist, cy * cp * dist];

    const proj = perspective((40 * Math.PI) / 180, width / Math.max(1, height), 0.1, 20);
    const view = lookAt(eye, [0, targetY, 0], [0, 1, 0]);
    const mvp = mulMat4(proj, view);

    const lElev = settings.lightElevation ?? 0.66;
    const lx = Math.cos(settings.lightAngle) * Math.cos(lElev);
    const ly = Math.sin(lElev);
    const lz = Math.sin(settings.lightAngle) * Math.cos(lElev);

    const matId =
      settings.material === "topographic" ? 1 :
      settings.material === "obsidian" ? 2 :
      settings.material === "clay" ? 3 :
      settings.material === "verdigris" ? 4 :
      settings.material === "arctic" ? 5 : 0;

    const xSpan = this.aspect >= 1 ? 1.0 : this.aspect;
    const zSpan = this.aspect >= 1 ? 1.0 / this.aspect : 1.0;

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.uLoc.uMvp, false, mvp);
    gl.uniform1f(this.uLoc.uHeightScale, hScale);
    gl.uniform1f(this.uLoc.uBaseY, BASE_SKIRT_Y);
    gl.uniform2f(this.uLoc.uTexStep, 1 / Math.max(1, this.gx - 1), 1 / Math.max(1, this.gy - 1));
    gl.uniform2f(this.uLoc.uPlaneSpan, xSpan, zSpan);
    gl.uniform3f(this.uLoc.uLightDir, lx, ly, lz);
    gl.uniform3f(this.uLoc.uEyePos, eye[0], eye[1], eye[2]);
    gl.uniform1i(this.uLoc.uMaterial, matId);
    gl.uniform1f(this.uLoc.uContours, settings.contours ? 1 : 0);
    gl.uniform1f(this.uLoc.uContourDensity, settings.contourDensity ?? 18);
    gl.uniform1f(this.uLoc.uAoStrength, settings.aoStrength ?? 1.0);
    gl.uniform1f(this.uLoc.uWireframe, settings.wireframe ? 1 : 0);
    gl.uniform2f(this.uLoc.uGridSize, this.gx, this.gy);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
    gl.uniform1i(this.uLoc.uHeightTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(this.uLoc.uColorTex, 1);

    gl.bindVertexArray(this.vao);
    const drawCount = settings.showPlinth === false ? this.topIndexCount : this.indexCount;
    gl.drawElements(gl.TRIANGLES, drawCount, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }
}

// ---------- Software Canvas 2D Fallback (for non-WebGL / Node tests & benchmarks) ----------

const DEPTH_BUCKETS = 512;

interface HeightfieldScratch {
  gx: number;
  gy: number;
  projX: Float32Array;
  projY: Float32Array;
  projZ: Float32Array;
  worldZ: Float32Array;
  order: Int32Array;
  depths: Float32Array;
  buckets: Uint16Array;
  counts: Int32Array;
  offsets: Int32Array;
}

let hfScratch: HeightfieldScratch | null = null;

function ensureScratch(gx: number, gy: number): HeightfieldScratch {
  if (hfScratch && hfScratch.gx === gx && hfScratch.gy === gy) return hfScratch;
  const verts = gx * gy;
  const quads = (gx - 1) * (gy - 1);
  hfScratch = {
    gx, gy,
    projX: new Float32Array(verts), projY: new Float32Array(verts),
    projZ: new Float32Array(verts), worldZ: new Float32Array(verts),
    order: new Int32Array(quads), depths: new Float32Array(quads),
    buckets: new Uint16Array(quads), counts: new Int32Array(DEPTH_BUCKETS),
    offsets: new Int32Array(DEPTH_BUCKETS),
  };
  return hfScratch;
}

export function renderHeightfieldToCanvas(
  canvas: HTMLCanvasElement,
  field: EscapeField,
  colorImg: ImageData,
  settings: HeightfieldSettings,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const cw = canvas.width, ch = canvas.height;
  const bg = ctx.createLinearGradient(0, 0, 0, ch);
  bg.addColorStop(0, "#0b1322");
  bg.addColorStop(0.55, "#060a14");
  bg.addColorStop(1, "#03050a");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  if (field.width < 2 || field.height < 2) return;
  const data = buildProcessedHeightfield(field, colorImg, { ...settings, resolution: Math.min(112, settings.resolution) });
  const { gx, gy, heights, ao, colors, aspect } = data;
  const s = ensureScratch(gx, gy);
  const { projX, projY, projZ, worldZ, order, depths, buckets, counts, offsets } = s;

  const hMul = settings.heightScale * 0.45;
  const cosY = Math.cos(settings.yaw), sinY = Math.sin(settings.yaw);
  const cosP = Math.cos(settings.pitch), sinP = Math.sin(settings.pitch);
  const lx = Math.cos(settings.lightAngle) * 0.65, ly = Math.sin(settings.lightAngle) * 0.65, lz = 0.72;
  const invLLen = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz);
  const nlx = lx * invLLen, nly = ly * invLLen, nlz = lz * invLLen;

  const scale = Math.min(cw, ch) * 0.56 * settings.zoom;
  const camDist = 3.2, cx = cw * 0.5, cy = ch * 0.58;
  const xSpan = aspect >= 1 ? 1.0 : aspect;
  const ySpan = aspect >= 1 ? 1.0 / aspect : 1.0;
  const invGx1 = (2 * xSpan) / (gx - 1), invGy1 = (2 * ySpan) / (gy - 1);

  for (let j = 0; j < gy; j++) {
    const wy = j * invGy1 - ySpan;
    let gi = j * gx;
    for (let i = 0; i < gx; i++, gi++) {
      const wx = i * invGx1 - xSpan;
      const wz = (heights[gi] - 0.35) * hMul;
      worldZ[gi] = wz;
      const rx = wx * cosY - wy * sinY, ry = wx * sinY + wy * cosY;
      const ty = ry * sinP - wz * cosP, tz = ry * cosP + wz * sinP;
      const p = camDist / Math.max(0.4, camDist + tz);
      projX[gi] = cx + rx * scale * p;
      projY[gi] = cy + ty * scale * p;
      projZ[gi] = tz;
    }
  }

  const qx = gx - 1, qy = gy - 1, quadCount = qx * qy;
  let minZ = Infinity, maxZ = -Infinity, q = 0;
  for (let j = 0; j < qy; j++) {
    const rowA = j * gx;
    for (let i = 0; i < qx; i++, q++) {
      const a = rowA + i;
      const z = (projZ[a] + projZ[a + 1] + projZ[a + gx + 1] + projZ[a + gx]) * 0.25;
      depths[q] = z;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  const maxB = DEPTH_BUCKETS - 1, invZRange = maxB / Math.max(1e-5, maxZ - minZ);
  counts.fill(0);
  for (let k = 0; k < quadCount; k++) {
    const b = maxB - (((depths[k] - minZ) * invZRange) | 0);
    const bi = b < 0 ? 0 : b > maxB ? maxB : b;
    buckets[k] = bi; counts[bi]++;
  }
  let sum = 0;
  for (let b = 0; b < DEPTH_BUCKETS; b++) { offsets[b] = sum; sum += counts[b]; }
  for (let k = 0; k < quadCount; k++) order[offsets[buckets[k]]++] = k;

  const invDx2 = 0.5 / invGx1, invDy2 = 0.5 / invGy1;
  const wire = settings.wireframe;
  ctx.lineWidth = 0.55;
  if (wire) ctx.strokeStyle = "rgba(180,220,255,0.2)";

  for (let k = 0; k < quadCount; k++) {
    const idx = order[k];
    const j = (idx / qx) | 0, i = idx - j * qx;
    const a = j * gx + i, b = a + 1, d = a + gx, c = d + 1;
    const dzdx = (worldZ[b] - worldZ[a] + worldZ[c] - worldZ[d]) * invDx2;
    const dzdy = (worldZ[d] - worldZ[a] + worldZ[c] - worldZ[b]) * invDy2;
    const invLen = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
    const nx = -dzdx * invLen, ny = -dzdy * invLen, nz = invLen;
    const dDot = nx * nlx + ny * nly + nz * nlz;
    const aoAvg = (ao[a] + ao[b] + ao[c] + ao[d]) * 0.25;
    const shade = (0.30 + 0.88 * (dDot > 0 ? dDot : 0)) * aoAvg * 0.25;
    const sDot = nz * 0.85 + nx * nlx * 0.4 + ny * nly * 0.4;
    let spec = 0;
    if (sDot > 0) { const s2 = sDot * sDot, s4 = s2 * s2, s8 = s4 * s4; spec = s8 * s8 * s2 * 40; }
    const ca = a * 4, cb = b * 4, cc = c * 4, cd = d * 4;
    const r = Math.min(255, ((colors[ca] + colors[cb] + colors[cc] + colors[cd]) * shade + spec + 0.5) | 0);
    const g = Math.min(255, ((colors[ca + 1] + colors[cb + 1] + colors[cc + 1] + colors[cd + 1]) * shade + spec + 0.5) | 0);
    const bl = Math.min(255, ((colors[ca + 2] + colors[cb + 2] + colors[cc + 2] + colors[cd + 2]) * shade + spec + 0.5) | 0);
    const style = `rgb(${r},${g},${bl})`;
    ctx.beginPath();
    ctx.moveTo(projX[a], projY[a]); ctx.lineTo(projX[b], projY[b]);
    ctx.lineTo(projX[c], projY[c]); ctx.lineTo(projX[d], projY[d]);
    ctx.closePath();
    ctx.fillStyle = style; ctx.fill();
    if (!wire) ctx.strokeStyle = style;
    ctx.stroke();
  }
}

export function buildHeightfieldData(
  params: RenderParams,
  compiledFormula: CompiledFormula | null,
  colorPhase: number,
  source: HeightSource,
  gridW = 160,
): { field: EscapeField; colorImg: ImageData } {
  const h = Math.max(48, Math.round((gridW * 3) / 4));
  const scaled: RenderParams = {
    ...params,
    outcolorMode: source === "domain" ? "domain" : params.outcolorMode,
    view: { ...params.view, scale: (params.view.scale * 640) / gridW },
  };
  const field = renderEscapeField(gridW, h, scaled, compiledFormula, false);
  const colorImg = colorizeEscapeField(field, params.palette, scaled.outcolorMode, colorPhase, params.interiorMode ?? "flat", false, params.layers);
  return { field, colorImg };
}

export interface ModeController {
  activate: () => void;
  deactivate: () => void;
  syncFrom2D?: () => void;
}

export function setupHeightfieldMode(
  getContext: () => {
    params: RenderParams;
    compiledFormula: CompiledFormula | null;
    colorPhase: number;
    viewportWidth: number;
  },
): ModeController {
  const root = document.getElementById("mode-3d") as HTMLElement | null;
  const canvas = document.getElementById("heightfield-canvas") as HTMLCanvasElement | null;
  if (!root || !canvas) return { activate: () => {}, deactivate: () => {} };

  const presetEl = document.getElementById("hf-preset") as HTMLSelectElement | null;
  const formulaEl = document.getElementById("hf-formula") as HTMLInputElement | null;
  const formulaApplyBtn = document.getElementById("hf-formula-apply") as HTMLButtonElement | null;
  const formulaErrEl = document.getElementById("hf-formula-error") as HTMLElement | null;
  const syncBtn = document.getElementById("hf-sync-2d") as HTMLButtonElement | null;
  const seedModeEl = document.getElementById("hf-seed-mode") as HTMLSelectElement | null;
  const maxIterEl = document.getElementById("hf-max-iter") as HTMLInputElement | null;
  const maxIterValEl = document.getElementById("hf-max-iter-val") as HTMLElement | null;
  const bailoutEl = document.getElementById("hf-bailout") as HTMLInputElement | null;
  const bailoutValEl = document.getElementById("hf-bailout-val") as HTMLElement | null;
  const paramAEl = document.getElementById("hf-param-a") as HTMLInputElement | null;
  const paramBEl = document.getElementById("hf-param-b") as HTMLInputElement | null;
  const paramPEl = document.getElementById("hf-param-p") as HTMLInputElement | null;
  const spanEl = document.getElementById("hf-span") as HTMLInputElement | null;
  const centerReEl = document.getElementById("hf-center-re") as HTMLInputElement | null;
  const centerImEl = document.getElementById("hf-center-im") as HTMLInputElement | null;
  const sourceEl = document.getElementById("hf-source") as HTMLSelectElement | null;
  const materialEl = document.getElementById("hf-material") as HTMLSelectElement | null;
  const detailEl = document.getElementById("hf-detail") as HTMLSelectElement | null;
  const heightEl = document.getElementById("hf-height") as HTMLInputElement | null;
  const heightValEl = document.getElementById("hf-height-val") as HTMLElement | null;
  const smoothEl = document.getElementById("hf-smooth") as HTMLInputElement | null;
  const smoothValEl = document.getElementById("hf-smooth-val") as HTMLElement | null;
  const contourDensEl = document.getElementById("hf-contour-density") as HTMLInputElement | null;
  const contourDensValEl = document.getElementById("hf-contour-density-val") as HTMLElement | null;
  const lightEl = document.getElementById("hf-light") as HTMLInputElement | null;
  const lightValEl = document.getElementById("hf-light-val") as HTMLElement | null;
  const lightElevEl = document.getElementById("hf-light-elev") as HTMLInputElement | null;
  const lightElevValEl = document.getElementById("hf-light-elev-val") as HTMLElement | null;
  const aoEl = document.getElementById("hf-ao") as HTMLInputElement | null;
  const aoValEl = document.getElementById("hf-ao-val") as HTMLElement | null;
  const wireEl = document.getElementById("hf-wireframe") as HTMLInputElement | null;
  const contourEl = document.getElementById("hf-contours") as HTMLInputElement | null;
  const invertEl = document.getElementById("hf-invert") as HTMLInputElement | null;
  const plinthEl = document.getElementById("hf-plinth") as HTMLInputElement | null;
  const orbitEl = document.getElementById("hf-orbit") as HTMLInputElement | null;
  const resetBtn = document.getElementById("hf-reset") as HTMLButtonElement | null;
  const exportWrap = document.getElementById("hf-export-wrap") as HTMLElement | null;
  const exportTrigger = document.getElementById("hf-export-trigger") as HTMLButtonElement | null;
  const exportMenu = document.getElementById("hf-export-menu") as HTMLElement | null;
  const statusEl = document.getElementById("hf-status") as HTMLElement | null;
  const panelToggleBtn = document.getElementById("hf-panel-toggle") as HTMLButtonElement | null;

  let gpu: HeightfieldWebGLRenderer | null = null;
  try { gpu = new HeightfieldWebGLRenderer(canvas); } catch { gpu = null; }

  const settings: HeightfieldSettings = {
    source: "composite",
    material: "obsidian",
    heightScale: 1.05,
    smoothing: 2,
    contourDensity: 18,
    aoStrength: 1.0,
    yaw: -0.62,
    pitch: 0.62,
    zoom: 0.78,
    lightAngle: 0.85,
    lightElevation: 0.66,
    wireframe: false,
    contours: true,
    invert: false,
    showPlinth: true,
    autoOrbit: false,
    resolution: 192,
  };

  // Independent 3D scene state (can sync from 2D or run any custom formula & depth!)
  let sceneParams: RenderParams | null = null;
  let sceneFormula: CompiledFormula | null = null;
  let sceneColorPhase = 0;
  let active = false;
  let cachedRaw: { field: EscapeField; colorImg: ImageData; key: string } | null = null;
  let cachedProc: { data: ProcessedHeightfield; key: string } | null = null;
  let dragging: { x: number; y: number } | null = null;
  let drawPending = false;
  let orbitRaf: number | null = null;
  let lastFrameTime = 0;

  const populateUiFromScene = () => {
    if (!sceneParams) return;
    if (presetEl) presetEl.value = sceneParams.preset;
    if (formulaEl) formulaEl.value = sceneParams.formula || DEFAULT_HF_FORMULAS[sceneParams.preset] || "z^2 + c";
    if (seedModeEl) seedModeEl.value = sceneParams.customSeedMode;
    if (maxIterEl) maxIterEl.value = String(sceneParams.maxIter);
    if (bailoutEl) bailoutEl.value = String(sceneParams.bailoutRadius);
    if (paramAEl) paramAEl.value = String(sceneParams.paramA ?? 0);
    if (paramBEl) paramBEl.value = String(sceneParams.paramB ?? 0);
    if (paramPEl) paramPEl.value = String(sceneParams.paramP ?? 0.5);
    if (centerReEl) centerReEl.value = sceneParams.view.centerRe.toFixed(5);
    if (centerImEl) centerImEl.value = sceneParams.view.centerIm.toFixed(5);
    if (spanEl) {
      const ctx = getContext();
      const span = sceneParams.view.scale * Math.max(240, ctx.viewportWidth || 640);
      spanEl.value = span.toFixed(4);
    }
    if (formulaErrEl) { formulaErrEl.hidden = true; formulaErrEl.textContent = ""; }
  };

  const syncFrom2D = () => {
    const ctx = getContext();
    sceneParams = { ...ctx.params, view: { ...ctx.params.view } };
    sceneFormula = ctx.compiledFormula;
    sceneColorPhase = ctx.colorPhase;
    cachedRaw = null;
    cachedProc = null;
    populateUiFromScene();
    if (active) scheduleDraw();
  };

  const applyCustomFormula = (expr: string) => {
    if (!sceneParams) syncFrom2D();
    if (!sceneParams) return;
    const trimmed = expr.trim();
    if (!trimmed) return;
    try {
      const compiled = compileFormula(trimmed);
      sceneParams.preset = "custom";
      sceneParams.formula = trimmed;
      sceneFormula = compiled;
      if (presetEl) presetEl.value = "custom";
      if (formulaEl) formulaEl.value = trimmed;
      if (formulaErrEl) { formulaErrEl.hidden = true; formulaErrEl.textContent = ""; }
      cachedRaw = null;
      cachedProc = null;
      scheduleDraw();
    } catch (err) {
      if (formulaErrEl) {
        formulaErrEl.textContent = err instanceof Error ? err.message : "Invalid formula";
        formulaErrEl.hidden = false;
      }
    }
  };

  const readSceneInputs = () => {
    if (!sceneParams) return;
    const nextPreset = (presetEl?.value as PresetId) || sceneParams.preset;
    if (nextPreset !== sceneParams.preset) {
      sceneParams.preset = nextPreset;
      if (nextPreset !== "custom") {
        sceneFormula = null;
        sceneParams.formula = DEFAULT_HF_FORMULAS[nextPreset] || "z^2 + c";
        if (formulaEl) formulaEl.value = sceneParams.formula;
        if (formulaErrEl) formulaErrEl.hidden = true;
        if (nextPreset === "burning_ship") { sceneParams.view.centerRe = -1.75; sceneParams.view.centerIm = -0.04; }
        else if (nextPreset === "mandelbrot") { sceneParams.view.centerRe = -0.5; sceneParams.view.centerIm = 0; }
        else { sceneParams.view.centerRe = 0; sceneParams.view.centerIm = 0; }
        if (centerReEl) centerReEl.value = sceneParams.view.centerRe.toFixed(5);
        if (centerImEl) centerImEl.value = sceneParams.view.centerIm.toFixed(5);
      } else {
        applyCustomFormula(formulaEl?.value || "z^3 + c");
        return;
      }
    }
    sceneParams.customSeedMode = (seedModeEl?.value as RenderParams["customSeedMode"]) || "auto";
    sceneParams.maxIter = Math.max(32, Math.min(8000, Number(maxIterEl?.value ?? 256)));
    sceneParams.bailoutRadius = Math.max(2, Math.min(64, Number(bailoutEl?.value ?? 4)));
    sceneParams.paramA = Number(paramAEl?.value ?? 0);
    sceneParams.paramB = Number(paramBEl?.value ?? 0);
    sceneParams.paramP = Number(paramPEl?.value ?? 0.5);
    const re = Number(centerReEl?.value);
    const im = Number(centerImEl?.value);
    if (Number.isFinite(re)) sceneParams.view.centerRe = re;
    if (Number.isFinite(im)) sceneParams.view.centerIm = im;
    const span = Number(spanEl?.value);
    if (Number.isFinite(span) && span > 1e-12) {
      const ctx = getContext();
      sceneParams.view.scale = span / Math.max(240, ctx.viewportWidth || 640);
    }
    cachedRaw = null;
    cachedProc = null;
    scheduleDraw();
  };

  const resizeCanvas = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(480, Math.round((rect.width || 960) * dpr));
    const h = Math.max(320, Math.round((rect.height || 640) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const updateLabels = () => {
    if (heightValEl) heightValEl.textContent = `${Number(heightEl?.value ?? 1.05).toFixed(2)}×`;
    if (smoothValEl) smoothValEl.textContent = `${Number(smoothEl?.value ?? 2)}`;
    if (contourDensValEl) contourDensValEl.textContent = `${Math.round(Number(contourDensEl?.value ?? 18))}`;
    if (lightValEl) lightValEl.textContent = `${Math.round(Number(lightEl?.value ?? 48))}°`;
    if (lightElevValEl) lightElevValEl.textContent = `${Math.round(Number(lightElevEl?.value ?? 38))}°`;
    if (aoValEl) aoValEl.textContent = `${Number(aoEl?.value ?? 1.0).toFixed(2)}×`;
    if (maxIterValEl) maxIterValEl.textContent = `${Math.round(Number(maxIterEl?.value ?? 256))}`;
    if (bailoutValEl) bailoutValEl.textContent = `${Number(bailoutEl?.value ?? 4).toFixed(0)}`;
  };

  const ensureData = () => {
    if (!sceneParams) syncFrom2D();
    const p = sceneParams!;
    const ctx = getContext();
    const res = Number(detailEl?.value ?? 192);
    const src = (sourceEl?.value as HeightSource) || "composite";
    const span = p.view.scale * Math.max(240, ctx.viewportWidth || 640);
    const rawKey = `${p.preset}|${p.formula}|${p.customSeedMode}|${p.maxIter}|${p.bailoutRadius}|${p.paramA}|${p.paramB}|${p.paramP}|${p.view.centerRe}|${p.view.centerIm}|${span}|${p.palette}|${src}|${res}|${sceneColorPhase.toFixed(2)}`;
    if (!cachedRaw || cachedRaw.key !== rawKey) {
      const h = Math.max(64, Math.round((res * 3) / 4));
      const scaled: RenderParams = {
        ...p,
        palette: ctx.params.palette,
        interiorMode: p.interiorMode && p.interiorMode !== "flat" ? p.interiorMode : "lyapunov",
        outcolorMode: src === "domain" ? "domain" : src === "angle" ? "angle" : p.outcolorMode,
        view: { ...p.view, scale: span / res },
      };
      const field = renderEscapeField(res, h, scaled, sceneFormula, false);
      const colorImg = colorizeEscapeField(field, scaled.palette, scaled.outcolorMode, sceneColorPhase, scaled.interiorMode ?? "lyapunov", false, scaled.layers);
      cachedRaw = { field, colorImg, key: rawKey };
      cachedProc = null;
    }

    const procKey = `${rawKey}|sm${settings.smoothing}|inv${settings.invert}`;
    if (!cachedProc || cachedProc.key !== procKey) {
      cachedProc = { data: buildProcessedHeightfield(cachedRaw.field, cachedRaw.colorImg, settings), key: procKey };
      gpu?.upload(cachedProc.data);
    }
    return { raw: cachedRaw, proc: cachedProc.data };
  };

  const renderNow = () => {
    drawPending = false;
    if (!active) return;
    resizeCanvas();
    settings.source = (sourceEl?.value as HeightSource) || "composite";
    settings.material = (materialEl?.value as HeightMaterial) || "obsidian";
    settings.heightScale = Number(heightEl?.value ?? 1.05);
    settings.smoothing = Number(smoothEl?.value ?? 2);
    settings.contourDensity = Number(contourDensEl?.value ?? 18);
    settings.lightAngle = (Number(lightEl?.value ?? 48) * Math.PI) / 180;
    settings.lightElevation = (Number(lightElevEl?.value ?? 38) * Math.PI) / 180;
    settings.aoStrength = Number(aoEl?.value ?? 1.0);
    settings.resolution = Number(detailEl?.value ?? 192);
    settings.wireframe = Boolean(wireEl?.checked);
    settings.contours = Boolean(contourEl?.checked ?? true);
    settings.invert = Boolean(invertEl?.checked);
    settings.showPlinth = Boolean(plinthEl?.checked ?? true);
    settings.autoOrbit = Boolean(orbitEl?.checked);
    updateLabels();

    const { raw, proc } = ensureData();
    if (gpu) {
      gpu.draw(canvas.width, canvas.height, settings);
      if (statusEl && sceneParams) {
        const tris = (proc.gx - 1) * (proc.gy - 1) * 2;
        const label = sceneParams.preset === "custom" ? sceneParams.formula : sceneParams.preset;
        statusEl.textContent = `WebGL2 · ${proc.gx}×${proc.gy} (${(tris / 1000).toFixed(0)}k tris) · ${sceneParams.maxIter} iter · ${label}`;
      }
    } else {
      renderHeightfieldToCanvas(canvas, raw.field, raw.colorImg, settings);
      if (statusEl) statusEl.textContent = `Canvas 2D · ${proc.gx}×${proc.gy}`;
    }
  };

  const scheduleDraw = () => {
    if (!active || drawPending) return;
    drawPending = true;
    requestAnimationFrame(renderNow);
  };

  const stopOrbit = () => {
    if (orbitRaf !== null) { cancelAnimationFrame(orbitRaf); orbitRaf = null; }
  };

  const startOrbit = () => {
    stopOrbit();
    lastFrameTime = performance.now();
    const tick = (now: number) => {
      if (!active || !orbitEl?.checked) { orbitRaf = null; return; }
      const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
      lastFrameTime = now;
      if (!dragging) { settings.yaw += dt * 0.34; renderNow(); }
      orbitRaf = requestAnimationFrame(tick);
    };
    orbitRaf = requestAnimationFrame(tick);
  };

  const applyCameraPreset = (preset: string) => {
    if (preset === "iso") { settings.yaw = -0.62; settings.pitch = 0.62; settings.zoom = 0.78; }
    else if (preset === "dramatic") { settings.yaw = 0.92; settings.pitch = 0.36; settings.zoom = 0.94; }
    else if (preset === "horizon") { settings.yaw = -0.25; settings.pitch = 0.20; settings.zoom = 1.05; }
    else if (preset === "top") { settings.yaw = 0.0; settings.pitch = 1.40; settings.zoom = 0.80; }
    scheduleDraw();
  };

  const activate = () => {
    active = true;
    root.hidden = false;
    if (!sceneParams) syncFrom2D();
    requestAnimationFrame(() => {
      renderNow();
      if (orbitEl?.checked) startOrbit();
    });
  };

  const deactivate = () => {
    active = false;
    stopOrbit();
    root.hidden = true;
  };

  // Wire controls
  panelToggleBtn?.addEventListener("click", () => {
    const collapsed = root.classList.toggle("panel-collapsed");
    panelToggleBtn.setAttribute("aria-expanded", String(!collapsed));
    requestAnimationFrame(renderNow);
  });

  syncBtn?.addEventListener("click", syncFrom2D);
  presetEl?.addEventListener("change", readSceneInputs);
  seedModeEl?.addEventListener("change", readSceneInputs);
  maxIterEl?.addEventListener("input", () => { updateLabels(); });
  maxIterEl?.addEventListener("change", readSceneInputs);
  bailoutEl?.addEventListener("input", () => { updateLabels(); });
  bailoutEl?.addEventListener("change", readSceneInputs);
  paramAEl?.addEventListener("change", readSceneInputs);
  paramBEl?.addEventListener("change", readSceneInputs);
  paramPEl?.addEventListener("change", readSceneInputs);
  centerReEl?.addEventListener("change", readSceneInputs);
  centerImEl?.addEventListener("change", readSceneInputs);
  spanEl?.addEventListener("change", readSceneInputs);

  formulaApplyBtn?.addEventListener("click", () => applyCustomFormula(formulaEl?.value || ""));
  formulaEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); applyCustomFormula(formulaEl.value); }
  });
  root.querySelectorAll<HTMLButtonElement>("[data-hf-formula]").forEach((btn) => {
    btn.addEventListener("click", () => applyCustomFormula(btn.dataset.hfFormula || "z^3 + c"));
  });
  root.querySelectorAll<HTMLButtonElement>("[data-hf-cam]").forEach((btn) => {
    btn.addEventListener("click", () => applyCameraPreset(btn.dataset.hfCam || "iso"));
  });

  sourceEl?.addEventListener("change", () => { cachedRaw = null; scheduleDraw(); });
  materialEl?.addEventListener("change", scheduleDraw);
  heightEl?.addEventListener("input", scheduleDraw);
  smoothEl?.addEventListener("input", scheduleDraw);
  contourDensEl?.addEventListener("input", scheduleDraw);
  lightEl?.addEventListener("input", scheduleDraw);
  lightElevEl?.addEventListener("input", scheduleDraw);
  aoEl?.addEventListener("input", scheduleDraw);
  detailEl?.addEventListener("change", () => { cachedRaw = null; scheduleDraw(); });
  wireEl?.addEventListener("change", scheduleDraw);
  contourEl?.addEventListener("change", scheduleDraw);
  invertEl?.addEventListener("change", scheduleDraw);
  plinthEl?.addEventListener("change", scheduleDraw);
  orbitEl?.addEventListener("change", () => { if (orbitEl.checked && active) startOrbit(); else stopOrbit(); });
  resetBtn?.addEventListener("click", () => applyCameraPreset("iso"));
  const setExportMenuOpen = (open: boolean) => {
    if (!exportMenu || !exportTrigger) return;
    exportMenu.hidden = !open;
    exportTrigger.setAttribute("aria-expanded", String(open));
  };
  exportTrigger?.addEventListener("click", (e) => {
    e.stopPropagation();
    setExportMenuOpen(Boolean(exportMenu?.hidden));
  });
  document.addEventListener("pointerdown", (e) => {
    if (!exportMenu || exportMenu.hidden) return;
    if (exportWrap && !exportWrap.contains(e.target as Node)) setExportMenuOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && exportMenu && !exportMenu.hidden) {
      setExportMenuOpen(false);
      exportTrigger?.focus();
    }
  });

  const makeExportSlug = (): string => {
    const raw = sceneParams?.preset === "custom" ? sceneParams.formula : (sceneParams?.preset ?? "fractal");
    const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28);
    return `dynamiq-${slug || "fractal"}-3d`;
  };
  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.download = filename;
    link.href = url;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const formatBytes = (n: number): string =>
    n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

  root.querySelectorAll<HTMLButtonElement>("[data-hf-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.hfExport;
      setExportMenuOpen(false);
      if (!kind) return;
      renderNow();
      const baseName = makeExportSlug();
      if (kind === "png" || kind === "png4k") {
        let label = `${baseName}.png`;
        if (kind === "png4k") {
          const prevW = canvas.width;
          const prevH = canvas.height;
          const targetW = 3840;
          const targetH = Math.max(1080, Math.round((targetW * Math.max(1, prevH)) / Math.max(1, prevW)));
          canvas.width = targetW;
          canvas.height = targetH;
          const { raw } = ensureData();
          if (gpu) gpu.draw(targetW, targetH, settings);
          else renderHeightfieldToCanvas(canvas, raw.field, raw.colorImg, settings);
          label = `${baseName}-4k.png`;
          canvas.toBlob((blob) => {
            canvas.width = prevW;
            canvas.height = prevH;
            renderNow();
            if (blob) triggerDownload(blob, label);
            if (statusEl) statusEl.textContent = blob ? `Exported ${label}` : "PNG export failed.";
          }, "image/png");
        } else {
          canvas.toBlob((blob) => {
            if (blob) triggerDownload(blob, label);
            if (statusEl) statusEl.textContent = blob ? `Exported ${label}` : "PNG export failed.";
          }, "image/png");
        }
        return;
      }
      const fmt = kind as MeshExportFormat;
      const { proc } = ensureData();
      const meshInput = {
        gx: proc.gx,
        gy: proc.gy,
        heights: proc.heights,
        colors: proc.colors,
        aspect: proc.aspect,
        heightScale: settings.heightScale,
        baseY: BASE_SKIRT_Y,
        includePlinth: settings.showPlinth !== false,
        material: settings.material ?? "obsidian",
        ao: proc.ao,
        aoStrength: settings.aoStrength ?? 1.0,
      };
      const payload = exportHeightfieldMesh(meshInput, fmt);
      const blobPart: BlobPart = typeof payload.data === "string"
        ? payload.data
        : new Uint8Array(payload.data);
      const blob = new Blob([blobPart], { type: payload.mime });
      const filename = `${baseName}.${payload.extension}`;
      triggerDownload(blob, filename);
      if (statusEl) {
        const wt = payload.watertight ? " · watertight" : "";
        statusEl.textContent = `Exported ${filename} · ${(payload.triangleCount / 1000).toFixed(0)}k tris · ${formatBytes(blob.size)}${wt}`;
      }
    });
  });

  canvas.addEventListener("dblclick", () => applyCameraPreset("iso"));
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    dragging = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - dragging.x, dy = e.clientY - dragging.y;
    dragging = { x: e.clientX, y: e.clientY };
    settings.yaw -= dx * 0.008;
    settings.pitch = Math.max(0.12, Math.min(1.48, settings.pitch + dy * 0.008));
    scheduleDraw();
  });
  const endDrag = () => { dragging = null; };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    settings.zoom = Math.max(0.45, Math.min(3.2, settings.zoom * Math.exp(-e.deltaY * 0.0012)));
    scheduleDraw();
  }, { passive: false });

  window.addEventListener("resize", () => { if (active) scheduleDraw(); });

  return { activate, deactivate, syncFrom2D };
}

// Legacy alias kept for external compatibility
export function setupHeightfieldDialog(
  getContext: () => {
    params: RenderParams;
    compiledFormula: CompiledFormula | null;
    colorPhase: number;
    viewportWidth: number;
  },
): { open: () => void } {
  const ctrl = setupHeightfieldMode(getContext);
  return { open: ctrl.activate };
}
