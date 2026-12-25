#!/usr/bin/env node
/**
 * Build static GitHub Pages showcase demo (`demo-dist/`):
 *   1. Deterministically compiles all 6 Chinese mainstream apartment templates into content-hashed .glb files.
 *   2. Generates a minimal metadata-free external .glb sample for fallback testing.
 *   3. Runs Vite to bundle `demo/` into `demo-dist/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileFloorplan } from '../skills/ha-3d-floorplan/scripts/compile.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const templatesDir = path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates');
const modelsDir = path.join(repoRoot, 'demo/public/models');

fs.rmSync(modelsDir, { recursive: true, force: true });
fs.mkdirSync(modelsDir, { recursive: true });

const TEMPLATE_SPECS = [
  { key: 'compact1br', file: '1br-compact.json', stem: 'compact-1br' },
  { key: 'minimal2br', file: '2br-minimal.json', stem: 'minimal-2br' },
  { key: 'blindtestA', file: '2br-compact-82sqm.json', stem: 'compact-82sqm' },
  { key: 'sunny3br', file: '3br-sunny-through.json', stem: 'sunny-3br' },
  { key: 'blindtestB', file: '3br-l-living-120sqm.json', stem: 'l-living-120sqm' },
  { key: 'grand4br', file: '4br-grand-142sqm.json', stem: 'grand-4br-142sqm' }
];

const manifest = {};
let minimalGlbBuffer = null;

for (const spec of TEMPLATE_SPECS) {
  const res = compileFloorplan({
    inputPath: path.join(templatesDir, spec.file),
    outDir: modelsDir,
    stem: spec.stem,
    writeFiles: true
  });
  if (!res.report.ok) {
    throw new Error(`Failed to compile ${spec.file}: ${JSON.stringify(res.report.diagnostics)}`);
  }
  const warnDiags = (res.report.diagnostics || []).filter((d) => d.level === 'warn');
  if (warnDiags.length > 0) {
    throw new Error(`Unexpected warnings in template ${spec.file}: ${JSON.stringify(warnDiags)}`);
  }
  if (spec.key === 'minimal2br') {
    minimalGlbBuffer = res.glbBuffer;
  }
  manifest[spec.key] = {
    templateFile: spec.file,
    glb: `./models/${res.report.artifacts.glb}`,
    previewSvg: `./models/${res.report.artifacts.preview_svg}`,
    hash8: res.report.artifacts.hash8,
    summary: res.report.summary
  };
}

// Build a raw external .glb WITHOUT scene.extras.ha3dHome to verify graceful PBR fallback
const rawExternalBuffer = stripHa3dMetadataFromGlb(minimalGlbBuffer);
const rawHash8 = crypto.createHash('sha256').update(rawExternalBuffer).digest('hex').slice(0, 8);
const rawExternalName = `external-raw.${rawHash8}.glb`;
fs.writeFileSync(path.join(modelsDir, rawExternalName), rawExternalBuffer);
manifest.externalRaw = {
  glb: `./models/${rawExternalName}`,
  hash8: rawHash8
};

fs.writeFileSync(
  path.join(repoRoot, 'demo/generated-manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

// Bundle demo site with Vite
const viteBin = path.join(repoRoot, 'node_modules/.bin/vite');
execFileSync(viteBin, ['build', '--config', 'vite.demo.config.mjs'], {
  cwd: repoRoot,
  stdio: 'inherit'
});

// Copy standalone card bundle into demo-dist/ if built
const cardDistPath = path.join(repoRoot, 'dist/ha-3d-home-card.js');
if (fs.existsSync(cardDistPath)) {
  fs.copyFileSync(cardDistPath, path.join(repoRoot, 'demo-dist/ha-3d-home-card.js'));
}

process.stdout.write(
  `[build-demo] Built demo-dist/ with 6 templates: ${TEMPLATE_SPECS.map((s) => `${s.key}=${manifest[s.key].glb}`).join(', ')}\n`
);

function stripHa3dMetadataFromGlb(glbBuf) {
  const jsonLen = glbBuf.readUInt32LE(12);
  const jsonStr = glbBuf.subarray(20, 20 + jsonLen).toString('utf8');
  const gltf = JSON.parse(jsonStr);
  if (gltf.scenes?.[0]?.extras) {
    delete gltf.scenes[0].extras.ha3dHome;
  }
  const binChunkOffset = 20 + jsonLen;
  const binChunk = glbBuf.subarray(binChunkOffset);

  const newJsonBytes = Buffer.from(JSON.stringify(gltf), 'utf8');
  const pad = (4 - (newJsonBytes.length % 4)) % 4;
  const paddedJson = pad > 0 ? Buffer.concat([newJsonBytes, Buffer.alloc(pad, 0x20)]) : newJsonBytes;

  const totalLen = 12 + 8 + paddedJson.length + binChunk.length;
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  header.writeUInt32LE(paddedJson.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);

  return Buffer.concat([header, paddedJson, binChunk]);
}
