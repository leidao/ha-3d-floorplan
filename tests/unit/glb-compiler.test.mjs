import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import { FURNITURE_DEFAULTS } from '../../skills/ha-3d-floorplan/scripts/validate-floorplan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sunnyTemplate = path.resolve(
  __dirname,
  '../../skills/ha-3d-floorplan/assets/templates/3br-sunny-through.json'
);

function parseGlbBinary(buf) {
  assert.ok(Buffer.isBuffer(buf) && buf.length > 28);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const totalLength = buf.readUInt32LE(8);

  assert.equal(magic, 0x46546c67, 'GLB header magic must be "glTF" (0x46546C67)');
  assert.equal(version, 2, 'GLB version must be 2');
  assert.equal(totalLength, buf.length, 'GLB header totalLength must match buffer byteLength');
  assert.equal(totalLength % 4, 0, 'Total GLB length must be 4-byte aligned');

  const jsonChunkLen = buf.readUInt32LE(12);
  const jsonChunkType = buf.readUInt32LE(16);
  assert.equal(jsonChunkLen % 4, 0, 'JSON chunk must be 4-byte aligned');
  assert.equal(jsonChunkType, 0x4e4f534a, 'Chunk 0 type must be JSON');

  const jsonBytes = buf.subarray(20, 20 + jsonChunkLen);
  const gltf = JSON.parse(jsonBytes.toString('utf8'));

  const binHeaderOffset = 20 + jsonChunkLen;
  const binChunkLen = buf.readUInt32LE(binHeaderOffset);
  const binChunkType = buf.readUInt32LE(binHeaderOffset + 4);
  assert.equal(binChunkLen % 4, 0, 'BIN chunk must be 4-byte aligned');
  assert.equal(binChunkType, 0x004e4942, 'Chunk 1 type must be BIN\\0');

  const binBytes = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binChunkLen);
  assert.equal(binHeaderOffset + 8 + binChunkLen, buf.length);

  return { gltf, binBytes };
}

test('GLB binary complies strictly with glTF 2.0 spec, accessor bounds, and ha3dHome metadata', () => {
  const resA = compileFloorplan({ inputPath: sunnyTemplate, writeFiles: false });
  const resB = compileFloorplan({ inputPath: sunnyTemplate, writeFiles: false });

  assert.equal(resA.report.ok, true);
  // Deterministic byte-identical builds
  assert.equal(resA.report.artifacts.hash8, resB.report.artifacts.hash8);
  assert.equal(Buffer.compare(resA.glbBuffer, resB.glbBuffer), 0);

  const { gltf, binBytes } = parseGlbBinary(resA.glbBuffer);
  assert.equal(gltf.asset.version, '2.0');

  // Check bufferViews 4-byte alignment & bounds
  for (const bv of gltf.bufferViews) {
    assert.equal(bv.byteOffset % 4, 0, 'Every bufferView byteOffset must be 4-byte aligned');
    assert.ok(bv.byteOffset + bv.byteLength <= binBytes.length);
  }

  // Verify every POSITION accessor min/max matches actual binary Float32 vertices
  let checkedPosAccessors = 0;
  for (const mesh of gltf.meshes) {
    for (const prim of mesh.primitives) {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      const bv = gltf.bufferViews[posAcc.bufferView];
      assert.equal(posAcc.type, 'VEC3');
      assert.equal(posAcc.componentType, 5126);
      assert.equal(posAcc.min.length, 3);
      assert.equal(posAcc.max.length, 3);

      for (let i = 0; i < posAcc.count; i++) {
        const base = bv.byteOffset + i * 12;
        const x = binBytes.readFloatLE(base);
        const y = binBytes.readFloatLE(base + 4);
        const z = binBytes.readFloatLE(base + 8);
        assert.ok(x >= posAcc.min[0] - 1e-5 && x <= posAcc.max[0] + 1e-5);
        assert.ok(y >= posAcc.min[1] - 1e-5 && y <= posAcc.max[1] + 1e-5);
        assert.ok(z >= posAcc.min[2] - 1e-5 && z <= posAcc.max[2] + 1e-5);
      }
      checkedPosAccessors++;
    }
  }
  assert.ok(checkedPosAccessors > 10);

  // Verify group node names & complete ha3dHome metadata
  const nodeNames = new Set(gltf.nodes.map((n) => n.name));
  for (const groupName of [
    'BuildingFloors',
    'BuildingWalls',
    'BuildingOpenings',
    'BuildingFurniture',
    'BuildingLuminaires'
  ]) {
    assert.ok(nodeNames.has(groupName), `Missing expected node group: ${groupName}`);
  }

  const meta = gltf.scenes[0].extras?.ha3dHome;
  assert.ok(meta);
  assert.equal(meta.schemaVersion, '1.0');
  assert.equal(meta.rooms.length, 10);
  assert.ok(meta.windows.length >= 8);
  assert.equal(meta.curtains.length, 2);
  assert.equal(meta.lights.length, 9);
  assert.equal(meta.transform.units, 'm');
  assert.ok(meta.maxHeight > 2 && meta.cutHeight >= meta.maxHeight);
});

test('All 37 built-in parametric furniture, custom cabinetry & appliance presets (including mirror=true) compile valid 4-byte-aligned GLB geometry', () => {
  const presets = Object.keys(FURNITURE_DEFAULTS);
  assert.equal(presets.length, 37, `Expected 37 presets, got ${presets.length}`);
  assert.ok(presets.includes('kitchen_u_counter'));
  assert.ok(presets.includes('entry_bench'));

  const showroom = {
    units: 'm',
    ignore: ['W_FURNITURE_COLLISION', 'W_FURNITURE_OUTSIDE'],
    rooms: [
      {
        id: 'hall',
        name: '全屋定制展厅',
        type: 'living',
        floor_finish: 'walnut_wood',
        polygon: [[0, 0], [38, 0], [38, 28], [0, 28]]
      }
    ],
    furniture: presets.map((preset, i) => ({
      id: `item_${preset}`,
      preset,
      room: 'hall',
      x: 2.5 + (i % 7) * 5.0,
      y: 2.5 + Math.floor(i / 7) * 4.0,
      mirror: i % 2 === 1
    }))
  };

  const res = compileFloorplan({ inputData: showroom, writeFiles: false });
  assert.equal(res.report.ok, true, JSON.stringify(res.report.diagnostics));
  assert.ok(res.report.artifacts.stats.triangles > 2200);
  const { gltf } = parseGlbBinary(res.glbBuffer);
  assert.ok(gltf.meshes.length > 10);
});
