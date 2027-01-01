export type ExportMaterial = "fractal" | "topographic" | "obsidian" | "clay" | "verdigris" | "arctic";
export type MeshExportFormat = "obj" | "stl" | "glb" | "gltf" | "ply" | "dae";

export interface HeightfieldMeshInput {
  gx: number;
  gy: number;
  heights: Float32Array;
  colors: Uint8Array; // RGBA, length >= gx * gy * 4
  aspect: number;
  heightScale: number;
  baseY?: number;
  includePlinth?: boolean;
  material?: ExportMaterial;
  ao?: Float32Array;
  aoStrength?: number;
}

export interface ExportMesh {
  positions: Float32Array; // xyz
  normals: Float32Array;   // xyz
  uvs: Float32Array;       // uv
  colors: Uint8Array;      // rgb (0..255 sRGB)
  indices: Uint32Array;    // triangles, outward CCW
  vertexCount: number;
  triangleCount: number;
  watertight: boolean;
  min: [number, number, number];
  max: [number, number, number];
  materialPbr: { metallic: number; roughness: number };
}

export interface ExportFilePayload {
  format: MeshExportFormat;
  extension: string;
  mime: string;
  data: Uint8Array | string;
  vertexCount: number;
  triangleCount: number;
  watertight: boolean;
}

export const MESH_EXPORT_META: Record<MeshExportFormat, { label: string; ext: string; mime: string }> = {
  obj: { label: "Wavefront OBJ (.obj)", ext: "obj", mime: "text/plain;charset=utf-8" },
  stl: { label: "STL Binary (.stl)", ext: "stl", mime: "application/octet-stream" },
  glb: { label: "glTF Binary (.glb)", ext: "glb", mime: "model/gltf-binary" },
  gltf: { label: "glTF JSON (.gltf)", ext: "gltf", mime: "model/gltf+json" },
  ply: { label: "PLY Mesh (.ply)", ext: "ply", mime: "text/plain;charset=utf-8" },
  dae: { label: "Collada (.dae)", ext: "dae", mime: "model/vnd.collada+xml" },
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const k = clamp01(t);
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function topoRamp(h: number): [number, number, number] {
  const c0: [number, number, number] = [0.035, 0.075, 0.165];
  const c1: [number, number, number] = [0.055, 0.255, 0.390];
  const c2: [number, number, number] = [0.180, 0.520, 0.540];
  const c3: [number, number, number] = [0.580, 0.650, 0.580];
  const c4: [number, number, number] = [0.840, 0.720, 0.540];
  const c5: [number, number, number] = [0.960, 0.940, 0.910];
  if (h < 0.2) return mix3(c0, c1, h / 0.2);
  if (h < 0.42) return mix3(c1, c2, (h - 0.2) / 0.22);
  if (h < 0.64) return mix3(c2, c3, (h - 0.42) / 0.22);
  if (h < 0.84) return mix3(c3, c4, (h - 0.64) / 0.20);
  return mix3(c4, c5, (h - 0.84) / 0.16);
}

function evaluateMaterialRgb(
  material: ExportMaterial,
  h: number,
  slope: number,
  rawR: number,
  rawG: number,
  rawB: number,
  aoMul: number,
): [number, number, number] {
  let c: [number, number, number];
  if (material === "topographic") {
    c = topoRamp(h);
  } else if (material === "obsidian") {
    const basalt = mix3([0.03, 0.04, 0.06], [0.11, 0.11, 0.13], h);
    const gold: [number, number, number] = [0.95, 0.67, 0.24];
    const ridge = smoothstep(0.18, 0.72, slope) * smoothstep(0.15, 0.85, h);
    c = mix3(basalt, [gold[0] * 0.75, gold[1] * 0.75, gold[2] * 0.75], ridge * 0.86);
  } else if (material === "clay") {
    c = mix3([0.56, 0.58, 0.62], [0.92, 0.90, 0.86], h * 0.85 + 0.1);
  } else if (material === "verdigris") {
    const patina = mix3([0.04, 0.16, 0.18], [0.16, 0.56, 0.52], h);
    const bronze: [number, number, number] = [0.86, 0.54, 0.30];
    const wear = smoothstep(0.15, 0.7, slope * 0.8 + h * 0.45);
    c = mix3(patina, bronze, wear * 0.78);
  } else if (material === "arctic") {
    const deep: [number, number, number] = [0.04, 0.14, 0.28];
    const mid: [number, number, number] = [0.22, 0.62, 0.86];
    const peak: [number, number, number] = [0.92, 0.97, 1.0];
    c = h < 0.55 ? mix3(deep, mid, h / 0.55) : mix3(mid, peak, (h - 0.55) / 0.45);
  } else {
    const r = Math.pow(clamp01(rawR), 0.94);
    const g = Math.pow(clamp01(rawG), 0.94);
    const b = Math.pow(clamp01(rawB), 0.94);
    const hi = smoothstep(0.72, 1.0, h) * 0.4;
    c = mix3([r, g, b], [r + 0.06, g + 0.09, b + 0.14], hi);
  }
  return [
    Math.round(clamp01(c[0] * aoMul) * 255),
    Math.round(clamp01(c[1] * aoMul) * 255),
    Math.round(clamp01(c[2] * aoMul) * 255),
  ];
}

function materialPbrParams(material: ExportMaterial): { metallic: number; roughness: number } {
  switch (material) {
    case "obsidian": return { metallic: 0.45, roughness: 0.28 };
    case "verdigris": return { metallic: 0.55, roughness: 0.42 };
    case "arctic": return { metallic: 0.12, roughness: 0.14 };
    case "clay": return { metallic: 0.0, roughness: 0.82 };
    case "topographic": return { metallic: 0.0, roughness: 0.68 };
    default: return { metallic: 0.08, roughness: 0.46 };
  }
}

function srgbToLinear(c: number): number {
  const s = clamp01(c / 255);
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Builds an indexed, outward-wound (CCW) 3D mesh matching the WebGL2 Heightfield Studio.
 * When `includePlinth` is true (default), adds 4 side skirt walls and a fan-triangulated
 * bottom cap with zero T-junctions so the resulting mesh is watertight for 3D printing.
 */
export function buildExportMesh(input: HeightfieldMeshInput): ExportMesh {
  const gx = Math.max(2, Math.floor(input.gx));
  const gy = Math.max(2, Math.floor(input.gy));
  const heights = input.heights;
  const srcColors = input.colors;
  const aspect = Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 4 / 3;
  const heightScale = Math.max(0.01, input.heightScale);
  const baseY = input.baseY ?? -0.14;
  const includePlinth = input.includePlinth !== false;
  const material: ExportMaterial = input.material ?? "fractal";
  const aoStrength = Math.max(0, Math.min(1.5, input.aoStrength ?? 0.65));

  const planeW = 2.0;
  const planeD = planeW / Math.max(0.4, Math.min(2.6, aspect));
  const stepX = planeW / (gx - 1);
  const stepZ = planeD / (gy - 1);

  const topVertCount = gx * gy;
  const topTriCount = (gx - 1) * (gy - 1) * 2;

  const perimCount = 2 * gx + 2 * (gy - 2);
  // Each wall has its own duplicated edge vertices for crisp hard normals
  const skirtVertCount = includePlinth ? (gx * 2 + gx * 2 + gy * 2 + gy * 2) : 0;
  const skirtTriCount = includePlinth ? (gx - 1) * 4 + (gy - 1) * 4 : 0;
  // Bottom cap: 1 center + perimCount vertices, fanned around perimeter
  const capVertCount = includePlinth ? 1 + perimCount : 0;
  const capTriCount = includePlinth ? perimCount : 0;

  const vertexCount = topVertCount + skirtVertCount + capVertCount;
  const triangleCount = topTriCount + skirtTriCount + capTriCount;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Uint8Array(vertexCount * 3);
  const indices = new Uint32Array(triangleCount * 3);

  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];

  const trackBounds = (x: number, y: number, z: number) => {
    if (x < min[0]) min[0] = x;
    if (y < min[1]) min[1] = y;
    if (z < min[2]) min[2] = z;
    if (x > max[0]) max[0] = x;
    if (y > max[1]) max[1] = y;
    if (z > max[2]) max[2] = z;
  };

  // Top surface vertices
  for (let j = 0; j < gy; j++) {
    const v = j / (gy - 1);
    const z = (v - 0.5) * planeD;
    const jPrev = j > 0 ? j - 1 : 0;
    const jNext = j < gy - 1 ? j + 1 : gy - 1;
    const dzSpan = (jNext - jPrev) * stepZ;
    for (let i = 0; i < gx; i++) {
      const u = i / (gx - 1);
      const x = (u - 0.5) * planeW;
      const gi = j * gx + i;
      const h = heights[gi];
      const y = h * heightScale;

      const iPrev = i > 0 ? i - 1 : 0;
      const iNext = i < gx - 1 ? i + 1 : gx - 1;
      const dxSpan = (iNext - iPrev) * stepX;

      const hL = heights[j * gx + iPrev] * heightScale;
      const hR = heights[j * gx + iNext] * heightScale;
      const hD = heights[jPrev * gx + i] * heightScale;
      const hU = heights[jNext * gx + i] * heightScale;

      // Normal = cross((0, hU-hD, dzSpan), (dxSpan, hR-hL, 0))
      let nx = -(hR - hL) * dzSpan;
      let ny = dxSpan * dzSpan;
      let nz = -(hU - hD) * dxSpan;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen; ny /= nLen; nz /= nLen;

      const p3 = gi * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = z;
      normals[p3] = nx;
      normals[p3 + 1] = ny;
      normals[p3 + 2] = nz;
      uvs[gi * 2] = u;
      uvs[gi * 2 + 1] = 1 - v;
      trackBounds(x, y, z);

      const rawIdx = gi * 4;
      const aoVal = input.ao ? input.ao[gi] : 1;
      const aoMul = 1 - aoStrength * 0.45 * (1 - clamp01(aoVal));
      const [cr, cg, cb] = evaluateMaterialRgb(
        material,
        clamp01(h),
        clamp01(1 - ny),
        srcColors[rawIdx] / 255,
        srcColors[rawIdx + 1] / 255,
        srcColors[rawIdx + 2] / 255,
        aoMul,
      );
      colors[p3] = cr;
      colors[p3 + 1] = cg;
      colors[p3 + 2] = cb;
    }
  }

  // Top surface triangles (CCW, +Y normal)
  let tIdx = 0;
  for (let j = 0; j < gy - 1; j++) {
    const row = j * gx;
    const nextRow = (j + 1) * gx;
    for (let i = 0; i < gx - 1; i++) {
      const a = row + i;
      const b = row + i + 1;
      const c = nextRow + i;
      const d = nextRow + i + 1;
      indices[tIdx++] = a;
      indices[tIdx++] = c;
      indices[tIdx++] = b;
      indices[tIdx++] = b;
      indices[tIdx++] = c;
      indices[tIdx++] = d;
    }
  }

  if (includePlinth) {
    let vCursor = topVertCount;
    const pushVert = (
      x: number, y: number, z: number,
      nx: number, ny: number, nz: number,
      u: number, v: number,
      r: number, g: number, b: number,
    ): number => {
      const idx = vCursor++;
      const p3 = idx * 3;
      positions[p3] = x;
      positions[p3 + 1] = y;
      positions[p3 + 2] = z;
      normals[p3] = nx;
      normals[p3 + 1] = ny;
      normals[p3 + 2] = nz;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      colors[p3] = r;
      colors[p3 + 1] = g;
      colors[p3 + 2] = b;
      trackBounds(x, y, z);
      return idx;
    };

    const skirtColor = (y: number): [number, number, number] => {
      const band = smoothstep(-0.15, 0.35, y);
      const r = Math.round((0.035 + (0.095 - 0.035) * band) * 255);
      const g = Math.round((0.045 + (0.118 - 0.045) * band) * 255);
      const b = Math.round((0.068 + (0.160 - 0.068) * band) * 255);
      return [r, g, b];
    };
    const [bColR, bColG, bColB] = skirtColor(baseY);

    const addWall = (
      len: number,
      getGrid: (k: number) => [number, number],
      nx: number,
      nz: number,
      flip: boolean,
    ) => {
      let prevTop = -1;
      let prevBot = -1;
      for (let k = 0; k < len; k++) {
        const [i, j] = getGrid(k);
        const gi = j * gx + i;
        const p3 = gi * 3;
        const x = positions[p3];
        const y = positions[p3 + 1];
        const z = positions[p3 + 2];
        const [tr, tg, tb] = skirtColor(y);
        const u = k / (len - 1);
        const topV = pushVert(x, y, z, nx, 0, nz, u, 0.08, tr, tg, tb);
        const botV = pushVert(x, baseY, z, nx, 0, nz, u, 0.0, bColR, bColG, bColB);
        if (k > 0) {
          if (flip) {
            indices[tIdx++] = prevTop;
            indices[tIdx++] = prevBot;
            indices[tIdx++] = topV;
            indices[tIdx++] = topV;
            indices[tIdx++] = prevBot;
            indices[tIdx++] = botV;
          } else {
            indices[tIdx++] = prevTop;
            indices[tIdx++] = topV;
            indices[tIdx++] = prevBot;
            indices[tIdx++] = topV;
            indices[tIdx++] = botV;
            indices[tIdx++] = prevBot;
          }
        }
        prevTop = topV;
        prevBot = botV;
      }
    };

    // North (j=0, normal 0,0,-1)
    addWall(gx, (i) => [i, 0], 0, -1, false);
    // South (j=gy-1, normal 0,0,+1)
    addWall(gx, (i) => [i, gy - 1], 0, 1, true);
    // West (i=0, normal -1,0,0)
    addWall(gy, (j) => [0, j], -1, 0, true);
    // East (i=gx-1, normal +1,0,0)
    addWall(gy, (j) => [gx - 1, j], 1, 0, false);

    // Watertight bottom cap (fan from center clockwise: North → East → South → West, normal 0,-1,0)
    const centerIdx = pushVert(0, baseY, 0, 0, -1, 0, 0.5, 0.5, bColR, bColG, bColB);
    const ring: number[] = [];
    const pushBottomGrid = (i: number, j: number) => {
      const p3 = (j * gx + i) * 3;
      const x = positions[p3];
      const z = positions[p3 + 2];
      ring.push(pushVert(x, baseY, z, 0, -1, 0, i / (gx - 1), 1 - j / (gy - 1), bColR, bColG, bColB));
    };
    for (let i = 0; i < gx; i++) pushBottomGrid(i, 0);
    for (let j = 1; j < gy; j++) pushBottomGrid(gx - 1, j);
    for (let i = gx - 2; i >= 0; i--) pushBottomGrid(i, gy - 1);
    for (let j = gy - 2; j >= 1; j--) pushBottomGrid(0, j);

    for (let k = 0; k < ring.length; k++) {
      const a = ring[k];
      const b = ring[(k + 1) % ring.length];
      indices[tIdx++] = centerIdx;
      indices[tIdx++] = a;
      indices[tIdx++] = b;
    }
  }

  return {
    positions,
    normals,
    uvs,
    colors,
    indices,
    vertexCount,
    triangleCount,
    watertight: includePlinth,
    min,
    max,
    materialPbr: materialPbrParams(material),
  };
}

/** Wavefront OBJ with positions, vertex colors (MeshLab/Blender convention), UVs, and normals. */
export function exportMeshToOBJ(mesh: ExportMesh, objectName = "DynamiqFractal"): string {
  const lines: string[] = [
    "# Dynamiq 3D Surface Export",
    `# Vertices: ${mesh.vertexCount}, Triangles: ${mesh.triangleCount}, Watertight: ${mesh.watertight}`,
    `o ${objectName}`,
  ];
  const { positions, normals, uvs, colors, indices } = mesh;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p3 = i * 3;
    lines.push(
      `v ${positions[p3].toFixed(5)} ${positions[p3 + 1].toFixed(5)} ${positions[p3 + 2].toFixed(5)} ${(colors[p3] / 255).toFixed(4)} ${(colors[p3 + 1] / 255).toFixed(4)} ${(colors[p3 + 2] / 255).toFixed(4)}`,
    );
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p2 = i * 2;
    lines.push(`vt ${uvs[p2].toFixed(5)} ${uvs[p2 + 1].toFixed(5)}`);
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p3 = i * 3;
    lines.push(`vn ${normals[p3].toFixed(5)} ${normals[p3 + 1].toFixed(5)} ${normals[p3 + 2].toFixed(5)}`);
  }
  for (let i = 0; i < mesh.triangleCount; i++) {
    const i3 = i * 3;
    const a = indices[i3] + 1;
    const b = indices[i3 + 1] + 1;
    const c = indices[i3 + 2] + 1;
    lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
  }
  return lines.join("\n") + "\n";
}

/** Little-endian binary STL (standard for 3D printing and CAD). */
export function exportMeshToSTLBinary(mesh: ExportMesh, scaleMm = 50): Uint8Array {
  const triCount = mesh.triangleCount;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  const header = "Dynamiq 3D Fractal Surface (binary STL, mm)";
  for (let i = 0; i < Math.min(80, header.length); i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, triCount, true);

  const { positions, indices } = mesh;
  // Z-up convention for 3D slicers (swap Y/Z: x, -z, y) and scale up to printable mm
  const yOffset = -mesh.min[1];
  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const t3 = t * 3;
    const ia = indices[t3] * 3;
    const ib = indices[t3 + 1] * 3;
    const ic = indices[t3 + 2] * 3;

    const ax = positions[ia] * scaleMm;
    const ay = -positions[ia + 2] * scaleMm;
    const az = (positions[ia + 1] + yOffset) * scaleMm;

    const bx = positions[ib] * scaleMm;
    const by = -positions[ib + 2] * scaleMm;
    const bz = (positions[ib + 1] + yOffset) * scaleMm;

    const cx = positions[ic] * scaleMm;
    const cy = -positions[ic + 2] * scaleMm;
    const cz = (positions[ic + 1] + yOffset) * scaleMm;

    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;

    view.setFloat32(offset, nx, true); offset += 4;
    view.setFloat32(offset, ny, true); offset += 4;
    view.setFloat32(offset, nz, true); offset += 4;

    view.setFloat32(offset, ax, true); offset += 4;
    view.setFloat32(offset, ay, true); offset += 4;
    view.setFloat32(offset, az, true); offset += 4;

    view.setFloat32(offset, bx, true); offset += 4;
    view.setFloat32(offset, by, true); offset += 4;
    view.setFloat32(offset, bz, true); offset += 4;

    view.setFloat32(offset, cx, true); offset += 4;
    view.setFloat32(offset, cy, true); offset += 4;
    view.setFloat32(offset, cz, true); offset += 4;

    view.setUint16(offset, 0, true); offset += 2;
  }
  return new Uint8Array(buffer);
}

/** ASCII PLY with positions, normals, and RGB vertex colors. */
export function exportMeshToPLY(mesh: ExportMesh): string {
  const lines: string[] = [
    "ply",
    "format ascii 1.0",
    "comment Exported by Dynamiq 3D Surface Studio",
    `element vertex ${mesh.vertexCount}`,
    "property float x",
    "property float y",
    "property float z",
    "property float nx",
    "property float ny",
    "property float nz",
    "property uchar red",
    "property uchar green",
    "property uchar blue",
    `element face ${mesh.triangleCount}`,
    "property list uchar uint vertex_indices",
    "end_header",
  ];
  const { positions, normals, colors, indices } = mesh;
  for (let i = 0; i < mesh.vertexCount; i++) {
    const p3 = i * 3;
    lines.push(
      `${positions[p3].toFixed(5)} ${positions[p3 + 1].toFixed(5)} ${positions[p3 + 2].toFixed(5)} ${normals[p3].toFixed(5)} ${normals[p3 + 1].toFixed(5)} ${normals[p3 + 2].toFixed(5)} ${colors[p3]} ${colors[p3 + 1]} ${colors[p3 + 2]}`,
    );
  }
  for (let i = 0; i < mesh.triangleCount; i++) {
    const i3 = i * 3;
    lines.push(`3 ${indices[i3]} ${indices[i3 + 1]} ${indices[i3 + 2]}`);
  }
  return lines.join("\n") + "\n";
}

function buildGltfPayload(mesh: ExportMesh, embedUri: boolean): { json: Record<string, unknown>; bin: Uint8Array } {
  const posBytes = mesh.positions.byteLength;
  const normBytes = mesh.normals.byteLength;
  const uvBytes = mesh.uvs.byteLength;

  // glTF 2.0 COLOR_0 prefers linear RGBA8 (4-byte aligned, universally supported)
  const colorRgba = new Uint8Array(mesh.vertexCount * 4);
  for (let i = 0; i < mesh.vertexCount; i++) {
    const c3 = i * 3;
    const c4 = i * 4;
    colorRgba[c4] = Math.round(clamp01(srgbToLinear(mesh.colors[c3])) * 255);
    colorRgba[c4 + 1] = Math.round(clamp01(srgbToLinear(mesh.colors[c3 + 1])) * 255);
    colorRgba[c4 + 2] = Math.round(clamp01(srgbToLinear(mesh.colors[c3 + 2])) * 255);
    colorRgba[c4 + 3] = 255;
  }
  const colBytes = colorRgba.byteLength;
  const idxBytes = mesh.indices.byteLength;

  const offPos = 0;
  const offNorm = offPos + posBytes;
  const offUv = offNorm + normBytes;
  const offCol = offUv + uvBytes;
  const offIdx = offCol + colBytes;
  const totalBytes = offIdx + idxBytes;
  const paddedBytes = (totalBytes + 3) & ~3;

  const bin = new Uint8Array(paddedBytes);
  bin.set(new Uint8Array(mesh.positions.buffer, mesh.positions.byteOffset, posBytes), offPos);
  bin.set(new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, normBytes), offNorm);
  bin.set(new Uint8Array(mesh.uvs.buffer, mesh.uvs.byteOffset, uvBytes), offUv);
  bin.set(colorRgba, offCol);
  bin.set(new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, idxBytes), offIdx);

  const bufferObj: Record<string, unknown> = { byteLength: totalBytes };
  if (embedUri) {
    bufferObj.uri = `data:application/octet-stream;base64,${bytesToBase64(bin.subarray(0, totalBytes))}`;
  }

  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "Dynamiq 3D Surface Studio" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "DynamiqFractal" }],
    materials: [
      {
        name: "DynamiqSurface",
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: mesh.materialPbr.metallic,
          roughnessFactor: mesh.materialPbr.roughness,
        },
        doubleSided: !mesh.watertight,
      },
    ],
    meshes: [
      {
        name: "DynamiqFractal",
        primitives: [
          {
            attributes: {
              POSITION: 0,
              NORMAL: 1,
              TEXCOORD_0: 2,
              COLOR_0: 3,
            },
            indices: 4,
            material: 0,
            mode: 4,
          },
        ],
      },
    ],
    buffers: [bufferObj],
    bufferViews: [
      { buffer: 0, byteOffset: offPos, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: offNorm, byteLength: normBytes, target: 34962 },
      { buffer: 0, byteOffset: offUv, byteLength: uvBytes, target: 34962 },
      { buffer: 0, byteOffset: offCol, byteLength: colBytes, target: 34962 },
      { buffer: 0, byteOffset: offIdx, byteLength: idxBytes, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: mesh.vertexCount,
        type: "VEC3",
        min: mesh.min,
        max: mesh.max,
      },
      { bufferView: 1, componentType: 5126, count: mesh.vertexCount, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: mesh.vertexCount, type: "VEC2" },
      { bufferView: 3, componentType: 5121, count: mesh.vertexCount, type: "VEC4", normalized: true },
      { bufferView: 4, componentType: 5125, count: mesh.indices.length, type: "SCALAR" },
    ],
  };
  return { json, bin };
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    const chunks: string[] = [];
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
    }
    return btoa(chunks.join(""));
  }
  const out: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out.push(
      B64_CHARS[(n >> 18) & 63],
      B64_CHARS[(n >> 12) & 63],
      i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : "=",
      i + 2 < bytes.length ? B64_CHARS[n & 63] : "=",
    );
  }
  return out.join("");
}

function encodeUtf8(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

/** Binary glTF 2.0 (.glb) with embedded PBR material and linear RGBA8 vertex colors. */
export function exportMeshToGLB(mesh: ExportMesh): Uint8Array {
  const { json, bin } = buildGltfPayload(mesh, false);
  const rawJsonBytes = encodeUtf8(JSON.stringify(json));
  const jsonPadLen = (rawJsonBytes.byteLength + 3) & ~3;
  const binPadLen = bin.byteLength;

  const totalLength = 12 + 8 + jsonPadLen + 8 + binPadLen;
  const out = new Uint8Array(totalLength);
  const dv = new DataView(out.buffer);

  // Header
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLength, true);

  // JSON chunk
  dv.setUint32(12, jsonPadLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(rawJsonBytes, 20);
  for (let i = rawJsonBytes.byteLength; i < jsonPadLen; i++) {
    out[20 + i] = 0x20; // space pad per spec
  }

  // BIN chunk
  const binChunkOffset = 20 + jsonPadLen;
  dv.setUint32(binChunkOffset, binPadLen, true);
  dv.setUint32(binChunkOffset + 4, 0x004e4942, true); // "BIN\0"
  out.set(bin, binChunkOffset + 8);

  return out;
}

/** Self-contained glTF 2.0 JSON (.gltf) with embedded data-URI binary buffer. */
export function exportMeshToGLTF(mesh: ExportMesh): string {
  const { json } = buildGltfPayload(mesh, true);
  return JSON.stringify(json, null, 2);
}

/** Collada 1.4.1 XML (.dae) with positions, normals, and vertex colors. */
export function exportMeshToDAE(mesh: ExportMesh): string {
  const { positions, normals, colors, indices } = mesh;
  const posArr: string[] = new Array(positions.length);
  const normArr: string[] = new Array(normals.length);
  const colArr: string[] = new Array(colors.length);
  for (let i = 0; i < positions.length; i++) {
    posArr[i] = positions[i].toFixed(5);
    normArr[i] = normals[i].toFixed(5);
    colArr[i] = (colors[i] / 255).toFixed(4);
  }
  const idxArr: string[] = new Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    idxArr[i] = String(indices[i]);
  }
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="utf-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
  <asset>
    <contributor><authoring_tool>Dynamiq 3D Surface Studio</authoring_tool></contributor>
    <created>${now}</created>
    <modified>${now}</modified>
    <up_axis>Y_UP</up_axis>
  </asset>
  <library_geometries>
    <geometry id="DynamiqFractal-mesh" name="DynamiqFractal">
      <mesh>
        <source id="DynamiqFractal-positions">
          <float_array id="DynamiqFractal-positions-array" count="${positions.length}">${posArr.join(" ")}</float_array>
          <technique_common>
            <accessor source="#DynamiqFractal-positions-array" count="${mesh.vertexCount}" stride="3">
              <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
            </accessor>
          </technique_common>
        </source>
        <source id="DynamiqFractal-normals">
          <float_array id="DynamiqFractal-normals-array" count="${normals.length}">${normArr.join(" ")}</float_array>
          <technique_common>
            <accessor source="#DynamiqFractal-normals-array" count="${mesh.vertexCount}" stride="3">
              <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
            </accessor>
          </technique_common>
        </source>
        <source id="DynamiqFractal-colors">
          <float_array id="DynamiqFractal-colors-array" count="${colors.length}">${colArr.join(" ")}</float_array>
          <technique_common>
            <accessor source="#DynamiqFractal-colors-array" count="${mesh.vertexCount}" stride="3">
              <param name="R" type="float"/><param name="G" type="float"/><param name="B" type="float"/>
            </accessor>
          </technique_common>
        </source>
        <vertices id="DynamiqFractal-vertices">
          <input semantic="POSITION" source="#DynamiqFractal-positions"/>
        </vertices>
        <triangles count="${mesh.triangleCount}">
          <input semantic="VERTEX" source="#DynamiqFractal-vertices" offset="0"/>
          <input semantic="NORMAL" source="#DynamiqFractal-normals" offset="0"/>
          <input semantic="COLOR" source="#DynamiqFractal-colors" offset="0" set="0"/>
          <p>${idxArr.join(" ")}</p>
        </triangles>
      </mesh>
    </geometry>
  </library_geometries>
  <library_visual_scenes>
    <visual_scene id="Scene" name="Scene">
      <node id="DynamiqFractal" name="DynamiqFractal" type="NODE">
        <instance_geometry url="#DynamiqFractal-mesh"/>
      </node>
    </visual_scene>
  </library_visual_scenes>
  <scene><instance_visual_scene url="#Scene"/></scene>
</COLLADA>
`;
}

export function exportHeightfieldMesh(input: HeightfieldMeshInput, format: MeshExportFormat): ExportFilePayload {
  const mesh = buildExportMesh(input);
  const meta = MESH_EXPORT_META[format];
  let data: Uint8Array | string;
  switch (format) {
    case "obj": data = exportMeshToOBJ(mesh); break;
    case "stl": data = exportMeshToSTLBinary(mesh); break;
    case "glb": data = exportMeshToGLB(mesh); break;
    case "gltf": data = exportMeshToGLTF(mesh); break;
    case "ply": data = exportMeshToPLY(mesh); break;
    case "dae": data = exportMeshToDAE(mesh); break;
  }
  return {
    format,
    extension: meta.ext,
    mime: meta.mime,
    data,
    vertexCount: mesh.vertexCount,
    triangleCount: mesh.triangleCount,
    watertight: mesh.watertight,
  };
}
