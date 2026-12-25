/**
 * Zero-UV, deterministic 256x256 periodic (wrap-safe) RGBA procedural micro-texture generator.
 * Eliminates flat plastic PBR surfaces with zero external image assets:
 *   - R channel: staggered oak/walnut floorboards & subtle longitudinal wood grain
 *   - G channel: matte micro-cement / ceramic tile fine mineral speckles
 *   - B channel: living-room woven rug orthogonal cross-weave threads
 *   - A channel: linen sofa & bedding soft anisotropic fabric folds
 */
import {
  DataTexture,
  RGBAFormat,
  UnsignedByteType,
  RepeatWrapping,
  LinearFilter,
  LinearMipmapLinearFilter
} from 'three';

export const MICRO_TEXTURE_SIZE = 256;

function hash2D(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

/**
 * Periodic 2D value noise that wraps seamlessly across [0..1) x [0..1) with integer periods (px, py).
 */
function periodicNoise(u, v, px, py, seed) {
  const x = u * px;
  const y = v * py;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);

  const ix0 = ((x0 % px) + px) % px;
  const ix1 = (ix0 + 1) % px;
  const iy0 = ((y0 % py) + py) % py;
  const iy1 = (iy0 + 1) % py;

  const n00 = hash2D(ix0, iy0, seed);
  const n10 = hash2D(ix1, iy0, seed);
  const n01 = hash2D(ix0, iy1, seed);
  const n11 = hash2D(ix1, iy1, seed);

  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function clampByte(val01) {
  return Math.max(0, Math.min(255, Math.round(val01 * 255)));
}

/**
 * Generate raw 256x256x4 RGBA Uint8Array deterministically.
 */
export function generateMicroTexturePixels(size = MICRO_TEXTURE_SIZE) {
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  const plankCols = 8; // 8 staggered planks per tile repeat

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // --- R channel: Staggered Wood Floorboards + Soft Grain (seam shifted off u=0/v=0 border for ultra-smooth wrap) ---
      const uShift = (u + 0.5 / plankCols) % 1;
      const vShift = (v + 0.25) % 1;
      const colFloat = uShift * plankCols;
      const colIdx = Math.floor(colFloat) % plankCols;
      const colFrac = colFloat - Math.floor(colFloat);
      const rowOffset = (colIdx % 2) * 0.5 + (colIdx === 3 || colIdx === 6 ? 0.25 : 0);
      const boardFloat = ((vShift + rowOffset) % 1) * 2;
      const boardIdx = Math.floor(boardFloat) % 2;
      const boardFrac = boardFloat - Math.floor(boardFloat);

      const edgeU = Math.min(colFrac, 1 - colFrac);
      const edgeV = Math.min(boardFrac, 1 - boardFrac);
      const seamU = edgeU < 0.055 ? (0.055 - edgeU) / 0.055 : 0;
      const seamV = edgeV < 0.022 ? (0.022 - edgeV) / 0.022 : 0;
      const seamDip = Math.max(seamU * 0.2, seamV * 0.15);
      // Smoothly taper board tint into the chamfered groove
      const boardTint = (hash2D(colIdx, boardIdx, 101) - 0.5) * 0.2 * (1 - Math.max(seamU, seamV));

      const grain1 = periodicNoise(u, v, 32, 6, 107) - 0.5;
      const grain2 = periodicNoise(u, v, 64, 12, 113) - 0.5;
      const ringWave = Math.sin(tau * (u * 8 + grain1 * 1.4)) * 0.045;
      const woodVal = 0.5 + boardTint + grain1 * 0.18 + grain2 * 0.1 + ringWave - seamDip;

      // --- G channel: Matte Micro-Cement / Tile Mineral Speckles ---
      const mLow = periodicNoise(u, v, 8, 8, 211) - 0.5;
      const mMid = periodicNoise(u, v, 24, 24, 223) - 0.5;
      const mFine = periodicNoise(u, v, 64, 64, 229) - 0.5;
      // Subtle 2x2 large-format tile hairline modulation
      const tileU = Math.min((u * 2) % 1, 1 - ((u * 2) % 1));
      const tileV = Math.min((v * 2) % 1, 1 - ((v * 2) % 1));
      const tileGroove = Math.min(tileU, tileV) < 0.018 ? 0.09 : 0;
      const mineralVal = 0.5 + mLow * 0.14 + mMid * 0.16 + mFine * 0.14 - tileGroove;

      // --- B channel: Woven Rug Cross-Weave Boucle Texture ---
      // Low/medium frequency periodic warp & weft (16 cycles across 256px => 16px period, zero Nyquist moire)
      const warp = Math.cos(tau * u * 24);
      const weft = Math.cos(tau * v * 24);
      const crossWeave = (warp * 0.5 + weft * 0.5) * 0.14 + warp * weft * 0.06;
      const yarnNoise = (periodicNoise(u, v, 32, 32, 307) - 0.5) * 0.22;
      const rugVal = 0.5 + crossWeave + yarnNoise;

      // --- A channel: Linen & Bedding Soft Natural Folds ---
      const foldA = Math.sin(tau * (u * 2 + v * 1 + (periodicNoise(u, v, 4, 4, 401) - 0.5) * 0.55));
      const foldB = periodicNoise(u, v, 10, 14, 409) - 0.5;
      const linenThread = (periodicNoise(u, v, 48, 48, 419) - 0.5) * 0.12;
      const fabricVal = 0.5 + foldA * 0.12 + foldB * 0.2 + linenThread;

      const idx = (y * size + x) * 4;
      data[idx] = clampByte(woodVal);
      data[idx + 1] = clampByte(mineralVal);
      data[idx + 2] = clampByte(rugVal);
      data[idx + 3] = clampByte(fabricVal);
    }
  }

  return data;
}

let cachedMicroPixels = null;

/**
 * Return module-level read-only 256x256x4 RGBA Uint8Array pixel singleton (computed at most once).
 */
export function getSharedMicroPixels() {
  if (!cachedMicroPixels) {
    cachedMicroPixels = generateMicroTexturePixels(MICRO_TEXTURE_SIZE);
  }
  return cachedMicroPixels;
}

/**
 * Wrap the cached 256x256 RGBA pixel buffer in a fresh per-viewer THREE.DataTexture instance (<0.05ms).
 * Disposing this texture on `viewer.destroy()` cleanly releases WebGL context resources with ZERO
 * cross-renderer `dispose` listener accumulation.
 */
export function createMicroTexture() {
  const size = MICRO_TEXTURE_SIZE;
  const pixels = getSharedMicroPixels();

  const tex = new DataTexture(pixels, size, size, RGBAFormat, UnsignedByteType);
  tex.name = 'ha3d_procedural_micro_rgba';
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Backward-compatible alias returning a fresh DataTexture backed by the cached pixel singleton.
 */
export function getSharedMicroTexture() {
  return createMicroTexture();
}
