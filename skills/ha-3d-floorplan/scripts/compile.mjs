#!/usr/bin/env node
/**
 * Unified zero-dependency compiler CLI & programmatic entry for ha-3d-floorplan.
 * Usage:
 *   node skills/ha-3d-floorplan/scripts/compile.mjs <floorplan.json>
 *     [--out-dir <dir>] [--stem <name>] [--validate-only]
 *     [--auto-fix] [--write-fixed [<path>]]
 *     [--open-preview] [--no-open] [--card-js <path>]
 *     [--concise-errors | --full-errors]
 *
 * Outputs:
 *   - report.json (validation summary, auto_fixes[], diagnostics, and compiled artifact hashes)
 *   - <stem>.preview.svg (2D architectural blueprint for stage-1 user confirmation)
 *   - <stem>.<hash8>.glb (deterministic glTF 2.0 binary with embedded ha3dHome metadata)
 *   - <stem>.preview.html (optional 100% offline 2D+3D self-contained browser preview when --open-preview is set)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateFloorplanFile,
  validateFloorplanInput,
  formatConciseErrors
} from './validate-floorplan.mjs';
import { renderPreviewSvg } from './render-preview-svg.mjs';
import { compileNormalizedToGlb } from './compile-glb.mjs';
import { generateAndOpenPreview } from './open-preview.mjs';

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
      // Ignore cleanup errors
    }
    throw err;
  }
}

/**
 * Programmatic compile pipeline from a JSON string/Buffer or file path.
 * @param {{
 *   inputPath?: string,
 *   inputData?: string | Buffer | object,
 *   outDir?: string,
 *   stem?: string,
 *   validateOnly?: boolean,
 *   writeFiles?: boolean,
 *   autoFix?: boolean,
 *   writeFixedPath?: string | null,
 *   openPreview?: boolean,
 *   noOpen?: boolean,
 *   cardJsPath?: string | null
 * }} opts
 */
export function compileFloorplan(opts) {
  const {
    inputPath,
    inputData,
    outDir,
    stem: customStem,
    validateOnly = false,
    writeFiles = Boolean(outDir),
    autoFix = false,
    writeFixedPath = null,
    openPreview = false,
    noOpen = false,
    cardJsPath = null
  } = opts;

  const effectiveAutoFix = Boolean(autoFix || writeFixedPath);
  const validation = inputPath
    ? validateFloorplanFile(inputPath, { autoFix: effectiveAutoFix })
    : validateFloorplanInput(inputData, { autoFix: effectiveAutoFix });

  const svg = renderPreviewSvg(validation);

  const stem =
    customStem ||
    (inputPath ? path.basename(inputPath, path.extname(inputPath)) : 'floorplan');

  let glbResult = null;
  let glbFilename = null;

  if (validation.ok && !validateOnly && validation.normalized) {
    glbResult = compileNormalizedToGlb(validation.normalized);
    glbFilename = `${stem}.${glbResult.hash8}.glb`;
  }

  let writtenFixedPath = null;
  if (writeFixedPath && validation.ok && validation.fixedDoc) {
    writtenFixedPath = path.resolve(writeFixedPath);
    writeJsonAtomic(writtenFixedPath, validation.fixedDoc);
  }

  const artifacts = glbResult
    ? {
        preview_svg: `${stem}.preview.svg`,
        glb: glbFilename,
        hash8: glbResult.hash8,
        stats: glbResult.stats
      }
    : {
        preview_svg: `${stem}.preview.svg`,
        glb: null,
        hash8: null,
        stats: null
      };

  const report = {
    ok: validation.ok,
    truncated: validation.truncated,
    auto_fixes: validation.auto_fixes || [],
    summary: validation.summary,
    diagnostics: validation.diagnostics,
    artifacts
  };

  if (writeFiles && outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const namedSvgPath = path.join(outDir, `${stem}.preview.svg`);
    const reportPath = path.join(outDir, 'report.json');

    fs.writeFileSync(namedSvgPath, svg, 'utf8');

    let glbPath = null;
    if (glbResult && glbFilename) {
      // Clean stale hashed glb files for the same stem in outDir so old hashes don't accumulate
      for (const existing of fs.readdirSync(outDir)) {
        if (existing.startsWith(`${stem}.`) && existing.endsWith('.glb') && existing !== glbFilename) {
          fs.rmSync(path.join(outDir, existing), { force: true });
        }
      }
      glbPath = path.join(outDir, glbFilename);
      fs.writeFileSync(glbPath, glbResult.buffer);
    }

    let previewHtmlPath = null;
    let previewInfo = null;
    if (openPreview) {
      previewInfo = generateAndOpenPreview({
        outDir,
        stem,
        title: validation.normalized?.meta?.title || stem,
        svgContent: svg,
        glbBuffer: glbResult?.buffer || null,
        metadata: glbResult?.metadata || null,
        rooms: validation.normalized?.rooms || [],
        totalAreaM2: validation.summary?.total_area_m2 || 0,
        autoFixes: validation.auto_fixes || [],
        cardJsPath,
        noOpen
      });
      previewHtmlPath = previewInfo.htmlPath;
      report.artifacts.preview_html = `${stem}.preview.html`;
    }

    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    report.paths = {
      outDir,
      reportJson: reportPath,
      previewSvg: namedSvgPath,
      namedPreviewSvg: namedSvgPath,
      glb: glbPath,
      ...(previewHtmlPath ? { previewHtml: previewHtmlPath } : {}),
      ...(writtenFixedPath ? { fixedJson: writtenFixedPath } : {})
    };
    if (previewInfo) {
      report.preview = previewInfo;
    }
  }

  return {
    report,
    svg,
    glbBuffer: glbResult?.buffer || null,
    metadata: glbResult?.metadata || null,
    fixedDoc: validation.fixedDoc || null
  };
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outDir = null;
  let stem = null;
  let validateOnly = false;
  let autoFix = false;
  let writeFixedArg = null;
  let openPreview = false;
  let noOpen = false;
  let cardJsPath = null;
  let fullErrors = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out-dir' && args[i + 1]) {
      outDir = args[++i];
    } else if (a === '--stem' && args[i + 1]) {
      stem = args[++i];
    } else if (a === '--card-js' && args[i + 1]) {
      cardJsPath = args[++i];
    } else if (a === '--validate-only') {
      validateOnly = true;
    } else if (a === '--auto-fix') {
      autoFix = true;
    } else if (a === '--write-fixed') {
      autoFix = true;
      if (args[i + 1] && !args[i + 1].startsWith('-')) {
        writeFixedArg = args[++i];
      } else {
        writeFixedArg = '__INPLACE__';
      }
    } else if (a === '--open-preview') {
      openPreview = true;
    } else if (a === '--no-open') {
      noOpen = true;
    } else if (a === '--full-errors') {
      fullErrors = true;
    } else if (a === '--concise-errors') {
      fullErrors = false;
    } else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node compile.mjs <floorplan.json> [--out-dir <dir>] [--stem <name>] [--validate-only] [--auto-fix] [--write-fixed [<path>]] [--open-preview] [--no-open] [--concise-errors | --full-errors]'
      );
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error(
      '错误: 请指定输入的户型 JSON 文件路径。\n用法: node compile.mjs <floorplan.json> [--out-dir <dir>] [--stem <name>] [--auto-fix] [--open-preview]'
    );
    process.exit(2);
  }

  const resolvedInput = path.resolve(inputPath);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`错误: 找不到输入文件 ${resolvedInput}`);
    process.exit(2);
  }

  const resolvedOutDir = path.resolve(outDir || path.dirname(resolvedInput));
  const writeFixedPath =
    writeFixedArg === '__INPLACE__'
      ? resolvedInput
      : writeFixedArg
        ? path.resolve(writeFixedArg)
        : null;

  const { report } = compileFloorplan({
    inputPath: resolvedInput,
    outDir: resolvedOutDir,
    stem: stem || path.basename(resolvedInput, path.extname(resolvedInput)),
    validateOnly,
    writeFiles: true,
    autoFix,
    writeFixedPath,
    openPreview,
    noOpen,
    cardJsPath
  });

  const warnCount = report.diagnostics.filter((d) => d.level === 'warn').length;

  if (!report.ok) {
    console.error(
      formatConciseErrors(report.diagnostics, {
        full: fullErrors,
        reportPath: report.paths?.reportJson || 'report.json',
        autoFix
      })
    );
    process.exit(1);
  }

  const fixCount = report.auto_fixes?.length || 0;
  console.log(
    `[compile] 成功 · ${report.summary.room_count} 个房间 (${report.summary.total_area_m2} m²)` +
      (fixCount ? ` · 自动修复 ${fixCount} 处小偏差` : '') +
      (warnCount ? ` · ${warnCount} 条提示` : '')
  );
  if (fixCount > 0) {
    for (const fx of report.auto_fixes.slice(0, 4)) {
      console.log(`  - [自动修正] ${fx.path}: ${fx.message}`);
    }
    if (fixCount > 4) {
      console.log(`  - [自动修正] 其余 ${fixCount - 4} 条修复记录已写入 report.json`);
    }
  }
  console.log(`  - 2D 预览图: ${report.paths.previewSvg}`);
  console.log(`  - 校验报告:  ${report.paths.reportJson}`);
  if (report.paths.glb) {
    console.log(
      `  - 3D 模型:   ${report.paths.glb} (${(report.artifacts.stats.byteLength / 1024).toFixed(1)} KB, ${report.artifacts.stats.triangles} 三角面)`
    );
  }
  if (report.paths.previewHtml) {
    console.log(
      `  - 离线预览:  ${report.paths.previewHtml}${report.preview?.browserOpened ? ' (已自动打开浏览器)' : ''}`
    );
  }
  if (report.paths.fixedJson) {
    console.log(`  - 修复写回:  ${report.paths.fixedJson}`);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
