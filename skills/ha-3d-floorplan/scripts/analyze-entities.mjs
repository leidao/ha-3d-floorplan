#!/usr/bin/env node
/**
 * Thin Node.js CLI wrapper around `../core/match-entities-core.mjs`.
 * Preserves 100% backwards compatibility with all v1.x exports and CLI arguments.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeHaEntities,
  generateBindingsDraft,
  escapeMarkdownCell,
  matchEntitiesCore
} from '../core/match-entities-core.mjs';
import { parseForgivingFloorplan } from '../core/parse-forgiving.mjs';

export {
  analyzeHaEntities,
  generateBindingsDraft,
  escapeMarkdownCell,
  matchEntitiesCore
};

function runCli() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let floorplanPath = null;
  let outBindingsPath = null;
  let outYamlPath = null;
  let outJson = null;
  let outMd = null;
  let printJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--floorplan' && args[i + 1]) floorplanPath = args[++i];
    else if (a === '--out-bindings' && args[i + 1]) outBindingsPath = args[++i];
    else if (a === '--out-yaml' && args[i + 1]) outYamlPath = args[++i];
    else if (a === '--out-json' && args[i + 1]) outJson = args[++i];
    else if (a === '--out-md' && args[i + 1]) outMd = args[++i];
    else if (a === '--json') printJson = true;
    else if (a === '--help' || a === '-h') {
      console.log('Usage: node analyze-entities.mjs <entities.json> [--floorplan floorplan.json|floorplan.txt] [--out-bindings bindings.local.json] [--out-yaml card.yaml] [--out-json report.json] [--out-md guide.md] [--json]');
      process.exit(0);
    } else if (!a.startsWith('-') && !inputPath) {
      inputPath = a;
    }
  }

  if (!inputPath) {
    console.error('错误: 请提供导出的 HA 实体 JSON 文件路径。\n用法: node analyze-entities.mjs <entities.json> [--floorplan floorplan.json] [--out-bindings bindings.local.json] [--out-md guide.md]');
    process.exit(2);
  }

  const resolvedInput = path.resolve(inputPath);
  if (!fs.existsSync(resolvedInput)) {
    console.error(`错误: 找不到导出的 HA 实体文件: ${resolvedInput}\n提示: 请先检查文件路径是否正确。`);
    process.exit(1);
  }

  let rawText;
  try {
    rawText = fs.readFileSync(resolvedInput, 'utf8');
  } catch (err) {
    console.error(`错误: 无法读取实体文件 (${resolvedInput}): ${err.message}`);
    process.exit(1);
  }

  let raw;
  try {
    raw = JSON.parse(rawText);
  } catch (err) {
    console.error(
      `错误: 实体文件 JSON 格式解析失败 (${resolvedInput}): ${err.message}\n提示: 请确认完整复制了 HA「开发者工具 -> 模板」导出的 JSON 内容。`
    );
    process.exit(1);
  }

  let floorplanDoc = null;
  if (floorplanPath) {
    const resolvedFp = path.resolve(floorplanPath);
    if (!fs.existsSync(resolvedFp)) {
      console.error(`错误: 找不到指定的户型文件 (--floorplan): ${resolvedFp}`);
      process.exit(1);
    }
    const fpRaw = fs.readFileSync(resolvedFp, 'utf8');
    const ext = path.extname(resolvedFp).toLowerCase();
    if (ext !== '.json') {
      const parsed = parseForgivingFloorplan(fpRaw);
      if (!parsed.ok) {
        console.error(`错误: 户型文件解析失败 (${resolvedFp}):\n${parsed.fixPrompt}`);
        process.exit(1);
      }
      floorplanDoc = parsed.floorplan;
    } else {
      try {
        floorplanDoc = JSON.parse(fpRaw);
      } catch (err) {
        console.error(`错误: 户型文件 JSON 解析失败 (${resolvedFp}): ${err.message}`);
        process.exit(1);
      }
    }
  }

  const result = analyzeHaEntities(raw, { floorplan: floorplanDoc });

  try {
    if (outJson) {
      fs.mkdirSync(path.dirname(path.resolve(outJson)), { recursive: true });
      fs.writeFileSync(path.resolve(outJson), JSON.stringify(result, null, 2) + '\n', 'utf8');
    }
    if (outMd) {
      fs.mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true });
      fs.writeFileSync(path.resolve(outMd), result.markdownGuide, 'utf8');
    }
    if (outBindingsPath) {
      if (!result.bindingsDraft) {
        console.error('错误: 使用 --out-bindings 时请同时提供 --floorplan <floorplan.json>。');
        process.exit(2);
      }
      fs.mkdirSync(path.dirname(path.resolve(outBindingsPath)), { recursive: true });
      fs.writeFileSync(path.resolve(outBindingsPath), JSON.stringify(result.bindingsDraft, null, 2) + '\n', 'utf8');
    }
    if (outYamlPath) {
      if (!floorplanDoc) {
        console.error('错误: 使用 --out-yaml 时请同时提供 --floorplan <floorplan.json|floorplan.txt>。');
        process.exit(2);
      }
      const matched = matchEntitiesCore(raw, floorplanDoc);
      fs.mkdirSync(path.dirname(path.resolve(outYamlPath)), { recursive: true });
      fs.writeFileSync(path.resolve(outYamlPath), matched.yamlSnippet, 'utf8');
    }
  } catch (err) {
    console.error(`错误: 写入分析结果文件失败: ${err.message}`);
    process.exit(1);
  }

  if (printJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.markdownGuide);
  }
}

const isMain =
  process.argv[1] &&
  fs.existsSync(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  runCli();
}
