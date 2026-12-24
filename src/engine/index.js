export { createFloorplanViewer, kelvinOrAttrToColor } from './viewer.js';
export { computeSolarPosition, createSkyController, describeSkyPhase, smoothstep } from './sky.js';
export { bakeFieldDataTexture, createRoomLightingField, pointInPolyXZ, MAX_ROOMS } from './field-baker.js';
export { createCurtainsController } from './curtains.js';
export {
  verifyThreeShaderAnchors,
  REQUIRED_VERTEX_INCLUDES,
  REQUIRED_FRAGMENT_INCLUDES,
  REQUIRED_SPOTLIGHT_ANCHOR
} from './shader.js';
export { extractHa3dMetadata, validateRuntimeMetadata } from './metadata.js';
