/**
 * ha-3d-floorplan v2.0 共享契约常量与纯 JS 哈希工具（零 node:* / Buffer / three 依赖）
 *
 * 坐标系铁律（与 geometry-2d.mjs 完全一致，严禁反向）：
 *   - +X 向东 (E)，-X 向西 (W)
 *   - -Y 向北 (N)，+Y 向南 (S)
 *   - 相对方位算术：
 *       东侧 => x = ref.x + ref.w
 *       西侧 => x = ref.x - w
 *       南侧 => y = ref.y + ref.d
 *       北侧 => y = ref.y - d
 *   - 家具朝向 rot_deg：0 = 背靠北墙面向南 (+Z)，90 = 面向东，180 = 面向北，270 = 面向西
 *
 * 四路并行 Worker 导出契约（Stage 0 定桩）：
 *   W1 (skills/ha-3d-floorplan/core/*):
 *     - parse-forgiving.mjs:
 *         export function parseForgivingFloorplan(rawInput) -> { ok, floorplan, format, warnings, errors, fixPrompt }
 *         export function formatDoubaoFixPrompt(errors, rawText?) -> string (<= 3 actionable Chinese lines)
 *         export function floorplanToCompactText(floorplan) -> string (15~35 line ultra-flat syntax)
 *     - validate-runtime-guard.mjs:
 *         export function validateRuntimeGuard(floorplan) -> { ok, errors, warnings }
 *     - validate-core.mjs:
 *         export function validateFloorplanCore(input, opts?) -> { ok, normalized, errors, warnings, stats, fixes }
 *     - compile-glb-core.mjs:
 *         export function compileFloorplanToGlbBytes(normalizedFloorplan, opts?) -> { glbBytes: Uint8Array, hash: string, stats, metadata }
 *         export function compileRawToGlb(rawInput, opts?) -> { ok, glbBytes?, hash?, normalized?, metadata?, warnings, errors, fixPrompt }
 *     - patch-core.mjs:
 *         export function patchFloorplanCore(floorplan, patch) -> { ok, floorplan, changes, errors }
 *     - render-svg-core.mjs:
 *         export function renderSvgCore(normalizedFloorplan, opts?) -> string (with data-room-id / data-furniture-id / data-opening-id)
 *     - match-entities-core.mjs:
 *         export function matchEntitiesCore(rawEntities, floorplan) -> { bindings, summary, unmatched, yamlSnippet }
 *     - index.mjs: barrel re-exporting all runtime + studio helpers above
 *
 *   W2 (src/engine/*):
 *     - idb-cache.js:
 *         export function createIdbCache(dbName?) -> { get(store, key), set(store, key, val, meta?), del(store, key), prunePrefix(store, prefix, keepKey?) }
 *         // Stores: 'models' | 'fields' | 'snapshots' | 'energy_days'; NEVER store Blob objects!
 *     - batch-static.js:
 *         export function mergeStaticMeshes(root, opts?) -> { before, mergedGroups, vcGroups, removed }
 *     - airflow.js:
 *         export function createAirflowController(scene, roomsMetadata) -> { sync(states, bindings, enabled), tick(nowMs), isActive(), dispose() }
 *     - viewer.js:
 *         createFloorplanViewer({
 *           host, modelUrl?, modelBytes?, cacheKey?, hass?, bindings?, theme?,
 *           camera?, mobile?, snapshotCache?, acAirflow?, onSnap?, onFrame?, onContextLost?, onError?
 *         })
 *
 *   W3 (src/card/*):
 *     - Supports BOTH `model_url` (v1.x backwards-compatible) AND inline `floorplan` / `floorplan_text` (zero-.glb mode!)
 *     - Supports universal `quick_actions` per device + capability-driven climate/cover/light presets + clickable header pills & drawers + lazy Tabs + sealed energy day cache
 *
 *   W4 (demo/studio/*):
 *     - Lazy-loaded via `?mode=studio` or top-bar button from `demo/main.js`
 *     - Uses `@floorplan-core` + `src/engine` for 100% offline Doubao Studio (Prompt copy, Forgiving Paste + Fix Prompt, 2D SVG drag/resize + 30-step Undo/Redo, Entity Matcher, Dual YAML/.glb Export)
 */

export const CORE_SCHEMA_VERSION = '2.0';

export const RUNTIME_LIMITS = Object.freeze({
  MAX_INPUT_BYTES: 512 * 1024,
  MAX_ROOMS: 64,
  MAX_OPENINGS: 256,
  MAX_FURNITURE: 400,
  MAX_LIGHTS: 256,
  MAX_ERRORS: 20,
  AUTO_SNAP_TOLERANCE_M: 0.05
});

export const IDB_STORES = Object.freeze({
  DB_NAME: 'ha_3d_floorplan_v2',
  DB_VERSION: 1,
  MODELS: 'models',
  FIELDS: 'fields',
  SNAPSHOTS: 'snapshots',
  ENERGY_DAYS: 'energy_days'
});

/**
 * 确定性 64 位（双 32 位）FNV-1a 十六进制哈希（纯 JS，浏览器与 Node 字节一致）
 * @param {string | Uint8Array} input
 * @returns {string} 16 位十六进制字符串
 */
export function fnv1aHex(input) {
  let bytes;
  if (input instanceof Uint8Array) {
    bytes = input;
  } else {
    bytes = new TextEncoder().encode(String(input ?? ''));
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (b + (i & 0xff)) & 0xff;
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
