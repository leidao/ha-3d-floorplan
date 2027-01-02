#!/usr/bin/env node
/**
 * Thin Node.js CLI & atomic file-write wrapper around `../core/patch-core.mjs`.
 * Preserves 100% backwards compatibility with all v1.2 exports and CLI flags.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertNoPrototypeKeys,
  parseSafeJsonCore as parseSafeJson,
  applyFloorplanPatch,
  patchFloorplanCore
} from '../core/patch-core.mjs';
import {
  validateFloorplanInput,
  formatConciseErrors
} from './validate-floorplan.mjs';
import { compileFloorplan } from './compile.mjs';

export {
  assertNoPrototypeKeys,
  parseSafeJson,
  applyFloorplanPatch,
  patchFloorplanCore
};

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
    throw new Error("请通过 --patch <patch.json> 或 --patch-json '<json>' 提供增量补丁内容");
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
        "Usage: node patch-floorplan.mjs <floorplan.json> (--patch <patch.json> | --patch-json '<json>') [--out <out.json>] [--compile] [--auto-fix] [--out-dir <dir>] [--stem <name>] [--open-preview] [--no-open]"
      );
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath || (!patchPath && patchJson === null)) {
    console.error(
      "错误: 请提供 <floorplan.json> 以及 (--patch <patch.json> 或 --patch-json '<json>')。\n用法: node patch-floorplan.mjs floorplan.json --patch-json '{\"room_furniture\":{\"master\":[{\"preset\":\"wardrobe_full\",\"against\":\"E\"}]}}' --compile --auto-fix --open-preview"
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
