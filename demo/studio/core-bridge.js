/**
 * `@floorplan-core` 统一薄适配层（单一事实源，纯浏览器 ES Module，零 Node 依赖，零 GLTFExporter）。
 */
import {
  fnv1aHex,
  parseForgivingFloorplan as coreParseForgiving,
  formatDoubaoFixPrompt as coreFormatFixPrompt,
  floorplanToCompactText as coreToCompactText,
  validateFloorplanCore as coreValidate,
  compileRawToGlb as coreCompileRaw,
  compileFloorplanToGlbBytes as coreCompileGlbBytes,
  patchFloorplanCore as corePatchFloorplan,
  renderSvgCore as coreRenderSvg,
  matchEntitiesCore as coreMatchEntities
} from '@floorplan-core';

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function normalizeErrorList(errors) {
  return (Array.isArray(errors) ? errors : [])
    .filter(Boolean)
    .map((e) => {
      if (typeof e === 'string') return { code: 'E_VALIDATE', path: '$', message: e, hint: '' };
      return {
        code: e.code || 'E_VALIDATE',
        path: e.path || '$',
        message: e.message || String(e),
        hint: e.hint || ''
      };
    });
}

export function getRoomRectFromRaw(r) {
  if (!r) return null;
  if (Array.isArray(r.rect) && r.rect.length >= 4 && r.rect.slice(0, 4).every((n) => Number.isFinite(Number(n)))) {
    return [Number(r.rect[0]), Number(r.rect[1]), Number(r.rect[2]), Number(r.rect[3])];
  }
  if (Array.isArray(r.polygon) && r.polygon.length >= 3) {
    const xs = r.polygon.map((p) => Number(p[0]));
    const ys = r.polygon.map((p) => Number(p[1]));
    if (xs.every(Number.isFinite) && ys.every(Number.isFinite)) {
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      const maxX = Math.max(...xs);
      const maxY = Math.max(...ys);
      return [minX, minY, round2(maxX - minX), round2(maxY - minY)];
    }
  }
  return null;
}

export function formatFixPrompt(errors = [], rawText = '') {
  const res = coreFormatFixPrompt(errors, rawText);
  if (typeof res === 'string' && res.trim()) return res.trim();
  const norm = normalizeErrorList(errors).slice(0, 3);
  const lines = norm.map((e, i) => `${i + 1}. ${e.message}`);
  return `你生成的户型有 ${lines.length || 1} 处错误，请只输出修正后的完整户型代码块，不要写任何解释：\n${lines.join('\n')}`;
}

export function parseForgiving(rawInput) {
  const r = coreParseForgiving(rawInput) || {};
  const errors = normalizeErrorList(r.errors || []);
  return {
    ok: Boolean(r.ok && r.floorplan),
    floorplan: r.floorplan || null,
    format: r.format || 'compact',
    warnings: Array.isArray(r.warnings) ? r.warnings : [],
    errors,
    fixPrompt: r.fixPrompt || (!r.ok ? formatFixPrompt(errors, String(rawInput ?? '')) : '')
  };
}

export function toCompactText(floorplan) {
  const out = coreToCompactText(floorplan);
  return typeof out === 'string' ? out : '';
}

export function validateFloorplan(floorplan, opts = { autoFix: true }) {
  const r = coreValidate(floorplan, opts) || {};
  return {
    ok: Boolean(r.ok && r.normalized),
    normalized: r.normalized || null,
    floorplan: r.fixedDoc || r.floorplan || floorplan,
    errors: normalizeErrorList(r.errors || r.diagnostics?.filter((d) => d.level === 'error') || []),
    warnings: Array.isArray(r.warnings) ? r.warnings : [],
    fixes: Array.isArray(r.fixes) ? r.fixes : Array.isArray(r.auto_fixes) ? r.auto_fixes : [],
    stats: r.stats || r.summary || {}
  };
}

export function compileToGlbBytes(normalizedFloorplan, opts = {}) {
  const r = coreCompileGlbBytes(normalizedFloorplan, opts) || {};
  const rawBytes = r.glbBytes || r.buffer;
  const glbBytes =
    rawBytes instanceof Uint8Array
      ? rawBytes
      : rawBytes instanceof ArrayBuffer
        ? new Uint8Array(rawBytes)
        : new Uint8Array(rawBytes || []);
  return {
    glbBytes,
    hash: String(r.hash || r.hash8 || fnv1aHex(glbBytes).slice(0, 8)),
    metadata: r.metadata || null,
    stats: r.stats || {}
  };
}

export function compileRawFloorplan(rawInput, opts = { autoFix: true }) {
  const r = coreCompileRaw(rawInput, opts);
  if (r && typeof r === 'object') {
    const errors = normalizeErrorList(r.errors || []);
    return {
      ...r,
      errors,
      warnings: Array.isArray(r.warnings) ? r.warnings : [],
      fixPrompt: r.fixPrompt || (!r.ok ? formatFixPrompt(errors, String(rawInput ?? '')) : '')
    };
  }
  return { ok: false, errors: [{ code: 'E_COMPILE', path: '$', message: '编译失败', hint: '' }], warnings: [], fixPrompt: '' };
}

export function patchFloorplan(floorplan, patch) {
  const r = corePatchFloorplan(floorplan, patch) || {};
  return {
    ok: r.ok !== false && Boolean(r.floorplan),
    floorplan: r.floorplan || floorplan,
    changes: Array.isArray(r.changes) ? r.changes : [],
    errors: normalizeErrorList(r.errors || [])
  };
}

export function renderSvg(normalizedFloorplan, opts = {}) {
  const svg = coreRenderSvg(normalizedFloorplan, opts);
  return typeof svg === 'string' ? svg : '';
}

export function matchEntities(rawEntities, floorplan) {
  const r = coreMatchEntities(rawEntities, floorplan) || {};
  return {
    bindings: r.bindings || { lights: {}, switches: {}, curtains: {}, climates: {}, sensors: {} },
    summary: r.summary || { total: 0, matched: 0, unmatched: 0 },
    unmatched: Array.isArray(r.unmatched) ? r.unmatched : [],
    yamlSnippet: typeof r.yamlSnippet === 'string' ? r.yamlSnippet : ''
  };
}
