#!/usr/bin/env node
/**
 * Unified zero-dependency compiler CLI & programmatic entry for ha-3d-floorplan.
 * Usage:
 *   node skills/ha-3d-floorplan/scripts/compile.mjs <floorplan.json> [--out-dir <dir>] [--stem <name>] [--validate-only]
 *
 * Outputs:
 *   - report.json (validation summary, diagnostics, and compiled artifact hashes)
 *   - preview.svg (2D architectural blueprint for stage-1 user confirmation)
 *   - <stem>.<hash8>.glb (deterministic glTF 2.0 binary with embedded ha3dHome metadata)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateFloorplanFile, validateFloorplanInput } from './validate-floorplan.mjs';
import { renderPreviewSvg } from './render-preview-svg.mjs';
import { compileNormalizedToGlb } from './compile-glb.mjs';

/**
 * Programmatic compile pipeline from a JSON string/Buffer or file path.
 * @param {{ inputPath?: string, inputData?: string | Buffer | object, outDir?: string, stem?: string, validateOnly?: boolean, writeFiles?: boolean }} opts
 */
export function compileFloorplan(opts) {
  const {
    inputPath,
    inputData,
    outDir,
    stem: customStem,
    validateOnly = false,
    writeFiles = Boolean(outDir)
  } = opts;

  const validation = inputPath
    ? validateFloorplanFile(inputPath)
    : validateFloorplanInput(inputData);

  const svg = renderPreviewSvg(validation);

  const stem = customStem
    || (inputPath ? path.basename(inputPath, path.extname(inputPath)) : 'floorplan');

  let glbResult = null;
  let glbFilename = null;

  if (validation.ok && !validateOnly && validation.normalized) {
    glbResult = compileNormalizedToGlb(validation.normalized);
    glbFilename = `${stem}.${glbResult.hash8}.glb`;
  }

  const report = {
    ok: validation.ok,
    truncated: validation.truncated,
    summary: validation.summary,
    diagnostics: validation.diagnostics,
    artifacts: glbResult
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
        }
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

    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    report.paths = {
      outDir,
      reportJson: reportPath,
      previewSvg: namedSvgPath,
      namedPreviewSvg: namedSvgPath,
      glb: glbPath
    };
  }

  return {
    report,
    svg,
    glbBuffer: glbResult?.buffer || null,
    metadata: glbResult?.metadata || null
  };
}

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outDir = null;
  let stem = null;
  let validateOnly = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out-dir' && args[i + 1]) {
      outDir = args[++i];
    } else if (a === '--stem' && args[i + 1]) {
      stem = args[++i];
    } else if (a === '--validate-only') {
      validateOnly = true;
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node compile.mjs <floorplan.json> [--out-dir <dir>] [--stem <name>] [--validate-only]');
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('错误: 请指定输入的户型 JSON 文件路径。\n用法: node compile.mjs <floorplan.json> [--out-dir <dir>] [--stem <name>] [--validate-only]');
    process.exit(2);
  }

  const resolvedInput = path.resolve(inputPath);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`错误: 找不到输入文件 ${resolvedInput}`);
    process.exit(2);
  }

  const resolvedOutDir = path.resolve(outDir || path.dirname(resolvedInput));
  const { report } = compileFloorplan({
    inputPath: resolvedInput,
    outDir: resolvedOutDir,
    stem: stem || path.basename(resolvedInput, path.extname(resolvedInput)),
    validateOnly,
    writeFiles: true
  });

  const errCount = report.diagnostics.filter((d) => d.level === 'error').length;
  const warnCount = report.diagnostics.filter((d) => d.level === 'warn').length;

  if (!report.ok) {
    console.error(`[compile] 校验未通过 (${errCount} 个错误, ${warnCount} 个警告):`);
    for (const d of report.diagnostics) {
      console.error(`  - [${d.level.toUpperCase()}] ${d.code} @ ${d.path}: ${d.message}`);
      if (d.hint) console.error(`    提示: ${d.hint}`);
    }
    console.error(`[compile] 诊断报告已写入: ${report.paths.reportJson}`);
    process.exit(1);
  }

  console.log(
    `[compile] 成功 · ${report.summary.room_count} 个房间 (${report.summary.total_area_m2} m²)` +
    (warnCount ? ` · ${warnCount} 条警告` : '')
  );
  console.log(`  - 2D 预览图: ${report.paths.previewSvg}`);
  console.log(`  - 校验报告:  ${report.paths.reportJson}`);
  if (report.paths.glb) {
    console.log(`  - 3D 模型:   ${report.paths.glb} (${(report.artifacts.stats.byteLength / 1024).toFixed(1)} KB, ${report.artifacts.stats.triangles} 三角面)`);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
