import { test, expect } from '@playwright/test';

function collectErrors(page) {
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
  return { consoleErrors, pageErrors };
}

async function sampleCanvasStats(page) {
  return page.evaluate(() => {
    const card = document.getElementById('demo-card');
    const viewer = card?.getViewer?.();
    const canvas = viewer?.canvas || card?.shadowRoot?.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) {
      return null;
    }

    const w = 360;
    const h = 260;
    const probe = document.createElement('canvas');
    probe.width = w;
    probe.height = h;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(canvas, 0, 0, w, h);

    const data = ctx.getImageData(0, 0, w, h).data;
    const rawProbe = document.createElement('canvas');
    rawProbe.width = w;
    rawProbe.height = h;
    const rawCtx = rawProbe.getContext('2d', { willReadFrequently: true });
    rawCtx.drawImage(canvas, 0, 0, w, h);
    const rawData = rawCtx.getImageData(0, 0, w, h).data;

    let opaqueCount = 0;
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0;
    let pureWhite = 0, pureBlack = 0;

    for (let i = 0; i < rawData.length; i += 4) {
      if (rawData[i + 3] > 200) {
        opaqueCount++;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sumR += r;
        sumG += g;
        sumB += b;
        sumLum += lum;
        if (r >= 252 && g >= 252 && b >= 252) pureWhite++;
        if (r <= 4 && g <= 4 && b <= 4) pureBlack++;
      }
    }

    const total = w * h;
    const denom = Math.max(1, opaqueCount);
    return {
      opaqueRatio: opaqueCount / total,
      avgR: sumR / denom,
      avgG: sumG / denom,
      avgB: sumB / denom,
      avgLum: sumLum / denom,
      pureWhiteRatio: pureWhite / denom,
      pureBlackRatio: pureBlack / denom,
      debug: viewer?.debug?.() || null
    };
  });
}

async function sampleRoomRegionLum(page, roomId) {
  return page.evaluate((targetRoomId) => {
    const card = document.getElementById('demo-card');
    const viewer = card.getViewer();
    const canvas = viewer.canvas;
    const rect = canvas.getBoundingClientRect();

    const pin = card.shadowRoot.querySelector(`.room-pin[data-room-id="${targetRoomId}"]`);
    if (!pin) return null;

    const cx = Number.parseFloat(pin.style.left);
    const cy = Number.parseFloat(pin.style.top);
    const probe = document.createElement('canvas');
    probe.width = Math.round(rect.width);
    probe.height = Math.round(rect.height);
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, probe.width, probe.height);

    const r = 22;
    const x0 = Math.max(0, Math.round(cx - r));
    const y0 = Math.max(0, Math.round(cy - r));
    const img = ctx.getImageData(x0, y0, r * 2, r * 2).data;
    let sum = 0;
    let cnt = 0;
    for (let i = 0; i < img.length; i += 4) {
      if (img[i + 3] > 180) {
        sum += 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : null;
  }, roomId);
}

test('Desktop & Mobile portrait (<3s default TOP render, 0 console/page errors, warm-beige WebGL pixels, noon->night transition, room lamp isolation)', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);

  const t0 = Date.now();
  await page.goto('/');
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
  }, { timeout: 3000 });
  const desktopPaintMs = Date.now() - t0;
  expect(desktopPaintMs).toBeLessThan(3000);

  // Default camera must start in clean high-angle 'top' plan view!
  const initialCam = await page.evaluate(() => document.getElementById('demo-card').getViewer().getCameraMode());
  expect(initialCam).toBe('top');

  await page.waitForFunction(
    () => document.getElementById('demo-card')?.getViewer?.()?.debug()?.rafPending === false,
    { timeout: 2000 }
  );
  const framesAtRest = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().totalFramesRendered);
  await page.waitForTimeout(120);
  const framesAfterIdle = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().totalFramesRendered);
  expect(framesAfterIdle).toBe(framesAtRest);

  const noonStats = await sampleCanvasStats(page);
  expect(noonStats).not.toBeNull();
  expect(noonStats.opaqueRatio).toBeGreaterThan(0.25);
  expect(noonStats.pureWhiteRatio).toBeLessThan(0.15);
  expect(noonStats.pureBlackRatio).toBeLessThan(0.05);
  expect(noonStats.avgR).toBeGreaterThan(noonStats.avgG);
  expect(noonStats.avgG).toBeGreaterThan(noonStats.avgB);
  expect(noonStats.debug.rafPending).toBe(false);

  // Turn off the 2 initially lit living room lights to compare pure solar noon (12:00) vs deep night (22:00)
  await page.evaluate(() => {
    window.__ha3dDemo.setMinutesOfDay(720);
  });
  const card = page.locator('#demo-card');
  await card.locator('[data-entity-id="light.demo_living_ceiling"] [data-action="toggle"]').click();
  await card.locator('[data-entity-id="light.demo_living_cove"] [data-action="toggle"]').click();
  await page.waitForTimeout(260);

  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('0/9 盏亮');
  const pureNoonStats = await sampleCanvasStats(page);

  await page.evaluate(() => {
    window.__ha3dDemo.setMinutesOfDay(1320); // 22:00 Deep Night
  });
  await page.waitForTimeout(100);
  const nightOffStats = await sampleCanvasStats(page);

  expect(nightOffStats.avgLum).toBeLessThan(pureNoonStats.avgLum - 12);
  expect(nightOffStats.avgLum).toBeGreaterThan(55);

  // Turn ON Master Bedroom main lamp -> verify master room pixel brightness rises & north bedroom behind wall stays isolated!
  const masterBefore = await sampleRoomRegionLum(page, 'bedroom_master');
  const northBefore = await sampleRoomRegionLum(page, 'bedroom_north');

  await card.locator('[data-entity-id="light.demo_master_ceiling"] [data-action="toggle"]').click();
  await page.waitForTimeout(260);

  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/9 盏亮');
  const masterAfter = await sampleRoomRegionLum(page, 'bedroom_master');
  const northAfter = await sampleRoomRegionLum(page, 'bedroom_north');

  expect(masterAfter).toBeGreaterThan(masterBefore + 14);
  expect(Math.abs(northAfter - northBefore)).toBeLessThan(1.5);

  // Mobile portrait (390x844) reload & < 3s render check
  await page.setViewportSize({ width: 390, height: 844 });
  const tm0 = Date.now();
  await page.reload();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1);
  }, { timeout: 3000 });
  expect(Date.now() - tm0).toBeLessThan(3000);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('v1.1 Smart Exterior Cutaway (_FACADE uFacadeTop), Locked Stage Height, 3D Env Layer, Fullscreen & 0-Overlap Circular Hotspots', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // 1. Verify stage height stays strictly locked when expanding/collapsing indoor-outdoor env breakdown
  const stageBefore = await card.locator('[data-testid="stage-wrap"]').boundingBox();
  const envCardBox = await card.locator('[data-testid="env-split-card"]').boundingBox();
  expect(envCardBox.height).toBeGreaterThan(56);
  await expect(card.locator('[data-testid="env-indoor-pane"]')).toBeVisible();
  await expect(card.locator('[data-testid="env-outdoor-pane"]')).toBeVisible();
  await card.locator('[data-testid="env-split-card"]').click();
  await expect(card.locator('[data-testid="env-room-breakdown"]')).toBeVisible();
  const stageAfterEnv = await card.locator('[data-testid="stage-wrap"]').boundingBox();
  expect(stageAfterEnv.height).toBe(stageBefore.height);

  // 2. Toggle 3D Temperature/Humidity Layer on hotspots
  await expect(card.locator('[data-testid^="hotspot-env-"]')).toHaveCount(0);
  await card.locator('[data-testid="toggle-env-layer"]').click();
  expect(await card.locator('[data-testid^="hotspot-env-"]').count()).toBeGreaterThan(0);
  await card.locator('[data-testid="toggle-env-layer"]').click();

  // 3. In TOP view, all facades stay at full wall height (> 2.7m)
  const topFacades = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().facades);
  expect(topFacades.length).toBeGreaterThanOrEqual(4);
  expect(topFacades.every((f) => f.top > 2.7)).toBe(true);

  // 4. Switch to AXON 3D rotation -> foreground South/West facades automatically lower to 0.42m while North/East stay 2.82m!
  await card.locator('[data-camera="axon"]').click();
  await page.waitForFunction(() => {
    const dbg = document.getElementById('demo-card')?.getViewer?.()?.debug();
    return dbg && dbg.rafPending === false && dbg.facades.some((f) => f.top <= 0.45);
  }, { timeout: 2500 });

  const axonFacades = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().facades);
  const loweredSouthWest = axonFacades.filter((f) => f.top <= 0.45);
  const fullNorthEast = axonFacades.filter((f) => f.top > 2.7);
  expect(loweredSouthWest.length).toBeGreaterThanOrEqual(2);
  expect(fullNorthEast.length).toBeGreaterThanOrEqual(2);

  // 5. Assert ZERO overlap among circular room hotspots (every pair >= 38px center distance)
  const hotspotOverlapCount = await page.evaluate(() => {
    const pins = [...document.getElementById('demo-card').shadowRoot.querySelectorAll('.room-hotspot')];
    const pts = pins.map((p) => ({
      id: p.dataset.roomId,
      x: Number.parseFloat(p.style.left),
      y: Number.parseFloat(p.style.top)
    }));
    let overlaps = 0;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < 38) overlaps++;
      }
    }
    return overlaps;
  });
  expect(hotspotOverlapCount).toBe(0);

  // 6. Fullscreen 3D toggle expands stage to full viewport and exits cleanly
  await card.locator('[data-testid="toggle-fullscreen-3d"]').click();
  const fsBox = await card.locator('[data-testid="stage-wrap"]').boundingBox();
  expect(fsBox.width).toBeGreaterThan(1350);
  await card.locator('[data-testid="toggle-fullscreen-3d"]').click();
  const restoredBox = await card.locator('[data-testid="stage-wrap"]').boundingBox();
  expect(restoredBox.height).toBe(stageBefore.height);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('v1.1 3-Tab Keep-Alive (10x rapid switching: 0 hidden rAF, 0 secondary .glb fetches, 0 blank screen) & On-Demand Energy Auto-Hide', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  let glbRequestsAfterBoot = 0;
  let booted = false;
  page.on('request', (req) => {
    if (booted && req.url().includes('.glb')) {
      glbRequestsAfterBoot++;
    }
  });

  await page.goto('/');
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && !v.debug().rafPending);
  });
  booted = true;

  const card = page.locator('#demo-card');
  const desktopNav = card.locator('[data-testid="desktop-tab-nav"]');

  // Sunny 3BR has energy configured -> 3 tabs visible
  await expect(desktopNav.locator('[data-main-tab]')).toHaveCount(3);

  // Switch Overview -> Devices -> Energy -> Overview 10 consecutive times!
  for (let i = 0; i < 10; i++) {
    await desktopNav.locator('[data-main-tab="devices"]').click();
    if (i === 0 || i === 9) {
      const hiddenDbg = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug());
      expect(hiddenDbg.active).toBe(false);
      expect(hiddenDbg.rafPending).toBe(false);
      await page.waitForTimeout(45);
      const afterWaitFrames = await page.evaluate(() => document.getElementById('demo-card').getViewer().debug().totalFramesRendered);
      expect(afterWaitFrames).toBe(hiddenDbg.totalFramesRendered);
    }

    await desktopNav.locator('[data-main-tab="energy"]').click();
    if (i === 0) {
      await expect(card.locator('[data-testid="energy-kpi-power"]')).toContainText('1185 W');
      await expect(card.locator('[data-testid="energy-14d-demo-badge"]')).toHaveText('演示示例数据');
      await expect(card.locator('[data-testid="energy-14d-svg"]')).toBeVisible();
      await expect(card.locator('[data-testid="energy-device-ranking"]')).toBeVisible();

      // Top '今日累计用电' KPI card cost MUST match 14-day chart header '今日' cost identically, and X-axis tick indices spacing >= 2
      const energyParity = await page.evaluate(() => {
        const sr = document.getElementById('demo-card').shadowRoot;
        const kpiText = sr.querySelector('[data-testid="energy-kpi-today"]')?.textContent || '';
        const dayText = sr.querySelector('[data-testid="energy-day-readout"]')?.textContent || '';
        const kpiCost = kpiText.match(/¥(\d+\.\d{2})/)?.[1] || null;
        const dayCost = dayText.match(/¥(\d+\.\d{2})/)?.[1] || null;
        const tickIndices = [...sr.querySelectorAll('[data-testid="energy-x-tick"]')].map((n) =>
          Number.parseInt(n.getAttribute('data-tick-index'), 10)
        );
        let minGap = Infinity;
        for (let k = 1; k < tickIndices.length; k++) {
          minGap = Math.min(minGap, tickIndices[k] - tickIndices[k - 1]);
        }
        return { kpiCost, dayCost, tickIndices, minGap };
      });
      expect(energyParity.kpiCost).toBe('6.31');
      expect(energyParity.dayCost).toBe(energyParity.kpiCost);
      expect(energyParity.minGap).toBeGreaterThanOrEqual(2);
    }

    await desktopNav.locator('[data-main-tab="overview"]').click();
  }

  expect(glbRequestsAfterBoot).toBe(0);
  const afterLoopStats = await sampleCanvasStats(page);
  expect(afterLoopStats.opaqueRatio).toBeGreaterThan(0.25);
  expect(afterLoopStats.debug.active).toBe(true);

  // Switch to Minimal 2BR (no energy configured) -> Energy tab MUST auto-hide (only 2 tabs)!
  await page.locator('[data-preset="minimal2br"]').click();
  await page.waitForFunction(() => document.getElementById('demo-card')?.getViewer?.()?.debug()?.rooms === 5);
  await expect(desktopNav.locator('[data-main-tab]')).toHaveCount(2);
  await expect(desktopNav.locator('[data-main-tab="energy"]')).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('v1.1 Devices Tab (ZERO search input, sticky room toggle & clear-on-reclick, drawer Control/History SVG/Settings localStorage, slider swipe guard, 5 scenes & health bar)', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // 1. Health alert bar appears on demand when fallback/offline exists, and jumps straight to Devices -> Offline filter!
  await expect(card.locator('[data-testid="health-alert-bar"]')).toBeHidden();
  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await expect(card.locator('[data-testid="health-alert-bar"]')).toBeVisible();
  await expect(card.locator('[data-testid="health-alert-bar"]')).toContainText('1 路仅墙控');
  await card.locator('[data-testid="health-alert-bar"]').click();

  // Now on Devices tab with 'offline' status filter active!
  await expect(card.locator('[data-tab-panel="devices"]')).toBeVisible();
  await expect(card.locator('[data-status-filter="offline"]')).toHaveAttribute('aria-pressed', 'true');

  // Restore online & switch status filter back to 'all'
  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await card.locator('[data-status-filter="all"]').click();

  // 2. Assert ZERO text/search input boxes inside Devices tab!
  const searchInputsCount = await card.locator('[data-tab-panel="devices"] input[type="search"], [data-tab-panel="devices"] input[type="text"]').count();
  expect(searchInputsCount).toBe(0);

  // 3. Sticky room chip: click 'living' to filter, click 'living' AGAIN to clear back to 'all'!
  const livingRoomChip = card.locator('[data-dev-room="living"]');
  await livingRoomChip.click();
  await expect(livingRoomChip).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('[data-room-group]')).toHaveCount(1);

  await livingRoomChip.click();
  await expect(card.locator('[data-dev-room="all"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await card.locator('[data-room-group]').count()).toBeGreaterThan(2);

  // 4. Filter to 'lit' (亮灯), open right full-height detail drawer on living ceiling lamp
  await card.locator('[data-status-filter="lit"]').click();
  await card.locator('[data-dev-entity="light.demo_living_ceiling"] [data-action="open-detail"]').click();

  const drawer = card.locator('[data-testid="slide-detail-drawer"]');
  await expect(drawer).toBeVisible();

  // Dragging range slider to the right MUST NOT accidentally trigger swipe-right dismiss!
  const drawerSlider = drawer.locator('[data-slider="brightness"]');
  const sliderBox = await drawerSlider.boundingBox();
  await page.mouse.move(sliderBox.x + 15, sliderBox.y + sliderBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(sliderBox.x + 140, sliderBox.y + sliderBox.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(drawer).toBeVisible();

  // Switch to History sub-tab -> assert Demo sample badge, SVG trend path & binary timeline render cleanly
  await drawer.locator('[data-drawer-tab="history"]').click();
  await expect(drawer.locator('[data-testid="drawer-history-demo-badge"]')).toHaveText('演示示例数据');
  await expect(drawer.locator('[data-testid="drawer-history-svg"] path.chart-line-stroke')).toBeVisible();
  await expect(drawer.locator('[data-testid="drawer-history-timeline"]')).toBeVisible();
  await drawer.locator('[data-history-hours="72"]').click();
  await expect(drawer.locator('[data-testid="drawer-history-svg"]')).toBeVisible();

  // Switch to Settings sub-tab -> toggle localStorage favorite
  await drawer.locator('[data-drawer-tab="settings"]').click();
  await drawer.locator('[data-testid="drawer-favorite-toggle"]').click();
  const storedFavs = await page.evaluate(() => localStorage.getItem('ha3d:favorites'));
  expect(storedFavs).toContain('light.demo_living_ceiling');

  // Close drawer -> verify 'lit' status filter is 100% preserved!
  await drawer.locator('[data-testid="drawer-close-btn"]').click();
  await expect(drawer).toBeHidden();
  await expect(card.locator('[data-status-filter="lit"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(card.locator('[data-status-filter="favorite"]')).toContainText('收藏 1');

  // Verify Real HA History mode in browser Shadow DOM: climate current_temperature (24.5°C, never 100°C) + honest empty fallback
  await card.locator('[data-status-filter="all"]').click();
  const realHaCheck = await page.evaluate(async () => {
    const cardEl = document.getElementById('demo-card');
    let apiCalls = 0;
    let shouldFail = false;
    const baseHass = cardEl._hass;
    cardEl.hass = {
      ...baseHass,
      __isDemoMock: false,
      callApi: async (_method, path) => {
        apiCalls++;
        if (shouldFail) throw new Error('Recorder disabled');
        return [
          [
            { state: 'off', last_changed: '2026-05-15T04:00:00Z', attributes: { current_temperature: 25.8 } },
            { state: 'cool', last_changed: '2026-05-15T08:00:00Z', attributes: { current_temperature: 24.5 } }
          ]
        ];
      }
    };

    cardEl.shadowRoot
      .querySelector('[data-dev-entity="climate.demo_living_ac"] [data-action="open-detail"]')
      .click();
    cardEl.shadowRoot.querySelector('[data-drawer-tab="history"]').click();
    const callsImmediatelyOnTabEnter = apiCalls;
    await new Promise((r) => setTimeout(r, 30));
    const curText = cardEl.shadowRoot.querySelector('[data-testid="drawer-history-current"]')?.textContent;
    const hasDemoBadge = Boolean(
      cardEl.shadowRoot.querySelector('[data-testid="drawer-history-demo-badge"]')
    );

    shouldFail = true;
    cardEl.shadowRoot.querySelector('[data-history-hours="6"]').click();
    await new Promise((r) => setTimeout(r, 30));
    const emptyText = cardEl.shadowRoot.querySelector('[data-testid="drawer-history-empty"]')?.textContent || '';
    const svgOnError = Boolean(cardEl.shadowRoot.querySelector('[data-testid="drawer-history-svg"]'));

    cardEl.shadowRoot.querySelector('[data-testid="drawer-close-btn"]').click();
    cardEl.hass = baseHass;
    return { callsImmediatelyOnTabEnter, curText, hasDemoBadge, emptyText, svgOnError };
  });
  expect(realHaCheck.callsImmediatelyOnTabEnter).toBe(1);
  expect(realHaCheck.curText).toBe('24.5°C');
  expect(realHaCheck.hasDemoBadge).toBe(false);
  expect(realHaCheck.emptyText).toContain('暂无历史记录');
  expect(realHaCheck.svgOnError).toBe(false);

  // 5. Return to Overview tab -> verify bindings.scenes mutual exclusion + built-in 5 pragmatic scenes confirmation drawer
  await card.locator('[data-testid="desktop-tab-nav"] [data-main-tab="overview"]').click();
  await expect(card.locator('[data-testid="pragmatic-scenes-row"] [data-scene-id]')).toHaveCount(5);

  // First test custom mapped HA scene.* mutual exclusion: MUST ONLY call scene.turn_on without turning off built-in lights!
  const customSceneCalls = await page.evaluate(async () => {
    const cardEl = document.getElementById('demo-card');
    const calls = [];
    const origConfig = cardEl._config;
    const origHass = cardEl._hass;
    cardEl.setConfig({
      ...origConfig,
      bindings: {
        ...origConfig.bindings,
        scenes: { lights_off: 'scene.demo_custom_night_off' }
      }
    });
    cardEl.hass = {
      ...origHass,
      callService: async (domain, service, data) => {
        calls.push({ domain, service, data });
      }
    };
    cardEl.shadowRoot.querySelector('[data-scene-id="lights_off"]').click();
    cardEl.shadowRoot.querySelector('[data-testid="scene-confirm-exec-btn"]').click();
    await new Promise((r) => setTimeout(r, 80));
    cardEl.shadowRoot.querySelector('[data-testid="drawer-close-btn"]').click();
    cardEl.setConfig(origConfig);
    cardEl.hass = origHass;
    return calls;
  });
  expect(customSceneCalls).toEqual([
    { domain: 'scene', service: 'turn_on', data: { entity_id: 'scene.demo_custom_night_off' } }
  ]);

  // Now verify default built-in lights_off pragmatic scene turns off all lit lamps
  await card.locator('[data-scene-id="lights_off"]').click();
  await expect(card.locator('[data-testid="scene-confirm-panel"]')).toBeVisible();
  await card.locator('[data-testid="scene-confirm-exec-btn"]').click();
  await expect(card.locator('[data-testid="scene-exec-feedback"]')).toContainText('已执行');
  await card.locator('[data-testid="drawer-close-btn"]').click();
  await page.waitForTimeout(150);
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('0/9 盏亮');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('v1.1 All 6 Themes Photometric Invariant (Noon > Night & Lit Room > Unlit Room) + Desktop 1440 & Mobile 390 Zero-Truncation & Floating Bottom Nav', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  // Assert zero horizontal text clipping on desktop 1440x900 top bar pills & nav buttons
  const desktopClipped = await page.evaluate(() => {
    const sr = document.getElementById('demo-card').shadowRoot;
    const els = [...sr.querySelectorAll('.top-header .pill, .top-header .nav-tab-btn')];
    return els
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.textContent}:${e.scrollWidth}>${e.clientWidth}`);
  });
  expect(desktopClipped).toEqual([]);

  // Turn off initial living lights so we test pure solar noon vs night across all 6 themes
  await card.locator('[data-entity-id="light.demo_living_ceiling"] [data-action="toggle"]').click();
  await card.locator('[data-entity-id="light.demo_living_cove"] [data-action="toggle"]').click();
  await page.waitForTimeout(240);

  const themes = ['warm-ivory', 'midnight-gold', 'dusk-aurora', 'mint-fresh', 'obsidian-pro', 'glass-minimal'];
  for (const themeId of themes) {
    await page.evaluate((tid) => {
      window.__ha3dDemo.setTheme(tid);
      window.__ha3dDemo.setEntityState('light.demo_master_ceiling', { state: 'off' });
      window.__ha3dDemo.setMinutesOfDay(720); // 12:00 Noon
    }, themeId);
    await page.waitForTimeout(60);
    const noon = await sampleCanvasStats(page);

    await page.evaluate(() => {
      window.__ha3dDemo.setMinutesOfDay(1320); // 22:00 Night (all lamps off)
    });
    await page.waitForTimeout(60);
    const nightOff = await sampleCanvasStats(page);
    expect(noon.avgLum).toBeGreaterThan(nightOff.avgLum + 8);

    // Turn on Master Bedroom lamp at night -> lit room > unlit north room
    await page.evaluate(() => {
      window.__ha3dDemo.setEntityState('light.demo_master_ceiling', {
        state: 'on',
        attributes: { brightness: 245 }
      });
    });
    await page.waitForTimeout(230);
    const litMaster = await sampleRoomRegionLum(page, 'bedroom_master');
    const unlitNorth = await sampleRoomRegionLum(page, 'bedroom_north');
    expect(litMaster).toBeGreaterThan(unlitNorth + 10);
  }

  // Mobile portrait 390x844: verify floating bottom tab bar & ZERO horizontal text truncation
  await page.evaluate(() => window.__ha3dDemo.setTheme('warm-ivory'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(120);

  const mobileNavBox = await card.locator('[data-testid="mobile-bottom-nav"]').boundingBox();
  expect(mobileNavBox).not.toBeNull();
  expect(mobileNavBox.y).toBeGreaterThan(740);
  await expect(card.locator('[data-testid="desktop-tab-nav"]')).toBeHidden();

  const mobileClipped = await page.evaluate(() => {
    const sr = document.getElementById('demo-card').shadowRoot;
    const els = [...sr.querySelectorAll('.top-header .pill, .mobile-bottom-nav .mobile-nav-btn')];
    return els
      .filter((e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.textContent}:${e.scrollWidth}>${e.clientWidth}`);
  });
  expect(mobileClipped).toEqual([]);

  // Assert stage bottom toolbar stays strictly single-row on 390px narrow mobile (left & right clusters share the exact same Y)
  const stageBarSingleRow = await page.evaluate(() => {
    const sr = document.getElementById('demo-card').shadowRoot;
    const clusters = [...sr.querySelectorAll('.stage-controls .ctrl-cluster')];
    if (clusters.length < 2) return false;
    const r0 = clusters[0].getBoundingClientRect();
    const r1 = clusters[1].getBoundingClientRect();
    return Math.abs(r0.top - r1.top) <= 2 && r0.right <= r1.left;
  });
  expect(stageBarSingleRow).toBe(true);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Drawer controls (brightness, climate temp, curtain pleats), 5x rapid click debounce, and Minimal 2BR adaptive subtraction', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  const diningToggle = card.locator('[data-entity-id="light.demo_dining_pendant"] [data-action="toggle"]');
  await expect(diningToggle).toHaveText('已关闭');
  for (let i = 0; i < 5; i++) {
    await diningToggle.click({ delay: 10 });
  }
  await page.waitForTimeout(320);

  await expect(diningToggle).toHaveText('已开启');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('3/9 盏亮');
  const diningPower = await page.evaluate(() => {
    const dbg = document.getElementById('demo-card').getViewer().debug();
    return dbg.lights.find((l) => l.id === 'light_dining_pendant')?.power ?? 0;
  });
  expect(diningPower).toBeGreaterThan(10);

  const briSlider = card.locator('[data-entity-id="light.demo_living_ceiling"] [data-slider="brightness"]');
  await briSlider.fill('40');
  await briSlider.dispatchEvent('input');
  await page.waitForTimeout(150);
  await expect(card.locator('[data-entity-id="light.demo_living_ceiling"]')).toContainText('40%');

  const acTile = card.locator('[data-entity-id="climate.demo_living_ac"]');
  await expect(acTile).toContainText('25.0°C');
  await acTile.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(150);
  await expect(acTile).toContainText('25.5°C');

  const curtainSlider = card.locator('[data-entity-id="cover.demo_living_curtain"] [data-slider="position"]');
  await curtainSlider.fill('10');
  await curtainSlider.dispatchEvent('input');
  await page.waitForTimeout(260);
  await expect(card.locator('[data-entity-id="cover.demo_living_curtain"]')).toContainText('开启 10%');

  await page.locator('[data-preset="minimal2br"]').click();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return v && v.debug().rooms === 5 && v.debug().totalFramesRendered >= 1;
  });

  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/2 盏亮');
  await expect(card.locator('[data-testid="pill-env"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="env-split-card"]')).toBeHidden();
  await expect(card.locator('[data-testid="pill-climate"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="pill-curtain"]')).toHaveCount(0);
  await expect(card.locator('[data-device-kind="cover"]')).toHaveCount(0);

  // Minimal 68㎡ 2-light 0-climate preset: quick scenes MUST include 灯光全开 / 灯光全关 and MUST NOT include 空调全关!
  const scenesRow = card.locator('[data-testid="pragmatic-scenes-row"]');
  await expect(scenesRow.locator('[data-scene-id="lights_on"]')).toHaveText('灯光全开');
  await expect(scenesRow.locator('[data-scene-id="lights_off"]')).toHaveText('灯光全关');
  await expect(scenesRow.locator('[data-scene-id="ac_off"]')).toHaveCount(0);

  const shadowText = await page.evaluate(() => document.getElementById('demo-card').shadowRoot.textContent);
  expect(shadowText).not.toContain('--°C');
  expect(shadowText).not.toContain('空调全关');
  expect(shadowText.toLowerCase()).not.toContain('unavailable');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Resilience: WEBGL_lose_context recovery, WebSocket disconnect banner, metadata-free external .glb & broken config fallback, standalone dist bundle', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  await page.evaluate(() => window.__ha3dDemo.setWsConnected(false));
  await expect(card.locator('[data-testid="ws-reconnect-banner"]')).toBeVisible();
  await page.evaluate(() => window.__ha3dDemo.setWsConnected(true));
  await expect(card.locator('[data-testid="ws-reconnect-banner"]')).toBeHidden();

  const restoredStats = await page.evaluate(async () => {
    const viewer = document.getElementById('demo-card').getViewer();
    const ctrl = viewer.simulateContextLoss();
    if (!ctrl) return { skipped: true };
    await new Promise((r) => setTimeout(r, 80));
    const lostDuring = viewer.debug().contextLost;
    ctrl.restore();
    await new Promise((r) => setTimeout(r, 180));
    return {
      skipped: false,
      lostDuring,
      lostAfter: viewer.debug().contextLost
    };
  });
  if (!restoredStats.skipped) {
    expect(restoredStats.lostDuring).toBe(true);
    expect(restoredStats.lostAfter).toBe(false);
    const afterRestoreCanvas = await sampleCanvasStats(page);
    expect(afterRestoreCanvas.opaqueRatio).toBeGreaterThan(0.2);
  }

  const sidecarReloaded = await page.evaluate(async () => {
    const cardEl = document.getElementById('demo-card');
    const prevViewer = cardEl.getViewer();
    const baseMeta = prevViewer.metadata;
    const prevModelUrl = cardEl._config.model_url;
    cardEl.setConfig({
      ...cardEl._config,
      model_url: prevModelUrl,
      sidecar_metadata: {
        ...baseMeta,
        cutHeight: 2.15
      }
    });
    for (let i = 0; i < 40; i++) {
      const cur = cardEl.getViewer();
      if (cur && cur !== prevViewer && cur.metadata?.cutHeight === 2.15 && cur.debug().totalFramesRendered >= 1) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    return false;
  });
  expect(sidecarReloaded).toBe(true);

  await page.evaluate(() => window.__ha3dDemo.loadExternalRawGlb());
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.isDegraded());
  });
  const notice = card.locator('[data-testid="degraded-notice"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('标准暖色预览模式');
  const degradedCanvas = await sampleCanvasStats(page);
  expect(degradedCanvas.opaqueRatio).toBeGreaterThan(0.15);

  await page.evaluate(() => window.__ha3dDemo.loadBrokenConfig(null));
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('卡片配置格式无效');

  const standaloneOk = await page.evaluate(async () => {
    const mod = await import('/ha-3d-home-card.js');
    return (
      typeof mod.Ha3dHomeCard === 'function' &&
      Array.isArray(window.customCards) &&
      window.customCards.some((c) => c.type === 'ha-3d-home-card')
    );
  });
  expect(standaloneOk).toBe(true);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Real-world device edge cases: wall-switch fallback anti-freeze, dynamic 0.5°C vs 1°C AC step & off-disable, cover stop_cover & honest position', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  await page.goto('/');
  await page.waitForFunction(() => Boolean(document.getElementById('demo-card')?.getViewer?.()));

  const card = page.locator('#demo-card');

  const coveTile = card.locator('[data-entity-id="light.demo_living_cove"]');
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(1);

  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toBeVisible();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toContainText('仅确认供电');
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(0);
  await expect(coveTile.locator('[data-action="toggle"]')).toBeEnabled();
  await expect(coveTile.locator('[data-action="toggle"]')).toHaveText('墙控已断电');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('1/9 盏亮');

  await coveTile.locator('[data-action="toggle"]').click();
  await page.waitForTimeout(180);
  await expect(coveTile.locator('[data-action="toggle"]')).toHaveText('墙控供电中');
  await expect(card.locator('[data-testid="pill-lights"]')).toContainText('2/9 盏亮');

  await page.locator('[data-testid="toggle-cove-fallback"]').click();
  await expect(coveTile.locator('[data-testid="fallback-badge"]')).toHaveCount(0);
  await expect(coveTile.locator('[data-slider="brightness"]')).toHaveCount(1);

  const livingAc = card.locator('[data-entity-id="climate.demo_living_ac"]');
  const masterAc = card.locator('[data-entity-id="climate.demo_master_ac"]');

  await expect(livingAc).toContainText('25.0°C');
  await livingAc.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(140);
  await expect(livingAc).toContainText('25.5°C');

  await livingAc.locator('[data-hvac-mode="off"]').click();
  await page.waitForTimeout(140);
  await expect(livingAc.locator('[data-action="temp-up"]')).toBeDisabled();
  await expect(livingAc.locator('[data-action="temp-down"]')).toBeDisabled();

  await expect(masterAc.locator('[data-action="temp-up"]')).toBeDisabled();
  await masterAc.locator('[data-hvac-mode="cool"]').click();
  await page.waitForTimeout(140);
  await expect(masterAc.locator('[data-action="temp-up"]')).toBeEnabled();
  await masterAc.locator('[data-action="temp-up"]').click();
  await page.waitForTimeout(140);
  await expect(masterAc).toContainText('27.0°C');

  await page.evaluate(() => window.__ha3dDemo.setCoverMotorDelayMs(220));
  const livingCover = card.locator('[data-entity-id="cover.demo_living_curtain"]');
  await expect(livingCover.locator('[data-testid="cover-reported-pos"]')).toHaveText('72%');

  await livingCover.locator('[data-action="cover-close"]').click();
  await page.waitForTimeout(80);
  const immediateText = await livingCover.locator('[data-testid="cover-reported-pos"]').textContent();
  expect(immediateText).toBe('72%');

  await page.waitForTimeout(210);
  await livingCover.locator('[data-action="cover-stop"]').click();
  await page.waitForTimeout(300);

  const haltedPosText = await livingCover.locator('[data-testid="cover-reported-pos"]').textContent();
  const haltedVal = Number.parseInt(haltedPosText, 10);
  expect(haltedVal).toBeGreaterThan(10);
  expect(haltedVal).toBeLessThan(65);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('GitHub Pages subpath (/ha-3d-floorplan/) hosting loads all 6 apartment .glb models with ZERO 404s', async ({
  page
}) => {
  const { consoleErrors, pageErrors } = collectErrors(page);
  const failedResponses = [];
  const requestedPaths = [];

  page.on('response', (resp) => {
    const url = new URL(resp.url());
    if (url.protocol.startsWith('http')) {
      requestedPaths.push(url.pathname);
      if (resp.status() >= 400) {
        failedResponses.push(`${resp.status()} ${url.pathname}`);
      }
    }
  });

  await page.goto('/ha-3d-floorplan/');
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 1000);
  }, { timeout: 3000 });

  for (const [presetKey, expectedRooms] of [
    ['grand4br', 12],
    ['blindtestB', 9],
    ['blindtestA', 9],
    ['minimal2br', 5],
    ['compact1br', 5]
  ]) {
    await page.locator(`[data-preset="${presetKey}"]`).click();
    await page.waitForFunction((rooms) => {
      const v = document.getElementById('demo-card')?.getViewer?.();
      return Boolean(v && v.debug().rooms === rooms && v.debug().totalFramesRendered >= 1 && v.debug().triangles > 800);
    }, expectedRooms, { timeout: 3000 });
  }

  const card = page.locator('#demo-card');
  await page.locator('[data-preset="blindtestB"]').click();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.debug().rooms === 9 && v.debug().totalFramesRendered >= 1);
  }, { timeout: 3000 });
  await expect(card.locator('[data-testid="pill-curtain"]')).toBeVisible();

  await page.locator('[data-preset="blindtestA"]').click();
  await page.waitForFunction(() => {
    const v = document.getElementById('demo-card')?.getViewer?.();
    return Boolean(v && v.metadata?.title?.includes('实测户型 A') && v.debug().totalFramesRendered >= 1);
  }, { timeout: 3000 });
  await expect(card.locator('[data-testid="pill-env"]')).toHaveCount(0);
  await expect(card.locator('[data-testid="fallback-badge"]')).toContainText('仅确认供电');

  expect(failedResponses).toEqual([]);
  expect(requestedPaths.every((p) => p.startsWith('/ha-3d-floorplan/'))).toBe(true);
  expect(requestedPaths.some((p) => p.endsWith('.glb') && p.startsWith('/ha-3d-floorplan/models/'))).toBe(true);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
