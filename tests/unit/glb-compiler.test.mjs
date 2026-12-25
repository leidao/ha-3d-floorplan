import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import { FURNITURE_DEFAULTS } from '../../skills/ha-3d-floorplan/scripts/validate-floorplan.mjs';
import {
  bakeFieldDataTexture,
  isHeightfieldOccluderMesh,
  sampleBakedHeightAt,
  createCurtainsController
} from '../../src/engine/index.js';
import { Group, Mesh, BoxGeometry, MeshStandardMaterial } from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templatesDir = path.resolve(__dirname, '../../skills/ha-3d-floorplan/assets/templates');
const sunnyTemplate = path.join(templatesDir, '3br-sunny-through.json');
const ALL_SIX_TEMPLATES = [
  '1br-compact.json',
  '2br-minimal.json',
  '2br-compact-82sqm.json',
  '3br-sunny-through.json',
  '3br-l-living-120sqm.json',
  '4br-grand-142sqm.json'
];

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

function pointInTriangle2D(px, pz, ax, az, bx, bz, cx, cz) {
  const d1 = (px - bx) * (az - bz) - (ax - bx) * (pz - bz);
  const d2 = (px - cx) * (bz - cz) - (bx - cx) * (pz - cz);
  const d3 = (px - ax) * (cz - az) - (cx - ax) * (pz - az);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

test('v1.1 P0 Regression: All 6 templates compile 0 error / 0 warn, hollow perimeter cove strips have ZERO giant white slab over room centers, _FACADE attributes exist, and field-baker whitelist yields <=0.6m at (6.5, 5.5)', async () => {
  for (const tplFile of ALL_SIX_TEMPLATES) {
    const res = compileFloorplan({
      inputPath: path.join(templatesDir, tplFile),
      writeFiles: false
    });
    assert.equal(res.report.ok, true, `${tplFile} failed: ${JSON.stringify(res.report.diagnostics)}`);
    assert.equal(
      res.report.diagnostics.length,
      0,
      `Expected 0 errors & 0 warnings on ${tplFile}, got: ${JSON.stringify(res.report.diagnostics)}`
    );

    const { gltf, binBytes } = parseGlbBinary(res.glbBuffer);
    const meta = gltf.scenes[0].extras?.ha3dHome;
    assert.ok(Array.isArray(meta.facades) && meta.facades.length >= 4 && meta.facades.length <= 16);

    // Check _FACADE custom float attribute on architectural & furniture meshes
    for (const mesh of gltf.meshes) {
      for (const prim of mesh.primitives) {
        assert.ok(
          Number.isInteger(prim.attributes._FACADE),
          `Mesh ${mesh.name} missing _FACADE vertex attribute`
        );
        const facAcc = gltf.accessors[prim.attributes._FACADE];
        assert.equal(facAcc.type, 'SCALAR');
        assert.equal(facAcc.componentType, 5126);
        if (
          mesh.name.startsWith('BuildingFloors_') ||
          mesh.name.startsWith('BuildingFurniture_') ||
          mesh.name.startsWith('BuildingLuminaires_')
        ) {
          assert.equal(facAcc.min[0], -1);
          assert.equal(facAcc.max[0], -1);
        }
      }
    }

    // Inspect every triangle under BuildingLuminaires: ZERO large horizontal ceiling plates & ZERO triangles covering hollow cove centers!
    const lumGroup = gltf.nodes.find((n) => n.name === 'BuildingLuminaires');
    assert.ok(lumGroup && Array.isArray(lumGroup.children));

    const coveCenters = (meta.lights || [])
      .filter((l) => l.kind === 'strip' && Array.isArray(l.span))
      .filter((l) => Math.abs(l.span[2] - l.span[0]) > 0.35 && Math.abs(l.span[3] - l.span[1]) > 0.35)
      .map((l) => [(l.span[0] + l.span[2]) * 0.5, (l.span[1] + l.span[3]) * 0.5]);

    for (const childIdx of lumGroup.children) {
      const node = gltf.nodes[childIdx];
      const mesh = gltf.meshes[node.mesh];
      for (const prim of mesh.primitives) {
        const posAcc = gltf.accessors[prim.attributes.POSITION];
        const posBv = gltf.bufferViews[posAcc.bufferView];
        const idxAcc = gltf.accessors[prim.indices];
        const idxBv = gltf.bufferViews[idxAcc.bufferView];
        const isU32 = idxAcc.componentType === 5125;

        const readIdx = (k) =>
          isU32
            ? binBytes.readUInt32LE(idxBv.byteOffset + k * 4)
            : binBytes.readUInt16LE(idxBv.byteOffset + k * 2);
        const readPos = (vIdx) => {
          const off = posBv.byteOffset + vIdx * 12;
          return [binBytes.readFloatLE(off), binBytes.readFloatLE(off + 4), binBytes.readFloatLE(off + 8)];
        };

        for (let t = 0; t < idxAcc.count; t += 3) {
          const [ax, , az] = readPos(readIdx(t));
          const [bx, , bz] = readPos(readIdx(t + 1));
          const [cx, , cz] = readPos(readIdx(t + 2));
          const areaXZ = 0.5 * Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
          assert.ok(
            areaXZ < 0.16,
            `${tplFile} ${mesh.name} has an oversized luminaire horizontal triangle (${areaXZ.toFixed(3)} m²) that could occlude furniture!`
          );
          for (const [ccx, ccz] of coveCenters) {
            assert.equal(
              pointInTriangle2D(ccx, ccz, ax, az, bx, bz, cx, cz),
              false,
              `${tplFile} hollow cove strip center (${ccx}, ${ccz}) must NOT be covered by any luminaire triangle!`
            );
          }
        }
      }
    }
  }

  // Parse 3br-sunny-through.glb with Three.js GLTFLoader & run bakeFieldDataTexture whitelist check!
  const sunnyRes = compileFloorplan({ inputPath: sunnyTemplate, writeFiles: false });
  const loader = new GLTFLoader();
  const ab = sunnyRes.glbBuffer.buffer.slice(
    sunnyRes.glbBuffer.byteOffset,
    sunnyRes.glbBuffer.byteOffset + sunnyRes.glbBuffer.byteLength
  );
  const gltfLoaded = await loader.parseAsync(ab, '');
  const meta = gltfLoaded.scenes?.[0]?.userData?.ha3dHome || sunnyRes.metadata;
  const curtains = createCurtainsController(meta.curtains || []);
  gltfLoaded.scene.add(curtains.root);

  const fieldInfo = bakeFieldDataTexture(gltfLoaded.scene, meta, 512);
  const centerHeight = sampleBakedHeightAt(fieldInfo, 6.5, 5.5);
  assert.ok(
    centerHeight <= 0.6,
    `Expected Sunny 3BR living-dining center (6.5, 5.5) baked height <= 0.6m (whitelist), got ${centerHeight.toFixed(3)}m`
  );

  // Verify `furn_linen_light` sofa cushions are NOT falsely skipped by light-material filter,
  // while actual emissive `light` / `luminaire_diffuser` meshes remain strictly excluded!
  let foundLinenLightMesh = null;
  gltfLoaded.scene.traverse((obj) => {
    const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (obj.isMesh && mat?.name === 'furn_linen_light') {
      foundLinenLightMesh = obj;
    }
  });
  assert.ok(foundLinenLightMesh, 'Expected compiled 3br-sunny-through scene to include furn_linen_light mesh');
  assert.equal(
    isHeightfieldOccluderMesh(foundLinenLightMesh, true),
    true,
    'furn_linen_light cushion mesh must pass heightfield occluder whitelist'
  );

  // Verify a standalone `furn_linen_light` cushion box bakes its actual 0.46m height while `light` material is ignored
  const syntheticRoot = new Group();
  const furnGroup = new Group();
  furnGroup.name = 'BuildingFurniture';
  const cushionMat = new MeshStandardMaterial({ name: 'furn_linen_light' });
  cushionMat.userData = { ohKind: 'linen_light' };
  const cushionMesh = new Mesh(new BoxGeometry(1.2, 0.46, 1.2), cushionMat);
  cushionMesh.name = 'BuildingFurniture_furn_linen_light';
  cushionMesh.position.set(2.0, 0.23, 2.0);
  furnGroup.add(cushionMesh);

  const fakeLightMat = new MeshStandardMaterial({ name: 'light' });
  const fakeLightMesh = new Mesh(new BoxGeometry(1.2, 0.2, 1.2), fakeLightMat);
  fakeLightMesh.name = 'CeilingLight';
  fakeLightMesh.position.set(2.0, 2.55, 2.0);
  furnGroup.add(fakeLightMesh);
  syntheticRoot.add(furnGroup);

  assert.equal(isHeightfieldOccluderMesh(cushionMesh, true), true);
  assert.equal(isHeightfieldOccluderMesh(fakeLightMesh, true), false);

  // Layer 2 external .glb (no `ohKind`, `hasStandardGroups = false`):
  // `Pendant_Lamp`, `LED_Strip`, `Bulb_01`, `Light_Fixture`, `Spotlight` MUST all be skipped,
  // while light-colored wood/fabric external furniture (`Light_Oak_Table`) stays allowed!
  const externalRoot = new Group();
  for (const extLampName of ['Pendant_Lamp', 'LED_Strip', 'Bulb_01', 'Light_Fixture', 'Spotlight']) {
    const extMat = new MeshStandardMaterial({ name: 'metal_trim' });
    const extMesh = new Mesh(new BoxGeometry(1.0, 0.2, 1.0), extMat);
    extMesh.name = extLampName;
    extMesh.position.set(2.0, 2.5, 2.0);
    externalRoot.add(extMesh);
    assert.equal(
      isHeightfieldOccluderMesh(extMesh, false),
      false,
      `External .glb mesh "${extLampName}" without ohKind must be excluded from heightfield baking`
    );
  }

  const extOakTable = new Mesh(
    new BoxGeometry(1.4, 0.74, 1.4),
    new MeshStandardMaterial({ name: 'Light_Oak_Material' })
  );
  extOakTable.name = 'Light_Oak_Table';
  extOakTable.position.set(2.0, 0.37, 2.0);
  externalRoot.add(extOakTable);
  assert.equal(isHeightfieldOccluderMesh(extOakTable, false), true);

  const extField = bakeFieldDataTexture(
    externalRoot,
    {
      bounds: { min: [0, 0, 0], max: [4, 2.8, 4] },
      maxHeight: 2.8,
      rooms: [{ id: 'r1', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] }]
    },
    128
  );
  const bakedExtH = sampleBakedHeightAt(extField, 2.0, 2.0);
  assert.ok(
    bakedExtH >= 0.7 && bakedExtH <= 0.8,
    `Expected external scene center height to match 0.74m oak table (all 5 overhead fixtures skipped), got ${bakedExtH.toFixed(3)}m`
  );
  extField.texture.dispose();

  const synthField = bakeFieldDataTexture(
    syntheticRoot,
    {
      bounds: { min: [0, 0, 0], max: [4, 2.8, 4] },
      maxHeight: 2.8,
      rooms: [{ id: 'r1', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] }]
    },
    128
  );
  const bakedCushionH = sampleBakedHeightAt(synthField, 2.0, 2.0);
  assert.ok(
    bakedCushionH >= 0.42 && bakedCushionH <= 0.52,
    `Expected furn_linen_light cushion baked height ~0.46m (not 0m and not 2.65m), got ${bakedCushionH.toFixed(3)}m`
  );
  synthField.texture.dispose();

  fieldInfo.texture.dispose();
  curtains.dispose();
});
