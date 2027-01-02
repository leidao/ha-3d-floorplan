/**
 * Thin wrapper around `../core/render-svg-core.mjs` preserving 100% v1.x `renderPreviewSvg` API compatibility.
 */
import { escapeXml, renderSvgCore } from '../core/render-svg-core.mjs';

export { escapeXml, renderSvgCore };

/**
 * Render normalized floorplan data (or diagnostic fallback) into an SVG string.
 * @param {object} validationResult - output of validateFloorplanInput
 * @param {object} [rawDoc] - optional raw parsed object when normalized is null
 */
export function renderPreviewSvg(validationResult, rawDoc = null) {
  return renderSvgCore(validationResult, { rawDoc });
}
