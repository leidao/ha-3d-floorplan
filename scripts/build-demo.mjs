#!/usr/bin/env node
/**
 * Build static GitHub Pages showcase demo (`demo-dist/`):
 *   1. Deterministically compiles the 2 fictional showroom floorplans into content-hashed .glb files.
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
const modelsDir = path.join(repoRoot, 'demo/public/models');

fs.rmSync(modelsDir, { recursive: true, force: true });
fs.mkdirSync(modelsDir, { recursive: true });

// 1. Compile Sunny 3BR Showroom
const sunny3br = compileFloorplan({
  inputPath: path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates/3br-sunny-through.json'),
  outDir: modelsDir,
  stem: 'sunny-3br',
  writeFiles: true
});
if (!sunny3br.report.ok) {
  throw new Error('Failed to compile 3br-sunny-through.json');
}

// 2. Compile Minimal 2BR Starter (2 lights, 0 sensors)
const minimal2br = compileFloorplan({
  inputPath: path.join(repoRoot, 'skills/ha-3d-floorplan/assets/templates/2br-minimal.json'),
  outDir: modelsDir,
  stem: 'minimal-2br',
  writeFiles: true
});
if (!minimal2br.report.ok) {
  throw new Error('Failed to compile 2br-minimal.json');
}

// 3. Compile Real-World Blindtest A (82㎡ Compact 2BR with Wall-Switch Fallback)
const blindtestA = compileFloorplan({
  inputPath: path.join(repoRoot, 'demo/samples/blindtest-a-82sqm.json'),
  outDir: modelsDir,
  stem: 'blindtest-a-82sqm',
  writeFiles: true
});
if (!blindtestA.report.ok) {
  throw new Error(`Failed to compile blindtest-a-82sqm.json: ${JSON.stringify(blindtestA.report.diagnostics)}`);
}

// 4. Compile Real-World Blindtest B (120㎡ L-Hall 3BR with Protruding Bay & Custom Cabinetry)
const blindtestB = compileFloorplan({
  inputPath: path.join(repoRoot, 'demo/samples/blindtest-b-120sqm.json'),
  outDir: modelsDir,
  stem: 'blindtest-b-120sqm',
  writeFiles: true
});
if (!blindtestB.report.ok) {
  throw new Error(`Failed to compile blindtest-b-120sqm.json: ${JSON.stringify(blindtestB.report.diagnostics)}`);
}

// 5. Build a raw external .glb WITHOUT scene.extras.ha3dHome to verify graceful PBR fallback
const rawExternalBuffer = stripHa3dMetadataFromGlb(minimal2br.glbBuffer);
const rawHash8 = crypto.createHash('sha256').update(rawExternalBuffer).digest('hex').slice(0, 8);
const rawExternalName = `external-raw.${rawHash8}.glb`;
fs.writeFileSync(path.join(modelsDir, rawExternalName), rawExternalBuffer);

const manifest = {
  sunny3br: {
    glb: `./models/${sunny3br.report.artifacts.glb}`,
    previewSvg: `./models/${sunny3br.report.artifacts.preview_svg}`,
    hash8: sunny3br.report.artifacts.hash8,
    summary: sunny3br.report.summary
  },
  minimal2br: {
    glb: `./models/${minimal2br.report.artifacts.glb}`,
    previewSvg: `./models/${minimal2br.report.artifacts.preview_svg}`,
    hash8: minimal2br.report.artifacts.hash8,
    summary: minimal2br.report.summary
  },
  blindtestA: {
    glb: `./models/${blindtestA.report.artifacts.glb}`,
    previewSvg: `./models/${blindtestA.report.artifacts.preview_svg}`,
    hash8: blindtestA.report.artifacts.hash8,
    summary: blindtestA.report.summary
  },
  blindtestB: {
    glb: `./models/${blindtestB.report.artifacts.glb}`,
    previewSvg: `./models/${blindtestB.report.artifacts.preview_svg}`,
    hash8: blindtestB.report.artifacts.hash8,
    summary: blindtestB.report.summary
  },
  externalRaw: {
    glb: `./models/${rawExternalName}`,
    hash8: rawHash8
  }
};

fs.writeFileSync(
  path.join(repoRoot, 'demo/generated-manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

// 4. Bundle demo site with Vite
const viteBin = path.join(repoRoot, 'node_modules/.bin/vite');
execFileSync(viteBin, ['build', '--config', 'vite.demo.config.mjs'], {
  cwd: repoRoot,
  stdio: 'inherit'
});

// If standalone card bundle exists in dist/, copy it into demo-dist/ for standalone Webpage/Lovelace testing
const cardDistPath = path.join(repoRoot, 'dist/ha-3d-home-card.js');
if (fs.existsSync(cardDistPath)) {
  fs.copyFileSync(cardDistPath, path.join(repoRoot, 'demo-dist/ha-3d-home-card.js'));
}

console.log('[build-demo] Built demo-dist/ with hashed models:', {
  sunny3br: sunny3br.report.artifacts.glb,
  minimal2br: minimal2br.report.artifacts.glb,
  blindtestA: blindtestA.report.artifacts.glb,
  blindtestB: blindtestB.report.artifacts.glb,
  externalRaw: rawExternalName
});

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
