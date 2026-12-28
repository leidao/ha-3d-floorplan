#!/usr/bin/env node
/**
 * Zero-dependency incremental room/element patcher (`patch-floorplan.mjs`).
 *
 * Prevents weak/domestic LLMs from rewriting a 300-line `floorplan.json` from scratch
 * (and accidentally dropping untouched rooms!) when the user asks to tweak a single room.
 *
 * CLI:
 *   node scripts/patch-floorplan.mjs <floorplan.json>
 *     (--patch <patch.json> | --patch-json '<json>')
 *     [--out <out.json>] [--force]
 *     [--compile] [--auto-fix] [--out-dir <dir>] [--stem <name>]
 *     [--open-preview] [--no-open] [--card-js <path>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  precheckRawJsonInput,
  validateFloorplanInput,
  formatConciseErrors
} from './validate-floorplan.mjs';
import { compileFloorplan } from './compile.mjs';

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const ALLOWED_PATCH_KEYS = new Set([
  'title',
  'meta',
  'units',
  'north_deg',
  'wall',
  'ignore',
  'rooms',
  'openings',
  'furniture',
  'lights',
  'curtains',
  'room_furniture',
  'room_lights',
  'remove_ids',
  'remove_rooms'
]);

/**
 * Strictly scan any parsed JS object/array for forbidden prototype-chain keys (`__proto__`, `constructor`, `prototype`).
 */
export function assertNoPrototypeKeys(value, currentPath = '$') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertNoPrototypeKeys(value[i], `${currentPath}[${i}]`);
    }
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new Error(`检测到非纯对象的原型结构 (${currentPath})`);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new Error(`禁止包含危险原型链键 "${key}" (${currentPath}.${key})`);
    }
    assertNoPrototypeKeys(value[key], `${currentPath}.${key}`);
  }
}

/**
 * Parse raw JSON string/Buffer while intercepting `__proto__`, `constructor`, and `prototype` keys at parse time.
 */
export function parseSafeJson(rawInput, label = 'JSON') {
  const pre = precheckRawJsonInput(rawInput);
  if (!pre.ok) {
    throw new Error(`[${pre.code}] ${label}: ${pre.message}`);
  }
  let violationPath = null;
  let violationKey = null;
  let parsed;
  try {
    parsed = JSON.parse(pre.text, function reviver(key, val) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        violationKey = key;
        violationPath = key;
        return undefined;
      }
      return val;
    });
  } catch (err) {
    throw new Error(`${label} 语法解析失败: ${err.message}`);
  }
  if (violationKey) {
    throw new Error(`禁止在 ${label} 中包含危险原型链键 "${violationKey}" (${violationPath})`);
  }
  assertNoPrototypeKeys(parsed, '$');
  return parsed;
}

function writeJsonAtomic(filePath, obj) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(resolved)}.tmp.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, resolved);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
}

function mergeCollectionItem(colName, prevItem, patchItem) {
  const merged = { ...prevItem, ...patchItem };
  if (colName === 'rooms') {
    if (patchItem.rect !== undefined && patchItem.polygon === undefined) {
      delete merged.polygon;
    } else if (patchItem.polygon !== undefined && patchItem.rect === undefined) {
      delete merged.rect;
    }
  } else if (colName === 'openings') {
    if (patchItem.wall !== undefined && patchItem.edge === undefined) {
      delete merged.edge;
    } else if (patchItem.edge !== undefined && patchItem.wall === undefined) {
      delete merged.wall;
    }
    if (patchItem.align !== undefined && patchItem.offset === undefined) {
      delete merged.offset;
    } else if (patchItem.offset !== undefined && patchItem.align === undefined) {
      delete merged.align;
    }
  } else if (colName === 'furniture') {
    const movedWall =
      (patchItem.against !== undefined && patchItem.against !== prevItem.against) ||
      (patchItem.align !== undefined && patchItem.align !== prevItem.align) ||
      patchItem.offset_m !== undefined;
    if (movedWall && patchItem.x === undefined && patchItem.y === undefined) {
      delete merged.x;
      delete merged.y;
    }
  }
  return merged;
}

/**
 * Pure function applying a declarative patch object onto a base `floorplan.json` object.
 * Does NOT mutate `baseDoc`.
 */
export function applyFloorplanPatch(baseDoc, rawPatch) {
  if (!baseDoc || typeof baseDoc !== 'object' || Array.isArray(baseDoc)) {
    throw new Error('原户型数据必须是 JSON 对象');
  }
  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) {
    throw new Error('补丁数据必须是 JSON 对象');
  }

  assertNoPrototypeKeys(baseDoc, '$.base');
  assertNoPrototypeKeys(rawPatch, '$.patch');

  for (const k of Object.keys(rawPatch)) {
    if (!ALLOWED_PATCH_KEYS.has(k)) {
      throw new Error(
        `未知的补丁字段 "${k}"（支持: title, north_deg, wall, rooms, openings, furniture, lights, curtains, room_furniture, room_lights, remove_ids, remove_rooms）`
      );
    }
  }

  const doc = structuredClone(baseDoc);
  doc.rooms = Array.isArray(doc.rooms) ? doc.rooms : [];
  doc.openings = Array.isArray(doc.openings) ? doc.openings : [];
  doc.furniture = Array.isArray(doc.furniture) ? doc.furniture : [];
  doc.lights = Array.isArray(doc.lights) ? doc.lights : [];
  doc.curtains = Array.isArray(doc.curtains) ? doc.curtains : [];

  // 1. Removals (`remove_rooms` & `remove_ids`) with cascade orphan cleanup
  const removedRoomIds = new Set();
  if (Array.isArray(rawPatch.remove_rooms)) {
    for (const rId of rawPatch.remove_rooms) {
      if (typeof rId === 'string' && rId.trim()) {
        removedRoomIds.add(rId.trim());
      }
    }
  }

  const removedIds = new Set();
  if (Array.isArray(rawPatch.remove_ids)) {
    for (const id of rawPatch.remove_ids) {
      if (typeof id === 'string' && id.trim()) {
        removedIds.add(id.trim());
      }
    }
    for (const r of doc.rooms) {
      if (r && typeof r.id === 'string' && removedIds.has(r.id)) {
        removedRoomIds.add(r.id);
      }
    }
  }

  if (removedRoomIds.size > 0 || removedIds.size > 0) {
    doc.rooms = doc.rooms.filter(
      (r) => r && !removedRoomIds.has(r.id) && !removedIds.has(r.id)
    );
    const removedOpeningIds = new Set();
    doc.openings = doc.openings.filter((op) => {
      if (!op) return false;
      const shouldRemove =
        Boolean(op.id && removedIds.has(op.id)) ||
        Boolean(op.room && removedRoomIds.has(op.room)) ||
        Boolean(
          Array.isArray(op.between) &&
            (removedRoomIds.has(op.between[0]) || removedRoomIds.has(op.between[1]))
        );
      if (shouldRemove) {
        if (typeof op.id === 'string' && op.id.trim()) {
          removedOpeningIds.add(op.id.trim());
        }
        return false;
      }
      return true;
    });
    doc.furniture = doc.furniture.filter(
      (f) => f && !(f.id && removedIds.has(f.id)) && !removedRoomIds.has(f.room)
    );
    doc.lights = doc.lights.filter(
      (l) => l && !(l.id && removedIds.has(l.id)) && !removedRoomIds.has(l.room)
    );
    doc.curtains = doc.curtains.filter(
      (c) =>
        c &&
        !(c.id && removedIds.has(c.id)) &&
        !removedRoomIds.has(c.room) &&
        !(c.window_id && (removedOpeningIds.has(c.window_id) || removedIds.has(c.window_id)))
    );
    if (doc.calibration && removedRoomIds.has(doc.calibration.room)) {
      delete doc.calibration;
    }
  }

  // 2. Top-level scalar / object merges
  if (rawPatch.units !== undefined) {
    doc.units = rawPatch.units;
  } else if (doc.units === undefined) {
    doc.units = 'm';
  }
  if (rawPatch.north_deg !== undefined) {
    doc.north_deg = rawPatch.north_deg;
  }
  if (rawPatch.meta && typeof rawPatch.meta === 'object' && !Array.isArray(rawPatch.meta)) {
    doc.meta = { ...(doc.meta || {}), ...structuredClone(rawPatch.meta) };
  }
  if (rawPatch.title !== undefined) {
    doc.meta = { ...(doc.meta || {}), title: String(rawPatch.title) };
  }
  if (rawPatch.wall !== undefined) {
    if (!rawPatch.wall || typeof rawPatch.wall !== 'object' || Array.isArray(rawPatch.wall)) {
      throw new Error('补丁字段 wall 必须是对象');
    }
    doc.wall = { ...(doc.wall || {}), ...structuredClone(rawPatch.wall) };
  }
  if (Array.isArray(rawPatch.ignore)) {
    doc.ignore = [...rawPatch.ignore];
  }

  // 3. Upsert by `id` or append on `rooms`, `openings`, `furniture`, `lights`, `curtains`
  for (const colName of ['rooms', 'openings', 'furniture', 'lights', 'curtains']) {
    if (rawPatch[colName] === undefined) continue;
    if (!Array.isArray(rawPatch[colName])) {
      throw new Error(`补丁字段 "${colName}" 必须是数组`);
    }
    const targetArr = doc[colName];
    for (const rawItem of rawPatch[colName]) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        throw new Error(`补丁 "${colName}" 中的元素必须是对象`);
      }
      const item = structuredClone(rawItem);
      const itemId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
      if (itemId) {
        item.id = itemId;
        const existingIdx = targetArr.findIndex((x) => x && x.id === itemId);
        if (existingIdx >= 0) {
          targetArr[existingIdx] = mergeCollectionItem(colName, targetArr[existingIdx], item);
          continue;
        }
      }
      targetArr.push(item);
    }
  }

  // 4. Single-room scoped full replacement (`room_furniture`, `room_lights`) — 100% preserves all other rooms!
  const collectUsedIds = () => {
    const s = new Set();
    for (const col of ['rooms', 'openings', 'furniture', 'lights', 'curtains']) {
      for (const el of doc[col] || []) {
        if (el && typeof el.id === 'string' && el.id.trim()) s.add(el.id.trim());
      }
    }
    return s;
  };

  if (rawPatch.room_furniture !== undefined) {
    if (!rawPatch.room_furniture || typeof rawPatch.room_furniture !== 'object' || Array.isArray(rawPatch.room_furniture)) {
      throw new Error('补丁字段 "room_furniture" 必须是 { "<roomId>": [ ... ] } 对象');
    }
    for (const [roomId, items] of Object.entries(rawPatch.room_furniture)) {
      if (!Array.isArray(items)) {
        throw new Error(`room_furniture["${roomId}"] 必须是家具数组`);
      }
      doc.furniture = doc.furniture.filter((f) => f && f.room !== roomId);
      const used = collectUsedIds();
      items.forEach((rawItem, idx) => {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          throw new Error(`room_furniture["${roomId}"][${idx}] 必须是家具对象`);
        }
        const cloned = structuredClone(rawItem);
        cloned.room = cloned.room || roomId;
        if (!cloned.id || typeof cloned.id !== 'string' || !cloned.id.trim()) {
          const base = `furn_${roomId}_${String(cloned.preset || idx).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
          let cand = base;
          let seq = 1;
          while (used.has(cand)) {
            cand = `${base}_${++seq}`;
          }
          cloned.id = cand;
        }
        used.add(cloned.id);
        doc.furniture.push(cloned);
      });
    }
  }

  if (rawPatch.room_lights !== undefined) {
    if (!rawPatch.room_lights || typeof rawPatch.room_lights !== 'object' || Array.isArray(rawPatch.room_lights)) {
      throw new Error('补丁字段 "room_lights" 必须是 { "<roomId>": [ ... ] } 对象');
    }
    for (const [roomId, items] of Object.entries(rawPatch.room_lights)) {
      if (!Array.isArray(items)) {
        throw new Error(`room_lights["${roomId}"] 必须是灯具数组`);
      }
      doc.lights = doc.lights.filter((l) => l && l.room !== roomId);
      const used = collectUsedIds();
      items.forEach((rawItem, idx) => {
        if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
          throw new Error(`room_lights["${roomId}"][${idx}] 必须是灯具对象`);
        }
        const cloned = structuredClone(rawItem);
        cloned.room = cloned.room || roomId;
        cloned.kind = cloned.kind || 'ceiling';
        if (!cloned.id || typeof cloned.id !== 'string' || !cloned.id.trim()) {
          const base = `light_${roomId}_${String(cloned.kind).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
          let cand = base;
          let seq = 1;
          while (used.has(cand)) {
            cand = `${base}_${++seq}`;
          }
          cloned.id = cand;
        }
        used.add(cloned.id);
        doc.lights.push(cloned);
      });
    }
  }

  // Drop empty optional arrays if they weren't present originally and remain empty
  if (doc.curtains.length === 0 && baseDoc.curtains === undefined && rawPatch.curtains === undefined) {
    delete doc.curtains;
  }

  return doc;
}

/**
 * Apply patch to a floorplan file on disk with validation guard, atomic write, and optional compile/preview.
 */
export function patchFloorplanFile(opts) {
  const {
    inputPath,
    patchPath = null,
    patchJson = null,
    patchObject = null,
    outPath = null,
    force = false,
    autoFix = false,
    compile = false,
    outDir = null,
    stem = null,
    openPreview = false,
    noOpen = false,
    cardJsPath = null
  } = opts;

  const resolvedInput = path.resolve(inputPath);
  if (!fs.existsSync(resolvedInput)) {
    throw new Error(`找不到原户型文件: ${resolvedInput}`);
  }

  const baseDoc = parseSafeJson(fs.readFileSync(resolvedInput), '原户型 JSON');

  let parsedPatch;
  if (patchObject !== null && patchObject !== undefined) {
    assertNoPrototypeKeys(patchObject, '$.patch');
    parsedPatch = patchObject;
  } else if (typeof patchJson === 'string') {
    parsedPatch = parseSafeJson(patchJson, '--patch-json');
  } else if (patchPath) {
    const resolvedPatch = path.resolve(patchPath);
    if (!fs.existsSync(resolvedPatch)) {
      throw new Error(`找不到补丁文件: ${resolvedPatch}`);
    }
    parsedPatch = parseSafeJson(fs.readFileSync(resolvedPatch), '补丁文件 JSON');
  } else {
    throw new Error('请通过 --patch <patch.json> 或 --patch-json \'<json>\' 提供增量补丁内容');
  }

  const patchedDoc = applyFloorplanPatch(baseDoc, parsedPatch);
  const validation = validateFloorplanInput(patchedDoc, { autoFix });

  const targetOut = path.resolve(outPath || resolvedInput);
  if (!validation.ok && !force) {
    return {
      ok: false,
      writtenPath: null,
      patchedDoc,
      validation,
      compileResult: null
    };
  }

  const docToWrite = autoFix && validation.fixedDoc ? validation.fixedDoc : patchedDoc;
  writeJsonAtomic(targetOut, docToWrite);

  let compileResult = null;
  if (compile || openPreview) {
    const resolvedCompileOutDir = path.resolve(outDir || path.dirname(targetOut));
    compileResult = compileFloorplan({
      inputPath: targetOut,
      outDir: resolvedCompileOutDir,
      stem: stem || path.basename(targetOut, path.extname(targetOut)),
      autoFix,
      openPreview,
      noOpen,
      cardJsPath,
      writeFiles: true
    });
  }

  return {
    ok: validation.ok,
    writtenPath: targetOut,
    patchedDoc: docToWrite,
    validation,
    compileResult
  };
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let patchPath = null;
  let patchJson = null;
  let outPath = null;
  let force = false;
  let compile = false;
  let autoFix = false;
  let outDir = null;
  let stem = null;
  let openPreview = false;
  let noOpen = false;
  let cardJsPath = null;
  let fullErrors = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--patch' && args[i + 1]) patchPath = args[++i];
    else if (a === '--patch-json' && args[i + 1]) patchJson = args[++i];
    else if (a === '--out' && args[i + 1]) outPath = args[++i];
    else if (a === '--out-dir' && args[i + 1]) outDir = args[++i];
    else if (a === '--stem' && args[i + 1]) stem = args[++i];
    else if (a === '--card-js' && args[i + 1]) cardJsPath = args[++i];
    else if (a === '--force') force = true;
    else if (a === '--compile') compile = true;
    else if (a === '--auto-fix') autoFix = true;
    else if (a === '--open-preview') openPreview = true;
    else if (a === '--no-open') noOpen = true;
    else if (a === '--full-errors') fullErrors = true;
    else if (a === '--concise-errors') fullErrors = false;
    else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node patch-floorplan.mjs <floorplan.json> (--patch <patch.json> | --patch-json \'<json>\') [--out <out.json>] [--compile] [--auto-fix] [--out-dir <dir>] [--stem <name>] [--open-preview] [--no-open]'
      );
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath || (!patchPath && patchJson === null)) {
    console.error(
      '错误: 请提供 <floorplan.json> 以及 (--patch <patch.json> 或 --patch-json \'<json>\')。\n用法: node patch-floorplan.mjs floorplan.json --patch-json \'{"room_furniture":{"master":[{"preset":"wardrobe_full","against":"E"}]}}\' --compile --auto-fix --open-preview'
    );
    process.exit(2);
  }

  try {
    const res = patchFloorplanFile({
      inputPath,
      patchPath,
      patchJson,
      outPath,
      force,
      autoFix,
      compile,
      outDir,
      stem,
      openPreview,
      noOpen,
      cardJsPath
    });

    if (!res.ok && !force) {
      console.error('[patch-floorplan] 补丁校验未通过，原户型文件保持未修改:');
      console.error(
        formatConciseErrors(res.validation.diagnostics, {
          full: fullErrors,
          reportPath: null,
          autoFix
        })
      );
      process.exit(1);
    }

    const fixCount = res.validation.auto_fixes?.length || 0;
    console.log(
      `[patch-floorplan] 已安全写入增量补丁 -> ${res.writtenPath} (${res.validation.summary.room_count} 个房间` +
        (fixCount ? ` · 自动修复 ${fixCount} 处小偏差` : '') +
        ')'
    );

    if (res.compileResult) {
      const rep = res.compileResult.report;
      if (rep.paths?.glb) {
        console.log(`  - 3D 模型:   ${rep.paths.glb}`);
      }
      if (rep.paths?.previewSvg) {
        console.log(`  - 2D 预览图: ${rep.paths.previewSvg}`);
      }
      if (rep.paths?.previewHtml) {
        console.log(`  - 离线预览:  ${rep.paths.previewHtml}`);
      }
    }
  } catch (err) {
    console.error(`错误: ${err.message}`);
    process.exit(1);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
