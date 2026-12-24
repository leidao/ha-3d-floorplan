import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  validateFloorplanFile,
  validateFloorplanInput,
  FURNITURE_DEFAULTS,
  AGAINST_ROT_MAP,
  FACING_ROT_MAP
} from '../../skills/ha-3d-floorplan/scripts/validate-floorplan.mjs';
import { renderPreviewSvg } from '../../skills/ha-3d-floorplan/scripts/render-preview-svg.mjs';
import {
  MeshAccumulator,
  buildFurniturePreset
} from '../../skills/ha-3d-floorplan/scripts/furniture-presets.mjs';
import { compileNormalizedToGlb } from '../../skills/ha-3d-floorplan/scripts/compile-glb.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const templatesDir = path.resolve(__dirname, '../../skills/ha-3d-floorplan/assets/templates');

test('3 valid floorplans (compact rect, L-living+bay+balcony 3BR, angled+calibrated plan) pass with 0 errors', () => {
  // 1. Rectangular compact 1BR & minimal 2BR
  const r1 = validateFloorplanFile(path.join(templatesDir, '1br-compact.json'));
  assert.equal(r1.ok, true, JSON.stringify(r1.diagnostics));
  assert.equal(r1.diagnostics.filter((d) => d.level === 'error').length, 0);

  const r2 = validateFloorplanFile(path.join(templatesDir, '2br-minimal.json'));
  assert.equal(r2.ok, true, JSON.stringify(r2.diagnostics));

  // 2. L-shaped living + bay window + sliding balcony + chamfered study 3BR
  const r3 = validateFloorplanFile(path.join(templatesDir, '3br-sunny-through.json'));
  assert.equal(r3.ok, true, JSON.stringify(r3.diagnostics));
  assert.equal(r3.diagnostics.length, 0);
  assert.equal(r3.summary.room_count, 10);

  // 3. Angled wall polygon with pixel-space coordinates calibrated by known real edge length
  const angledCalibrated = {
    units: 'm',
    north_deg: 25,
    calibration: { room: 'studio', edge: 0, length: 4.5 },
    rooms: [
      {
        id: 'studio',
        name: '斜墙工作室',
        type: 'study',
        // Raw unscaled edge 0 is 450 units => calibration scale = 4.5 / 450 = 0.01
        polygon: [[0, 0], [450, 0], [550, 150], [550, 360], [0, 360]]
      }
    ],
    openings: [
      { id: 'd1', type: 'door', between: ['studio', 'outside'], edge: 4, offset: 60, width: 90 },
      { id: 'w1', type: 'window', room: 'studio', edge: 1, offset: 30, width: 100 }
    ]
  };
  const r4 = validateFloorplanInput(JSON.stringify(angledCalibrated));
  assert.equal(r4.ok, true, JSON.stringify(r4.diagnostics));
  assert.equal(r4.summary.bounds.width, 5.5);
  assert.equal(r4.summary.bounds.depth, 3.6);
});

test('Malicious & faulty samples (>= 12 cases) trigger exact expected codes and DoS protections', () => {
  // Case 1: Self-intersecting bowtie polygon -> E_POLY_SELF_INTERSECT
  const bowTie = validateFloorplanInput({
    units: 'm',
    rooms: [{ id: 'r1', name: '自交房', type: 'living', polygon: [[0, 0], [4, 3], [4, 0], [0, 3]] }]
  });
  assert.equal(bowTie.ok, false);
  assert.ok(bowTie.diagnostics.some((d) => d.code === 'E_POLY_SELF_INTERSECT'));

  // Case 2: Degenerate collinear polygon -> E_POLY_DEGENERATE
  const degen = validateFloorplanInput({
    units: 'm',
    rooms: [{ id: 'r1', name: '退化房', type: 'living', polygon: [[0, 0], [2, 0], [4, 0]] }]
  });
  assert.equal(degen.ok, false);
  assert.ok(degen.diagnostics.some((d) => d.code === 'E_POLY_DEGENERATE'));

  // Case 3: Overlapping rooms (including concave L-shape overlap) -> E_ROOM_OVERLAP
  const overlap = validateFloorplanInput({
    units: 'm',
    rooms: [
      { id: 'a', name: '客厅', type: 'living', polygon: [[0, 0], [5, 0], [5, 4], [0, 4]] },
      { id: 'b', name: '次卧', type: 'bedroom', polygon: [[4, 1], [7, 1], [7, 4], [4, 4]] }
    ]
  });
  assert.equal(overlap.ok, false);
  assert.ok(overlap.diagnostics.some((d) => d.code === 'E_ROOM_OVERLAP'));

  // Case 4: Duplicate IDs -> E_DUP_ID
  const dupId = validateFloorplanInput({
    units: 'm',
    rooms: [
      { id: 'same_id', name: 'A', type: 'living', polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] },
      { id: 'same_id', name: 'B', type: 'bedroom', polygon: [[3, 0], [6, 0], [6, 3], [3, 3]] }
    ]
  });
  assert.equal(dupId.ok, false);
  assert.ok(dupId.diagnostics.some((d) => d.code === 'E_DUP_ID'));

  // Case 5: Door between non-adjacent rooms -> E_DOOR_NOT_SHARED
  const badDoor = validateFloorplanInput({
    units: 'm',
    rooms: [
      { id: 'a', name: 'A', type: 'living', polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] },
      { id: 'b', name: 'B', type: 'bedroom', polygon: [[5, 0], [8, 0], [8, 3], [5, 3]] }
    ],
    openings: [{ id: 'd1', type: 'door', between: ['a', 'b'], offset: 0.5, width: 0.9 }]
  });
  assert.equal(badDoor.ok, false);
  assert.ok(badDoor.diagnostics.some((d) => d.code === 'E_DOOR_NOT_SHARED'));

  // Case 6: Opening out of edge & overlapping openings -> E_OPENING_OUT_OF_EDGE & E_OPENING_OVERLAP
  const badOpenings = validateFloorplanInput({
    units: 'm',
    rooms: [{ id: 'a', name: 'A', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
    openings: [
      { id: 'w1', type: 'window', room: 'a', edge: 0, offset: 0.5, width: 1.5 },
      { id: 'w2', type: 'window', room: 'a', edge: 0, offset: 1.2, width: 1.2 },
      { id: 'w3', type: 'window', room: 'a', edge: 2, offset: 3.2, width: 1.5 }
    ]
  });
  assert.equal(badOpenings.ok, false);
  assert.ok(badOpenings.diagnostics.some((d) => d.code === 'E_OPENING_OVERLAP'));
  assert.ok(badOpenings.diagnostics.some((d) => d.code === 'E_OPENING_OUT_OF_EDGE'));

  // Case 7: Millimeter coordinates > 100 -> E_UNIT_SUSPECT with /1000 suggestion
  const mmSuspect = validateFloorplanInput({
    units: 'm',
    rooms: [{ id: 'a', name: '毫米房', type: 'living', polygon: [[0, 0], [4200, 0], [4200, 3600], [0, 3600]] }]
  });
  assert.equal(mmSuspect.ok, false);
  const unitDiag = mmSuspect.diagnostics.find((d) => d.code === 'E_UNIT_SUSPECT');
  assert.ok(unitDiag);
  assert.match(unitDiag.hint, /4\.2/);

  // Case 8: 15cm near-miss wall gap -> W_NEAR_GAP with exact target coordinates [4, 0] -> [4, 3]
  const nearGap = validateFloorplanInput({
    units: 'm',
    rooms: [
      { id: 'living', name: '客厅', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
      { id: 'bed', name: '卧室', type: 'bedroom', polygon: [[4.15, 0], [7.2, 0], [7.2, 3], [4.15, 3]] }
    ]
  });
  assert.equal(nearGap.ok, true);
  const gapWarn = nearGap.diagnostics.find((d) => d.code === 'W_NEAR_GAP');
  assert.ok(gapWarn, 'Expected W_NEAR_GAP warning');
  assert.match(gapWarn.hint, /\[4,\s*0\]/);
  assert.match(gapWarn.hint, /\[4,\s*3\]/);

  // Verify ignore suppression for W_NEAR_GAP
  const suppressedGap = validateFloorplanInput({
    units: 'm',
    ignore: ['W_NEAR_GAP'],
    rooms: [
      { id: 'living', name: '客厅', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
      { id: 'bed', name: '卧室', type: 'bedroom', polygon: [[4.15, 0], [7.2, 0], [7.2, 3], [4.15, 3]] }
    ]
  });
  assert.equal(suppressedGap.diagnostics.some((d) => d.code === 'W_NEAR_GAP'), false);

  // Case 9: Unsupported curved walls / multi-floor -> E_UNSUPPORTED
  const unsupported = validateFloorplanInput({
    units: 'm',
    floors: [{ level: 0 }, { level: 1 }],
    rooms: [{ id: 'a', name: 'A', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }]
  });
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.diagnostics.some((d) => d.code === 'E_UNSUPPORTED'));

  // Case 10: 1MB single-line JSON (validates cleanly without hanging) & >2MB rejected
  const paddingDesc = '暖'.repeat(340000); // ~1.02 MB UTF-8 on a single line
  const oneMbSingleLine = JSON.stringify({
    units: 'm',
    meta: { title: '大文本测试', description: paddingDesc.slice(0, 480) },
    ignore: ['W_AREA_MISMATCH'],
    rooms: [{ id: 'r1', name: '主厅', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }]
  }) + ' '.repeat(1024 * 1024 - 200);
  const oneMbRes = validateFloorplanInput(oneMbSingleLine);
  assert.equal(oneMbRes.ok, true);

  const overTwoMb = Buffer.alloc(2 * 1024 * 1024 + 64, 0x20);
  const twoMbRes = validateFloorplanInput(overTwoMb);
  assert.equal(twoMbRes.ok, false);
  assert.equal(twoMbRes.diagnostics[0].code, 'E_INPUT_TOO_LARGE');

  // Case 11: 5000-layer deeply nested JSON -> E_JSON_TOO_DEEP without stack overflow
  const deepNested = '['.repeat(5000) + ']'.repeat(5000);
  const deepRes = validateFloorplanInput(deepNested);
  assert.equal(deepRes.ok, false);
  assert.equal(deepRes.diagnostics[0].code, 'E_JSON_TOO_DEEP');

  // Case 12: Binary NUL byte -> E_BINARY_NUL
  const nulBuf = Buffer.from('{"units":"m",\u0000"rooms":[]}', 'utf8');
  const nulRes = validateFloorplanInput(nulBuf);
  assert.equal(nulRes.ok, false);
  assert.equal(nulRes.diagnostics[0].code, 'E_BINARY_NUL');

  // Case 13: > 60 errors truncated cleanly at 50 diagnostics
  const manyBadRooms = Array.from({ length: 65 }, (_, i) => ({
    id: 'dup',
    name: `Room ${i}`,
    type: 'invalid_type',
    polygon: [[0, 0], [1, 0]]
  }));
  const truncRes = validateFloorplanInput({ units: 'm', rooms: manyBadRooms });
  assert.equal(truncRes.ok, false);
  assert.equal(truncRes.truncated, true);
  assert.equal(truncRes.diagnostics.length, 50);

  // Case 14: XSS payload in room name & javascript: image URI safely escaped/stripped in preview.svg
  const xssPlan = validateFloorplanInput({
    units: 'm',
    meta: { title: '户型 <img src=x onerror=alert(1)>' },
    source: { image: 'javascript:alert(document.cookie)', calib: { width: 4, height: 3 } },
    rooms: [
      {
        id: 'xss_room',
        name: '<script>alert(1)</script>',
        type: 'living',
        polygon: [[0, 0], [4, 0], [4, 3], [0, 3]]
      }
    ]
  });
  assert.equal(xssPlan.ok, true);
  const svg = renderPreviewSvg(xssPlan);
  assert.equal(svg.includes('<script>'), false, 'Raw <script> tag must never appear in SVG');
  assert.equal(svg.includes('javascript:'), false, 'javascript: URI must be stripped');
  assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(Object.keys(FURNITURE_DEFAULTS).length >= 20, 'At least 20 built-in furniture presets required');

  // Case 15: W_AREA_MISMATCH, W_UNREACHABLE, W_FURNITURE_OUTSIDE, W_FURNITURE_COLLISION, E_BOUNDS_TOO_LARGE
  const warnCombo = validateFloorplanInput({
    units: 'm',
    rooms: [
      { id: 'r_main', name: '主厅', type: 'living', declared_area: 25, polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
      { id: 'r_island', name: '无门孤岛房', type: 'bedroom', polygon: [[4, 0], [7, 0], [7, 3], [4, 3]] }
    ],
    openings: [
      { id: 'entry', type: 'door', between: ['r_main', 'outside'], edge: 0, offset: 0.5, width: 0.9 }
    ],
    furniture: [
      { id: 'f_out', preset: 'sofa_3seat', room: 'r_main', x: 9.5, y: 1.5 },
      { id: 'f_c1', preset: 'bed_double', room: 'r_island', x: 5.5, y: 1.5 },
      { id: 'f_c2', preset: 'wardrobe', room: 'r_island', x: 5.5, y: 1.5 }
    ]
  });
  assert.equal(warnCombo.ok, true);
  assert.ok(warnCombo.diagnostics.some((d) => d.code === 'W_AREA_MISMATCH'));
  assert.ok(warnCombo.diagnostics.some((d) => d.code === 'W_UNREACHABLE'));
  assert.ok(warnCombo.diagnostics.some((d) => d.code === 'W_FURNITURE_OUTSIDE'));
  assert.ok(warnCombo.diagnostics.some((d) => d.code === 'W_FURNITURE_COLLISION'));

  const hugeBounds = validateFloorplanInput({
    units: 'm',
    rooms: [{ id: 'big', name: '超大跨度', type: 'living', polygon: [[-40, -40], [40, -40], [40, 40], [-40, 40]] }]
  });
  assert.equal(hugeBounds.ok, false);
  assert.ok(hugeBounds.diagnostics.some((d) => d.code === 'E_BOUNDS_TOO_LARGE'));
});

test('B3, B4, B5 regression: zero/negative opening & wall dimensions and Object.prototype keys are strictly rejected', () => {
  const baseRoom = [{ id: 'r1', name: '客厅', type: 'living', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }];

  // B3: explicit width: 0, width: -0.5, height: 0, offset: -0.2, sill: -0.1 must NOT fall back to defaults
  const zeroWidthOp = validateFloorplanInput({
    units: 'm',
    rooms: baseRoom,
    openings: [{ id: 'w0', type: 'window', room: 'r1', edge: 0, offset: 0.5, width: 0 }]
  });
  assert.equal(zeroWidthOp.ok, false);
  assert.ok(zeroWidthOp.diagnostics.some((d) => d.code === 'E_INVALID_DIMENSION'));

  const zeroHeightDoor = validateFloorplanInput({
    units: 'm',
    rooms: baseRoom,
    openings: [{ id: 'd0', type: 'door', between: ['r1', 'outside'], edge: 0, offset: 0.5, width: 0.9, height: 0 }]
  });
  assert.equal(zeroHeightDoor.ok, false);
  assert.ok(zeroHeightDoor.diagnostics.some((d) => d.code === 'E_INVALID_DIMENSION'));

  const negOffsetOp = validateFloorplanInput({
    units: 'm',
    rooms: baseRoom,
    openings: [{ id: 'wn', type: 'window', room: 'r1', edge: 0, offset: -0.3, width: 1.0 }]
  });
  assert.equal(negOffsetOp.ok, false);
  assert.ok(negOffsetOp.diagnostics.some((d) => d.code === 'E_OPENING_OUT_OF_EDGE'));

  const negSillOp = validateFloorplanInput({
    units: 'm',
    rooms: baseRoom,
    openings: [{ id: 'ws', type: 'window', room: 'r1', edge: 0, offset: 0.5, width: 1.0, sill: -0.1 }]
  });
  assert.equal(negSillOp.ok, false);
  assert.ok(negSillOp.diagnostics.some((d) => d.code === 'E_INVALID_DIMENSION'));

  // B4: negative wall height, negative wall thicknesses, inverted curtain top/bottom, invalid furniture size
  const negWalls = validateFloorplanInput({
    units: 'm',
    wall: { height: -2.8, exterior_thickness: -0.24, interior_thickness: -0.12, baseboard_height: -0.1 },
    rooms: baseRoom
  });
  assert.equal(negWalls.ok, false);
  assert.equal(
    negWalls.diagnostics.filter((d) => d.code === 'E_INVALID_DIMENSION').length >= 4,
    true,
    JSON.stringify(negWalls.diagnostics)
  );

  const badCurtainAndFurnDim = validateFloorplanInput({
    units: 'm',
    rooms: baseRoom,
    furniture: [{ id: 'f_bad', preset: 'sofa_3seat', room: 'r1', x: 2, y: 1.5, width: 0, height: -0.5 }],
    curtains: [{ id: 'c_bad', room: 'r1', start: [0.5, 0.1], end: [2.5, 0.1], bottom: 2.2, top: 1.5 }]
  });
  assert.equal(badCurtainAndFurnDim.ok, false);
  assert.ok(badCurtainAndFurnDim.diagnostics.some((d) => d.path === '$.furniture[0].width' && d.code === 'E_INVALID_DIMENSION'));
  assert.ok(badCurtainAndFurnDim.diagnostics.some((d) => d.path === '$.curtains[0].top' && d.code === 'E_INVALID_DIMENSION'));

  // B5: Object.prototype keys ("constructor", "__proto__", "toString") on preset and against
  for (const protoKey of ['constructor', '__proto__', 'toString', 'valueOf', 'unknown_preset_xyz']) {
    const protoPreset = validateFloorplanInput(
      JSON.stringify({
        units: 'm',
        rooms: baseRoom,
        furniture: [{ id: 'f_proto', preset: protoKey, room: 'r1', x: 2, y: 1.5 }]
      })
    );
    assert.equal(protoPreset.ok, false, `preset="${protoKey}" must fail validation`);
    assert.ok(protoPreset.diagnostics.some((d) => d.code === 'E_UNKNOWN_FURNITURE_PRESET'));
  }

  for (const badAgainst of ['constructor', '__proto__', 'toString', 'NORTH']) {
    const protoAgainst = validateFloorplanInput(
      JSON.stringify({
        units: 'm',
        rooms: baseRoom,
        furniture: [{ id: 'f_ag', preset: 'sofa_3seat', room: 'r1', x: 2, y: 1.5, against: badAgainst }]
      })
    );
    assert.equal(protoAgainst.ok, false, `against="${badAgainst}" must fail validation`);
  }

  // Direct mesh builder & GLB binary packer hard assertions against unknown presets & NaN vertices
  assert.throws(
    () => buildFurniturePreset(new MeshAccumulator(), { preset: 'constructor', x: 1, y: 1, width: 1, depth: 1, height: 1 }),
    /Unsupported furniture preset/
  );

  const validPlan = validateFloorplanInput({ units: 'm', rooms: baseRoom });
  assert.equal(validPlan.ok, true);
  validPlan.normalized.rooms[0].polygon[0] = [Number.NaN, 0];
  assert.throws(() => compileNormalizedToGlb(validPlan.normalized), /Invalid non-finite POSITION/);
});

test('Blindtest #2-#5 regressions: against/facing 3D pillow & wardrobe door geometry, mirror winding normals, order-independent doors, square SVG & pixel calib', () => {
  assert.deepEqual(AGAINST_ROT_MAP, { N: 0, S: 180, W: -90, E: 90 });
  assert.deepEqual(FACING_ROT_MAP, { S: 0, N: 180, E: -90, W: 90 });

  // 1. Verify against="W" (rot_deg = -90) puts bed headboard/pillows on WEST (-X) and foot/duvet on EAST (+X)
  const bedAcc = new MeshAccumulator();
  buildFurniturePreset(bedAcc, {
    preset: 'bed_double',
    x: 2.0,
    y: 2.0,
    rot_deg: AGAINST_ROT_MAP.W,
    width: 1.8,
    depth: 2.0,
    height: 0.98
  });
  // Headboard upholstery (`furn_linen`) must sit strictly on the West side (x < 1.3), duvet (`furn_oatmeal`) extends East (x > 2.8)
  const headboardPos = bedAcc.buckets.get('furn_linen').positions;
  for (let i = 0; i < headboardPos.length; i += 3) {
    assert.ok(headboardPos[i] < 1.3, `Expected headboard on West side (<1.3), got x=${headboardPos[i]}`);
  }
  const duvetPos = bedAcc.buckets.get('furn_oatmeal').positions;
  let maxDuvetX = -Infinity;
  for (let i = 0; i < duvetPos.length; i += 3) {
    if (duvetPos[i] > maxDuvetX) maxDuvetX = duvetPos[i];
  }
  assert.ok(maxDuvetX > 2.8, `Expected foot duvet on East side (>2.8), got maxX=${maxDuvetX}`);

  // Verify against="W" puts wardrobe_full doors & walnut pull handles strictly on the EAST (+X) front face!
  const wardAcc = new MeshAccumulator();
  buildFurniturePreset(wardAcc, {
    preset: 'wardrobe_full',
    x: 2.0,
    y: 2.0,
    rot_deg: AGAINST_ROT_MAP.W,
    width: 2.0,
    depth: 0.6,
    height: 2.68
  });
  const handlePos = wardAcc.buckets.get('furn_walnut').positions;
  for (let i = 0; i < handlePos.length; i += 3) {
    assert.ok(handlePos[i] > 2.28, `Expected wardrobe door handles on East front face (>2.28), got x=${handlePos[i]}`);
  }

  // 2. Verify `mirror: true` flips L-sofa chaise from North to South (when against="W") AND keeps 100% outward triangle winding!
  const sofaNormal = new MeshAccumulator();
  buildFurniturePreset(sofaNormal, {
    preset: 'sofa_l_shape',
    x: 4.5,
    y: 6.4,
    rot_deg: AGAINST_ROT_MAP.W,
    mirror: false,
    width: 2.75,
    depth: 1.65,
    height: 0.82
  });
  const sofaMirrored = new MeshAccumulator();
  buildFurniturePreset(sofaMirrored, {
    preset: 'sofa_l_shape',
    x: 4.5,
    y: 6.4,
    rot_deg: AGAINST_ROT_MAP.W,
    mirror: true,
    width: 2.75,
    depth: 1.65,
    height: 0.82
  });

  // Check every triangle in mirrored L-sofa has outward geometric normal matching stored vertex normal (dot > 0.5 => no black faces!)
  for (const [, bucket] of sofaMirrored.buckets.entries()) {
    const { positions: p, normals: n, indices: idx } = bucket;
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t] * 3;
      const i1 = idx[t + 1] * 3;
      const i2 = idx[t + 2] * 3;
      const ux = p[i1] - p[i0], uy = p[i1 + 1] - p[i0 + 1], uz = p[i1 + 2] - p[i0 + 2];
      const vx = p[i2] - p[i0], vy = p[i2 + 1] - p[i0 + 1], vz = p[i2 + 2] - p[i0 + 2];
      const cx = uy * vz - uz * vy;
      const cy = uz * vx - ux * vz;
      const cz = ux * vy - uy * vx;
      const len = Math.hypot(cx, cy, cz);
      if (len > 1e-7) {
        const dot = (cx / len) * n[i0] + (cy / len) * n[i0 + 1] + (cz / len) * n[i0 + 2];
        assert.ok(dot > 0.5, `Mirrored triangle winding inverted (dot=${dot})`);
      }
    }
  }

  // 3. Verify `between: [roomA, roomB]` door offset, hinge_at, and swings_into are 100% invariant to `rooms[]` ordering!
  const northRoom = { id: 'corridor', name: '过道', type: 'corridor', polygon: [[2.2, 3.2], [3.4, 3.2], [3.4, 5.4], [2.2, 5.4]] };
  const southRoom = { id: 'master', name: '主卧', type: 'bedroom', polygon: [[0, 5.4], [3.4, 5.4], [3.4, 9.2], [0, 9.2]] };
  const eastRoom = { id: 'dining', name: '餐厅', type: 'dining', polygon: [[3.4, 3.2], [7.2, 3.2], [7.2, 5.4], [3.4, 5.4]] };

  const order1 = validateFloorplanInput({
    units: 'm',
    rooms: [northRoom, southRoom, eastRoom],
    openings: [
      { id: 'd_master', type: 'door', between: ['master', 'corridor'], offset: 0.15, width: 0.9, swing: 'in-right' },
      { id: 'open_hall', type: 'open', between: ['corridor', 'dining'] }
    ]
  });
  const order2 = validateFloorplanInput({
    units: 'm',
    rooms: [eastRoom, southRoom, northRoom],
    openings: [
      { id: 'd_master', type: 'door', between: ['master', 'corridor'], offset: 0.15, width: 0.9, swing: 'in-right' },
      { id: 'open_hall', type: 'open', between: ['corridor', 'dining'] }
    ]
  });
  assert.equal(order1.ok, true);
  assert.equal(order2.ok, true);
  assert.deepEqual(order1.summary.openings_resolved, order2.summary.openings_resolved);
  const resolvedDoor = order1.summary.openings_resolved.find((o) => o.id === 'd_master');
  assert.equal(resolvedDoor.swings_into, 'master');
  assert.equal(resolvedDoor.swing_dir, 'S');
  assert.deepEqual(resolvedDoor.hinge_at, [3.25, 5.4]);
  const resolvedOpen = order1.summary.openings_resolved.find((o) => o.id === 'open_hall');
  assert.equal(resolvedOpen.width, 2.2, 'type=open without width must auto-span full 2.2m shared wall');

  // 4. Verify square SVG viewBox, furniture directional arrow, and pixel-mode source.calib
  const tallPlan = validateFloorplanInput({
    units: 'm',
    source: {
      image: './floorplan-ref.png',
      calib: { image_px: [1200, 1800], origin_px: [240, 360], px_per_m: 120, opacity: 0.4 }
    },
    rooms: [{ id: 'r_tall', name: '竖长厅', type: 'living', polygon: [[0, 0], [4, 0], [4, 10], [0, 10]] }],
    furniture: [{ id: 'bed1', preset: 'bed_double', room: 'r_tall', x: 1.2, y: 5.0, against: 'W' }]
  });
  assert.equal(tallPlan.ok, true);
  const tallSvg = renderPreviewSvg(tallPlan);
  const vbMatch = tallSvg.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(vbMatch);
  assert.equal(vbMatch[1], vbMatch[2], `Expected square viewBox for qlmanage safety, got ${vbMatch[0]}`);
  assert.ok(tallSvg.includes('data-furniture-arrow="bed1"'));
  assert.ok(tallSvg.includes('双人床'));
  assert.ok(tallSvg.includes('id="reference-underlay"'));
});
