/**
 * HA 卡片内联编译核最小轻量入口 (`@floorplan-core/runtime.mjs`)。
 * 仅导出卡片内联直出 `.glb` 字节流与 3 行纠错提示所需的最小集合，
 * 不打包 SVG 渲染、增量 Patch 与实体匹配器，把前端 Gzip 体积增量压到最低。
 */
export {
  CORE_SCHEMA_VERSION,
  RUNTIME_LIMITS,
  IDB_STORES,
  fnv1aHex
} from './contracts.mjs';

export {
  parseForgivingFloorplan,
  formatDoubaoFixPrompt
} from './parse-forgiving.mjs';

export { validateRuntimeGuard } from './validate-runtime-guard.mjs';

export {
  compileRawToGlb,
  compileFloorplanToGlbBytes
} from './compile-glb-core.mjs';
