/**
 * Thin Node.js wrapper around `../core/compile-glb-core.mjs` maintaining 100% v1.x Buffer & SHA-256 hash8 compatibility.
 */
import crypto from 'node:crypto';
import {
  MAX_EXTERIOR_FACADES,
  hexToLinearRgba,
  assignExteriorFacades,
  buildHa3dHomeMetadata,
  compileFloorplanToGlbBytes
} from '../core/compile-glb-core.mjs';

export {
  MAX_EXTERIOR_FACADES,
  hexToLinearRgba,
  assignExteriorFacades,
  buildHa3dHomeMetadata,
  compileFloorplanToGlbBytes
};

/**
 * Compile normalized floorplan into a deterministic glTF 2.0 binary (.glb) Buffer + content hash.
 * @param {object} norm - validationResult.normalized
 * @returns {{ buffer: Buffer, hash8: string, metadata: object, stats: object }}
 */
export function compileNormalizedToGlb(norm) {
  const res = compileFloorplanToGlbBytes(norm);
  const glbBuffer = Buffer.from(
    res.glbBytes.buffer,
    res.glbBytes.byteOffset,
    res.glbBytes.byteLength
  );
  const hash8 = crypto.createHash('sha256').update(glbBuffer).digest('hex').slice(0, 8);
  return {
    buffer: glbBuffer,
    hash8,
    metadata: res.metadata,
    stats: res.stats
  };
}
