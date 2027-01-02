/**
 * `@floorplan-core` 统一同构纯 JS 导出入口（覆盖运行时内联编译核 + 豆包工作台双向编辑与实体匹配工具）。
 * 零外部依赖，浏览器与服务端通用。
 */
export {
  CORE_SCHEMA_VERSION,
  RUNTIME_LIMITS,
  IDB_STORES,
  fnv1aHex
} from './contracts.mjs';

export * from './alias-map.mjs';
export * from './geometry-2d.mjs';
export * from './furniture-presets.mjs';

export {
  parseForgivingFloorplan,
  formatDoubaoFixPrompt,
  floorplanToCompactText,
  sanitizeFloorplanText
} from './parse-forgiving.mjs';

export {
  FORBIDDEN_PROTO_KEYS,
  MAX_NESTING_DEPTH,
  guardRawTextInput,
  validateRuntimeGuard
} from './validate-runtime-guard.mjs';

export {
  MAX_INPUT_BYTES,
  MAX_JSON_DEPTH,
  MAX_DIAGNOSTICS,
  VALID_ROOM_TYPES,
  VALID_FLOOR_FINISHES,
  FURNITURE_DEFAULTS,
  AGAINST_ROT_MAP,
  FACING_ROT_MAP,
  parseCardinalWall,
  precheckRawJsonInput,
  formatConciseErrors,
  validateFloorplanCore
} from './validate-core.mjs';

export {
  MAX_EXTERIOR_FACADES,
  hexToLinearRgba,
  assignExteriorFacades,
  buildHa3dHomeMetadata,
  compileFloorplanToGlbBytes,
  compileRawToGlb
} from './compile-glb-core.mjs';

export {
  assertNoPrototypeKeys,
  parseSafeJsonCore,
  applyFloorplanPatch,
  patchFloorplanCore
} from './patch-core.mjs';

export {
  escapeXml,
  renderSvgCore
} from './render-svg-core.mjs';

export {
  escapeMarkdownCell,
  analyzeHaEntities,
  generateBindingsDraft,
  formatSafeYamlScalar,
  matchEntitiesCore
} from './match-entities-core.mjs';
