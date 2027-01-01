import { createServer } from "vite";
import assert from "node:assert/strict";

const v = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { buildExportMesh, exportHeightfieldMesh } = await v.ssrLoadModule("/src/mesh-export.ts");

  const gx = 8;
  const gy = 6;
  const heights = new Float32Array(gx * gy);
  const colors = new Uint8Array(gx * gy * 4);
  const ao = new Float32Array(gx * gy);
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      const idx = j * gx + i;
      const u = i / (gx - 1);
      const w = j / (gy - 1);
      heights[idx] = 0.25 + 0.65 * Math.sin(u * Math.PI) * Math.sin(w * Math.PI);
      ao[idx] = 0.6 + 0.4 * heights[idx];
      colors[idx * 4] = Math.round(u * 255);
      colors[idx * 4 + 1] = Math.round(w * 255);
      colors[idx * 4 + 2] = Math.round(heights[idx] * 255);
      colors[idx * 4 + 3] = 255;
    }
  }

  const baseInput = {
    gx,
    gy,
    heights,
    colors,
    aspect: 4 / 3,
    heightScale: 1.1,
    baseY: -0.14,
    includePlinth: true,
    material: "obsidian",
    ao,
    aoStrength: 1.0,
  };

  // 1) Watertightness & positive outward volume test (by quantized geometric edge pairing)
  const mesh = buildExportMesh(baseInput);
  assert.equal(mesh.watertight, true);
  assert.ok(mesh.positions.every(Number.isFinite));
  assert.ok(mesh.normals.every(Number.isFinite));

  const qKey = (idx) => {
    const p3 = idx * 3;
    const x = Math.round(mesh.positions[p3] * 1e4);
    const y = Math.round(mesh.positions[p3 + 1] * 1e4);
    const z = Math.round(mesh.positions[p3 + 2] * 1e4);
    return `${x},${y},${z}`;
  };

  const edgeCounts = new Map();
  let signedVol = 0;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const i0 = mesh.indices[t * 3];
    const i1 = mesh.indices[t * 3 + 1];
    const i2 = mesh.indices[t * 3 + 2];
    const k0 = qKey(i0), k1 = qKey(i1), k2 = qKey(i2);
    for (const [a, b] of [[k0, k1], [k1, k2], [k2, k0]]) {
      const fwd = `${a}>${b}`;
      const rev = `${b}>${a}`;
      const revCount = edgeCounts.get(rev) ?? 0;
      if (revCount > 0) {
        if (revCount === 1) edgeCounts.delete(rev);
        else edgeCounts.set(rev, revCount - 1);
      } else {
        edgeCounts.set(fwd, (edgeCounts.get(fwd) ?? 0) + 1);
      }
    }
    const ax = mesh.positions[i0 * 3], ay = mesh.positions[i0 * 3 + 1], az = mesh.positions[i0 * 3 + 2];
    const bx = mesh.positions[i1 * 3], by = mesh.positions[i1 * 3 + 1], bz = mesh.positions[i1 * 3 + 2];
    const cx = mesh.positions[i2 * 3], cy = mesh.positions[i2 * 3 + 1], cz = mesh.positions[i2 * 3 + 2];
    signedVol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  assert.equal(edgeCounts.size, 0, `Mesh must be watertight with zero unmatched edges (found ${edgeCounts.size})`);
  assert.ok(signedVol > 0, `Expected positive outward volume, got ${signedVol}`);

  // 2) Open mesh without plinth
  const openMesh = buildExportMesh({ ...baseInput, includePlinth: false });
  assert.equal(openMesh.watertight, false);
  assert.equal(openMesh.vertexCount, gx * gy);
  assert.equal(openMesh.triangleCount, (gx - 1) * (gy - 1) * 2);

  // 3) All 6 materials produce valid vertex colors
  for (const mat of ["fractal", "topographic", "obsidian", "clay", "verdigris", "arctic"]) {
    const m = buildExportMesh({ ...baseInput, material: mat });
    assert.equal(m.colors.length, m.vertexCount * 3);
    assert.ok(m.colors.some((c) => c > 0));
  }

  // 4) OBJ export
  const obj = exportHeightfieldMesh(baseInput, "obj");
  assert.equal(obj.extension, "obj");
  assert.equal(typeof obj.data, "string");
  const objLines = obj.data.trim().split("\n");
  assert.equal(objLines.filter((l) => l.startsWith("v ")).length, mesh.vertexCount);
  assert.equal(objLines.filter((l) => l.startsWith("vt ")).length, mesh.vertexCount);
  assert.equal(objLines.filter((l) => l.startsWith("vn ")).length, mesh.vertexCount);
  assert.equal(objLines.filter((l) => l.startsWith("f ")).length, mesh.triangleCount);

  // 5) STL binary export
  const stl = exportHeightfieldMesh(baseInput, "stl");
  assert.equal(stl.extension, "stl");
  assert.ok(stl.data instanceof Uint8Array);
  assert.equal(stl.data.byteLength, 84 + mesh.triangleCount * 50);
  const stlDv = new DataView(stl.data.buffer, stl.data.byteOffset, stl.data.byteLength);
  assert.equal(stlDv.getUint32(80, true), mesh.triangleCount);

  // 6) GLB export
  const glb = exportHeightfieldMesh(baseInput, "glb");
  assert.equal(glb.extension, "glb");
  assert.ok(glb.data instanceof Uint8Array);
  assert.equal(glb.data.byteLength % 4, 0);
  const gDv = new DataView(glb.data.buffer, glb.data.byteOffset, glb.data.byteLength);
  assert.equal(gDv.getUint32(0, true), 0x46546c67); // "glTF"
  assert.equal(gDv.getUint32(4, true), 2);
  assert.equal(gDv.getUint32(8, true), glb.data.byteLength);
  const jsonLen = gDv.getUint32(12, true);
  assert.equal(gDv.getUint32(16, true), 0x4e4f534a); // "JSON"
  const glbJson = JSON.parse(new TextDecoder().decode(glb.data.subarray(20, 20 + jsonLen)));
  assert.equal(glbJson.asset.version, "2.0");
  assert.equal(glbJson.accessors[0].count, mesh.vertexCount);
  assert.equal(glbJson.accessors[4].count, mesh.indices.length);
  const binChunkOff = 20 + jsonLen;
  const binLen = gDv.getUint32(binChunkOff, true);
  assert.equal(gDv.getUint32(binChunkOff + 4, true), 0x004e4942); // "BIN\0"
  assert.ok(binLen >= glbJson.buffers[0].byteLength);

  // 7) glTF JSON export
  const gltf = exportHeightfieldMesh(baseInput, "gltf");
  assert.equal(gltf.extension, "gltf");
  const gltfJson = JSON.parse(gltf.data);
  assert.ok(gltfJson.buffers[0].uri.startsWith("data:application/octet-stream;base64,"));
  const decoded = Buffer.from(gltfJson.buffers[0].uri.split(",")[1], "base64");
  assert.equal(decoded.byteLength, gltfJson.buffers[0].byteLength);

  // 8) PLY export
  const ply = exportHeightfieldMesh(baseInput, "ply");
  assert.equal(ply.extension, "ply");
  assert.ok(ply.data.startsWith("ply\nformat ascii 1.0\n"));
  assert.ok(ply.data.includes(`element vertex ${mesh.vertexCount}\n`));
  assert.ok(ply.data.includes(`element face ${mesh.triangleCount}\n`));

  // 9) Collada DAE export
  const dae = exportHeightfieldMesh(baseInput, "dae");
  assert.equal(dae.extension, "dae");
  assert.ok(dae.data.includes("<COLLADA"));
  assert.ok(dae.data.includes(`<triangles count="${mesh.triangleCount}">`));
  assert.ok(dae.data.includes("</COLLADA>"));

  console.log(`PASS mesh export: watertight (0 unmatched edges, vol=${signedVol.toFixed(4)}), OBJ/STL/GLB/glTF/PLY/DAE verified`);
} finally {
  await v.close();
}
