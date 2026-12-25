export { createFloorplanViewer, kelvinOrAttrToColor } from './viewer.js';
export { computeSolarPosition, createSkyController, describeSkyPhase, smoothstep } from './sky.js';
export {
  bakeFieldDataTexture,
  createRoomLightingField,
  pointInPolyXZ,
  isHeightfieldOccluderMesh,
  sampleBakedHeightAt,
  ALLOWED_OCCLUDER_GROUPS,
  FORBIDDEN_OCCLUDER_GROUPS,
  ALLOWED_OCCLUDER_OH_KINDS,
  MAX_ROOMS
} from './field-baker.js';
export { createCurtainsController } from './curtains.js';
export {
  verifyThreeShaderAnchors,
  resolveMicroMaterialProfile,
  MAX_SHADER_FACADES,
  REQUIRED_VERTEX_INCLUDES,
  REQUIRED_FRAGMENT_INCLUDES,
  REQUIRED_SPOTLIGHT_ANCHOR
} from './shader.js';
export {
  MICRO_TEXTURE_SIZE,
  generateMicroTexturePixels,
  getSharedMicroPixels,
  createMicroTexture,
  getSharedMicroTexture
} from './micro-texture.js';
export { extractHa3dMetadata, validateRuntimeMetadata } from './metadata.js';
