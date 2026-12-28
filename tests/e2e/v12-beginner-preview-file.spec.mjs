import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const proofDir = path.join(repoRoot, '.tmp/v12-proof');

test.use({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2
});

test('v1.2 End-to-End Beginner & Domestic-AI Simulation: Shorthand + Auto-Fix -> Single-Room Patch -> file:// Offline 2D+3D Preview (0 errors, 4x 2x-Retina proof PNGs)', async ({
  page
}) => {
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err?.stack || err?.message || err));
  });

  // Ensure card single-file bundle exists for self-contained offline preview embedding
  const cardBundlePath = path.join(repoRoot, 'dist/ha-3d-home-card.js');
  if (!fs.existsSync(cardBundlePath)) {
    execFileSync('npm', ['run', 'build:card'], { cwd: repoRoot, stdio: 'inherit' });
  }

  fs.mkdirSync(proofDir, { recursive: true });
  const workDir = path.join(proofDir, 'workspace');
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  // 100% shorthand floorplan-simple.json with 2 typical weak-model minor flaws:
  //   Flaw #1: Secondary bedroom (`bedroom_second`) desk manually placed at y=0.25 (penetrating North exterior wall by ~0.18m!)
  //   Flaw #2: Balcony South window offset=3.1 + width=1.8 = 4.9m slightly exceeds 4.4m wall length!
  //   Plus all ceiling lights omit `position`, most furniture uses `against` omitting `x,y`, and dining table omits both `x,y` & `against`.
  const simpleFloorplan = {
    meta: { title: '纯新手三室两厅暖米白家（简写实测）' },
    rooms: [
      { id: 'living', name: '客厅', type: 'living', rect: [0, 2.8, 4.4, 4.4] },
      { id: 'dining', name: '餐厅', type: 'dining', rect: [0, 0, 4.4, 2.8] },
      { id: 'balcony', name: '南阳台', type: 'balcony', rect: [0, 7.2, 4.4, 1.4] },
      { id: 'kitchen', name: '北厨房', type: 'kitchen', rect: [-2.4, 0, 2.4, 2.8] },
      { id: 'bedroom_master', name: '主卧', type: 'bedroom', rect: [4.4, 3.4, 3.8, 4.0] },
      { id: 'bedroom_second', name: '次卧书房', type: 'bedroom', rect: [4.4, 0, 3.4, 3.4] },
      { id: 'bath', name: '卫生间', type: 'bath', rect: [-2.0, 2.8, 2.0, 2.4] }
    ],
    openings: [
      { type: 'door', room: 'dining', wall: 'N', align: 'left', width: 1.0 },
      { type: 'open', between: ['dining', 'living'] },
      { type: 'sliding', between: ['kitchen', 'dining'], width: 1.4 },
      { type: 'sliding', between: ['living', 'balcony'], width: 2.6 },
      { type: 'door', between: ['bath', 'living'], align: 'left', width: 0.8 },
      { type: 'door', between: ['bedroom_master', 'living'], align: 'left', width: 0.9 },
      { type: 'door', between: ['bedroom_second', 'dining'], align: 'right', width: 0.9 },
      // Flaw #2: window offset 3.1 + width 1.8 = 4.9m > 4.4m South balcony wall!
      { id: 'win_balcony_flawed', type: 'french_window', room: 'balcony', wall: 'S', offset: 3.1, width: 1.8 },
      { type: 'window', room: 'bedroom_master', wall: 'S', width: 2.0 },
      { type: 'window', room: 'bedroom_second', wall: 'N', width: 1.5 },
      { type: 'window', room: 'kitchen', wall: 'N', width: 1.2 }
    ],
    furniture: [
      { preset: 'sofa_l_shape', room: 'living', against: 'W', align: 'center' },
      { preset: 'coffee_table', room: 'living' },
      { preset: 'tv_wall_cabinet', room: 'living', against: 'E', align: 'right' },
      { preset: 'dining_table_4', room: 'dining' },
      { preset: 'sideboard_cabinet', room: 'dining', against: 'W', align: 'center' },
      { preset: 'kitchen_counter', room: 'kitchen', against: 'W' },
      { preset: 'fridge', room: 'kitchen', against: 'S', align: 'right' },
      { preset: 'washer_dryer_tower', room: 'balcony', against: 'W' },
      { preset: 'plant_potted', room: 'balcony', against: 'E' },
      { preset: 'vanity', room: 'bath', against: 'N', align: 'right' },
      { preset: 'toilet', room: 'bath', against: 'W', align: 'center' },
      { preset: 'shower_glass', room: 'bath', against: 'S', align: 'left' },
      // Initial master bedroom before user feedback patch
      { preset: 'bed_double', room: 'bedroom_master', against: 'N', align: 'center' },
      { preset: 'nightstand', room: 'bedroom_master', against: 'N', align: 'left', offset_m: 0.15 },
      // Flaw #1: Secondary bedroom desk manually placed at y=0.25 -> penetrates North exterior wall by 0.18m!
      { id: 'flawed_desk', preset: 'desk', room: 'bedroom_second', x: 6.1, y: 0.25, against: 'N' },
      { preset: 'bed_single', room: 'bedroom_second', against: 'E', align: 'right' }
    ],
    lights: [
      { room: 'living', kind: 'ceiling', name: '客厅吸顶主灯' },
      { room: 'living', kind: 'strip', name: '客厅回字灯带' },
      { room: 'dining', kind: 'ceiling', name: '餐厅吊灯' },
      { room: 'kitchen', kind: 'ceiling', name: '厨房平板灯' },
      { room: 'balcony', kind: 'ceiling', name: '阳台吸顶灯' },
      { room: 'bedroom_master', kind: 'ceiling', name: '主卧吸顶主灯' },
      { room: 'bedroom_second', kind: 'ceiling', name: '次卧主灯' },
      { room: 'bath', kind: 'ceiling', name: '卫浴平板灯' }
    ]
  };

  const fpPath = path.join(workDir, 'floorplan-simple.json');
  const buildDir = path.join(workDir, 'build');
  fs.writeFileSync(fpPath, JSON.stringify(simpleFloorplan, null, 2) + '\n', 'utf8');

  // Step 1: Compile with --auto-fix --open-preview --no-open
  const compileScript = path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/compile.mjs');
  execFileSync(
    process.execPath,
    [compileScript, fpPath, '--out-dir', buildDir, '--stem', 'beginner-home', '--auto-fix', '--open-preview', '--no-open'],
    { cwd: repoRoot, encoding: 'utf8' }
  );

  const reportStep1 = JSON.parse(fs.readFileSync(path.join(buildDir, 'report.json'), 'utf8'));
  expect(reportStep1.ok).toBe(true);
  expect(reportStep1.auto_fixes.length).toBeGreaterThanOrEqual(2);
  expect(reportStep1.auto_fixes.some((f) => f.code === 'FIX_FURNITURE_BOUNDS')).toBe(true);
  expect(reportStep1.auto_fixes.some((f) => f.code === 'FIX_OPENING_OFFSET')).toBe(true);

  // Step 2: Simulate beginner plain-Chinese feedback:
  // "主卧东墙加一排一门到顶衣柜，床头加盏落地灯" -> incremental patch via patch-floorplan.mjs!
  const patchScript = path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/patch-floorplan.mjs');
  const masterPatch = {
    room_furniture: {
      bedroom_master: [
        { preset: 'bed_double', against: 'N', align: 'center' },
        { preset: 'nightstand', against: 'N', align: 'left', offset_m: 0.08 },
        { preset: 'wardrobe_full', against: 'E', align: 'center' },
        { preset: 'ac_wall_unit', against: 'S', align: 'right' }
      ]
    },
    room_lights: {
      bedroom_master: [
        { kind: 'ceiling', name: '主卧吸顶主灯' },
        { kind: 'lamp', name: '主卧床头落地灯' }
      ]
    }
  };

  execFileSync(
    process.execPath,
    [
      patchScript,
      fpPath,
      '--patch-json',
      JSON.stringify(masterPatch),
      '--compile',
      '--auto-fix',
      '--out-dir',
      buildDir,
      '--stem',
      'beginner-home',
      '--open-preview',
      '--no-open'
    ],
    { cwd: repoRoot, encoding: 'utf8' }
  );

  const previewHtmlPath = path.join(buildDir, 'beginner-home.preview.html');
  expect(fs.existsSync(previewHtmlPath)).toBe(true);

  // Step 3: Open `<stem>.preview.html` directly via `file://` protocol in headless Chromium!
  const fileUrl = pathToFileURL(previewHtmlPath).href;
  expect(fileUrl.startsWith('file://')).toBe(true);

  await page.goto(fileUrl);

  // Shot 1: 2D Chinese Blueprint view inside offline preview HTML (verifying neat wall-snapped furniture & master wardrobe_full patch!)
  await expect(page.locator('[data-testid="tab-view-2d"]')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-testid="preview-2d-stage"] svg')).toBeVisible();
  await expect(page.locator('[data-testid="preview-2d-stage"]')).toContainText('通顶衣柜');
  await expect(page.locator('[data-testid="preview-2d-stage"]')).toContainText('主卧');
  await expect(page.locator('[data-testid="preview-room-summary"]')).toContainText('哪里尺寸、门窗或家具位置不对');

  const shot01 = path.join(proofDir, '01-preview-html-2d-blueprint.png');
  await page.screenshot({ path: shot01 });

  // Shot 2: Switch to Tab 2 ("2. 抢先体验 3D 暖米白遥控器（可点灯/切日落）") -> Default Top 3D Warm-Ivory Day View!
  await page.locator('[data-testid="tab-view-3d"]').click();
  await page.waitForFunction(() => {
    const card = document.getElementById('preview-card');
    const v = card?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 800 && !v.debug().rafPending);
  }, { timeout: 6000 });

  // Verify warm-ivory WebGL pixel render over file:// data-URI GLB (no black/white blank screen)
  const dayTopStats = await page.evaluate(() => {
    const card = document.getElementById('preview-card');
    const viewer = card.getViewer();
    const canvas = viewer.canvas;
    const probe = document.createElement('canvas');
    probe.width = 320;
    probe.height = 220;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(0, 0, 320, 220);
    ctx.drawImage(canvas, 0, 0, 320, 220);
    const data = ctx.getImageData(0, 0, 320, 220).data;
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0;
    const n = 320 * 220;
    for (let i = 0; i < data.length; i += 4) {
      sumR += data[i];
      sumG += data[i + 1];
      sumB += data[i + 2];
      sumLum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return {
      avgR: sumR / n,
      avgG: sumG / n,
      avgB: sumB / n,
      avgLum: sumLum / n,
      cam: viewer.getCameraMode(),
      rooms: viewer.debug().rooms
    };
  });
  expect(dayTopStats.cam).toBe('top');
  expect(dayTopStats.rooms).toBe(7);
  expect(dayTopStats.avgR).toBeGreaterThan(dayTopStats.avgG);
  expect(dayTopStats.avgG).toBeGreaterThan(dayTopStats.avgB);

  const shot02 = path.join(proofDir, '02-preview-html-3d-top-day.png');
  await page.screenshot({ path: shot02 });

  // Shot 3: Switch to 3D Axonometric Smart Exterior Cutaway view!
  const previewCard = page.locator('#preview-card');
  await previewCard.locator('[data-camera="axon"]').click();
  await page.waitForFunction(() => {
    const dbg = document.getElementById('preview-card')?.getViewer?.()?.debug();
    return Boolean(dbg && !dbg.rafPending && dbg.facades.some((f) => f.top <= 0.45));
  }, { timeout: 3000 });

  const shot03 = path.join(proofDir, '03-preview-html-3d-axon-cutaway.png');
  await page.screenshot({ path: shot03 });

  // Shot 4: Drag solar time slider to Night (22:00 = 1320 mins) & light up living + master bedroom (while keeping second bedroom off to verify room-isolated soft lighting!)
  const slider = page.locator('[data-testid="preview-solar-slider"]');
  await slider.fill('1320');
  await slider.dispatchEvent('input');
  // Turn all lights off first, then turn on living & master lights (ceiling + cove + bedside floor lamp!)
  await page.locator('[data-testid="preview-lights-all-off"]').click();
  await page.waitForTimeout(240);
  const nightAllOffLum = await page.evaluate(() => {
    const canvas = document.getElementById('preview-card').getViewer().canvas;
    const p = document.createElement('canvas');
    p.width = 240;
    p.height = 160;
    const c = p.getContext('2d', { willReadFrequently: true });
    c.drawImage(canvas, 0, 0, 240, 160);
    const d = c.getImageData(0, 0, 240, 160).data;
    let s = 0, cnt = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 180) {
        s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        cnt++;
      }
    }
    return s / Math.max(1, cnt);
  });

  // Turn on main living, dining, and master bedroom lights while toggling off secondary bedroom & kitchen
  // so Shot 4 clearly demonstrates both warm lit rooms AND 100% wall-isolated dark unlit rooms!
  await page.locator('[data-testid="preview-lights-all-on"]').click();
  await page.evaluate(() => {
    const card = document.getElementById('preview-card');
    for (const label of ['次卧主灯', '厨房平板灯']) {
      const tiles = [...card.shadowRoot.querySelectorAll('.device-tile')];
      const hit = tiles.find((t) => t.textContent.includes(label));
      hit?.querySelector('[data-action="toggle"]')?.click();
    }
  });
  await page.waitForTimeout(260);
  await page.waitForFunction(() => !document.getElementById('preview-card')?.getViewer?.()?.debug()?.rafPending);

  const nightLitLum = await page.evaluate(() => {
    const canvas = document.getElementById('preview-card').getViewer().canvas;
    const p = document.createElement('canvas');
    p.width = 240;
    p.height = 160;
    const c = p.getContext('2d', { willReadFrequently: true });
    c.drawImage(canvas, 0, 0, 240, 160);
    const d = c.getImageData(0, 0, 240, 160).data;
    let s = 0, cnt = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 180) {
        s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        cnt++;
      }
    }
    return s / Math.max(1, cnt);
  });
  expect(nightLitLum).toBeGreaterThan(nightAllOffLum + 10);

  const shot04 = path.join(proofDir, '04-preview-html-3d-night-lit.png');
  await page.screenshot({ path: shot04 });

  // Strict zero-error assertions on file:// preview HTML
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);

  for (const shot of [shot01, shot02, shot03, shot04]) {
    expect(fs.existsSync(shot)).toBe(true);
    expect(fs.statSync(shot).size).toBeGreaterThan(40_000);
  }
});
