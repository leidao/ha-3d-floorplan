import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  validateFloorplanInput,
  formatConciseErrors,
  AGAINST_ROT_MAP
} from '../../skills/ha-3d-floorplan/scripts/validate-floorplan.mjs';
import {
  pointInPolygon,
  minBoundaryDist,
  polygonInteriorPoint
} from '../../skills/ha-3d-floorplan/scripts/geometry-2d.mjs';
import {
  MeshAccumulator,
  buildFurniturePreset
} from '../../skills/ha-3d-floorplan/scripts/furniture-presets.mjs';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import {
  applyFloorplanPatch,
  patchFloorplanFile,
  parseSafeJson
} from '../../skills/ha-3d-floorplan/scripts/patch-floorplan.mjs';
import { detectHostEnvironment } from '../../skills/ha-3d-floorplan/scripts/detect-host-env.mjs';
import {
  packHaDeployBundle,
  encodeClipboardInput,
  tryCopyToClipboard
} from '../../skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs';
import { launchBrowserSafely } from '../../skills/ha-3d-floorplan/scripts/open-preview.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const skillSrcDir = path.join(repoRoot, 'skills/ha-3d-floorplan');

test('v1.2 Byte Budgets: AGENT_START.md <= 2560B, steps/*.md <= 3072B each, SKILL.md <= 5120B, schemas synced', () => {
  const agentStartBytes = Buffer.byteLength(
    fs.readFileSync(path.join(repoRoot, 'AGENT_START.md'), 'utf8'),
    'utf8'
  );
  assert.ok(
    agentStartBytes <= 2560,
    `AGENT_START.md must be <= 2560 UTF-8 bytes, got ${agentStartBytes}`
  );

  const stepFiles = [
    'step1-layout.md',
    'step2-furniture.md',
    'step3-ha-deploy.md',
    'common-mistakes.md'
  ];
  for (const sf of stepFiles) {
    const p = path.join(skillSrcDir, 'steps', sf);
    assert.equal(fs.existsSync(p), true, `Missing step card: ${sf}`);
    const bytes = Buffer.byteLength(fs.readFileSync(p, 'utf8'), 'utf8');
    assert.ok(bytes <= 3072, `steps/${sf} must be <= 3072 UTF-8 bytes, got ${bytes}`);
    assert.ok(bytes >= 500, `steps/${sf} must be substantive, got ${bytes}`);
  }

  const step1Content = fs.readFileSync(path.join(skillSrcDir, 'steps/step1-layout.md'), 'utf8');
  const step1Bytes = Buffer.byteLength(step1Content, 'utf8');
  assert.ok(
    step1Bytes <= 3000,
    `steps/step1-layout.md must stay <= 3000 UTF-8 bytes with >=72B safety margin, got ${step1Bytes}`
  );
  // S4: Verify step1-layout.md embedded JSON example compiles with 0 errors & 0 warnings WITHOUT --auto-fix!
  const jsonMatch = step1Content.match(/```json\s*([\s\S]*?)```/);
  assert.ok(jsonMatch, 'step1-layout.md must contain a ```json example block');
  const step1ExampleRes = validateFloorplanInput(jsonMatch[1], { autoFix: false });
  assert.equal(step1ExampleRes.ok, true, JSON.stringify(step1ExampleRes.diagnostics));
  assert.equal(
    step1ExampleRes.diagnostics.length,
    0,
    `step1-layout.md JSON example must compile 0 errors & 0 warnings without --auto-fix, got: ${JSON.stringify(step1ExampleRes.diagnostics)}`
  );

  const skillMdContent = fs.readFileSync(path.join(skillSrcDir, 'SKILL.md'), 'utf8');
  const skillMdBytes = Buffer.byteLength(skillMdContent, 'utf8');
  assert.ok(skillMdBytes <= 5120, `SKILL.md must be <= 5120 UTF-8 bytes, got ${skillMdBytes}`);
  for (const sf of stepFiles) {
    assert.ok(skillMdContent.includes(`./steps/${sf}`), `SKILL.md must mount ./steps/${sf}`);
  }

  // Schema byte-identical sync check
  assert.equal(
    fs.readFileSync(path.join(repoRoot, 'schemas/floorplan.schema.json'), 'utf8'),
    fs.readFileSync(path.join(skillSrcDir, 'assets/floorplan.schema.json'), 'utf8')
  );
});

test('v1.2 Shorthand: rect rooms, N/S/E/W doors & windows auto-centering, 4-wall furniture flush inner-wall snap (0 penetration on ±90° W/E!), concave L-room interior points & 2D light height guard', () => {
  // 1. Test rect expansion + polygon precedence + width/depth > 0.2 check
  const tinyRect = validateFloorplanInput({
    rooms: [{ id: 'tiny', name: '过窄', type: 'storage', rect: [0, 0, 0.15, 2.0] }]
  });
  assert.equal(tinyRect.ok, false);
  assert.ok(tinyRect.diagnostics.some((d) => d.code === 'E_INVALID_DIMENSION' && d.path === '$.rooms[0].rect'));

  // 2. Test 4-wall furniture auto-snap WITHOUT x,y (including ±90° W/E wardrobe_full & bed_double!)
  // Room: x in [0, 5.0], y in [0, 4.4]; exterior wall thickness = 0.24 (halfWall = 0.12), interior = 0.12 (halfWall = 0.06)
  // Add an east neighbor room sharing x = 5.0 so East wall of master is interior (halfWall = 0.06) while N, S, W are exterior (halfWall = 0.12)!
  const fourWallPlan = {
    wall: { height: 2.8, exterior_thickness: 0.24, interior_thickness: 0.12 },
    rooms: [
      { id: 'master', name: '主卧', type: 'bedroom', rect: [0, 0, 5.0, 4.4] },
      { id: 'side', name: '次卧', type: 'bedroom', rect: [5.0, 0, 3.4, 4.4] }
    ],
    openings: [
      { id: 'entry_door', type: 'door', room: 'master', wall: 'north', width: 1.0 },
      { id: 'mid_door', type: 'door', between: ['master', 'side'], align: 'left' },
      { id: 'win_master_s', type: 'window', room: 'master', wall: 'S', width: 2.0 },
      { id: 'win_side_e', type: 'window', room: 'side', wall: 'east', align: 'right', offset_m: 0.2, width: 1.4 }
    ],
    furniture: [
      // West exterior wall (x=0, halfWall=0.12): bed_double (width=1.85 along N-S, depth=2.10 perpendicular along E-W!)
      { id: 'bed_west', preset: 'bed_double', room: 'master', against: 'W', align: 'center' },
      // East interior wall (x=5.0, halfWall=0.06): wardrobe_full (width=2.0 along N-S, depth=0.60 perpendicular along E-W!)
      // Note mid_door is at 'left' (North end) of East wall, so wardrobe_full must also avoid the doorway!
      { id: 'ward_east', preset: 'wardrobe_full', room: 'master', against: 'E', align: 'right' },
      // North exterior wall (y=0, halfWall=0.12): desk (width=1.30 along E-W, depth=0.62 along N-S), must avoid centered entry_door!
      { id: 'desk_north', preset: 'desk', room: 'master', against: 'N', align: 'left' },
      // South exterior wall (y=4.4, halfWall=0.12): tv_cabinet (width=2.0, depth=0.42, height=0.46 < window sill 0.9m)
      { id: 'tv_south', preset: 'tv_cabinet', room: 'master', against: 'S', align: 'center' }
    ],
    lights: [
      // Omitted position -> auto interior center at wall.height - 0.10 = 2.70
      { room: 'master', kind: 'ceiling' },
      // Lamp omitted position -> auto height 1.45
      { room: 'side', kind: 'lamp', name: '次卧落地灯' },
      // 2D [x, y] mistake -> auto healed to 3D [6.7, 2.7, 2.2]
      { id: 'l_2d', room: 'side', kind: 'spot', position: [6.7, 2.2] }
    ]
  };

  const res = validateFloorplanInput(fourWallPlan);
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  assert.equal(res.diagnostics.length, 0, `Expected 0 warnings/errors, got: ${JSON.stringify(res.diagnostics)}`);

  // Verify window & door auto-centering
  const winMasterS = res.summary.openings_resolved.find((o) => o.id === 'win_master_s');
  assert.deepEqual(winMasterS.center, [2.5, 4.4], 'South window omitting offset must auto-center at x=2.5');
  const entryDoor = res.summary.openings_resolved.find((o) => o.id === 'entry_door');
  assert.deepEqual(entryDoor.center, [2.5, 0], 'Single-room exterior door (room+wall) must auto-center on North wall');

  // Verify 2D OBB & actual 3D triangle vertices of West bed_double & East wardrobe_full have ZERO wall penetration!
  const furnById = new Map(res.normalized.furniture.map((f) => [f.id, f]));

  const bedWest = furnById.get('bed_west');
  assert.equal(bedWest.rot_deg, AGAINST_ROT_MAP.W); // -90°
  // Inner face of West exterior wall (x=0, halfWall=0.12) is x = 0.12 (baseboard inner face ~0.134)
  // Expect bed back (x - depth/2 = x - 1.05) === 0.12 + 0.015 = 0.135 => x = 1.185!
  assert.ok(Math.abs(bedWest.x - 1.185) < 1e-3, `Expected bedWest.x = 1.185, got ${bedWest.x}`);
  for (const [ox, oy] of bedWest.obb) {
    assert.ok(ox >= 0.12 + 0.014, `West bed OBB penetrated West exterior wall: x=${ox}`);
    assert.ok(oy >= 0.12 && oy <= 4.4 - 0.12, `West bed OBB penetrated N/S wall: y=${oy}`);
  }

  const wardEast = furnById.get('ward_east');
  assert.equal(wardEast.rot_deg, AGAINST_ROT_MAP.E); // +90°
  // Inner face of East interior wall (x=5.0, halfWall=0.06) is x = 4.94 (baseboard inner face ~4.926)
  // Expect wardrobe back (x + depth/2 = x + 0.30) === 5.0 - 0.06 - 0.015 = 4.925 => x = 4.625!
  assert.ok(Math.abs(wardEast.x - 4.625) < 1e-3, `Expected wardEast.x = 4.625, got ${wardEast.x}`);
  for (const [ox, oy] of wardEast.obb) {
    assert.ok(ox <= 5.0 - 0.06 - 0.014, `East wardrobe OBB penetrated East interior wall: x=${ox}`);
    assert.ok(oy >= 0.12 && oy <= 4.4 - 0.12, `East wardrobe OBB penetrated N/S wall: y=${oy}`);
  }

  // Also check 3D mesh vertices of bedWest and wardEast directly!
  const acc = new MeshAccumulator();
  buildFurniturePreset(acc, bedWest);
  buildFurniturePreset(acc, wardEast);
  for (const [matName, bucket] of acc.buckets.entries()) {
    const p = bucket.positions;
    for (let i = 0; i < p.length; i += 3) {
      const vx = p[i];
      const vz = p[i + 2];
      assert.ok(
        vx >= 0.12 - 1e-4 && vx <= 4.94 + 1e-4,
        `3D vertex (${matName}) x=${vx.toFixed(4)} penetrated West (0.12) or East (4.94) inner plaster wall!`
      );
      assert.ok(
        vz >= 0.12 - 1e-4 && vz <= 4.28 + 1e-4,
        `3D vertex (${matName}) z=${vz.toFixed(4)} penetrated North (0.12) or South (4.28) inner plaster wall!`
      );
    }
  }

  // Verify lights defaults & 2D -> 3D expansion
  const masterCeil = res.normalized.lights.find((l) => l.room === 'master');
  assert.deepEqual(masterCeil.position, [2.5, 2.7, 2.2]);
  assert.deepEqual(masterCeil.target, [2.5, 0, 2.2]);
  const sideLamp = res.normalized.lights.find((l) => l.kind === 'lamp');
  assert.equal(sideLamp.position[1], 1.45);
  const spot2d = res.normalized.lights.find((l) => l.id === 'l_2d');
  assert.deepEqual(spot2d.position, [6.7, 2.7, 2.2]);

  // 3. Thin Concave L-shaped room where vertex mean & bounding-box center fall OUTSIDE the polygon!
  // Thin L-room: horizontal arm [0..6] x [0..1.2], vertical arm [0..1.2] x [0..6]
  // Vertex mean = ((0+6+6+1.2+1.2+0)/6, (0+0+1.2+1.2+6+6)/6) = (2.4, 2.4) -> STRICTLY OUTSIDE L-room!
  const thinLPoly = [
    [0, 0],
    [6, 0],
    [6, 1.2],
    [1.2, 1.2],
    [1.2, 6],
    [0, 6]
  ];
  assert.equal(pointInPolygon([2.4, 2.4], thinLPoly, 0), false, 'Vertex average (2.4,2.4) is outside thin L-room');
  const interiorPt = polygonInteriorPoint(thinLPoly);
  assert.equal(pointInPolygon(interiorPt, thinLPoly, 0), true, `Interior point ${interiorPt} must lie inside L-room`);
  assert.ok(minBoundaryDist(interiorPt, thinLPoly) > 0.5, `Expected minBoundaryDist > 0.5m, got ${minBoundaryDist(interiorPt, thinLPoly)}`);

  const lRoomRes = validateFloorplanInput({
    rooms: [{ id: 'l_hall', name: 'L型走廊厅', type: 'living', polygon: thinLPoly }],
    openings: [
      // Two North-facing segments exist on thinLPoly or two East-facing segments ([6,0]->[6,1.2] and [1.2,1.2]->[1.2,6])!
      // Test wall_index selection on East-facing exterior walls:
      { id: 'win_e0', type: 'window', room: 'l_hall', wall: 'E', wall_index: 0, width: 0.7 },
      { id: 'win_e1', type: 'window', room: 'l_hall', wall: 'E', wall_index: 1, width: 2.0 }
    ],
    furniture: [{ id: 'plant_center', preset: 'plant_potted', room: 'l_hall' }],
    lights: [{ id: 'ceil_l', room: 'l_hall', kind: 'ceiling' }]
  });
  assert.equal(lRoomRes.ok, true, JSON.stringify(lRoomRes.diagnostics));
  const plant = lRoomRes.normalized.furniture[0];
  const ceilL = lRoomRes.normalized.lights[0];
  assert.equal(pointInPolygon([plant.x, plant.y], thinLPoly, 0), true);
  assert.equal(pointInPolygon([ceilL.position[0], ceilL.position[2]], thinLPoly, 0), true);
});

test('v1.2 --auto-fix heals missing defaults, 4cm micro-gaps, wall-penetrating furniture, overflowing opening offsets & bad light heights + 3-line concise errors', () => {
  const flawedDoc = {
    // Missing units, north_deg, wall; messy enum casings & missing IDs
    rooms: [
      { id: 'living', name: ' 客厅 ', type: ' Living ', rect: [0, 0, 4.0, 4.0] },
      // 4cm micro-gap (x = 4.04 instead of 4.00) -> without autoFix snaps to 4.05 causing W_NEAR_GAP & E_DOOR_NOT_SHARED!
      { id: 'bed2', name: '次卧', type: ' BEDROOM ', rect: [4.04, 0, 3.0, 3.2] }
    ],
    openings: [
      // Door across the 4cm micro-gap + offset too close to corner (0.01m < 0.04m)
      { type: ' Door ', between: ['living', 'bed2'], offset: 0.01, width: 0.9 },
      // Window on bed2 South wall (length 3.0m) with overflowing offset (2.1 + 1.4 = 3.5m > 3.0m!)
      { type: 'window', room: 'bed2', wall: 'south', offset: 2.1, width: 1.4 },
      // Window slightly wider than bed2 East wall (3.2m wall, width 3.18m > 3.2 - 0.10)
      { type: 'window', room: 'bed2', wall: 'E', width: 3.18 }
    ],
    furniture: [
      // Desk in bed2 penetrating North exterior wall by ~0.18m (North wall y=0, halfWall=0.12, desk depth=0.62 => back at 0.25-0.31=-0.06!)
      { preset: ' Desk ', room: 'bed2', x: 5.5, y: 0.25, against: ' north ' }
    ],
    lights: [
      // Height > wall.height (3.6m > 2.8m) and 2D position slightly outside bed2 South wall (y=3.45 vs 3.20, 0.25m drift <= 0.45m)
      { room: 'bed2', kind: ' Ceiling ', position: [5.5, 3.6, 3.45] }
    ]
  };

  // Without --auto-fix, validation fails cleanly
  const strictRes = validateFloorplanInput(flawedDoc, { autoFix: false });
  assert.equal(strictRes.ok, false);

  // Verify default 3-line concise Chinese error output (at most 3 error lines + 1 summary footer line!)
  const manyErrorsRes = validateFloorplanInput({
    units: 'cm',
    rooms: [
      { id: 'dup', name: 'A', type: 'bad1', polygon: [[0, 0], [1, 0]] },
      { id: 'dup', name: 'B', type: 'bad2', polygon: [[0, 0], [4, 3], [4, 0], [0, 3]] }
    ],
    openings: [
      { type: 'bad_op' },
      { type: 'window', room: 'missing', wall: 'UP' }
    ],
    furniture: [{ preset: 'bad_furn', room: 'missing' }]
  });
  assert.equal(manyErrorsRes.ok, false);
  assert.ok(manyErrorsRes.diagnostics.filter((d) => d.level === 'error').length >= 6);

  const concise = formatConciseErrors(manyErrorsRes.diagnostics, { reportPath: 'build/report.json' });
  const conciseLines = concise.trim().split('\n');
  assert.equal(conciseLines.length, 4, `Expected 3 concise errors + 1 footer line, got:\n${concise}`);
  assert.ok(conciseLines[0].includes('→'), 'Each concise error line must include "→" fix guidance');
  assert.ok(conciseLines[3].includes('--auto-fix') && conciseLines[3].includes('build/report.json'));

  const fullText = formatConciseErrors(manyErrorsRes.diagnostics, {
    full: true,
    reportPath: 'build/report.json'
  });
  assert.ok(fullText.split('\n').length > 6);

  // S5: Footer precision checks (autoFix=true omits redundant "--auto-fix"; reportPath=null omits "report.json")
  const conciseAlreadyAutoFixed = formatConciseErrors(manyErrorsRes.diagnostics, {
    reportPath: 'build/report.json',
    autoFix: true
  });
  assert.equal(conciseAlreadyAutoFixed.includes('build/report.json'), true);
  assert.equal(
    conciseAlreadyAutoFixed.includes('--auto-fix'),
    false,
    'When --auto-fix is already enabled, error footer must not redundantly tell user to add --auto-fix'
  );

  const conciseFromPatchNoReport = formatConciseErrors(manyErrorsRes.diagnostics, {
    reportPath: null,
    autoFix: false
  });
  assert.equal(
    conciseFromPatchNoReport.includes('report.json'),
    false,
    'When reportPath is null (e.g. patch-floorplan.mjs), footer must not reference non-existent report.json'
  );
  assert.equal(conciseFromPatchNoReport.includes('--auto-fix'), true);

  const concisePatchWithAutoFix = formatConciseErrors(manyErrorsRes.diagnostics, {
    reportPath: null,
    autoFix: true
  });
  assert.equal(concisePatchWithAutoFix.includes('report.json'), false);
  assert.equal(concisePatchWithAutoFix.includes('--auto-fix'), false);

  // With --auto-fix, ALL minor flaws self-heal to ok: true and 0 W_NEAR_GAP / 0 W_FURNITURE_OUTSIDE!
  const fixedRes = validateFloorplanInput(flawedDoc, { autoFix: true });
  assert.equal(fixedRes.ok, true, JSON.stringify(fixedRes.diagnostics));
  assert.equal(
    fixedRes.diagnostics.some((d) => d.code === 'W_NEAR_GAP' || d.code === 'W_FURNITURE_OUTSIDE'),
    false,
    `Expected 0 W_NEAR_GAP and 0 W_FURNITURE_OUTSIDE after autoFix, got: ${JSON.stringify(fixedRes.diagnostics)}`
  );
  assert.ok(fixedRes.auto_fixes.length >= 6);

  const fixCodes = new Set(fixedRes.auto_fixes.map((f) => f.code));
  assert.ok(fixCodes.has('FIX_DEFAULT_UNITS'));
  assert.ok(fixCodes.has('FIX_ROOM_MICRO_GAP'));
  assert.ok(fixCodes.has('FIX_OPENING_OFFSET'));
  assert.ok(fixCodes.has('FIX_OPENING_WIDTH'));
  assert.ok(fixCodes.has('FIX_FURNITURE_BOUNDS'));
  assert.ok(fixCodes.has('FIX_LIGHT_HEIGHT'));
  assert.ok(fixCodes.has('FIX_LIGHT_PLANAR_DRIFT'));

  // Verify healed desk back edge is >= 0.12 + 0.014 (0 penetration!)
  const healedDesk = fixedRes.normalized.furniture[0];
  for (const [, oy] of healedDesk.obb) {
    assert.ok(oy >= 0.134, `Healed desk must not penetrate North wall (y=${oy})`);
  }
  const healedLight = fixedRes.normalized.lights[0];
  assert.equal(healedLight.position[1], 2.7);
  assert.equal(pointInPolygon([healedLight.position[0], healedLight.position[2]], fixedRes.normalized.rooms[1].polygon, 0), true);
});

test('v1.2 patch-floorplan.mjs: single-room room_furniture preserves other rooms 100%, remove_rooms cascades orphans, atomic guard & __proto__ rejection', () => {
  const basePlan = {
    meta: { title: '初始三居' },
    units: 'm',
    rooms: [
      { id: 'living', name: '客厅', type: 'living', rect: [0, 0, 4.2, 4.6] },
      { id: 'master', name: '主卧', type: 'bedroom', rect: [4.2, 0, 3.6, 3.8] },
      { id: 'storage', name: '杂物间', type: 'storage', rect: [4.2, 3.8, 1.8, 0.8] }
    ],
    openings: [
      { id: 'd_entry', type: 'door', room: 'living', wall: 'N', width: 1.0 },
      { id: 'd_master', type: 'door', between: ['master', 'living'], width: 0.9 },
      { id: 'd_storage', type: 'door', between: ['storage', 'living'], width: 0.7 },
      { id: 'w_storage', type: 'window', room: 'storage', wall: 'S', width: 0.8 }
    ],
    furniture: [
      { id: 'f_sofa', preset: 'sofa_3seat', room: 'living', against: 'W' },
      { id: 'f_tv', preset: 'tv_cabinet', room: 'living', against: 'E' },
      { id: 'f_old_bed', preset: 'bed_single', room: 'master', against: 'N' },
      { id: 'f_box', preset: 'plant_potted', room: 'storage' }
    ],
    lights: [
      { id: 'l_living', room: 'living', kind: 'ceiling', name: '客厅主灯' },
      { id: 'l_master_old', room: 'master', kind: 'ceiling', name: '旧主卧灯' },
      { id: 'l_storage', room: 'storage', kind: 'ceiling', name: '杂物灯' }
    ]
  };

  // 1. Prototype pollution keys strictly intercepted
  for (const evilJson of [
    '{"__proto__": {"polluted": true}}',
    '{"constructor": {"prototype": {"polluted": true}}}',
    '{"room_furniture": {"__proto__": []}}',
    '{"wall": {"prototype": 1}}'
  ]) {
    assert.throws(() => parseSafeJson(evilJson, '补丁'), /危险原型链键/);
  }
  assert.equal(({}).polluted, undefined);

  // 2. Patch ONLY master room_furniture & room_lights + remove_rooms: ['storage']
  const patched = applyFloorplanPatch(basePlan, {
    title: '升级后两居',
    north_deg: 15,
    remove_rooms: ['storage'],
    room_furniture: {
      master: [
        { preset: 'bed_double', against: 'N', align: 'center' },
        { preset: 'wardrobe_full', against: 'E', align: 'center' }
      ]
    },
    room_lights: {
      master: [
        { kind: 'ceiling', name: '主卧吸顶灯' },
        { kind: 'lamp', name: '床头阅读灯' }
      ]
    }
  });

  // Living room furniture & lights MUST remain 100% intact!
  const livingFurn = patched.furniture.filter((f) => f.room === 'living');
  assert.deepEqual(livingFurn.map((f) => f.id), ['f_sofa', 'f_tv']);
  assert.ok(patched.lights.some((l) => l.id === 'l_living' && l.name === '客厅主灯'));

  // Deleted 'storage' room AND all its orphan doors/windows/furniture/lights must be cascade-cleaned!
  assert.equal(patched.rooms.some((r) => r.id === 'storage'), false);
  assert.equal(patched.openings.some((o) => o.id === 'd_storage' || o.id === 'w_storage'), false);
  assert.equal(patched.furniture.some((f) => f.room === 'storage'), false);
  assert.equal(patched.lights.some((l) => l.room === 'storage'), false);

  const valPatched = validateFloorplanInput(patched);
  assert.equal(valPatched.ok, true, JSON.stringify(valPatched.diagnostics));

  // M1: Deleting a bay-window room (`bay_master`) or a window ID (`win_balcony_south`) on 3br-l-living-120sqm.json
  // MUST cascade-clean `curtain_master_bay` (whose `room` is `bedroom_master`, linked via `window_id: "win_master_bay"`)
  // and `curtain_balcony` (linked via `window_id: "win_balcony_south"`), while keeping `curtain_second_bedroom`!
  const tpl120 = JSON.parse(
    fs.readFileSync(path.join(skillSrcDir, 'assets/templates/3br-l-living-120sqm.json'), 'utf8')
  );
  assert.equal(tpl120.curtains.length, 3);
  const patched120 = applyFloorplanPatch(tpl120, {
    remove_rooms: ['bay_master'],
    remove_ids: ['win_balcony_south']
  });
  assert.deepEqual(
    patched120.curtains.map((c) => c.id),
    ['curtain_second_bedroom'],
    'Both window_id-linked curtains (curtain_master_bay & curtain_balcony) must be cascade-removed'
  );
  const val120 = validateFloorplanInput(patched120);
  assert.equal(val120.ok, true, JSON.stringify(val120.diagnostics));

  // 3. Atomic disk write guard: invalid patch MUST NOT corrupt or modify original floorplan.json
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-patch-atomic-'));
  try {
    const fpPath = path.join(tempDir, 'floorplan.json');
    const origBytes = JSON.stringify(basePlan, null, 2) + '\n';
    fs.writeFileSync(fpPath, origBytes, 'utf8');

    const badRes = patchFloorplanFile({
      inputPath: fpPath,
      patchJson: JSON.stringify({
        furniture: [{ preset: 'non_existent_spaceship_123', room: 'living' }]
      })
    });
    assert.equal(badRes.ok, false);
    assert.equal(fs.readFileSync(fpPath, 'utf8'), origBytes, 'Original floorplan.json must remain byte-for-byte untouched on failed patch');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('v1.2 detect-host-env.mjs bootstrap field & standalone /tmp zero-node_modules skill execution (open-preview XSS guard + clipboard copy & fallback)', () => {
  // 1. detect-host-env bootstrap matrix (Windows & macOS & headless Linux)
  const winEnv = detectHostEnvironment({
    platform: 'win32',
    arch: 'x64',
    nodeVersion: '18.19.0',
    gitAvailable: false,
    tools: { clip: true }
  });
  assert.equal(winEnv.bootstrap.git.available, false);
  assert.match(winEnv.bootstrap.git.fallbackZipUrl, /archive\/refs\/heads\/main\.zip$/);
  assert.equal(winEnv.bootstrap.node.meetsMinimum, false);
  assert.match(winEnv.bootstrap.node.installCommand, /winget install OpenJS\.NodeJS\.LTS/);
  assert.equal(winEnv.bootstrap.clipboard.tool, 'clip');
  assert.equal(winEnv.bootstrap.browserOpener.tool, 'rundll32.exe');

  // S1: Windows browser opener MUST invoke `rundll32.exe url.dll,FileProtocolHandler <htmlPath>` (zero cmd.exe `&` parsing!)
  const winExecCalls = [];
  const winLaunchRes = launchBrowserSafely('C:\\Users\\demo\\my&calc.preview.html', {
    platform: 'win32',
    env: {},
    execFileFn: (cmd, args) => {
      winExecCalls.push({ cmd, args });
      return { on() {}, unref() {} };
    }
  });
  assert.equal(winLaunchRes.opened, true);
  assert.equal(winExecCalls.length, 1);
  assert.equal(winExecCalls[0].cmd, 'rundll32.exe');
  assert.deepEqual(winExecCalls[0].args, [
    'url.dll,FileProtocolHandler',
    'C:\\Users\\demo\\my&calc.preview.html'
  ]);

  // S2: Windows `clip` / `clip.exe` payload encoding MUST prepend UTF-16LE BOM (0xFF, 0xFE) + UTF-16LE bytes
  // so Chinese characters never turn into GBK mojibake on Chinese Windows!
  const chinesePasteSample = 'type: "custom:ha-3d-home-card"\ntitle: "我的暖米白三维家 · 主卧通顶衣柜"\n';
  const winClipBuf = encodeClipboardInput(chinesePasteSample, 'C:\\Windows\\System32\\clip.exe');
  assert.equal(winClipBuf[0], 0xff);
  assert.equal(winClipBuf[1], 0xfe);
  assert.equal(winClipBuf.subarray(2).toString('utf16le'), chinesePasteSample);

  const macClipBuf = encodeClipboardInput(chinesePasteSample, 'pbcopy');
  assert.notEqual(macClipBuf[0], 0xff);
  assert.equal(macClipBuf.toString('utf8'), chinesePasteSample);

  const linuxHeadless = detectHostEnvironment({
    platform: 'linux',
    arch: 'arm64',
    nodeVersion: '22.4.0',
    gitAvailable: true,
    tools: { 'wl-copy': false, xclip: false, xsel: false, pbcopy: false, 'xdg-open': false }
  });
  assert.equal(linuxHeadless.bootstrap.node.meetsMinimum, true);
  assert.equal(linuxHeadless.bootstrap.clipboard.available, false);
  assert.equal(linuxHeadless.bootstrap.browserOpener.available, false);

  // 2. Copy ONLY `skills/ha-3d-floorplan/` to an isolated `/tmp` directory (ZERO node_modules)
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-v12-isolated-'));
  const isoSkill = path.join(tempRoot, 'ha-3d-floorplan');
  try {
    fs.cpSync(skillSrcDir, isoSkill, { recursive: true });
    assert.equal(fs.existsSync(path.join(tempRoot, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(isoSkill, 'node_modules')), false);

    // Also place a mock card JS containing a tricky `"</script><script>alert(9)</script>"` string literal to verify XSS escaping!
    const mockCardPath = path.join(tempRoot, 'ha-3d-home-card.js');
    fs.writeFileSync(
      mockCardPath,
      'const DANGEROUS_STR = "</script><script>window.__xssTriggered=true</script>"; export const ok = true;\n',
      'utf8'
    );

    const fpFile = path.join(tempRoot, 'home.json');
    fs.writeFileSync(
      fpFile,
      JSON.stringify({
        meta: { title: '测试房 </script><script>alert(1)</script>' },
        rooms: [
          { id: 'living', name: '客厅 <img src=x onerror=alert(2)>', type: 'living', rect: [0, 0, 4.2, 4.0] },
          { id: 'master', name: '主卧', type: 'bedroom', rect: [4.23, 0, 3.4, 3.6] }
        ],
        openings: [
          { type: 'door', room: 'living', wall: 'N', width: 1.0 },
          { type: 'door', between: ['master', 'living'], width: 0.9 },
          { type: 'window', room: 'living', wall: 'S', offset: 3.5, width: 1.6 }
        ],
        furniture: [
          { preset: 'sofa_3seat', room: 'living', against: 'W' }
        ],
        lights: [
          { room: 'living', kind: 'ceiling' }
        ]
      }),
      'utf8'
    );

    const outDir = path.join(tempRoot, 'build');
    // Run compile.mjs --auto-fix --open-preview --no-open in isolated temp dir
    execFileSync(
      process.execPath,
      [
        path.join(isoSkill, 'scripts/compile.mjs'),
        fpFile,
        '--out-dir',
        outDir,
        '--stem',
        'iso-v12',
        '--auto-fix',
        '--open-preview',
        '--no-open',
        '--card-js',
        mockCardPath
      ],
      { cwd: tempRoot, encoding: 'utf8' }
    );

    const previewHtmlPath = path.join(outDir, 'iso-v12.preview.html');
    assert.equal(fs.existsSync(previewHtmlPath), true);
    const previewHtml = fs.readFileSync(previewHtmlPath, 'utf8');
    // Must contain dual-view Chinese headers & base64 GLB & zero unescaped </script><script> breakout!
    assert.ok(previewHtml.includes('1. 核对平面房间与尺寸 (2D 蓝图)'));
    assert.ok(previewHtml.includes('2. 抢先体验 3D 暖米白遥控器（可点灯/切日落）'));
    assert.ok(previewHtml.includes('data:model/gltf-binary;base64,'));
    assert.equal(previewHtml.includes('</script><script>'), false, 'XSS </script><script> breakout must be escaped!');

    // Run patch-floorplan.mjs in isolated temp dir
    execFileSync(
      process.execPath,
      [
        path.join(isoSkill, 'scripts/patch-floorplan.mjs'),
        fpFile,
        '--patch-json',
        JSON.stringify({
          room_furniture: {
            master: [{ preset: 'wardrobe_full', against: 'E' }]
          }
        }),
        '--compile',
        '--auto-fix',
        '--out-dir',
        outDir,
        '--stem',
        'iso-v12',
        '--open-preview',
        '--no-open',
        '--card-js',
        mockCardPath
      ],
      { cwd: tempRoot, encoding: 'utf8' }
    );

    const report = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.equal(report.ok, true);
    const glbPath = path.join(outDir, report.artifacts.glb);
    assert.equal(fs.existsSync(glbPath), true);

    // Test pack-ha-deploy.mjs --copy-card-yaml:
    // Case A: Fake clipboard executable in temp PATH captures stdin without touching host's real clipboard!
    const fakeBinDir = path.join(tempRoot, 'fake-bin');
    fs.mkdirSync(fakeBinDir, { recursive: true });
    const clipDumpFile = path.join(tempRoot, 'clipboard-captured.txt');
    for (const toolName of ['pbcopy', 'wl-copy', 'xclip']) {
      const toolScript = path.join(fakeBinDir, toolName);
      fs.writeFileSync(
        toolScript,
        `#!/bin/sh\ncat > "${clipDumpFile}"\n`,
        { mode: 0o755 }
      );
    }

    const deployDirA = path.join(tempRoot, 'deploy-a');
    const packOutA = execFileSync(
      process.execPath,
      [
        path.join(isoSkill, 'scripts/pack-ha-deploy.mjs'),
        '--glb',
        glbPath,
        '--card-js',
        mockCardPath,
        '--title',
        '隔离测试家',
        '--out-dir',
        deployDirA,
        '--copy-card-yaml'
      ],
      {
        cwd: tempRoot,
        env: { ...process.env, PATH: `${fakeBinDir}${path.delimiter}${process.env.PATH || ''}` },
        encoding: 'utf8'
      }
    );

    if (process.platform !== 'win32') {
      assert.match(packOutA, /✅ 卡片配置已自动复制到剪贴板/);
      const capturedYaml = fs.readFileSync(clipDumpFile, 'utf8');
      const pasteYamlOnDisk = fs.readFileSync(path.join(deployDirA, 'lovelace-card-paste.yaml'), 'utf8');
      assert.equal(capturedYaml, pasteYamlOnDisk);
      assert.match(pasteYamlOnDisk, /^type: "custom:ha-3d-home-card"/);
    }

    const beginnerGuide = fs.readFileSync(
      path.join(deployDirA, '新手3步挂进HomeAssistant指南.md'),
      'utf8'
    );
    // Beginner guide must start in plain Chinese without leading with Lovelace / /config/www jargon
    const firstParagraph = beginnerGuide.split('---')[0];
    assert.equal(firstParagraph.includes('Lovelace'), false);
    assert.equal(firstParagraph.includes('/config/www'), false);
    assert.ok(beginnerGuide.includes('第 1 步') && beginnerGuide.includes('第 2 步') && beginnerGuide.includes('第 3 步'));
    assert.ok(beginnerGuide.includes('10 秒恢复原样'));

    // Also verify end-to-end subprocess pipe into a mock `clip.exe` preserves raw 0xFF 0xFE UTF-16LE BOM bytes!
    const fakeClipExe = path.join(fakeBinDir, 'clip.exe');
    const rawClipBinDump = path.join(tempRoot, 'clip-utf16le-raw.bin');
    fs.writeFileSync(fakeClipExe, `#!/bin/sh\ncat > "${rawClipBinDump}"\n`, { mode: 0o755 });
    const winPipeRes = tryCopyToClipboard('title: "中文剪贴板无乱码实测"\n', {
      candidates: [[fakeClipExe, []]]
    });
    if (process.platform !== 'win32') {
      assert.equal(winPipeRes.copied, true);
      const rawDumped = fs.readFileSync(rawClipBinDump);
      assert.equal(rawDumped[0], 0xff);
      assert.equal(rawDumped[1], 0xfe);
      assert.equal(rawDumped.subarray(2).toString('utf16le'), 'title: "中文剪贴板无乱码实测"\n');
    }

    // Case B: Simulate clipboard unavailable (empty PATH) -> MUST degrade gracefully with exit code 0!
    const emptyBinDir = path.join(tempRoot, 'empty-bin');
    fs.mkdirSync(emptyBinDir, { recursive: true });
    const deployDirB = path.join(tempRoot, 'deploy-b');
    const noClipRun = spawnSync(
      process.execPath,
      [
        path.join(isoSkill, 'scripts/pack-ha-deploy.mjs'),
        '--glb',
        glbPath,
        '--card-js',
        mockCardPath,
        '--out-dir',
        deployDirB,
        '--copy-card-yaml'
      ],
      {
        cwd: tempRoot,
        env: { ...process.env, PATH: emptyBinDir },
        encoding: 'utf8'
      }
    );
    assert.equal(noClipRun.status, 0, `Expected exit code 0 when clipboard unavailable, got stderr: ${noClipRun.stderr}`);
    if (process.platform !== 'win32') {
      assert.match(noClipRun.stdout, /lovelace-card-paste\.yaml/);
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('v1.2 programmatic packHaDeployBundle clipboard failure fallback returns exit-safe manifest on all platforms', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-noclip-prog-'));
  try {
    const compiled = compileFloorplan({
      inputPath: path.join(skillSrcDir, 'assets/templates/1br-compact.json'),
      outDir: path.join(tempDir, 'b'),
      stem: 'c1',
      writeFiles: true
    });
    const manifest = packHaDeployBundle({
      glbPath: compiled.report.paths.glb,
      outDir: path.join(tempDir, 'd'),
      copyCardYaml: true,
      clipboardOptions: {
        candidates: [['__nonexistent_clipboard_binary_ha3d__', []]]
      }
    });
    assert.equal(manifest.clipboard.attempted, true);
    assert.equal(manifest.clipboard.copied, false);
    assert.equal(fs.existsSync(manifest.files.lovelaceCardPasteYaml), true);
    assert.equal(fs.existsSync(manifest.files.beginnerGuideMd), true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
