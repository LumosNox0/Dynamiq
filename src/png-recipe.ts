import type { DeepView } from "./deep-math";
import type { PaletteDef } from "./palettes";
import type { SavedView } from "./types";

export interface PngRecipe {
  version: 1;
  savedView?: SavedView;
  deepView?: DeepView;
}

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const CHUNK_KEYWORD = "dynamiq";

// Precomputed CRC32 table (IEEE 802.3 polynomial)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < 33) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function writeU32BE(out: Uint8Array, offset: number, val: number): void {
  out[offset] = (val >>> 24) & 0xff;
  out[offset + 1] = (val >>> 16) & 0xff;
  out[offset + 2] = (val >>> 8) & 0xff;
  out[offset + 3] = val & 0xff;
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

/**
 * Embeds a Dynamiq recipe JSON inside a PNG binary as a standard tEXt chunk
 * placed immediately before IEND. Safe to read back by any PNG parser.
 */
export function embedRecipeInPngBytes(pngBytes: Uint8Array, recipe: PngRecipe): Uint8Array {
  if (!isPng(pngBytes)) return pngBytes;

  // Locate the IEND chunk offset
  let offset = 8;
  let iendOffset = -1;
  while (offset + 12 <= pngBytes.length) {
    const length = readU32BE(pngBytes, offset);
    const type =
      String.fromCharCode(
        pngBytes[offset + 4],
        pngBytes[offset + 5],
        pngBytes[offset + 6],
        pngBytes[offset + 7],
      );
    if (type === "IEND") {
      iendOffset = offset;
      break;
    }
    offset += 12 + length;
  }
  if (iendOffset < 0) return pngBytes;

  const encoder = new TextEncoder();
  const keywordBytes = encoder.encode(CHUNK_KEYWORD);
  // Base64-encode UTF-8 JSON so tEXt payload is pure Latin-1 safe across all PNG readers
  const jsonBytes = encoder.encode(JSON.stringify(recipe));
  const payload = encodeBase64(jsonBytes);
  const textBytes = encoder.encode(payload);
  const dataLen = keywordBytes.length + 1 + textBytes.length;

  const chunk = new Uint8Array(12 + dataLen);
  writeU32BE(chunk, 0, dataLen);
  chunk[4] = 0x74; // 't'
  chunk[5] = 0x45; // 'E'
  chunk[6] = 0x58; // 'X'
  chunk[7] = 0x74; // 't'
  chunk.set(keywordBytes, 8);
  chunk[8 + keywordBytes.length] = 0; // null separator
  chunk.set(textBytes, 8 + keywordBytes.length + 1);
  writeU32BE(chunk, 8 + dataLen, crc32(chunk, 4, 8 + dataLen));

  const out = new Uint8Array(pngBytes.length + chunk.length);
  out.set(pngBytes.subarray(0, iendOffset), 0);
  out.set(chunk, iendOffset);
  out.set(pngBytes.subarray(iendOffset), iendOffset + chunk.length);
  return out;
}

/**
 * Extracts an embedded Dynamiq recipe from a PNG binary's tEXt chunk, or null if absent/invalid.
 */
export function extractRecipeFromPngBytes(pngBytes: Uint8Array): PngRecipe | null {
  if (!isPng(pngBytes)) return null;
  const decoder = new TextDecoder();
  let offset = 8;
  while (offset + 12 <= pngBytes.length) {
    const length = readU32BE(pngBytes, offset);
    if (offset + 12 + length > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[offset + 4],
      pngBytes[offset + 5],
      pngBytes[offset + 6],
      pngBytes[offset + 7],
    );
    if (type === "tEXt") {
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      let nul = -1;
      for (let i = dataStart; i < dataEnd; i++) {
        if (pngBytes[i] === 0) {
          nul = i;
          break;
        }
      }
      if (nul > dataStart) {
        const keyword = decoder.decode(pngBytes.subarray(dataStart, nul));
        if (keyword === CHUNK_KEYWORD) {
          const text = decoder.decode(pngBytes.subarray(nul + 1, dataEnd));
          try {
            const rawJson = text.trim().startsWith("{") ? text : decoder.decode(decodeBase64(text));
            const parsed = JSON.parse(rawJson) as PngRecipe;
            if (parsed && parsed.version === 1 && (parsed.savedView || parsed.deepView)) {
              return parsed;
            }
          } catch {
            return null;
          }
        }
      }
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  return null;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function encodeBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(n >>> 18) & 63];
    out += B64_CHARS[(n >>> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(n >>> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64_CHARS[n & 63] : "=";
  }
  return out;
}

function decodeBase64(str: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(str);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  }
  const clean = str.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = i + 1 < clean.length ? B64_CHARS.indexOf(clean[i + 1]) : 0;
    const c2 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : 0;
    const c3 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) throw new Error("Invalid base64 payload.");
    const n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (pos < out.length) out[pos++] = (n >>> 16) & 0xff;
    if (i + 2 < clean.length && pos < out.length) out[pos++] = (n >>> 8) & 0xff;
    if (i + 3 < clean.length && pos < out.length) out[pos++] = n & 0xff;
  }
  return out;
}

/**
 * Renders an HTMLCanvasElement to a PNG Blob with an embedded Dynamiq recipe chunk.
 */
export async function canvasToRecipePngBlob(
  canvas: HTMLCanvasElement,
  recipe: PngRecipe,
): Promise<Blob> {
  const baseBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not encode PNG canvas."));
    }, "image/png");
  });
  const buf = new Uint8Array(await baseBlob.arrayBuffer());
  const withRecipe = embedRecipeInPngBytes(buf, recipe);
  return new Blob([withRecipe.slice().buffer], { type: "image/png" });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function makeSavedViewRecipe(savedView: SavedView, customPalette?: PaletteDef): PngRecipe {
  return {
    version: 1,
    savedView: customPalette ? { ...savedView, customPalette } : savedView,
  };
}
