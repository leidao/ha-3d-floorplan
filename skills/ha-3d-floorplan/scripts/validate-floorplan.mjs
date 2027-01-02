#!/usr/bin/env node
/**
 * Thin Node.js CLI & file-system wrapper around `../core/validate-core.mjs` and `../core/parse-forgiving.mjs`.
 * Preserves 100% backwards compatibility with all v1.x exports and CLI arguments.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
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
  buildEarlyFailure,
  formatConciseErrors,
  validateFloorplanCore
} from '../core/validate-core.mjs';
import {
  parseForgivingFloorplan,
  formatDoubaoFixPrompt
} from '../core/parse-forgiving.mjs';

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
};

/**
 * Validate raw string/Buffer or parsed object.
 * @param {string | Buffer | object} input
 * @param {{ autoFix?: boolean, forgiving?: boolean }} [options]
 */
export function validateFloorplanInput(input, options = {}) {
  if (options?.forgiving) {
    const parsed = parseForgivingFloorplan(input);
    if (!parsed.ok || !parsed.floorplan) {
      const firstErr = parsed.errors?.[0] || { code: 'E_FORGIVING_PARSE', message: '容错解析失败' };
      const early = buildEarlyFailure(
        firstErr.code || 'E_FORGIVING_PARSE',
        '$',
        firstErr.message || '容错解析失败',
        parsed.fixPrompt || formatDoubaoFixPrompt(parsed.errors)
      );
      early.fixPrompt = parsed.fixPrompt;
      return early;
    }
    return validateFloorplanCore(parsed.floorplan, options);
  }
  return validateFloorplanCore(input, options);
}

/** Read and validate floorplan from disk path (supports .json plus forgiving .txt/.md/.yaml/.yml). */
export function validateFloorplanFile(filePath, options = {}) {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_INPUT_BYTES) {
    return buildEarlyFailure(
      'E_INPUT_TOO_LARGE',
      '$',
      `输入文件大小 (${(stat.size / (1024 * 1024)).toFixed(2)} MB) 超过 2MB 安全上限`,
      '请移除内嵌大型 Base64 数据，将参考户型底图保存为外部路径放入 source.image。'
    );
  }
  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const useForgiving = Boolean(options?.forgiving) || (ext !== '' && ext !== '.json');
  return validateFloorplanInput(raw, {
    ...options,
    forgiving: useForgiving,
    autoFix: options?.autoFix ?? useForgiving
  });
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let autoFix = false;
  let forgiving = false;
  let fullErrors = false;
  let asJson = false;

  for (const a of args) {
    if (a === '--auto-fix') autoFix = true;
    else if (a === '--forgiving') forgiving = true;
    else if (a === '--full-errors') fullErrors = true;
    else if (a === '--concise-errors') fullErrors = false;
    else if (a === '--json') asJson = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node validate-floorplan.mjs <floorplan.json|floorplan.txt> [--auto-fix] [--forgiving] [--concise-errors | --full-errors] [--json]');
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('错误: 请提供户型文件路径。\n用法: node validate-floorplan.mjs <floorplan.json> [--auto-fix]');
    process.exit(2);
  }
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    console.error(`错误: 找不到户型文件: ${resolved}`);
    process.exit(2);
  }

  const res = validateFloorplanFile(resolved, { autoFix: autoFix || undefined, forgiving });
  if (asJson) {
    console.log(JSON.stringify({ ok: res.ok, summary: res.summary, auto_fixes: res.auto_fixes, diagnostics: res.diagnostics }, null, 2));
    process.exit(res.ok ? 0 : 1);
  }
  if (!res.ok) {
    console.error(formatConciseErrors(res.diagnostics, { full: fullErrors, reportPath: null, autoFix }));
    process.exit(1);
  }
  console.log(
    `[validate] 通过 · ${res.summary.room_count} 个房间 (${res.summary.total_area_m2} m²)` +
      (res.auto_fixes.length ? ` · 自动修复 ${res.auto_fixes.length} 处小偏差` : '')
  );
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
