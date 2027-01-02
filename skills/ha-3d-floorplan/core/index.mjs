/**
 * Stage 0 Contract Barrel for `@floorplan-core`.
 * W1 replaces the stub implementations below with full zero-Node isomorphic modules.
 */
export {
  CORE_SCHEMA_VERSION,
  RUNTIME_LIMITS,
  IDB_STORES,
  fnv1aHex
} from './contracts.mjs';

export function parseForgivingFloorplan(rawInput) {
  throw new Error('Stage 0 stub: implemented by W1 in core/parse-forgiving.mjs');
}

export function formatDoubaoFixPrompt(errors = []) {
  const list = (errors || []).slice(0, 3).map((e, i) => `${i + 1}. ${typeof e === 'string' ? e : (e.message || e.code || '格式错误')}`);
  return `你生成的户型有 ${list.length} 处错误，请只输出修正后的完整户型代码块，不要写任何解释：\n${list.join('\n')}`;
}

export function floorplanToCompactText(floorplan) {
  throw new Error('Stage 0 stub: implemented by W1 in core/parse-forgiving.mjs');
}

export function validateRuntimeGuard(floorplan) {
  throw new Error('Stage 0 stub: implemented by W1 in core/validate-runtime-guard.mjs');
}

export function validateFloorplanCore(input, opts) {
  throw new Error('Stage 0 stub: implemented by W1 in core/validate-core.mjs');
}

export function compileFloorplanToGlbBytes(normalizedFloorplan, opts) {
  throw new Error('Stage 0 stub: implemented by W1 in core/compile-glb-core.mjs');
}

export function compileRawToGlb(rawInput, opts) {
  throw new Error('Stage 0 stub: implemented by W1 in core/compile-glb-core.mjs');
}

export function patchFloorplanCore(floorplan, patch) {
  throw new Error('Stage 0 stub: implemented by W1 in core/patch-core.mjs');
}

export function renderSvgCore(normalizedFloorplan, opts) {
  throw new Error('Stage 0 stub: implemented by W1 in core/render-svg-core.mjs');
}

export function matchEntitiesCore(rawEntities, floorplan) {
  throw new Error('Stage 0 stub: implemented by W1 in core/match-entities-core.mjs');
}
